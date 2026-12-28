// Calendario para elegir de qué día a qué día. Lleva dos campos ocultos, tripFrom y tripTo, que son los que se guardan.
import { $, html, render } from './html.js';
import { icon } from './drawings.js';
import { cells, pickDay } from '../domain/range.js';
import { addDays, addMonths, formatDate, MONTHS } from '../domain/dates.js';

const SAID = { first: ', primer día', last: ', último día', both: ', primer y último día', mid: ', dentro del viaje' }, title = m => `${MONTHS[m.slice(5, 7) - 1]} ${m.slice(0, 4)}`;
function told({ from, to }) { if (!from) return 'Toca el primer día.'; if (!to) return `Desde el ${formatDate(from)}. Ahora toca el último día.`; let n = 1; for (let d = from; d < to; d = addDays(d, 1)) n++; return `Del ${formatDate(from)} al ${formatDate(to)}, ${n === 1 ? '1 día' : `${n} días`}.`; }
const inside = (month, x, today) => html`<div class="calbar"><button type="button" data-do="range-month" data-id="-1" aria-label="Mes anterior">${icon('left')}</button><b aria-live="polite">${title(month)}</b><button type="button" data-do="range-month" data-id="1" aria-label="Mes siguiente">${icon('right')}</button></div>
  <div class="cal"><span aria-hidden="true">L</span><span aria-hidden="true">M</span><span aria-hidden="true">X</span><span aria-hidden="true">J</span><span aria-hidden="true">V</span><span aria-hidden="true">S</span><span aria-hidden="true">D</span>${cells(month, x).map(c => c ? html`<button type="button" class="${c.part} ${c.date === today ? 'now' : ''}" data-do="range-day" data-id="${c.date}" aria-pressed="${Boolean(c.part)}" aria-label="${Number(c.date.slice(8))} de ${title(c.date).toLowerCase()}${SAID[c.part] ?? ''}">${Number(c.date.slice(8))}</button>` : html`<i></i>`)}</div><p class="dim" role="status">${told(x)}</p>`;
/** x: { from, to } o nada. */
export const range = (label, x, today) => { const at = { from: x?.from ?? '', to: x?.to ?? '' }, month = `${(at.from || today).slice(0, 7)}-01`; return html`<fieldset class="range" data-month="${month}" data-today="${today}"><legend>${label}</legend><div>${inside(month, at, today)}</div><input type="hidden" name="tripFrom" value="${at.from}"><input type="hidden" name="tripTo" value="${at.to}"></fieldset>`; };

function repaint(box, focus) { const [from, to] = ['tripFrom', 'tripTo'].map(n => $(`[name=${n}]`, box).value); render($('div', box), inside(box.dataset.month, { from, to }, box.dataset.today)); $(focus, box)?.focus({ preventScroll: true }); }
export function tapDay(b) {
  const box = b.closest('.range'), day = b.dataset.id, x = pickDay({ from: $('[name=tripFrom]', box).value, to: $('[name=tripTo]', box).value }, day); $('[name=tripFrom]', box).value = x.from; $('[name=tripTo]', box).value = x.to; repaint(box, `[data-id="${day}"]`);
}
export function turnMonth(b) { const box = b.closest('.range'); box.dataset.month = addMonths(box.dataset.month, Number(b.dataset.id)); repaint(box, `[data-do=range-month][data-id="${b.dataset.id}"]`); }
