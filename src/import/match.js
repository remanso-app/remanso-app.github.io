// Compara un extracto con lo que ya está anotado. No guarda nada: propone qué hacer con cada fila y la persona decide.
import { isOff } from '../domain/aside.js';
import { otherTail } from '../domain/iban.js';
import { addDays, formatDate } from '../domain/dates.js';
import { occurrences } from '../domain/recurrence.js';
import { periodOf } from '../domain/periods.js';
import { alike, buildBook, guess, payeeKey, realPayee } from './classify.js';
import { lacksCard } from './card.js';
import { namesAccount, ownBook, saysReturned } from './own.js';
import { plain } from './values.js';
import { sellsAll } from './shops.js';

export const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
const when = t => t.bankDate || t.expectedDate || t.budgetDate;
const TRANSFER = /ubertrag|umbuchung|traspaso|transfer|eigen|own account|top ?up|aufladung|einzahlung|auszahlung|sparen/;
export const soundsLikeTransfer = text => TRANSFER.test(plain(text));
/** Lo que la persona escribió en el archivo, su nota y sus etiquetas, y no está en la del movimiento. */
export const missingAdds = (notes, adds) => (adds ?? []).filter(x => !(notes ?? '').includes(x) && (notes ?? '').length + x.length < 800);
/** ¿Se guarda algo de esta fila? Lo que se podría dividir recibe lo que falta en su nota aunque no se divida. */
export const takes = r => r.on || (r.state === 'divide' && r.due);
/** El banco suele contabilizar unos días después de lo anotado; a veces se anota con retraso. */
const LATE = 10, EARLY = 3, PLAN = 10, NEAR = 5, FAR = 20, SAME = 3;
/** Dinero entre cuentas propias: días entre una parte y la otra, e importe desde el que se propone solo por coincidir. */
export const BETWEEN = 5, MINIMUM = 1000;
/** Días que puede tardar en volver un envío que no llegó. */
const BACK = 20;

/**
 * choices: por fila, lo que ha cambiado la persona: { on, what, apart }. apart separa la fila de lo que se le había emparejado.
 * what: '' | 'c:<categoría>' | 'r:<categoría>' (devolución) | 't:<cuenta>' (dinero entre cuentas propias).
 * Un archivo con varias cuentas añade a cada fila lo que dice de ella: pair (su categoría), hint (la de la familia que le corresponde), own (es dinero entre cuentas propias) y to (en cuál está la otra mitad). Una captura añade near: la cuenta propia que se llama así, o null.
 * Si la cuenta está desactivada (aside), se guarda su historial sin más: no se le buscan pagos previstos ni le afectan los meses cerrados, y en las demás cuentas no se añade nada.
 * unsure: por qué no se sabe si es dinero entre cuentas propias. Coinciden el importe, la fecha o un nombre, y nada más: sale sin marcar, y no se une ni se añade nada en otra cuenta hasta que la persona lo marca. people: nombres de la familia, que no dicen a qué cuenta fue.
 * returned: es un envío que volvió. Se anota como dinero que vuelve de la misma cuenta a la que se envió, y allí se anula.
 * Cada fila sale con state: 'skip' | 'known' | 'fill' (ya está, pero le falta la categoría que trae el archivo) | 'note' (ya está, y solo se le añade a la nota lo que le falta: el concepto, que se pagó con tarjeta o el número de la otra cuenta) | 'divide' (ya está, y el archivo lo trae repartido entre varias categorías) | 'join' | 'expected' | 'pair' | 'new'.
 */
export function planImport(model, { statement, accountId, investmentId = null, choices = new Map(), tails = new Map(), people = [] }) {
  const { data, today } = model, account = data.accounts.find(a => a.id === accountId), aside = isOff(account), book = buildBook(data), used = new Set(), found = new Map(), rows = statement.rows, periods = [...model.periods, model.next];
  const closed = date => Boolean(periodOf(periods, date)?.closed), said = r => [realPayee(r), r.payee, r.text].join(' ');
  const early = r => r.date < account.openingDate, skip = r => r.skip ?? (early(r) ? `Es anterior al ${formatDate(account.openingDate)}, cuando empieza la cuenta. Ya está en su saldo inicial` : r.date > today ? 'Tiene fecha futura' : null);
  const free = rows.filter(r => !skip(r) && !choices.get(r.n)?.apart), take = (r, state, target, sure, unsure = null) => { found.set(r.n, { state, target, sure, unsure }); used.add(target.id); }, open = r => !found.has(r.n);
  const mine = data.transactions.filter(t => t.accountId === accountId), index = list => { const m = new Map(); for (const t of list) m.set(t.amount, [...(m.get(t.amount) || []), t]); return m; }, posted = index(mine.filter(t => t.status === 'posted')), waiting = mine.filter(t => t.status !== 'posted');
  // Lo que vino de otro archivo ya está; lo anotado a mano se une a su fila. En un mes cerrado no se toca nada.
  const already = t => t.importBatchId || closed(t.budgetDate) ? 'known' : 'join';

  const planned = aside ? [] : occurrences(data, '0000-01-01', addDays(statement.to ?? today, FAR)).filter(o => o.accountId === accountId), pending = [...waiting, ...planned].filter(t => !closed(t.budgetDate));

  // 0. Lo que la persona ha dicho que es.
  for (const r of free) { const what = choices.get(r.n)?.what, t = what?.startsWith('e:') && pending.find(x => x.id === what.slice(2) && !used.has(x.id)); if (t) take(r, t.virtual ? 'expected' : 'join', t); }
  // 1. Misma fecha e importe. Se emparejan de uno en uno: dos cafés iguales el mismo día son dos.
  for (const r of free.filter(open)) { const same = (posted.get(r.amount) || []).filter(t => !used.has(t.id) && t.bankDate === r.date), named = same.find(x => alike(said(r), x.merchant || x.description)), t = named ?? same[0]; if (t) take(r, already(t), t, Boolean(named) || (posted.get(r.amount) || []).filter(x => x.bankDate === r.date).length === 1); }
  // 2. Fechas cercanas, pendientes y previstos. Gana la pareja más próxima.
  const pairs = [], guesses = new Map(), guessed = r => { if (!guesses.has(r)) guesses.set(r, guess(r, book)); return guesses.get(r); }, category = r => guessed(r).id;
  for (const r of free.filter(open)) {
    for (const t of posted.get(r.amount) || []) { if (used.has(t.id)) continue; const d = days(t.bankDate, r.date), near = t.importBatchId ? Math.abs(d) <= SAME && t.bankDate >= statement.from && t.bankDate <= statement.to : d >= -EARLY && d <= LATE; if (near) pairs.push([Math.abs(d) + (alike(said(r), t.merchant || t.description) ? 0 : 3), r, already(t), t]); }
    for (const t of pending) {
      const d = Math.abs(days(when(t), r.date)); if (used.has(t.id) || d > PLAN || Math.sign(t.amount) !== Math.sign(r.amount)) continue;
      // Un recibo que cambia de importe se reconoce por quien lo cobra o, si llega casi en su día, por su categoría.
      const known = book.byRule.get(t.incomeRuleId || t.recurringExpenseId)?.has(payeeKey(realPayee(r))), similar = known || alike(said(r), t.merchant || t.description) || (d <= NEAR && t.categoryId && book.tree.root(t.categoryId) === book.tree.root(category(r))), ratio = r.amount / t.amount;
      if (ratio === 1) pairs.push([d + (similar ? 0 : 3), r, t.virtual ? 'expected' : 'join', t]); else if (similar && t.type !== 'transfer' && ratio > (known ? 0.5 : 0.75) && ratio < (known ? 2 : 1.34)) pairs.push([20 + d, r, t.virtual ? 'expected' : 'join', t]);
    }
  }
  const quiet = new Set(data.accounts.filter(isOff).map(a => a.id));
  // Con ese nombre, en esta cuenta, siempre ha sido dinero hacia la misma cuenta. Una regla de la familia manda más.
  const own = aside ? null : ownBook(data), ruled = r => book.rules.some(x => plain(said(r)).includes(x.find)), usual = r => { const id = own && (!r.own || 'near' in r) && !r.invest && !ruled(r) && (own.place(accountId, r.amount, realPayee(r)) ?? r.near); return id && !isOff(data.accounts.find(a => a.id === id)) ? id : null; };
  // Si el saldo de esa cuenta ya se comprobó con el banco después, añadirle la otra parte lo descuadraría: se decide a mano.
  const checked = (id, date) => data.balanceChecks?.some(c => c.accountId === id && c.date >= date), adds = r => { const id = usual(r); return id && !checked(id, r.date) ? id : null; };
  const names = new Map(data.accounts.map(a => [a.id, a.name])), invests = new Set(data.accounts.filter(a => a.type === 'investment').map(a => a.id)), calls = (text, id) => namesAccount(text, names.get(id), people), told = r => { const id = tails.get(r.iban); return id && id !== accountId ? id : null; };
  // A qué otra cuenta fue una fila, y si solo lo dice un nombre o la categoría del archivo.
  const place = r => {
    const id = told(r) ?? r.to; if (id) return { id, unsure: id !== tails.get(r.iban) && invests.has(id) ? 'El archivo lo pone como inversión, pero no es una compra ni una venta de valores' : null };
    const by = adds(r); return by && { id: by, unsure: by === r.near || calls(said(r), by) ? null : `Solo lo dice el nombre: otras veces fue dinero ${r.amount < 0 ? 'hacia' : 'desde'} esa cuenta` };
  };
  // Un envío que vuelve: el mismo importe salió antes de esta cuenta hacia otra propia, con el mismo nombre o diciendo el banco que lo devuelve.
  const legs = new Map(); for (const t of data.transactions) if (t.transferId && t.accountId !== accountId) legs.set(t.transferId, t.accountId);
  const backs = new Map(), gone = new Set(); if (!aside) for (const r of free.filter(open)) {
    if (r.amount < 0 || r.invest || told(r)) continue; const says = saysReturned([said(r), r.kind].join(' ')), fits = (date, name) => date <= r.date && days(date, r.date) <= BACK && (says || payeeKey(realPayee(r)) === payeeKey(name));
    const sent = [...(posted.get(-r.amount) || []).filter(t => legs.has(t.transferId) && fits(t.bankDate, t.merchant || t.description)).map(t => ({ key: t.id, date: t.bankDate, id: legs.get(t.transferId) })), ...free.filter(x => open(x) && x.amount === -r.amount && !x.invest && fits(x.date, realPayee(x))).map(x => ({ key: x, date: x.date, ...place(x) }))].filter(x => x.id && !invests.has(x.id) && !gone.has(x.key) && names.has(x.id) && !quiet.has(x.id)).sort((a, b) => b.date.localeCompare(a.date))[0];
    if (sent) { gone.add(sent.key); backs.set(r.n, { id: sent.id, unsure: says && !sent.unsure ? null : 'Salió antes el mismo importe hacia esa cuenta. Puede ser un envío devuelto' }); }
  }
  // 3. Lo mismo con signo contrario en otra cuenta propia: es una transferencia, no un ingreso y un gasto.
  const paidByReserve = new Set(data.reserveMovements.filter(m => m.kind === 'use').map(m => m.transactionId)), others = index(data.transactions.filter(t => t.accountId !== accountId && t.status === 'posted' && !t.transferId && (['income', 'expense'].includes(t.type) || (t.type === 'adjustment' && t.importBatchId)) && !closed(t.budgetDate) && !paidByReserve.has(t.id)));
  for (const r of free.filter(open)) if (!r.invest) {
    const fits = []; for (const t of others.get(-r.amount) || []) {
      const d = Math.abs(days(t.bankDate, r.date)), here = tails.get(otherTail(t.notes)) === accountId, sure = here || (told(r) ?? r.to) === t.accountId, mine = soundsLikeTransfer(said(r)), its = t.type === 'adjustment' || soundsLikeTransfer(t.description);
      // El IBAN dice que fue a otra cuenta, o es un envío que ha vuelto.
      if (d > BETWEEN || (!sure && (told(r) || backs.has(r.n)))) continue; const loose = aside || quiet.has(t.accountId), named = usual(r) === t.accountId;
      // En el historial de una cuenta que no se revisa fila a fila, coincidir en importe no basta.
      if (!sure && !named && !(Math.abs(r.amount) >= MINIMUM && (r.own || mine || its || !loose))) continue;
      const clear = sure || loose || calls(said(r), t.accountId) || calls(t.description, accountId) || ((r.own || mine) && (its || !t.categoryId)) || (its && !category(r)); fits.push({ t, sure, clear, score: 30 + d - (sure ? 20 : clear ? 10 : 0) - (mine || its ? 5 : 0) });
    }
    const several = new Set(fits.filter(f => f.clear).map(f => f.t.accountId)).size > 1;
    for (const f of fits) pairs.push([f.score, r, 'pair', f.t, f.sure || (f.clear && !several) ? null : f.clear ? 'Encaja con más de una cuenta' : 'Solo coinciden el importe y la fecha']);
  }
  for (const [, r, state, t, unsure] of pairs.sort((a, b) => a[0] - b[0])) if (open(r) && !used.has(t.id)) take(r, state, t, alike(said(r), t.merchant || t.description), unsure);

  const split = r => r.amount < 0 && r.split && [r.split, ...r.split.parts].every(p => book.kinds.get(p.categoryId) === 'expense');
  // Una devolución no puede ser más de lo que se ha pagado a ese nombre. Si lo es, la categoría de gasto que se propone no vale: es un ingreso.
  let spent = null; const paid = r => {
    if (!spent) { spent = new Map(); const add = (name, date, amount) => { const key = payeeKey(name); spent.set(key, [...(spent.get(key) ?? []), [date, -amount]]); }; for (const t of data.transactions) if (t.type === 'expense' && t.amount < 0 && t.status === 'posted') add(t.merchant || t.description, t.bankDate, t.amount); for (const x of rows) if (x.amount < 0 && !x.skip && !found.has(x.n)) add(realPayee(x), x.date, x.amount); }
    return (spent.get(payeeKey(realPayee(r))) ?? []).reduce((n, [date, amount]) => n + (date <= r.date ? amount : 0), 0);
  };
  const proposal = r => { const id = category(r); return aside || r.amount < 0 || !id || book.kinds.get(id) !== 'expense' || ruled(r) || book.kinds.get(book.keys.get(`+${payeeKey(realPayee(r))}`)) === 'expense' || paid(r) >= r.amount ? id : guess(r, book, 'income').id; };
  const out = rows.map(row => {
    const reason = skip(row), hit = found.get(row.n), choice = choices.get(row.n) ?? {}, base = { row, n: row.n, aside, state: hit?.state ?? 'new', target: hit?.target ?? null, each: row.amount < 0 && sellsAll(realPayee(row)), on: false, what: '', reason: null, problem: null, key: `${row.amount < 0 ? '-' : '+'}${payeeKey(realPayee(row))}` }; if (base.each) base.key += ` ${row.n}`;
    if (reason) return { ...base, state: 'skip', reason, early: !row.skip && early(row) };
    if (base.state === 'known') {
      const { type, categoryId, budgetDate, notes } = hit.target; if (!hit.sure || closed(budgetDate)) return base;
      const id = row.pair !== undefined && !row.own && !row.to && !categoryId && ['income', 'expense'].includes(type) && guess(row, book, type).id, what = choice.what ?? `c:${id}`, number = Boolean(row.iban) && tails.get(row.iban) !== accountId && !otherTail(notes), text = !notes && Boolean(row.text), tags = missingAdds(text ? row.text.slice(0, 300) : notes, row.adds).length > 0, due = number || text || tags, card = lacksCard(text ? { ...hit.target, notes: row.text.slice(0, 300) } : hit.target, row.kind);
      const lacks = { number, card, text, tags, due: due || card }; if (type === 'expense' && split(row) && !data.sharesOf.partsOf(hit.target).length) return { ...base, ...lacks, state: 'divide', split: row.split, on: choice.on ?? (!categoryId || [row.split.categoryId, ...row.split.parts.map(p => p.categoryId)].includes(categoryId)) };
      return id ? { ...base, ...lacks, state: 'fill', what, on: choice.on ?? what !== '' } : lacks.due ? { ...base, ...lacks, state: 'note', on: true } : base;
    }
    const has = hit?.target.categoryId, proposed = has ?? (!row.own && ['income', 'expense', undefined].includes(hit?.target.type) ? proposal(row) : null), to = hit || row.invest ? null : backs.get(row.n) ?? place(row), own = !hit && (row.invest ? investmentId : to?.id);
    base.what = (choice.what?.startsWith('e:') ? null : choice.what) ?? (own ? `t:${own}` : proposed ? `${row.amount > 0 && book.kinds.get(proposed) === 'expense' ? 'r' : 'c'}:${proposed}` : '');
    // Lo que ha elegido la persona ya no se pregunta.
    base.unsure = aside ? null : hit?.unsure || (choice.what === undefined && to?.unsure) || null; base.returned = Boolean(!hit && backs.has(row.n) && base.what === `t:${to.id}`);
    if (split(row) && !has && !own && ['new', 'join'].includes(base.state)) { if (choice.what === undefined) base.what = `c:${row.split.categoryId}`; if (base.what[0] === 'c') base.split = row.split; }
    // Se sabe la categoría pero no la subcategoría: se señala para que la elija la persona.
    base.vague = !aside && base.state === 'new' && choice.what === undefined && !own && !base.split && base.what !== '' && guessed(row).whole;
    base.settled = Boolean(has) || base.state === 'pair' || hit?.target.type === 'transfer';
    if (base.state === 'new') {
      const to = base.what.startsWith('t:') && data.accounts.find(a => a.id === base.what.slice(2)); if (aside && (row.own || row.invest) && !base.what) base.alone = true; else if (row.invest && !base.what) base.problem = 'Elige a qué cuenta de inversión va';
      if (!aside && row.own && !base.what && choice.what === undefined) base.problem = `${'near' in row ? 'Parece' : 'Según el archivo, es'} dinero entre vuestras cuentas. Elige la otra cuenta o, si no lo es, una categoría`;
      // La otra cuenta empieza después, y su saldo inicial ya cuenta con este dinero, o está desactivada, o lo está esta. Se anota solo aquí, sin ser ingreso ni gasto.
      if (to && (to.openingDate > row.date || isOff(to) || aside)) base.before = to;
      if (!aside && closed(row.date)) { const p = periodOf(periods, row.date); base.moved = periods.find(x => !x.closed && x.from > row.date); base.reason = `${p.name} está cerrado. Si lo marcas, contará para ${base.moved.name.toLowerCase()}`; }
    }
    base.on = !base.problem && (choice.on ?? !(base.moved || row.doubt || base.unsure)); return base;
  });
  const inside = t => statement.from && t.bankDate >= statement.from && t.bankDate <= statement.to;
  /** Pendientes y previstos que podrían ser una fila, por si la persona reconoce uno que la app no ha visto. */
  const candidates = r => pending.filter(t => !used.has(t.id) && t.type !== 'transfer' && Math.sign(t.amount) === Math.sign(r.amount) && Math.abs(days(when(t), r.date)) <= FAR).sort((a, b) => Math.abs(days(when(a), r.date)) - Math.abs(days(when(b), r.date))).slice(0, 6);
  return { account, investmentId, rows: out, statement, candidates, missing: mine.filter(t => t.status === 'posted' && inside(t) && !used.has(t.id)).sort((a, b) => a.bankDate.localeCompare(b.bankDate)) };
}
