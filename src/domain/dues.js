// Una parte de lo que gana cada persona, como una cuota o un donativo: cuánto toca cada mes, qué se ha pagado y qué falta. Nada cuenta como pagado hasta que la persona lo dice.
// Solo lee los movimientos: no cambia ninguna cifra del mes. Las reglas están en docs/FINANCIAL_RULES.md.
import { categoryTree } from './categories.js';
import { sum } from './ledger.js';
import { periodOf } from './periods.js';

/**
 * Claves de la tabla Config.
 * cuota:<id>: lo que paga una persona, { name, rate, incomes, category, from, v }. rate son centésimas de punto: 750 es el 7,5 %. from: desde qué mes se lleva; lo anterior está cerrado.
 *   Sin v: 2 es de cuando la app asignaba los pagos sola, y falta elegir ese mes.
 * cuota-incluye:<movimiento>: lo que ha dicho la persona de un pago, { who, parts: [[primer día del mes, céntimos], …] }. Lo que no está en parts son otras donaciones.
 * cuota-aparte:<id>:<mes>: céntimos de ese mes pagados sin movimiento.
 * cuota-pago: y cuota-fuera: son las marcas de antes. Ya no cuentan como pagado.
 */
const DUE = 'cuota:', LINK = 'cuota-incluye:', ASIDE = 'cuota-aparte:', OLD = 'cuota-fuera:';
export const dueKey = id => DUE + id, linkKey = id => LINK + id, asideKey = (id, from) => `${ASIDE}${id}:${from}`;
/** Menos de 1 € de diferencia es un redondeo: el mes está pagado. */
export const ROUND = 99;
const plain = text => String(text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(), words = text => plain(text).split(/[^\p{L}\p{N}]+/u).filter(w => w.length > 2);
const json = text => { try { return JSON.parse(text || 'null'); } catch { return null; } }, holds = (p, date) => p.from <= date && date <= p.to;

/** Lo que hay configurado. Una fila que alguien haya estropeado a mano en la hoja no se usa. */
export function readDues({ configRows = [] }) {
  return configRows.filter(r => r.key.startsWith(DUE)).flatMap(row => {
    const x = json(row.value);
    return x && typeof x.name === 'string' && x.rate > 0 && Array.isArray(x.incomes) && x.category && x.from ? [{ id: row.key.slice(DUE.length), name: x.name, rate: x.rate, incomes: x.incomes, category: x.category, from: x.from, ready: x.v === 2 }] : [];
  }).sort((a, b) => a.name.localeCompare(b.name, 'es'));
}
/** Lo que se ha dicho de un pago, o null. */
export function readLink(config, id) { const x = json(config[linkKey(id)]); return x && typeof x.who === 'string' && Array.isArray(x.parts) ? { who: x.who, parts: x.parts.filter(p => Array.isArray(p) && typeof p[0] === 'string' && Number.isSafeInteger(p[1]) && p[1] > 0) } : null; }

/** Meses con sueldo de una persona. Un sueldo cuenta para el mes de su fecha presupuestaria, así que el de final de mes es del siguiente. */
function monthsOf({ data, calendar }, who, tree, posted) {
  const start = periodOf(calendar, who.from)?.from ?? who.from, byPeriod = new Map(), marks = Object.entries(data.config).filter(([k]) => k.startsWith(`${who.ready ? ASIDE : OLD}${who.id}:`)).map(([k, v]) => ({ on: k.split(':').at(-1), amount: Number(String(v).split(' ')[0]) || 0 }));
  for (const t of posted) if (t.type === 'income' && t.budgetDate >= start && who.incomes.some(id => tree.within(id, t.categoryId))) { const p = periodOf(calendar, t.budgetDate); if (p) byPeriod.set(p, [...(byPeriod.get(p) ?? []), t]); }
  return [...byPeriod].sort(([a], [b]) => a.from.localeCompare(b.from)).map(([period, incomes]) => {
    const base = sum(incomes, t => t.amount); return { period, incomes, base, due: Math.max(0, Math.round(base * who.rate / 10000)), since: incomes.map(t => t.bankDate).sort()[0], marked: sum(marks.filter(x => holds(period, x.on)), x => x.amount), paid: 0, parts: [] };
  }).filter(m => m.due > 0);
}
/** Lo que falta de un mes, con todo lo dicho hasta ahora. */
export const need = m => Math.max(0, m.due - m.marked - m.paid);
/** Las categorías que se ven juntas: la de los pagos y las demás de su misma categoría principal. */
export const familyOf = (tree, book) => tree.root(book.category) ?? book.category;

/**
 * Devuelve { list, payments }.
 * list: cada persona, con sus meses del más antiguo al más reciente (due, paid, marked, missing, done) y lo que falta en total. ready: ya se eligió desde qué mes empieza.
 * payments: los pagos de esas categorías, del más reciente al más antiguo: { t, amount, who, told, parts, due, rest, aim }.
 *   who: de quién es, dicho o supuesto; null si no se sabe. told: ya se ha dicho qué incluye. parts: [{ on, month, amount }]; month es null si ese mes está cerrado. due: lo que suman, y rest, lo demás. aim: es de la categoría de los pagos, no de otra de las donaciones.
 */
export function dueBooks(model) {
  const { data } = model, tree = categoryTree(data.categories), posted = data.transactions.filter(t => t.status === 'posted'), list = readDues(data).map(x => { const months = monthsOf(model, x, tree, posted), first = periodOf(model.calendar, x.from)?.from ?? x.from; return { ...x, months, since: months[0]?.since < first ? months[0].since : first }; }), live = list.filter(b => b.ready);
  const all = []; for (const t of live.length ? posted : []) {
    if (t.type !== 'expense') continue; const link = t.amount < 0 ? readLink(data.config, t.id) : null, book = link && live.find(b => b.id === link.who), near = live.filter(b => t.bankDate >= b.since), mine = data.sharesOf(t).filter(p => near.some(b => tree.within(familyOf(tree, b), p.categoryId))); if (!book && !mine.length) continue;
    const amount = mine.length ? -sum(mine, p => p.amount) : -t.amount; let left = amount; const parts = [];
    for (const [on, cents] of book ? link.parts : []) { const n = Math.min(cents, left), month = book.months.find(m => holds(m.period, on)) ?? null; if (n <= 0) continue; left -= n; parts.push({ on, month, amount: n }); if (month) { month.paid += n; month.parts.push({ t, amount: n }); } }
    all.push({ t, amount, who: book?.id ?? null, told: Boolean(book), parts, due: amount - left, rest: left, aim: mine.some(p => live.some(b => tree.within(b.category, p.categoryId) || p.categoryId === familyOf(tree, b))) });
  }
  // De quién es lo que no se ha dicho: por el nombre, por los pagos ya dichos de esa cuenta o por la cuenta donde cobra.
  const single = set => set.size === 1 ? [...set][0] : null, byAccount = new Map(), paidIn = new Map(), put = (map, k, v) => map.set(k, (map.get(k) ?? new Set()).add(v));
  for (const p of all) if (p.told) put(byAccount, p.t.accountId, p.who); for (const b of live) for (const m of b.months) for (const t of m.incomes) put(paidIn, t.accountId, b.id);
  for (const p of all) if (!p.told) { const has = words([p.t.description, p.t.merchant, p.t.notes].join(' ')), named = live.filter(b => words(b.name).some(w => has.includes(w))); p.who = live.length === 1 ? live[0].id : named.length === 1 ? named[0].id : single(byAccount.get(p.t.accountId) ?? new Set()) ?? single(paidIn.get(p.t.accountId) ?? new Set()); }
  for (const b of list) { for (const m of b.months) { m.done = need(m) <= ROUND; m.missing = m.done ? 0 : need(m); } b.missing = b.ready ? sum(b.months, m => m.missing) : 0; }
  return { list, payments: all.sort((a, b) => b.t.bankDate.localeCompare(a.t.bankDate)) };
}
