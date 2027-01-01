// Reservas que funcionan solas: apartan su dinero cada mes y pagan los gastos de su categoría. Nada de eso se guarda: se calcula con los movimientos, así que sigue sus cambios. Las reglas están en docs/FINANCIAL_RULES.md.
import { categoryTree } from './categories.js';
import { dueBooks } from './dues.js';

/**
 * Claves de la tabla Config.
 * reserva-sola:<reserva>:<día>: cómo funciona desde ese mes, { category, monthly, done }. Cada cambio añade una fila, para que los meses anteriores no cambien.
 *   category: la de los gastos que paga, con sus subcategorías, o null; con DUE, solo lo que se ha dicho que es de esa parte del sueldo. monthly: céntimos al mes, DUE (lo que toque según «Parte del sueldo») o 0. done: lo que ya se había apartado a mano ese mes.
 * sin-reserva:<movimiento>: ese gasto no lo paga la reserva de su categoría.
 */
const SOLE = 'reserva-sola:', NOT = 'sin-reserva:'; export const DUE = 'sueldo';
export const stepKey = (id, from) => `${SOLE}${id}:${from}`, notKey = id => NOT + id;

/** Map de reserva a sus pasos, del más antiguo al más reciente. Una fila que alguien haya estropeado a mano en la hoja no se usa. */
export function readSteps(configRows = []) {
  const all = new Map();
  for (const row of configRows) {
    const m = row.key.startsWith(SOLE) && /^(.+):(\d{4}-\d\d-\d\d)$/.exec(row.key.slice(SOLE.length)); if (!m) continue;
    let x = null; try { x = JSON.parse(row.value); } catch { continue; } if (!x || !(x.monthly === DUE || (Number.isSafeInteger(x.monthly) && x.monthly >= 0))) continue;
    all.set(m[1], [...(all.get(m[1]) ?? []), { row, from: m[2], category: x.category || null, monthly: x.monthly, done: Number.isSafeInteger(x.done) && x.done > 0 ? x.done : 0 }]);
  }
  for (const list of all.values()) list.sort((a, b) => a.from.localeCompare(b.from)); return all;
}
/** El paso que vale en un periodo, o null. */
export const stepAt = (steps, period) => steps?.findLast(x => x.from <= period.to) ?? null;
const inside = (p, date) => p.from <= date && date <= p.to, signed = m => m.kind === 'contribution' ? m.amount : -m.amount;

/**
 * Los apuntes que hacen solas las reservas hasta el periodo actual, con la forma de los guardados y auto: true.
 * - Aportación: una al mes, con el dinero del mes.
 * - Uso: lo que la reserva puede pagar de cada gasto de su categoría que no tenga ya otra. own: qué parte es de cada categoría.
 * - Una devolución repone lo que la reserva había pagado (back: true).
 * periods: del primero al actual. calendar: todos, para los meses de «Parte del sueldo».
 */
export function automatic(data, periods, calendar) {
  const steps = readSteps(data.configRows), reserves = data.reserves.filter(r => steps.has(r.id)); if (!reserves.length) return [];
  const tree = categoryTree(data.categories), out = [], last = periods.at(-1), needsDues = reserves.some(r => steps.get(r.id).some(x => x.monthly === DUE)), { list: books, payments } = needsDues ? dueBooks({ data, calendar }) : { list: [], payments: [] }, told = new Map(payments.filter(p => p.told && p.due).map(p => [p.t.id, p]));
  const taken = new Set(data.reserveMovements.filter(m => m.kind === 'use').map(m => m.transactionId)), moves = data.transactions.filter(t => t.type === 'expense' && t.budgetDate <= last.to && !taken.has(t.id) && !(notKey(t.id) in data.config)).sort((a, b) => a.budgetDate.localeCompare(b.budgetDate) || a.id.localeCompare(b.id));
  // Si dos reservas pagan una categoría y una subcategoría suya, manda la más concreta.
  const ownerOf = (categoryId, p) => { for (let id = categoryId; id; id = tree.parent(id)) { const r = reserves.find(x => stepAt(steps.get(x.id), p)?.category === id); if (r) return r.id; } return null; };
  const uncovered = new Map(); // de cada pago, lo que no pagó una reserva: es lo adelantado con dinero del mes
  const already = new Map(); // lo que ya ha pagado otra reserva
  for (const r of reserves) {
    const mine = steps.get(r.id), active = periods.filter(p => p.to >= mine[0].from), stored = data.reserveMovements.filter(m => m.reserveId === r.id);
    /** Lo que toca en un mes según el sueldo, sin lo que se marcó como pagado ni lo que se pagó antes con dinero de otro mes. */
    const owed = (p, { category }) => books.filter(b => category && tree.within(category, b.category)).reduce((n, b) => { const m = b.months.find(x => x.period.from === p.from); if (!m) return n; const early = m.parts.filter(x => x.t.budgetDate < p.from).reduce((a, x) => a + (x.t.budgetDate < mine[0].from ? x.amount : Math.min(x.amount, uncovered.get(x.t.id) ?? 0)), 0); return n + Math.max(0, m.due - m.marked - early); }, 0);
    const share = p => { const x = stepAt(mine, p); return Math.max(0, (x.monthly === DUE ? owed(p, x) : x.monthly) - (inside(p, x.from) ? x.done : 0)); };
    const guess = active.map(share), net = p => stored.filter(m => inside(p, m.date)).reduce((n, m) => n + signed(m), 0), nets = active.map(net);
    let balance = stored.filter(m => m.date < active[0]?.from).reduce((n, m) => n + signed(m), 0), given = 0;
    active.forEach((p, i) => {
      const amount = share(p); if (amount) out.push({ id: `auto:${r.id}:${p.from}`, auto: true, reserveId: r.id, date: p.from, amount, kind: 'contribution', source: 'period', transactionId: null, updatedAt: '' }); balance += amount + nets[i];
      // Lo que ya salió de la reserva en los meses siguientes no se puede gastar dos veces.
      let later = 0, least = 0; for (let k = i + 1; k < active.length; k++) { later += guess[k] + nets[k]; least = Math.min(least, later); }
      for (const t of moves) {
        if (!inside(p, t.budgetDate)) continue; const step = stepAt(mine, p), link = step.monthly === DUE && told.get(t.id), its = link && step.category && books.some(b => b.id === link.who && tree.within(step.category, b.category));
        // La que aparta según el sueldo solo paga la parte que se ha dicho que es de eso, no las demás donaciones.
        if (step.monthly === DUE && !its) continue; const parts = its ? data.sharesOf(t) : data.sharesOf(t).filter(x => ownerOf(x.categoryId, p) === r.id), full = its ? link.due : -parts.reduce((n, x) => n + x.amount, 0), whole = full > 0 ? Math.min(full, -t.amount - (already.get(t.id) ?? 0)) : full; if (!whole) continue;
        if (whole < 0) { const back = Math.min(-whole, given); if (back && t.status === 'posted') { given -= back; balance += back; out.push({ id: `auto:${r.id}:${t.id}`, auto: true, back: true, reserveId: r.id, date: t.budgetDate, amount: back, kind: 'contribution', source: 'period', transactionId: null, updatedAt: '' }); } continue; }
        const paid = Math.max(0, Math.min(whole, balance + least)), own = []; let left = paid; for (const x of parts) { const n = Math.min(left, -x.amount); if (n) own.push([x.categoryId, n]); left -= n; }
        uncovered.set(t.id, full - paid); already.set(t.id, (already.get(t.id) ?? 0) + paid); if (!paid) continue; balance -= paid; given += paid; out.push({ id: `auto:${r.id}:${t.id}`, auto: true, reserveId: r.id, date: t.budgetDate, amount: paid, kind: 'use', source: 'period', transactionId: t.id, own, updatedAt: '' });
      }
    });
  }
  return out;
}
/** Los gastos fijos que aún no se han anotado también los pagará la reserva de su categoría. */
export function withOwners(data, period) {
  const steps = readSteps(data.configRows); if (!steps.size) return data; const tree = categoryTree(data.categories), by = new Map([...steps].map(([id, list]) => [stepAt(list, period)?.category, id])); by.delete(null); by.delete(undefined);
  return { ...data, recurringExpenses: data.recurringExpenses.map(r => { const id = r.categoryId && (by.get(r.categoryId) ?? by.get(tree.parent(r.categoryId))); return !r.reserveId && id ? { ...r, reserveId: id } : r; }) };
}
