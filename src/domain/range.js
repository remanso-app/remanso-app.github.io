// Elegir un primer y un último día en un solo calendario.
import { addDays, addMonths } from './dates.js';

/** Lo elegido después de tocar un día. El primero empieza y el segundo termina; con los dos puestos, se empieza de nuevo. */
export const pickDay = ({ from = '', to = '' }, day) => from && !to && day >= from ? { from, to: day } : { from: day, to: '' };
/** Casillas de un mes, de lunes a domingo: null antes del día 1 y { date, part } en los demás. part: first, last, both (un solo día), mid o nada. */
export function cells(month, { from = '', to = '' }) {
  const first = `${month.slice(0, 7)}-01`, next = addMonths(first, 1), blank = (new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7, out = Array(blank).fill(null);
  for (let d = first; d < next; d = addDays(d, 1)) out.push({ date: d, part: d === from ? d === to ? 'both' : 'first' : d === to ? 'last' : from && to && from < d && d < to ? 'mid' : '' });
  return out;
}
