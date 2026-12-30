// Previsión del dinero total al final de cada mes, a partir de lo que se repite, los presupuestos y los movimientos previstos.
import { categoryTree, costOf } from './categories.js';
import { addDays, addMonths, MONTHS } from './dates.js';
import { dates, occurrences } from './recurrence.js';
import { sum } from './ledger.js';
import { sharing } from './shares.js';

/** Meses terminados que se miran para estimar los ingresos, y los que hacen falta como poco. */
const LOOK = 6, ENOUGH = 3;
/**
 * Lo que suele entrar cada mes, según los últimos meses terminados: { low, lowName, usual, months, regular }, o null si hay menos de tres con ingresos.
 * low: el mes más bajo. usual: la mediana. Cuentan los sueldos y las categorías de ingresos que entran todos los meses; con cuatro o más, puede faltar una vez.
 * Nada de esto se guarda ni sale de la previsión.
 */
export function estimateIncome({ counted: data, periods, current, salaries }) {
  // El primer mes que cuenta suele estar a medias. Un mes sin ningún ingreso es un mes sin importar.
  const months = periods.slice(1, current).slice(-LOOK).map(p => ({ p, list: data.transactions.filter(t => t.type === 'income' && t.status === 'posted' && t.budgetDate >= p.from && t.budgetDate <= p.to) })).filter(m => m.list.length); if (months.length < ENOUGH) return null;
  const times = new Map(); for (const m of months) for (const id of new Set(m.list.map(t => t.categoryId))) if (id) times.set(id, (times.get(id) ?? 0) + 1);
  const steady = new Set([...times].filter(([, n]) => n >= months.length - (months.length > ENOUGH ? 1 : 0)).map(([id]) => id)), regular = t => t.type === 'income' && (Boolean(t.incomeRuleId) || salaries.is(t) || steady.has(t.categoryId));
  const totals = months.map(m => ({ name: m.p.name, amount: sum(m.list.filter(regular), t => t.amount) })).sort((a, b) => a.amount - b.amount), half = totals.length >> 1, usual = totals.length % 2 ? totals[half].amount : Math.round((totals[half - 1].amount + totals[half].amount) / 2);
  return usual > 0 ? { low: totals[0].amount, lowName: totals[0].name, usual, months: totals.length, regular } : null;
}
/**
 * Cada categoría con presupuesto cuenta por el mayor de dos importes: el presupuesto o sus gastos fijos. Así no se suma dos veces.
 * Lo mismo entre una categoría y sus subcategorías (costOf).
 * income: { amount, regular }, un ingreso mensual estimado (estimateIncome). Cada mes solo añade lo que falta hasta él, así que un ingreso fijo o ya cobrado no se suma dos veces.
 * extra: gasto de prueba { month: mes en que termina el periodo (AAAA-MM), amount }.
 */
export function forecast(data, current, period, { months = 9, extra = null, income = null } = {}) {
  const sharesOf = data.sharesOf ?? sharing(data.config), tree = categoryTree(data.categories ?? []), limits = new Map(data.budgets.filter(b => !b.periodId).map(b => [b.categoryId, b.amount]));
  // Un pago cubierto por su reserva también sale del banco: aquí cuenta entero.
  const left = costOf(tree, new Map(current.budgets.map(b => [b.categoryId, Math.max(0, b.left)]))), dueExpense = -sum(current.due.filter(t => t.type === 'expense'), t => t.amount);
  // El dinero total cambia cuando llega al banco: un ingreso va en el mes en que se cobra, aunque cuente para el siguiente.
  const landing = t => t.type === 'expense' ? t.budgetDate : t.expectedDate || t.budgetDate, planned = data.transactions.filter(t => t.status !== 'posted' && t.type !== 'transfer' && t.budgetDate > period.to);
  const missing = list => income ? Math.max(0, income.amount - sum(list.filter(income.regular), t => t.amount)) : 0, landed = income ? data.transactions.filter(t => t.status === 'posted' && t.bankDate >= period.from && t.bankDate <= period.to) : [];
  let used = false; const testCost = to => { if (used || extra?.month !== to.slice(0, 7)) return 0; used = true; return extra.amount; };
  let end = current.total + current.expected + sum(current.ahead, t => t.amount) - dueExpense - left - testCost(period.to) + missing([...landed, ...current.due, ...current.ahead]), from = addDays(period.to, 1);
  const out = [{ key: period.to.slice(0, 7), name: period.name, end }];
  for (let i = 0; i < months; i++) {
    const to = addDays(addMonths(from, 1, +period.from.slice(8)), -1), items = [...occurrences(data, from, to), ...planned.filter(t => landing(t) >= from && landing(t) <= to)];
    const fixed = new Map(); for (const t of items) if (t.type === 'expense') for (const x of sharesOf(t)) fixed.set(x.categoryId, (fixed.get(x.categoryId) || 0) - x.amount);
    end += sum(items.filter(t => t.type !== 'expense'), t => t.amount) + missing(items) - costOf(tree, limits, fixed) - testCost(to);
    out.push({ key: to.slice(0, 7), name: MONTHS[to.slice(5, 7) - 1], end }); from = addDays(to, 1);
  }
  return out;
}
/** Lo que habría en una reserva al llegar su fecha si se mantiene la aportación mensual. */
export function reserveOutlook(r, today) {
  if (!r.targetAmount) return null;
  if (!r.targetDate) return { missing: Math.max(0, r.targetAmount - r.now) };
  const times = r.targetDate > today ? dates({ anchor: addMonths(today, 1), frequency: 'monthly' }, today, r.targetDate).length : 0;
  return { missing: Math.max(0, r.targetAmount - r.now - (r.monthlyAmount || 0) * times) };
}
