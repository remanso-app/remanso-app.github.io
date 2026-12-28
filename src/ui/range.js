// Campo de fechas con su calendario, para elegir de qué día a qué día. Lleva dos campos ocultos, tripFrom y tripTo, que son los que se guardan.
import { $, html, render } from './html.js';
import { icon } from './drawings.js';
import { cells, pickDay } from '../domain/range.js';
import { addDays, addMonths, formatDate, MONTHS } from '../domain/dates.js';

const SAID = { first: ', primer día', last: ', último día', both: ', primer y último día', mid: ', dentro del viaje' }, title = m => `${MONTHS[m.slice(5, 7) - 1]} ${m.slice(0, 4)}`;
function told({ from, to }) { if (!from) return 'Toca el primer día.'; if (!to) return `Desde el ${formatDate(from)}. Ahora toca el último día.`; let n = 1; for (let d = from; d < to; d = addDays(d, 1)) n++; return `Del ${formatDate(from)} al ${formatDate(to)}, ${n === 1 ? '1 día' : `${n} días`}.`; }
const inside = (month, x, today) => html`<div class="calbar"><button type="button" data-do="range-month" data-id="-1" aria-label="Mes anterior">${icon('left')}</button><b aria-live="polite">${title(month)}</b><button type="button" data-do="range-month" data-id="1" aria-label="Mes siguiente">${icon('right')}</button></div>
  <div class="cal"><span aria-hidden="true">L</span><span aria-hidden="true">M</span><span aria-hidden="true">X</span><span aria-hidden="true">J</span><span aria-hidden="true">V</span><span aria-hidden="true">S</span><span aria-hidden="true">D</span>${cells(month, x).map(c => c ? html`<button type="button" class="${c.part} ${c.date === today ? 'now' : ''}" data-do="range-day" data-id="${c.date}" aria-pressed="${Boolean(c.part)}" aria-label="${Number(c.date.slice(8))} de ${title(c.date).toLowerCase()}${SAID[c.part] ?? ''}">${Number(c.date.slice(8))}</button>` : html`<i></i>`)}</div><p class="dim" role="status">${told(x)}</p>`;
const said = ({ from, to }) => !from ? 'Elegir fechas' : !to ? `${formatDate(from)} – último día` : from === to ? formatDate(from) : `${formatDate(from)} – ${formatDate(to)}`;
/** Un campo con las fechas; al tocarlo se abre el calendario. x: { from, to } o nada. */
export const range = (label, x, today) => { const at = { from: x?.from ?? '', to: x?.to ?? '' }, month = `${(at.from || today).slice(0, 7)}-01`; return html`<div class="range" data-month="${month}" data-today="${today}"><span id="range-l">${label}</span><button type="button" class="when" data-do="range-open" aria-expanded="false" aria-controls="range-days" aria-describedby="range-l"><span>${said(at)}</span>${icon('planificacion')}</button><input type="hidden" name="tripFrom" value="${at.from}"><input type="hidden" name="tripTo" value="${at.to}"><div id="range-days" hidden>${inside(month, at, today)}</div></div>`; };

const chosen = box => { const [from, to] = ['tripFrom', 'tripTo'].map(n => $(`[name=${n}]`, box).value); return { from, to }; };
function repaint(box, focus) { render($('#range-days', box), inside(box.dataset.month, chosen(box), box.dataset.today)); $(focus, box)?.focus({ preventScroll: true }); }
function show(box, open) { $('#range-days', box).hidden = !open; $('.when', box).setAttribute('aria-expanded', String(open)); }
/** Abre o cierra el calendario. Se abre siempre por el mes del primer día. */
export function openRange(b) {
  const box = b.closest('.range'), days = $('#range-days', box), open = days.hidden, { from } = chosen(box); if (open) { box.dataset.month = `${(from || box.dataset.today).slice(0, 7)}-01`; repaint(box, '.when'); } show(box, open); if (open) days.scrollIntoView({ block: 'nearest' });
}
/** Con el último día puesto ya no hace falta el calendario: se cierra y las fechas quedan en el campo. */
export function tapDay(b) {
  const box = b.closest('.range'), day = b.dataset.id, x = pickDay(chosen(box), day); $('[name=tripFrom]', box).value = x.from; $('[name=tripTo]', box).value = x.to; render($('.when>span', box), said(x)); repaint(box, `[data-id="${day}"]`); if (x.to) { show(box, false); $('.when', box).focus({ preventScroll: true }); }
}
export function turnMonth(b) { const box = b.closest('.range'); box.dataset.month = addMonths(box.dataset.month, Number(b.dataset.id)); repaint(box, `[data-do=range-month][data-id="${b.dataset.id}"]`); }
