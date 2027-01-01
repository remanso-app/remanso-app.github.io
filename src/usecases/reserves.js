// Aportar, liberar y traspasar. Mueven dinero entre partes; nunca crean gastos ni ingresos.
import { newId } from '../data/schema.js';
import { AppError } from '../data/errors.js';
import { formatMoney } from '../domain/money.js';
import { automatic, DUE, readSteps, stepKey } from '../domain/automatic.js';
import { categoryTree } from '../domain/categories.js';
import { readDues } from '../domain/dues.js';
import { assertOpen, reserveBalance } from './movements.js';
import { setting } from './salaries.js';

const positive = a => { if (!(a > 0)) throw new AppError('Escribe un importe mayor que cero.'); };
const move = (model, record) => { assertOpen(model, model.today); return { table: 'ReserveMovements', op: 'create', record: { id: newId(), date: model.today, ...record } }; };
const enoughSavings = (model, amount) => { const { saved } = model.result(model.current); if (amount > saved) throw new AppError(`En el ahorro acumulado solo hay ${formatMoney(Math.max(0, saved))}.`); };

/** source: 'period' (del dinero de este mes) o 'savings' (del ahorro acumulado). */
export function contribute(model, { reserveId, amount, source }) { positive(amount); if (source === 'savings') enoughSavings(model, amount); return [move(model, { reserveId, amount, source, kind: 'contribution' })]; }
export function release(model, { reserveId, amount, source }) { positive(amount); const inside = reserveBalance(model, reserveId); if (amount > inside) throw new AppError(`En la reserva solo hay ${formatMoney(inside)} libres.`); return [move(model, { reserveId, amount, source, kind: 'release' })]; }
/** Usar ahorro acumulado en el mes actual, de forma explícita. */
export function useSavings(model, amount) { positive(amount); enoughSavings(model, amount); return [move(model, { reserveId: null, amount, source: 'savings', kind: 'savingsTransfer' })]; }

/** Aportaciones mensuales que faltan por hacer a mano en el periodo actual. */
export const pendingContributions = model => model.result(model.current).reserves.filter(r => r.status === 'active' && !model.solo.get(r.id)?.monthly && r.monthlyAmount > r.contributed).map(r => ({ reserveId: r.id, name: r.name, amount: r.monthlyAmount - r.contributed }));
export const contributeAll = model => pendingContributions(model).flatMap(({ reserveId, amount }) => contribute(model, { reserveId, amount, source: 'period' }));

export function undoReserveMovement(model, id) {
  const m = model.data.reserveMovements.find(x => x.id === id); if (!m) throw new AppError('Ese apunte ya no existe.'); assertOpen(model, m.date);
  if (m.kind === 'use') throw new AppError('Este apunte viene de un gasto. Cambia el gasto en Movimientos.');
  if (m.kind === 'contribution' && reserveBalance(model, m.reserveId) < m.amount) throw new AppError('Parte de ese dinero ya se ha usado.');
  return [{ table: 'ReserveMovements', op: 'delete', record: m }];
}
/** auto: cómo funciona sola, { category, monthly }. Sin él sigue como estaba, con el importe mensual nuevo. */
export function saveReserve(model, record, initial = 0, auto = null) {
  if (record.status === 'closed' && reserveBalance(model, record.id)) throw new AppError('Saca primero el dinero que queda en la reserva.');
  const changes = [{ table: 'Reserves', op: record.version ? 'update' : 'create', record }];
  if (!record.version && initial) changes.push(...contribute(model, { reserveId: record.id, amount: initial, source: 'savings' }));
  const on = model.solo.get(record.id), amount = record.monthlyAmount ?? 0;
  if (record.status === 'closed') auto = { category: null, monthly: 0 }; else auto ??= on && { category: on.category, monthly: on.monthly && on.monthly !== DUE ? amount : on.monthly };
  return auto ? [...changes, ...setAutomatic(model, record, auto)] : changes;
}

/** Los modelos necesitan solo esto para rehacer los apuntes automáticos con otra configuración. */
const autosWith = ({ data, past, calendar }, configRows, reserves = data.reserves) => automatic({ ...data, reserves, configRows }, past, calendar);
/** Los apuntes automáticos pasan a ser guardados. */
const settled = list => list.map(({ reserveId, date, amount, kind, source, transactionId }) => ({ table: 'ReserveMovements', op: 'create', record: { id: newId(), reserveId, date, amount, kind, source, ...(transactionId ? { transactionId } : {}) } }));

/**
 * Desde este mes, la reserva paga sola los gastos de category (o null) y aparta sola monthly: céntimos, DUE o 0. Los meses anteriores no cambian.
 * Si deja de hacer algo, lo que ya había hecho este mes se queda guardado como si se hubiera hecho a mano.
 */
export function setAutomatic(model, { id, name }, { category, monthly }) {
  const { data } = model, tree = categoryTree(data.categories), now = model.past.at(-1), on = model.solo.get(id) ?? { category: null, monthly: 0 }; category ||= null;
  if (on.category === category && on.monthly === monthly) return []; assertOpen(model, model.today);
  const other = category && [...model.solo].find(([x, s]) => x !== id && s.category === category); if (other) throw new AppError(`«${tree.label(category)}» ya la paga la reserva «${data.reserves.find(r => r.id === other[0])?.name}».`, { at: 'pays' });
  if (monthly === DUE && !(category && readDues(data).some(b => tree.within(category, b.category)))) throw new AppError('Para apartar según el sueldo, elige la categoría de los pagos que pusiste en «Donaciones».', { at: 'pays' });
  const mine = model.autos.filter(m => m.reserveId === id && m.date >= now.from && m.date <= now.to), given = mine.filter(m => m.kind === 'contribution' && !m.back), stops = [...(on.monthly && !monthly ? given : []), ...(on.category && on.category !== category ? mine.filter(m => m.kind === 'use' || m.back) : [])];
  // Lo apartado a mano este mes antes de activarla cuenta como hecho. Lo que se aparte después es de más.
  const hand = data.reserveMovements.filter(m => m.reserveId === id && m.kind === 'contribution' && m.source === 'period' && m.date >= now.from && m.date <= now.to).reduce((n, m) => n + m.amount, 0), same = readSteps(data.configRows).get(id)?.find(x => x.from === now.from), done = !monthly ? 0 : on.monthly ? same?.done ?? 0 : hand;
  const changes = [...setting(model, stepKey(id, now.from), JSON.stringify({ category, monthly, done })), ...settled(stops)];
  const rows = [...data.configRows.filter(r => r.key !== stepKey(id, now.from)), ...changes.filter(c => c.table === 'Config').map(c => c.record)], total = list => list.filter(m => m.reserveId === id).reduce((n, m) => n + (m.kind === 'contribution' ? m.amount : -m.amount), 0);
  if (on.monthly && monthly && total(data.reserveMovements) + total(autosWith(model, rows)) < 0) throw new AppError(`De lo que «${name}» ha apartado este mes ya se ha usado una parte. Baja el importe el mes que viene o mete antes dinero en ella.`, { at: 'monthlyAmount' });
  return changes;
}
/** Que se aparten solas, desde este mes, las que hoy hay que apartar a mano. */
export const contributeAlways = model => pendingContributions(model).flatMap(({ reserveId }) => { const r = model.data.reserves.find(x => x.id === reserveId); return setAutomatic(model, r, { category: model.solo.get(r.id)?.category ?? null, monthly: r.monthlyAmount }); });

/** Al cambiar la configuración de otra cosa, lo que una reserva ya había apartado y pagado según ella se queda como estaba. rows: la configuración nueva. */
export function keepApart(model, rows) {
  const key = m => `${m.reserveId} ${m.date}`, given = list => list.filter(m => m.kind === 'contribution' && !m.back), then = autosWith(model, rows), after = new Map(given(then).map(m => [key(m), m.amount])), still = new Map(then.filter(m => m.kind === 'use').map(m => [m.id, m.amount]));
  return settled(given(model.autos).map(m => ({ ...m, amount: m.amount - (after.get(key(m)) ?? 0) })).filter(m => m.amount > 0).concat(model.autos.filter(m => m.kind === 'use' && (still.get(m.id) ?? 0) < m.amount)));
}

/** La reserva que paga o ha pagado sola los gastos de una categoría, para no borrarla sin avisar. */
export const paysFor = ({ data, steps }, id) => data.reserves.find(r => steps.get(r.id)?.some(x => x.category === id)) ?? null;
/** Al unir categorías, las reservas pagan los gastos de la que queda. into: Map de la que desaparece a la que queda. */
export function followPaid(model, into) {
  const now = [...model.solo].map(([id, x]) => [id, into.get(x.category) ?? x.category]), twice = now.find(([id, c]) => c && now.some(([other, d]) => other !== id && d === c));
  if (twice) throw new AppError(`Esas dos categorías las pagan reservas distintas («${model.data.reserves.find(r => r.id === twice[0]).name}» es una). Cámbialo antes en la reserva.`);
  return [...model.steps.values()].flat().filter(x => into.has(x.category)).flatMap(({ row, category, monthly, done }) => setting(model, row.key, JSON.stringify({ category: into.get(category), monthly, done })));
}
