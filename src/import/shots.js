// Capturas de pantalla de la lista de movimientos de una app que reúne cuentas. Aquí llegan ya las palabras y su sitio en la pantalla; leer la imagen es cosa de src/ui/shots.js.
// La lista va de más nueva a más antigua. Arriba quedan fijos un día y el saldo al terminar ese día; cada día empieza con una barra, «17.12. Do», menos el que está arriba.
import { formatDate } from '../domain/dates.js';
import { formatMoney } from '../domain/money.js';
import { isOwnPair, pairName, pairOf } from './translate.js';
import { finish } from './statement.js';
import { isoDate, plain, tidy } from './values.js';

/** Medidas, como parte del ancho de la pantalla: dónde acaban los logotipos y dónde empieza una barra de día. */
const LOGO = 0.17, BAR = 0.12, LINE = 0.014, REACH = 0.09;
const MONEY = /(?<![\d.,])([-\u2212\u2013]?) ?(\d{1,3}(?:\.\d{3})+|\d{1,6}),(\d{2})(?!\d)/, DAY = /^(\d{2})\.(\d{2})\.(\d{4})?(?: ?(Mo|Di|Mi|Do|Fr|Sa|So)\b)?/, WEEK = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
const addDay = (iso, n) => new Date(Date.parse(iso) + n * 864e5).toISOString().slice(0, 10), weekday = iso => WEEK[new Date(iso).getUTCDay()];

/** Importe escrito en un texto: { cents, minus } o null. */
export function amountIn(text) { const m = MONEY.exec(tidy(text)); if (!m) return null; const cents = Number(m[2].replaceAll('.', '')) * 100 + Number(m[3]); return { cents: m[1] ? -cents : cents, minus: Boolean(m[1]) }; }

/** Deja la letra oscura sobre blanco, con fondo oscuro o claro, y devuelve qué píxeles eran verdes: así se escribe lo que entra. */
export function whiten(data) {
  const size = data.length / 4, green = new Uint8Array(size), tones = new Uint32Array(256); for (let i = 0; i < data.length; i += 4) tones[Math.max(data[i], data[i + 1], data[i + 2])]++;
  let seen = 0, middle = 0; while ((seen += tones[middle]) < size / 2) middle++; const dark = middle < 128;
  for (let i = 0, p = 0; p < size; i += 4, p++) {
    const r = data[i], g = data[i + 1], b = data[i + 2], v = dark ? 255 - Math.max(r, g, b) : Math.min(r, g, b); green[p] = g - Math.max(r, b) > 40 ? 1 : 0;
    data[i] = data[i + 1] = data[i + 2] = dark ? Math.max(0, Math.min(255, (v - 10) * 1.34)) : v > 215 ? 255 : v * 0.75; data[i + 3] = 255;
  }
  return green;
}

const SIGN = 'No se ve claro si entra o sale', AMOUNT = 'El importe no se lee con seguridad. Compáralo con la captura';
/** Contrasta una fila con lo que sale al leer otra vez solo su importe. */
export function recheck(row, text) {
  const again = amountIn(text); if (!again) return; if (Math.abs(again.cents) !== Math.abs(row.amount)) row.doubt = AMOUNT; else if (row.bare && again.minus && row.doubt === SIGN) row.doubt = null;
}

/** Las palabras con lo leído al mirar solo una de esas zonas, si es un importe. */
export function patch(words, zone, text) {
  // Siempre hay dos decimales, así que «1.23456» solo puede ser «1.234,56» con la coma perdida.
  const m = MONEY.exec(tidy(text).replace(/^(-?\d{1,3}\.\d{3})(\d{2})$/, '$1,$2')), inside = ({ bbox: b }) => b.x1 > zone.x0 && (b.y0 + b.y1) / 2 > zone.y0 && (b.y0 + b.y1) / 2 < zone.y1; if (!m) return words; const right = zone.x1, high = (zone.y1 - zone.y0) / 5;
  return [...words.filter(w => !inside(w)), { text: m[0], bbox: { x0: right - (zone.x1 - zone.x0) * 0.45, x1: right, y0: zone.y0 + high, y1: zone.y1 - high } }];
}

/** Junta en líneas las palabras que están a la misma altura. */
function linesOf(words, wide) {
  const out = []; for (const w of words.map(w => ({ ...w, at: (w.bbox.y0 + w.bbox.y1) / 2 })).sort((a, b) => a.at - b.at)) { const l = out.at(-1); if (l && w.at - l.at < LINE * wide) { l.words.push(w); l.at = l.words.reduce((n, x) => n + x.at, 0) / l.words.length; } else out.push({ at: w.at, words: [w] }); }
  return out.map(l => { const list = l.words.sort((a, b) => a.bbox.x0 - b.bbox.x0); return { at: l.at, words: list, text: list.map(w => w.text).join(' '), box: { x0: list[0].bbox.x0, x1: list.at(-1).bbox.x1, y0: Math.min(...list.map(w => w.bbox.y0)), y1: Math.max(...list.map(w => w.bbox.y1)) } }; });
}

/**
 * Lee una captura: { width, height, words: [{ text, bbox }], green(caja), ink(caja) }. green dice si hay letra verde en esa zona e ink si hay algo dibujado.
 * Devuelve { date, balance, top, rows, unread, gaps }, con top la zona del saldo y con las filas en el orden de la pantalla. Lo que no se lee con seguridad lleva doubt; lo cortado por un borde no sale. bare: por el color sale dinero, pero no se ha leído el signo; se puede confirmar con recheck. gaps: zonas donde debería haber un importe y no se ha leído.
 */
export function readShot({ width: W, height, words, green, ink }, today) {
  const part = (from, to = 1) => words.filter(w => w.bbox.x0 >= from * W && w.bbox.x0 < to * W), unread = [];
  // Barras de los días y, arriba, el día y el saldo.
  const bars = [], left = linesOf(part(0, 0.5), W).filter(l => l.box.x0 < BAR * W); let top = null;
  for (const l of left) {
    const text = plain(l.text), m = DAY.exec(l.text), said = /^heute\b/.test(text) ? today : /^gestern\b/.test(text) ? addDay(today, -1) : null; if (!m && !said) continue;
    if (!top && !bars.length && m?.[3]) { const money = amountIn(linesOf(words.filter(w => w.bbox.x0 > 0.3 * W && Math.abs((w.bbox.y0 + w.bbox.y1) / 2 - l.at) < 0.02 * W), W).map(x => x.text).join(' ')), date = isoDate(m[3], m[2], m[1]); if (date) { top = { at: l.at, date, balance: money?.cents ?? null, box: { x0: 0.3 * W, x1: 0.72 * W, y0: l.at - 0.026 * W, y1: l.at + 0.026 * W } }; continue; } }
    bars.push({ at: l.at, box: l.box, m, said });
  }
  // Importes: a la derecha y por debajo de lo fijo.
  const start = top ? top.at + 0.02 * W : 0, found = linesOf(part(0.5).filter(w => w.bbox.y0 > start), W).flatMap(l => { const digits = l.words.filter(w => /\d/.test(w.text)), money = amountIn(l.words.map(w => w.text).join('').replace(/€.*/, '')); return money && digits.at(-1).bbox.x1 > 0.7 * W ? [{ at: (digits[0].bbox.y0 + digits[0].bbox.y1) / 2, ...money, box: { x0: digits[0].bbox.x0, x1: digits.at(-1).bbox.x1, y0: Math.min(...digits.map(w => w.bbox.y0)), y1: Math.max(...digits.map(w => w.bbox.y1)) } }] : []; });
  const tall = found.map(a => a.box.y1 - a.box.y0).sort((a, b) => a - b)[found.length >> 1], amounts = found.filter(a => a.box.y1 < height - 0.01 * W && a.box.y1 - a.box.y0 > 0.7 * tall);
  const gaps = amounts.slice(1).map((a, i) => a.at - amounts[i].at), step = gaps.length ? Math.min(...gaps) : 2 * REACH * W, reach = Math.min(REACH * W, step * 0.48), barred = (from, to) => bars.some(b => b.at > from && b.at < to);
  const texts = linesOf(part(LOGO, 0.92).filter(w => w.bbox.y0 > start && /[\p{L}\p{N}]/u.test(w.text) && !found.some(a => w.bbox.x0 >= a.box.x0 - 0.04 * W && Math.abs((w.bbox.y0 + w.bbox.y1) / 2 - a.at) < LINE * W) && !bars.some(b => Math.abs((w.bbox.y0 + w.bbox.y1) / 2 - b.at) < LINE * W)), W), used = new Set();

  const rows = []; let date = top?.date ?? null, last = null, lost = false, wrong = false, bar = 0;
  const turn = b => {
    lost = false; if (b.said) { date = b.said; wrong = false; return; } const [, d, m, y, name] = b.m; let year = y ?? Number((date ?? today).slice(0, 4)), next = isoDate(year, m, d); if (next && !y && next > (date ?? today)) next = isoDate(year - 1, m, d);
    wrong = !next || Boolean(name && weekday(next) !== name); if (next) date = next;
  };
  for (const a of amounts) {
    while (bar < bars.length && bars[bar].at < a.at) turn(bars[bar++]);
    // Entre dos filas hay siempre la misma distancia. Si hay más y no se ha leído una barra, puede faltar una fecha.
    if (last && a.at - last.at > 1.2 * step && !barred(last.at, a.at)) lost = true; last = a;
    const mine = texts.filter(l => Math.abs(l.at - a.at) < reach); mine.forEach(l => used.add(l)); const above = mine.filter(l => l.at < a.at).map(l => l.text).join(' '), below = mine.filter(l => l.at >= a.at).map(l => l.text).join(' '), payee = tidy(above).replace(/\s*(\.{2,}|…)$/, '…'), written = formatMoney(a.cents);
    if (!/[\p{L}\p{N}]/u.test(payee)) { unread.push(`${written}, sin nombre`); continue; } if (!date) { unread.push(`${payee}, ${written}, sin fecha`); continue; }
    const into = green(a.box), fixed = /^vertrag\b/i.test(below), category = tidy(below.replace(/^vertrag\b/i, '')), size = Math.abs(a.cents);
    rows.push({ date, payee, amount: into ? size : -size, category, fixed, swap: ink({ x0: 0.934 * W, x1: 0.953 * W, y0: a.at - 0.02 * W, y1: a.at + 0.02 * W }), box: a.box, bare: !into && !a.minus, doubt: into === a.minus ? SIGN : wrong || lost ? 'No se ha leído bien la fecha. Compárala con la captura' : null });
  }
  // Un nombre suelto entre filas es un importe que no se ha leído. En los bordes es una fila cortada, que estará en otra captura.
  // Por arriba se esconde antes el nombre que el importe, así que ahí un nombre a la vista tampoco es un corte.
  const alone = []; if (amounts.length) for (const l of texts) if (!used.has(l) && (top || l.at > amounts[0].at) && l.at < amounts.at(-1).at) { unread.push(l.text); if (alone.length && l.at - alone.at(-1).at(-1) < reach) alone.at(-1).push(l.at); else alone.push([l.at]); }
  return { date: top?.date ?? null, balance: top?.balance ?? null, top: top?.box ?? null, rows, unread, gaps: alone.map(g => { const at = (g[0] + g.at(-1)) / 2; return { name: texts.find(l => l.at === g[0]).text, x0: 0.5 * W, x1: 0.94 * W, y0: at - 0.024 * W, y1: at + 0.024 * W }; }) };
}

const name = r => plain(r.payee).replace(/[^\p{L}\p{N}]/gu, '').slice(0, 6), same = (a, b) => a.date === b.date && a.amount === b.amount && (name(a) === name(b) || (a.category !== '' && plain(a.category) === plain(b.category)));
const matches = (a, b, at) => b.every((r, i) => i + at >= a.length || same(a[i + at], r));
/** Añade a una lista la captura siguiente. Lo que se repite es lo último de una y lo primero de la otra. */
function append(list, next) {
  for (let at = 0; at < list.length; at++) if (matches(list, next, at)) return { rows: [...list, ...next.slice(list.length - at)], shared: true };
  if (!list.length || !next.length || list.at(-1).date >= next[0].date) return { rows: [...list, ...next], shared: false };
  // Comparten días, pero en una falta alguna fila: se alinean las que coinciden y se conservan todas.
  const n = list.length, m = next.length, best = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1)); for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) best[i][j] = same(list[i], next[j]) ? best[i + 1][j + 1] + 1 : Math.max(best[i + 1][j], best[i][j + 1]);
  const rows = []; let i = 0, j = 0; while (i < n || j < m) { if (i < n && j < m && same(list[i], next[j])) { rows.push(list[i++]); j++; } else if (j >= m || (i < n && (list[i].date > next[j].date || (list[i].date === next[j].date && best[i + 1][j] >= best[i][j + 1])))) rows.push(list[i++]); else rows.push(next[j++]); }
  return { rows, shared: true };
}

/** Une las capturas en un extracto, en el orden que sea. Los saldos de arriba dicen si entre dos capturas falta algo. */
export function joinShots(shots) {
  const order = shots.filter(s => s.rows.length).sort((a, b) => b.rows[0].date.localeCompare(a.rows[0].date) || b.rows.at(-1).date.localeCompare(a.rows.at(-1).date)), warn = [], loose = []; let rows = [];
  for (const s of order) { const end = rows.at(-1)?.date, joined = append(rows, s.rows); if (end && !joined.shared && end === s.rows[0].date) loose.push(end); rows = joined.rows; }
  const marks = new Map(), sum = (after, to) => rows.reduce((n, r) => n + (r.date > after && r.date <= to ? r.amount : 0), 0), proved = [];
  for (const { date, balance } of shots) if (date && balance !== null) { if (marks.has(date) && marks.get(date) !== balance) warn.push(`El ${formatDate(date)} hay dos saldos distintos. Comprueba que todas las capturas son de la misma cuenta.`); else marks.set(date, balance); }
  const days = [...marks.keys()].sort(), first = days[0], final = days.at(-1);
  days.slice(1).forEach((to, i) => { const from = days[i], diff = marks.get(to) - marks.get(from) - sum(from, to); if (diff) warn.push(`Entre el ${formatDate(from)} y el ${formatDate(to)} el saldo cambia ${formatMoney(Math.abs(diff))} ${diff > 0 ? 'más' : 'menos'} de lo que suman las filas. Puede faltar una captura.`); else proved.push([from, to]); });
  const holes = shots.reduce((n, s) => n + s.gaps.length, 0); if (holes) warn.push(`${holes === 1 ? 'Hay una fila cuyo importe no se ha leído' : `Hay ${holes} filas cuyo importe no se ha leído`}: ${shots.flatMap(s => s.gaps.map(g => g.name)).join(', ')}. Si no ${holes === 1 ? 'está' : 'están'} abajo, ${holes === 1 ? 'anótala' : 'anótalas'} a mano.`);
  for (const d of loose) if (!proved.some(([from, to]) => d > from && d <= to)) warn.push(`Dos capturas se cortan el ${formatDate(d)} y no comparten ninguna fila. Comprueba que no falta nada de ese día.`);
  return finish({
    rows: rows.map(({ date, payee, amount, category, fixed, swap, doubt }) => { const pair = pairOf(category), what = pairName(pair) ?? category; return { date, payee, text: fixed ? `Fijo${what ? `, ${what}` : ''}` : what, kind: '', amount, balance: null, iban: null, own: swap || isOwnPair(pair), doubt, ...(pair ? { pair } : {}) }; }).reverse(),
    unread: shots.flatMap(s => s.unread), opening: days.length > 1 ? marks.get(first) - sum('', first) : null, closing: final ? marks.get(final) : null, to: final && rows.length && final >= rows[0].date ? final : null, warn: warn.length ? [...new Set(warn)].join(' ') : null
  });
}
