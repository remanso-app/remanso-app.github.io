// Configurar la parte de los ingresos que paga cada persona y decir qué incluye cada pago. Devuelven cambios para DataProvider.commit().
import { AppError } from '../data/errors.js';
import { categoryTree } from '../domain/categories.js';
import { asideKey, dueBooks, dueKey, linkKey, need, readDues, readLink } from '../domain/dues.js';
import { setting } from './salaries.js';
import { keepApart } from './reserves.js';

const forget = ({ data }, test) => data.configRows.filter(test).map(({ id, version }) => ({ table: 'Config', op: 'delete', record: { id, version } }));
const value = ({ name, rate, incomes, category, from, ready }) => JSON.stringify({ name, rate, incomes, category, from, ...(ready ? { v: 2 } : {}) });

/** «7,5 %» → 750, en centésimas de punto; null si no es un porcentaje. */
export function parseRate(text) { const m = /^(\d{1,3})(?:[.,](\d{1,2}))?\s*%?$/.exec(String(text).trim()), rate = m ? Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0')) : 0; return rate > 0 && rate <= 10000 ? rate : null; }
export const formatRate = rate => `${String(rate / 100).replace('.', ',')} %`;

/** record: { id, name, rate, incomes, category, from }. incomes: categorías de ingresos que cuentan, con sus subcategorías. category: la de sus pagos. */
export function saveDue(model, record) {
  const { data } = model, tree = categoryTree(data.categories), incomes = record.incomes.filter(id => !record.incomes.includes(tree.parent(id)));
  if (!record.name) throw new AppError('Escribe de quién es.', { at: 'name' }); if (!record.rate) throw new AppError('Escribe un porcentaje entre 0,01 y 100, por ejemplo 7,5.', { at: 'rate' });
  if (!incomes.length) throw new AppError('Marca al menos un ingreso.'); if (!record.category) throw new AppError('Elige la categoría de los pagos.', { at: 'categoryId' });
  for (const other of readDues(data)) if (other.id !== record.id) {
    if (other.name.toLowerCase() === record.name.toLowerCase()) throw new AppError(`Ya hay un registro de «${other.name}».`, { at: 'name' });
    const both = incomes.find(id => other.incomes.some(x => tree.within(x, id) || tree.within(id, x))); if (both) throw new AppError(`«${tree.label(both)}» ya cuenta para ${other.name}. Un ingreso solo puede contar para una persona.`);
  }
  const text = value({ ...record, incomes, ready: true }); if (text.length > 1000) throw new AppError('Hay demasiados ingresos marcados. Marca la categoría principal en lugar de sus subcategorías.');
  return setting(model, dueKey(record.id), text);
}
/** Deja de llevar el registro de una persona. Sus pagos siguen siendo gastos normales. */
export function removeDue(model, id) {
  const its = r => r.key === dueKey(id) || ['cuota-aparte:', 'cuota-fuera:'].some(k => r.key.startsWith(`${k}${id}:`)) || (r.key.startsWith('cuota-pago:') && r.value.split(' ')[0] === id) || (r.key.startsWith(linkKey('')) && readLink(model.data.config, r.key.slice(linkKey('').length))?.who === id);
  return [...forget(model, its), ...keepApart(model, model.data.configRows.filter(r => !its(r)))];
}

/** Quién usa una categoría, para no borrarla sin avisar. */
export const dueUsing = ({ data }, id) => readDues(data).find(x => x.category === id || x.incomes.includes(id)) ?? null;
/** Al unir categorías, lo configurado pasa a la que queda. into: Map de la que desaparece a la que queda. */
export function followJoin(model, into) {
  const to = id => into.get(id) ?? id, all = readDues(model.data), after = all.map(x => ({ ...x, category: to(x.category), incomes: [...new Set(x.incomes.map(to))] })), twice = after.find((x, i) => after.some((y, k) => k > i && y.incomes.some(id => x.incomes.includes(id))));
  if (twice) throw new AppError(`Esas dos categorías cuentan para personas distintas (${twice.name} es una). Cámbialo antes en su registro.`);
  return after.flatMap((x, i) => value(x) === value(all[i]) ? [] : setting(model, dueKey(x.id), value(x)));
}

/** Desde qué mes se lleva el de cada persona: Map de su identificador al primer día. Lo anterior queda cerrado y las marcas de antes dejan de contar. */
export function startDues(model, starts) {
  return readDues(model.data).filter(b => !b.ready).flatMap(b => { const from = starts.get(b.id); if (!from) throw new AppError(`Elige desde qué mes empieza ${b.name}.`, { at: `from-${b.id}` }); return setting(model, dueKey(b.id), value({ ...b, from, ready: true })); });
}

/**
 * Dice qué incluye un pago: de quién es y qué meses. Cubre los meses del más antiguo al más reciente, hasta donde llegue, y lo que sobra son otras donaciones.
 * Devuelve { parts, due, rest, short }. short: meses marcados a los que no llega nada.
 */
export function shareOut({ list, payments }, tx, who, months) {
  const p = payments.find(x => x.t.id === tx), book = list.find(b => b.id === who), own = m => p.who === who ? p.parts.filter(x => x.month === m).reduce((n, x) => n + x.amount, 0) : 0;
  // Lo que ya se había dicho de un mes cerrado se conserva: aquí no se enseña.
  const parts = p.who === who ? p.parts.filter(x => !x.month).map(x => [x.on, x.amount]) : []; let left = p.amount - parts.reduce((n, x) => n + x[1], 0); const short = [];
  for (const m of book.months.filter(x => months.includes(x.period.from))) { const n = Math.min(left, need(m) + Math.min(own(m), m.paid)); if (n > 0) { parts.push([m.period.from, n]); left -= n; } else short.push(m); }
  return { parts, due: p.amount - left, rest: left, short };
}
export function tellPayment(model, tx, who, months) {
  const books = dueBooks(model); if (!who) throw new AppError('Elige de quién es.'); const { parts, short } = shareOut(books, tx, who, months);
  if (short.length) throw new AppError(`El pago no llega para ${short.map(m => m.period.name.toLowerCase()).join(', ')}. Quita algún mes.`); if (parts.length > 40) throw new AppError('Son demasiados meses para un solo pago.');
  return setting(model, linkKey(tx), JSON.stringify({ who, parts }));
}
/** El pago vuelve a estar sin decir. */
export const untellPayment = (model, tx) => forget(model, r => r.key === linkKey(tx));
/** El pago que se acaba de anotar desde un mes es de ese mes, y lo que sobre son otras donaciones. */
export function pinNew(model, { id, from }, changes) {
  const m = dueBooks(model).list.find(b => b.id === id)?.months.find(x => x.period.from === from);
  return m ? changes.filter(c => c.table === 'Transactions' && c.record.type === 'expense' && c.record.amount < 0).slice(0, 1).flatMap(c => setting(model, linkKey(c.record.id), JSON.stringify({ who: id, parts: [[from, Math.min(-c.record.amount, need(m))]] }))) : [];
}

/** Marca un mes como pagado sin ningún movimiento. */
export function markPaid(model, id, from) { const m = dueBooks(model).list.find(b => b.id === id)?.months.find(x => x.period.from === from); if (!m?.missing) throw new AppError('Ese mes ya está pagado.'); return setting(model, asideKey(id, from), String(m.marked + m.missing)); }
export const unmarkPaid = (model, id, from) => forget(model, r => r.key === asideKey(id, from));

/** Sueldos que no cuentan para nadie porque les falta la subcategoría. */
export function strayIncomes({ data, salaries }, { list }) {
  const tree = categoryTree(data.categories), chosen = new Set(list.flatMap(b => b.incomes)), above = new Set([...chosen].map(id => tree.parent(id)).filter(id => id && !chosen.has(id))), first = list.map(b => b.from).sort()[0];
  return list.length ? data.transactions.filter(t => t.status === 'posted' && t.budgetDate >= first && salaries.is(t) && (!t.categoryId || above.has(t.categoryId))).sort((a, b) => b.bankDate.localeCompare(a.bankDate)) : [];
}
/** Cómo quedaría el registro de una persona con esos datos, sin guardarlo. null si todavía les falta algo. */
export function tryDue(model, record) {
  let row; try { [row] = saveDue(model, record); } catch { return null; } const { data } = model, key = dueKey(record.id), rows = row ? [...data.configRows.filter(r => r.key !== key), row.record] : data.configRows;
  return dueBooks({ ...model, data: { ...data, configRows: rows } }).list.find(b => b.id === record.id) ?? null;
}
