// Viajes. Lo pagado con tarjeta va al viaje de sus fechas y lo demás se marca. Lo que cuesta uno se paga a menudo en varios meses: cada gasto cuenta en su mes, y la marca dice para qué viaje es. No cambia ninguna cifra.
import { isDate } from './dates.js';
import { sum } from './ledger.js';
import { periodOf } from './periods.js';
import { boughtOn, byCard } from '../import/card.js';
import { soundsOnline } from '../import/shops.js';

/** Claves de la tabla Config: `viaje:<id>` → { name, from, to } y, si no es de toda la familia, { who, accounts }: quién viaja y las cuentas con las que paga. También `de-viaje:<movimiento>` → el viaje, o «no» y los viajes para los que ya se ha dicho que no es. */
export const TRIP = 'viaje:', OF_TRIP = 'de-viaje:', NOT = 'no';
export function readTrip(value) {
  let x = null; try { x = JSON.parse(value || 'null'); } catch { /* alguien lo cambió a mano en la hoja */ }
  return x && typeof x.name === 'string' && x.name.trim() && [x.from, x.to].every(d => typeof d === 'string' && isDate(d)) && x.from <= x.to ? { name: x.name, from: x.from, to: x.to, ...(typeof x.who === 'string' && x.who.trim() ? { who: x.who, accounts: Array.isArray(x.accounts) ? x.accounts.filter(a => typeof a === 'string') : [] } : {}) } : null;
}
/** ¿Es de ese viaje lo que se paga ese día desde esa cuenta? En el de una sola persona, solo si es una de las suyas. */
export const covers = (trip, date, accountId) => trip.from <= date && date <= trip.to && (!trip.who || trip.accounts.includes(accountId));
/** list: los viajes, del más reciente al más antiguo. of(t): el viaje de un gasto, o null: el que se le ha puesto o, si se pagó con tarjeta, el de ese día. Eso último no se guarda, así que sigue a las fechas del viaje. Los gastos fijos y las compras por internet no cuentan como hechos allí. declined(t): para cuáles se ha dicho que no. */
export function tripBook(config = {}) {
  const list = Object.entries(config).filter(([k]) => k.startsWith(TRIP)).flatMap(([k, v]) => { const x = readTrip(v); return x ? [{ id: k.slice(TRIP.length), ...x }] : []; }).sort((a, b) => b.from.localeCompare(a.from) || a.name.localeCompare(b.name, 'es')), byId = new Map(list.map(x => [x.id, x]));
  const declined = t => { const [no, ...ids] = (config[OF_TRIP + t.id] ?? '').split(' '); return new Set(no === NOT ? ids : []); }, own = [...list].sort((a, b) => Boolean(b.who) - Boolean(a.who));
  const online = t => `internet:${t.id}` in config ? config[`internet:${t.id}`] === '1' : soundsOnline(t);
  const byDate = t => { if (!list.length || t.status !== 'posted' || t.recurringExpenseId || !byCard(t)) return null; const date = boughtOn(t), no = declined(t), x = own.find(o => !no.has(o.id) && covers(o, date, t.accountId)); return x && !online(t) ? x : null; };
  return { list, own, declined, online, of: t => t.type !== 'expense' ? null : byId.get(config[OF_TRIP + t.id]) ?? byDate(t) };
}
/** Lo que cuesta un viaje: lo pagado, lo que falta por pagar y cuánto se pagó en cada mes. Lo que cubrió una reserva también es coste. */
export function tripCost({ counted, calendar }, trip) {
  const { of } = tripBook(counted.config), rows = counted.transactions.filter(t => of(t)?.id === trip.id).sort((a, b) => day(b).localeCompare(day(a))), cost = list => sum(list, t => -t.amount), done = rows.filter(t => t.status === 'posted'), months = new Map();
  for (const t of done) { const p = periodOf(calendar, t.budgetDate); months.set(p, [...(months.get(p) ?? []), t]); }
  return { rows, paid: cost(done), waiting: cost(rows.filter(t => t.status !== 'posted')), total: cost(rows), months: [...months].map(([period, list]) => ({ period, amount: cost(list) })).sort((a, b) => a.period.from.localeCompare(b.period.from)) };
}
const day = t => t.bankDate || t.expectedDate || t.budgetDate;
