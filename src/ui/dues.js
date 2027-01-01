// Donaciones: lo que debe cada persona según su sueldo, sus pagos y qué incluye cada uno. Nada sale como pagado hasta que alguien lo dice.
import { html } from './html.js';
import { icon } from './drawings.js';
import { button, money, movementRow, PERIOD, sums, top } from './common.js';
import { categoryField } from './picker.js';
import { check, field, form, select, text } from './forms.js';
import { formatMoney } from '../domain/money.js';
import { addMonths, formatDate, shortDate } from '../domain/dates.js';
import { periodOf } from '../domain/periods.js';
import { need, ROUND } from '../domain/dues.js';
import { formatRate, parseRate, saveDue, shareOut, startDues, tellPayment, tryDue } from '../usecases/dues.js';
import { newId } from '../data/schema.js';

export const DUES = 'Donaciones'; const REST = 'Ofrendas y otros', SHOWN = 8;
const find = (s, id) => s.dues.list.find(b => b.id === id) ?? null, payment = (s, tx) => s.dues.payments.find(p => p.t.id === tx) ?? null;
export const monthIn = (s, id, from) => find(s, id)?.months.find(m => m.period.from === from) ?? null;
/** Cómo llamar a lo que toca cada mes: como la categoría de sus pagos, si no es la que lo junta todo. */
export const dueWord = (s, b) => s.tree.parent(b.category) ? s.brief(b.category) : 'Parte del sueldo';
const both = list => list.length > 1 ? `${list.slice(0, -1).join(', ')} y ${list.at(-1)}` : list[0] ?? '', count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const ACCRUAL = m => `${m.period.name} ${m.period.label}`, at = (s, date) => periodOf(s.model.calendar, date) ?? { name: formatDate(date), label: '' };
/** «marzo y abril 2027», o con el año en cada uno si no es el mismo. */
const inMonths = list => new Set(list.map(p => p.label)).size > 1 ? both(list.map(PERIOD)) : `${both(list.map(p => p.name.toLowerCase()))} ${list[0].label}`.trim();
/** Lo que se ha dicho de un pago, en una frase. */
const includes = (s, p) => p.parts.length ? `${dueWord(s, find(s, p.who)).toLowerCase()} de ${inMonths(p.parts.map(x => at(s, x.on)))}${p.rest > ROUND ? ` y ${formatMoney(p.rest)} de ofrendas` : ''}` : 'todo ofrendas';

function monthRow(s, b, m) {
  const got = m.paid + m.marked, note = m.done ? m.parts.length ? `Pagado el ${formatDate(m.parts.map(x => x.t.bankDate).sort().at(-1))}` : 'Pagado sin movimiento' : got ? `Falta esto de ${formatMoney(m.due)}` : `${formatRate(b.rate)} de ${formatMoney(m.base)}`;
  return html`<li class="mov"><button type="button" data-do="due-month" data-id="${b.id} ${m.period.from}" aria-haspopup="dialog"><span class="tile" style="--t:${m.done ? 'var(--jade)' : 'var(--coral)'}">${icon(m.done ? 'ok' : 'cuotas')}</span><span class="what"><span>${ACCRUAL(m)}</span><small class="dim">${note}</small></span>${money(m.done ? got : m.missing)}</button></li>`;
}
/** pick: al abrirlo desde un mes, ese mes ya sale marcado. */
function paymentRow(s, p, pick = '') {
  const l = s.look(p.t.categoryId), back = p.amount < 0, part = !back && p.amount !== -p.t.amount, tag = back ? '' : !p.who ? '¿De quién es?' : !p.told && p.aim ? '¿Qué incluye?' : '', said = back ? 'devolución' : p.told ? includes(s, p) : tag ? '' : s.label(p.t.categoryId);
  const body = html`<span class="tile" style="--t:${l.color}">${icon(l.icon)}</span><span class="what"><span>${p.t.description}</span><small class="dim">${shortDate(p.t.bankDate)}${part && `, parte de ${formatMoney(-p.t.amount)}`}${said && `, ${said}`} ${tag && html`<span class="tag wait">${tag}</span>`}</small></span>${money(p.amount)}`;
  return html`<li class="mov">${s.canEdit && !back ? html`<button type="button" data-do="due-payment" data-id="${p.t.id}${pick && ` ${pick}`}" aria-haspopup="dialog">${body}</button>` : html`<div>${body}</div>`}</li>`;
}
const fold = (s, key, title, rows) => html`<details data-fold="${key}" ${s.folds.has(key) ? 'open' : ''}><summary>${title}</summary><ul class="rows">${rows}</ul></details>`;

function person(s, b) {
  const owed = b.months.filter(m => !m.done).reverse(), paid = b.months.filter(m => m.done).reverse(), pays = s.dues.payments.filter(p => p.who === b.id || !p.who), sub = s.tree.parent(b.category), rows = list => list.map(p => paymentRow(s, p));
  return html`<div class="grid after"><section><div class="head"><h2>${sub ? `${dueWord(s, b)} por pagar` : 'Por pagar'}</h2>${s.canEdit && button('Cambiar', 'due', { id: b.id, aria: `Cambiar el registro de ${b.name}` }, 'link')}</div>
    ${owed.length > 0 ? html`<ul class="rows">${owed.map(m => monthRow(s, b, m))}</ul>` : html`<p class="empty">${b.months.length ? 'No falta ningún mes.' : `Todavía no hay ningún sueldo de ${b.name} desde ${PERIOD(at(s, b.from))}.`}</p>`}
    ${paid.length > 0 && fold(s, `paid-${b.id}`, `Meses pagados (${paid.length})`, paid.map(m => monthRow(s, b, m)))}</section>
    <section><h2>Pagos de ${b.name}</h2>${pays.length ? html`<ul class="rows">${rows(pays.slice(0, SHOWN))}</ul>${pays.length > SHOWN && fold(s, `pays-${b.id}`, count(pays.length - SHOWN, 'pago anterior', 'pagos anteriores'), rows(pays.slice(SHOWN)))}` : html`<p class="empty">Aquí saldrán sus pagos de «${s.label(s.tree.root(b.category))}» cuando los importes o los anotes.</p>`}</section></div>`;
}
export function duesView(s) {
  const { list } = s.dues, incomes = s.strayIncomes, now = list.find(b => b.id === s.dueWho) ?? list[0];
  if (!list.length) return html`${top(DUES, 'Lo que pagáis según lo que ganáis')}<div class="sheet">${s.notices}<p class="lead">Para una cuota, un donativo o cualquier pago que sea un porcentaje de vuestros sueldos. La app calcula cuánto toca cada mes y tú dices qué meses incluye cada pago. Cada persona lleva lo suyo.</p>${s.canEdit && button('Empezar', 'due', {}, 'btn main')}</div>`;
  if (list.some(b => !b.ready)) return html`${top(DUES)}<div class="sheet">${s.notices}<section class="eq block"><h2>Elige desde qué mes empezar</h2><p class="lead">Desde ese mes verás lo que debe cada persona. Lo anterior queda cerrado y no se reclama. Los meses marcados antes como pagados dejan de contar: ahora dices tú qué incluye cada pago. Tus movimientos y saldos no cambian.</p>${s.canEdit && button('Elegir el mes', 'due-start', {}, 'btn main')}</section></div>`;
  const tab = b => html`<span class="dim">${b.name} ${b.missing ? 'debe' : 'está al día'}</span>${money(b.missing)}`;
  return html`${top(DUES, '', s.canEdit && button('Añadir otra persona', 'due'))}<div class="sheet">${s.notices}
    <div class="owes" ${list.length > 1 && html`role="group" aria-label="De quién"`}>${list.map(b => list.length > 1 ? html`<button type="button" data-do="due-who" data-id="${b.id}" aria-pressed="${b === now}">${tab(b)}</button>` : html`<div>${tab(b)}</div>`)}</div>
    ${incomes.length > 0 && html`<section class="eq block"><h2>${incomes.length === 1 ? 'Un sueldo sin persona' : `${incomes.length} sueldos sin persona`}</h2><p class="lead">Su categoría no dice de quién ${incomes.length === 1 ? 'es, así que no cuenta' : 'son, así que no cuentan'}. ${s.canEdit && 'Tócalo y elige la que le corresponde.'}</p><ul class="rows">${incomes.slice(0, 6).map(t => movementRow(s, t))}</ul></section>`}
    ${person(s, now)}</div>`;
}
/** Una sola línea para Inicio y Movimientos: lo que debe cada persona. */
export function dueNotes(s) {
  const { list } = s.dues, owe = list.filter(b => b.missing > 0); if (list.some(b => !b.ready)) return [`${DUES}: elige desde qué mes empezar`];
  return owe.length ? [`${DUES}: ${owe.map(b => `${b.name} debe ${formatMoney(b.missing)}`).join(', ')}`] : [];
}

/** Una fila de configuración de este apartado, en palabras, para elegir entre dos cambios a la vez. */
export function dueText(s, { key = '', value }) {
  const name = id => find(s, id)?.name ?? 'otra persona', month = date => PERIOD(at(s, date)), [kind, id = '', from = ''] = key.split(':');
  try {
    if (kind === 'cuota') { const x = JSON.parse(value); return `Registro de ${x.name}: ${formatRate(x.rate)}, desde ${month(x.from)}`; }
    if (kind === 'cuota-incluye') { const x = JSON.parse(value), t = s.model.data.transactions.find(y => y.id === id); return `Pago de ${name(x.who)}${t ? ` del ${formatDate(t.bankDate ?? t.budgetDate)}` : ''}: ${x.parts.length ? inMonths(x.parts.map(p => at(s, p[0]))) : 'todo ofrendas'}`; }
  } catch { return kind === 'cuota' ? 'Registro de una persona' : 'Qué incluye un pago'; }
  return kind === 'cuota-aparte' ? `${name(id)}, ${month(from)}: pagado sin movimiento` : '';
}

const gone = (title = 'Ya no está', why = 'Ese mes ya no tiene sueldos en este registro.') => html`<h2 id="dlg-t">${title}</h2><p>${why}</p><div class="acts">${button('Cerrar', 'close')}</div>`;
const input = (f, d) => ({ id: d.id, name: text(f, 'name'), rate: parseRate(text(f, 'rate')), incomes: f.getAll('income'), category: f.get('categoryId') || '', from: f.get('from') });
/** Las categorías que no se pueden marcar porque ya cuentan para otra persona: identificador → por qué. */
const taken = (s, own) => new Map(s.dues.list.filter(b => b.id !== own).flatMap(b => s.tree.list('income').flatMap(c => b.incomes.some(id => s.tree.within(id, c.id)) ? [[c.id, `cuenta para ${b.name}`]] : b.incomes.some(id => s.tree.within(c.id, id)) ? [[c.id, `incluye el de ${b.name}`]] : [])));
/** Para empezar: el primer mes con sueldo de los últimos doce. */
function startAt({ data, salaries, calendar, today }) { const first = addMonths(today, -11, 1), dates = data.transactions.filter(t => t.status === 'posted' && t.budgetDate >= first && salaries.is(t)).map(t => t.budgetDate).sort(); return periodOf(calendar, dates[0] ?? today)?.from; }
const monthList = ({ calendar, next }, from) => calendar.filter(p => p.from <= next.from || p.from === from).reverse().map(p => [p.from, `${p.name} ${p.label}`]);

/** Lo que saldría con lo que hay ahora en el formulario. */
function result(b) {
  if (!b) return ''; if (!b.months.length) return 'Todavía no hay ningún sueldo guardado en esas categorías desde ese mes.'; const total = k => b.months.reduce((n, m) => n + m[k], 0);
  return `${count(b.months.length, 'mes', 'meses')} con sueldo: ${formatMoney(total('base'))}. Tocan ${formatMoney(total('due'))}${b.missing === total('due') ? '' : ` y faltan ${formatMoney(b.missing)}`}.`;
}
/** Los meses que se pueden marcar en un pago: los que faltan y los que ya incluye, del más antiguo al más reciente, con lo que les falta sin él. */
const choices = (p, b) => b.months.flatMap(m => { const own = p.who === b.id ? p.parts.filter(x => x.month === m).reduce((n, x) => n + x.amount, 0) : 0; return m.missing || own ? [{ m, own, left: need(m) + own }] : []; });

export const DUE_FORMS = {
  due: {
    open(s, { id = null }) {
      const b = find(s, id), like = s.dues.list[0], used = taken(s, id), { salaries, calendar } = s.model, list = s.tree.list('income'), all = [...list.filter(c => salaries.ids.has(c.id)), ...list.filter(c => !salaries.ids.has(c.id))], pays = all.filter(c => salaries.ids.has(c.id) && !used.has(c.id)), leaves = pays.filter(c => !pays.some(x => s.tree.parent(x.id) === c.id)), own = new Set(b ? all.filter(c => b.incomes.some(x => s.tree.within(x, c.id))).map(c => c.id) : like || leaves.length === 1 ? leaves.map(c => c.id) : []);
      const from = b ? periodOf(calendar, b.from)?.from : like ? periodOf(calendar, like.from)?.from : startAt(s.model);
      return form(b ? `Registro de ${b.name}` : like ? 'Añadir otra persona' : DUES, html`<div class="pair">${field('De quién es', 'name', html`maxlength="40" required autocomplete="off" value="${b?.name ?? ''}"`)}${field('Porcentaje', 'rate', html`inputmode="decimal" maxlength="8" required autocomplete="off" placeholder="7,5" value="${b || like ? formatRate((b ?? like).rate) : ''}"`)}</div>
        <fieldset class="boxes"><legend>Qué ingresos suyos cuentan</legend>${all.map(c => check('income', used.has(c.id) ? html`${s.label(c.id)} <small class="dim">${used.get(c.id)}</small>` : s.label(c.id), own.has(c.id), '', html`value="${c.id}" ${used.has(c.id) ? 'disabled' : ''}`))}</fieldset><p class="dim">Cuenta lo que entra en la cuenta. Si no hay una categoría para cada sueldo, créalas antes en Categorías.</p>
        ${categoryField(s, (b ?? like)?.category, { label: 'Categoría de los pagos' })}
        ${select('Desde qué mes', 'from', monthList(s.model, from), from)}<p class="dim">Lo anterior a ese mes queda cerrado.</p><p class="effect" role="status" id="due-hint"></p>`, 'Guardar', b && button('Quitar', 'due-remove', { id }, 'btn neg'));
    },
    pick: () => ({ kind: 'expense', title: 'Categoría de los pagos', none: '' }),
    draft: (s, { id = null }) => ({ id: id ?? newId() }),
    hints: (s, f, d) => ({ 'due-hint': result(tryDue(s.model, input(f, d))) }),
    save(s, f, d) { const x = input(f, d); return { changes: saveDue(s.model, x), message: `Registro de ${x.name} guardado` }; }
  },
  /** La primera vez: desde qué mes se lleva el de cada persona. */
  'due-start': {
    open(s) {
      const list = s.dues.list.filter(b => !b.ready); if (!list.length) return gone('Ya está elegido', 'Puedes cambiarlo en «Cambiar», dentro de Donaciones.');
      return form('Desde qué mes empezar', html`<p>Es el primer mes de sueldo que quieres controlar. Todo lo anterior queda cerrado.</p>${list.map(b => html`${select(b.name, `from-${b.id}`, [['', 'Elige el mes'], ...monthList(s.model)], '')}<p class="effect" role="status" id="start-${b.id}"></p>`)}`, 'Empezar');
    },
    draft: () => ({}),
    hints: (s, f) => Object.fromEntries(s.dues.list.filter(b => !b.ready).map(b => [`start-${b.id}`, f.get(`from-${b.id}`) ? result(tryDue(s.model, { ...b, from: f.get(`from-${b.id}`) })) : ''])),
    save: (s, f) => ({ changes: startDues(s.model, new Map(s.dues.list.map(b => [b.id, f.get(`from-${b.id}`)]))), message: 'Listo. Toca cada pago y di qué incluye' })
  },
  'due-month': {
    open(s, { id, from }) {
      const b = find(s, id), m = monthIn(s, id, from); if (!m) return gone(); const key = `${id} ${from}`, mine = s.dues.payments.filter(p => p.parts.some(x => x.month === m)), free = m.missing ? s.dues.payments.filter(p => !p.told && p.amount > 0 && (p.who === id || !p.who)).slice(0, 5) : [];
      return html`<h2 id="dlg-t">${ACCRUAL(m)}, ${b.name}</h2>${sums([['Sueldos del mes', m.base], [`Le toca el ${formatRate(b.rate)}`, m.due], ...(m.paid ? [['Pagado', -m.paid]] : []), ...(m.marked ? [['Pagado sin movimiento', -m.marked]] : []), ['Falta', m.missing, 1]])}
        ${mine.length > 0 && html`<h3>${mine.length === 1 ? 'Pagado con' : 'Pagado con estos'}</h3><ul class="rows">${mine.map(p => paymentRow(s, p))}</ul>`}
        ${s.canEdit && free.length > 0 && html`<h3>¿Lo pagaste con alguno de estos?</h3><ul class="rows">${free.map(p => paymentRow(s, p, key))}</ul>`}
        ${s.canEdit && m.missing > 0 && html`<div class="acts below">${button('Anotar un pago nuevo', 'due-pay', { id: key }, free.length ? 'btn' : 'btn main')}${button('Marcar como pagado', 'due-paid', { id: key })}</div><p class="dim">Márcalo solo si el pago no está ni va a estar en la app. Si llega con el extracto, espera y dilo en el pago.</p>`}${s.canEdit && m.marked > 0 && html`<p>${button('Quitar «pagado sin movimiento»', 'due-unpaid', { id: key }, 'link')}</p>`}
        <h3>Sueldos</h3><ul class="rows">${m.incomes.map(t => movementRow(s, t))}</ul><div class="acts shut">${button('Cerrar', 'close')}</div>`;
    },
    draft: () => ({})
  },
  /** Qué incluye un pago: de quién es y qué meses. El resto son ofrendas. */
  'due-payment': {
    open(s, { tx, who: asked = '', from = '' }) {
      const p = payment(s, tx), { list } = s.dues; if (!p) return gone('Ya no está', 'Ese pago ya no está entre los de Donaciones.'); const who = asked || p.who, one = list.length === 1;
      const block = b => { const all = choices(p, b); return html`<div data-for="${b.id}"><h3>${s.tree.parent(b.category) ? `${dueWord(s, b)} de ${b.name}` : `Meses de ${b.name}`}</h3>${all.length ? html`<ul class="rows">${all.map(({ m, own, left }) => html`<li class="imp"><label class="check"><input type="checkbox" name="month-${b.id}" value="${m.period.from}" ${own || (b.id === asked && m.period.from === from) ? 'checked' : ''}><span class="what">${ACCRUAL(m)}</span></label>${money(left)}</li>`)}</ul>` : html`<p class="empty">No le falta ningún mes.</p>`}</div>`; };
      return form('¿Qué incluye este pago?', html`<div class="owes one"><div><span class="dim">${p.t.description}, ${formatDate(p.t.bankDate)}</span>${money(p.amount)}${p.amount !== -p.t.amount && html`<small class="dim">Parte de un pago de ${formatMoney(-p.t.amount)}</small>`}</div></div>
        ${one ? html`<input type="hidden" name="way" value="${list[0].id}">` : html`<fieldset class="boxes"><legend>De quién es</legend><div class="seg ${list.length === 2 ? 'two' : ''}">${list.map(b => html`<label><input type="radio" name="way" value="${b.id}" ${b.id === who ? 'checked' : ''}>${b.name}</label>`)}</div></fieldset>`}
        ${list.map(block)}<div data-for="${list.map(b => b.id).join(' ')}"><h3>Queda así</h3><dl class="sums" role="status"><div><dt id="inc-name"></dt><dd id="inc-due"></dd></div><div><dt>${REST}</dt><dd id="inc-rest"></dd></div><div class="end"><dt>Total del pago</dt><dd>${formatMoney(p.amount)}</dd></div></dl><p class="effect" role="status" id="inc-left"></p></div>`, 'Guardar', html`${p.told && button('Quitar lo que dije', 'due-untell', { id: tx })}${button('Abrir el movimiento', 'movement', { id: tx }, 'link')}`);
    },
    draft: (s, { tx }) => ({ tx }),
    hints(s, f, { tx }) {
      const who = f.get('way'), p = payment(s, tx), b = find(s, who); if (!p || !b) return {}; const x = shareOut(s.dues, tx, who, f.getAll(`month-${who}`)), had = new Map(choices(p, b).map(c => [c.m.period.from, c.left])), cut = x.parts.filter(([on, n]) => (had.get(on) ?? n) - n > ROUND);
      return { 'inc-name': `${dueWord(s, b)}, ${count(x.parts.length, 'mes', 'meses')}`, 'inc-due': formatMoney(x.due), 'inc-rest': formatMoney(x.rest), 'inc-left': x.short.length ? `El pago no llega para ${inMonths(x.short.map(m => m.period))}. Quita algún mes.` : cut.map(([on, n]) => `El pago no cubre ${PERIOD(at(s, on))} entero: seguirán faltando ${formatMoney(had.get(on) - n)}.`).join(' ') };
    },
    save(s, f, { tx }) { const who = f.get('way'); return { changes: tellPayment(s.model, tx, who, who ? f.getAll(`month-${who}`) : []), message: 'Pago guardado' }; }
  }
};
