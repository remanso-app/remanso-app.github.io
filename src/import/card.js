// Pagos con tarjeta: si un movimiento lo es, según el texto del banco, y qué día se compró. El banco suele cargarlos uno o varios días después.
import { addDays, isDate } from '../domain/dates.js';
import { plain } from './values.js';

const CARD = /kaufumsatz|kartenzahlung|kartentransaktion|kartenumsatz|girocard|debitkarte|kreditkarte|\bvisa\b|\bmaestro\b|mastercard|pago con tarjeta|\bcard (payment|transaction)\b/, CASH = /bargeld|geldautomat|abhebung|\bcajero\b|\batm\b/, OTHER = /lastschrift|\bmandat\b|uberweisung|dauerauftrag|recibo domiciliado|transferencia|\bsepa\b/, NOTE = 'Pago con tarjeta', LATE = 30;
const all = t => [t.merchant, t.description, t.notes].filter(Boolean).join(' ');
export const byCard = t => { const x = plain(all(t)); return CARD.test(x) && !CASH.test(x); };
/** El texto dice que se pagó de otra manera: un recibo, una transferencia o dinero sacado del cajero. */
export const notByCard = t => { const x = plain(all(t)); return CASH.test(x) || (OTHER.test(x) && !CARD.test(x)); };
/** Día de la compra. Si el texto no lo dice, el del banco o el previsto. */
export function boughtOn(t) {
  const date = t.bankDate || t.expectedDate || t.budgetDate; if (!t.bankDate || !byCard(t)) return date;
  const said = all(t), found = [...said.matchAll(/(?<!\d)(\d{4}-\d{2}-\d{2})(?=T|\D|$)/g)].map(m => m[1]), short = /kaufumsatz (\d{2})\.(\d{2})(?!\d)/i.exec(said), year = Number(date.slice(0, 4)); if (short) found.push(...[year, year - 1].map(y => `${y}-${short[2]}-${short[1]}`));
  return found.find(d => isDate(d) && d <= date && d >= addDays(date, -LATE)) ?? date;
}
/** La nota de un movimiento importado, con lo que dice la columna del tipo si fue con tarjeta y el texto no lo cuenta. */
export const withCard = (notes, kind) => !byCard({ notes: kind }) || byCard({ notes }) || (notes ?? '').length > 900 ? notes || null : [notes, NOTE].filter(Boolean).join('. ');
/** Un gasto ya guardado que no dice cómo se pagó, y el archivo dice que con tarjeta. */
export const lacksCard = (t, kind) => t.type === 'expense' && !byCard(t) && !notByCard(t) && withCard(t.notes, kind) !== (t.notes || null);
