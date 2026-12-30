// Capturas de la lista de movimientos de una app del banco. Todo inventado: las palabras imitan lo que devuelve el lector, con su sitio en la pantalla.
import test from 'node:test'; import assert from 'node:assert/strict';
import { amountIn, joinShots, patch, readShot, recheck, whiten } from '../src/import/shots.js'; import { pairOf } from '../src/import/translate.js'; import { pairKey } from '../src/import/gathered.js'; import { checkStatement } from '../src/import/statement.js';
import { MemoryProvider } from '../src/data/memory.js'; import { buildModel, readData } from '../src/domain/model.js'; import { saveMovement } from '../src/usecases/movements.js'; import { importChanges, undoImport } from '../src/usecases/importing.js'; import { planImport } from '../src/import/match.js'; import { shotStatement } from '../src/usecases/shots.js';

const W = 1000, word = (text, x, y, h = 30) => ({ text, confidence: 90, bbox: { x0: x, y0: y - h / 2, x1: x + text.length * 15, y1: y + h / 2 } });
/** Dibuja una captura. list: '17.12. Do' es la barra de un día, y [nombre, importe, categoría, { fixed, swap, green }] una fila. */
function shot(top, list, { height = 5000, more = [] } = {}) {
  const words = [word('Girokonto', 400, 200), ...(top ? [word(top[0], 36, 330), word(top[1], 390, 330), word('€', 570, 330)] : []), ...more], greens = [], swaps = []; let y = 400;
  for (const x of list) {
    if (typeof x === 'string') { x.split(' ').forEach((t, i) => words.push(word(t, 36 + i * 100, y + 34))); y += 68; continue; }
    const [name, amount, category, { fixed, swap, green = !amount.startsWith('-'), hidden } = {}] = x, c = y + 88, right = swap ? 860 : 930, size = amount.length * 15 + 30;
    if (!hidden) name.split(' ').reduce((at, t) => { words.push(word(t, at, c - 38)); return at + t.length * 15 + 12; }, 190); words.push(word('ALDI', 60, c - 10), word(amount, right - size, c), word('€', right - 15, c)); if (green) greens.push(c); if (swap) { swaps.push(c); words.push(word('©', 920, c)); }
    if (category) { let at = 190; if (fixed) { words.push(word('Vertrag', 212, c + 36)); at = 345; } category.split(' ').forEach(t => { words.push(word(t, at, c + 36)); at += t.length * 15 + 12; }); } y += 177;
  }
  const near = (all, b) => all.some(c => Math.abs(c - (b.y0 + b.y1) / 2) < 20); return { width: W, height, words: words.sort(() => 0), green: b => near(greens, b), ink: b => near(swaps, b) };
}
const TODAY = '2027-03-20', read = (...a) => readShot(shot(...a), TODAY), brief = r => r.rows.map(x => [x.date, x.payee, x.amount]);

test('lee fecha, nombre, importe con signo, categoría y si es fijo', () => {
  const r = read(['17.03.2027', '1.234,56'], [['Fondo Ejemplo', '-50,00', 'Kapitalanlage', { fixed: true, swap: true }], '15.03. Mo', ['Oficina Inventada', '518,00', 'Kindergeld'], ['Casa Ficticia der Ei...', '-1.230,00', 'Miete', { fixed: true }]]);
  assert.deepEqual([r.date, r.balance], ['2027-03-17', 123456]); assert.deepEqual(brief(r), [['2027-03-17', 'Fondo Ejemplo', -5000], ['2027-03-15', 'Oficina Inventada', 51800], ['2027-03-15', 'Casa Ficticia der Ei…', -123000]]);
  assert.deepEqual(r.rows.map(x => [x.category, x.fixed, x.swap, x.doubt]), [['Kapitalanlage', true, true, null], ['Kindergeld', false, false, null], ['Miete', true, false, null]]);
});
test('las barras de los días no llevan año: retroceden desde la fecha de arriba', () => { const r = read(['02.01.2027', '10,00'], [['Tienda A', '-1,00', 'Shopping'], '30.12. Mi', ['Tienda B', '-2,00', 'Shopping']]); assert.deepEqual(r.rows.map(x => x.date), ['2027-01-02', '2026-12-30']); });
test('si el día de la semana no corresponde, la fecha se marca para revisarla', () => { const r = read(['17.03.2027', '10,00'], ['15.03. Fr', ['Tienda A', '-1,00', 'Shopping']]); assert.match(r.rows[0].doubt, /fecha/); });
test('si no se lee la barra de un día, lo dice en vez de poner la fecha anterior sin más', () => {
  const full = shot(['17.03.2027', '10,00'], [['Tienda A', '-1,00', 'Shopping'], ['Tienda B', '-2,00', 'Shopping'], '15.03. Mo', ['Tienda C', '-3,00', 'Shopping'], ['Tienda D', '-4,00', 'Shopping']]); full.words = full.words.filter(w => !['15.03.', 'Mo'].includes(w.text));
  assert.deepEqual(readShot(full, TODAY).rows.map(x => Boolean(x.doubt)), [false, false, true, true]);
});
test('el color manda sobre el signo que se haya leído', () => { const r = read(['17.03.2027', '10,00'], [['Tienda A', '5,00', 'Shopping', { green: false }], ['Tienda B', '-6,00', 'Shopping', { green: true }], ['Tienda C', '-7,00', 'Shopping']]); assert.deepEqual(r.rows.map(x => [x.amount, Boolean(x.doubt)]), [[-500, true], [600, true], [-700, false]]); });
test('una fila cortada por el borde no se inventa', () => {
  const cut = shot(['17.03.2027', '10,00'], [['Tienda A', '-1,00', 'Shopping'], ['Tienda B', '-2,00', 'Shopping']], { height: 400 + 177 + 95 }); assert.deepEqual(brief(readShot(cut, TODAY)), [['2027-03-17', 'Tienda A', -100]]);
  const r = read(['17.03.2027', '10,00'], [['Tapada', '-9,00', 'Shopping', { hidden: true }], ['Tienda B', '-2,00', 'Shopping']]); assert.equal(r.rows.length, 1); assert.match(r.unread[0], /9,00/);
});
test('un nombre sin importe se dice, y una foto que no es una lista no da filas', () => {
  const r = shot(['17.03.2027', '10,00'], [['Tienda A', '-1,00', 'Shopping'], ['Tienda B', '-2,00', 'Shopping'], ['Tienda C', '-3,00', 'Shopping']]); r.words = r.words.filter(w => w.text !== '-2,00'); const got = readShot(r, TODAY); assert.equal(got.rows.length, 2); assert.match(got.unread.join(), /Tienda B/);
  assert.equal(readShot({ width: W, height: 900, words: [word('Hola', 300, 300)], green: () => false, ink: () => false }, TODAY).rows.length, 0);
});
test('importes escritos en la captura', () => { for (const [t, c] of [['-1.613,22€', -161322], ['5.000,00 €', 500000], ['−8,99 €', -899], ['12.34', null], ['1.23,45', null], ['518,00 € ©', 51800]]) assert.equal(amountIn(t)?.cents ?? null, c, t); });

const NEW = [['Tienda A', '-10,00', 'Shopping'], '16.03. Di', ['Tienda B', '-20,00', 'Shopping'], ['Alba Ejemplo', '500,00', 'Sparen'], ['Alba Ejemplo', '500,00', 'Sparen']], OLD = ['14.03. So', ['Tienda C', '-5,00', 'Shopping'], ['Tienda D', '-6,00', 'Shopping']];
test('varias capturas se juntan en cualquier orden, sin repetir lo que comparten ni perder dos iguales', () => {
  const a = read(['17.03.2027', '1.000,00'], NEW), b = read(['16.03.2027', '1.010,00'], [...NEW.slice(3), ...OLD]);
  for (const list of [[a, b], [b, a], [a, b, a]]) { const s = joinShots(list); assert.deepEqual(brief(s), [['2027-03-14', 'Tienda D', -600], ['2027-03-14', 'Tienda C', -500], ['2027-03-16', 'Alba Ejemplo', 50000], ['2027-03-16', 'Alba Ejemplo', 50000], ['2027-03-16', 'Tienda B', -2000], ['2027-03-17', 'Tienda A', -1000]]); assert.deepEqual([s.closing, s.to, checkStatement(s).ok, s.warn], [100000, '2027-03-17', true, null]); }
});
test('si falta una captura en medio, dice cuánto y entre qué días', () => {
  const s = joinShots([read(['17.03.2027', '1.000,00'], NEW.slice(0, 1)), read(['14.03.2027', '30,00'], OLD.slice(1))]); assert.deepEqual([checkStatement(s).possible, checkStatement(s).ok, checkStatement(s).diff], [true, false, 98000]); assert.match(s.warn, /14\.03\.2027.*17\.03\.2027.*980,00/);
});
test('con una sola captura vale su saldo, pero no hay con qué comprobar las filas', () => { const s = joinShots([read(['17.03.2027', '1.000,00'], NEW)]); assert.deepEqual([s.opening, s.closing, checkStatement(s).possible], [null, 100000, false]); });
test('si dos capturas se cortan en el mismo día sin compartir filas, avisa', () => { const s = joinShots([read(['17.03.2027', '1.000,00'], NEW.slice(0, 3)), read(['16.03.2027', '1.010,00'], [['Tienda Z', '-1,00', 'Shopping']])]); assert.equal(s.rows.length, 3); assert.match(s.warn, /16\.03\.2027/); });
test('si en una captura falta una fila que está en la otra, no duplica las demás', () => {
  const a = read(['17.03.2027', '1.000,00'], [...NEW, ...OLD]), b = read(['16.03.2027', '1.010,00'], [...NEW.slice(2, 3), ...NEW.slice(4), ...OLD]), s = joinShots([a, b]); assert.equal(s.rows.length, 6);
});
test('saldos distintos el mismo día: no parecen de la misma cuenta', () => { const s = joinShots([read(['17.03.2027', '1.000,00'], NEW), read(['17.03.2027', '70,00'], OLD)]); assert.match(s.warn, /misma cuenta/); });

test('la categoría en alemán se reconoce sola, cortada o con una letra mal leída', () => { for (const [t, main, sub] of [['Mobilfunk', 'Lifestyle', 'Mobilfunk'], ['Schule & Förderung', 'Kinder', 'Schule & Förderung'], ['Mobilfunl', 'Lifestyle', 'Mobilfunk'], ['Leistungen der Bundes…', 'Einnahmen', 'Leistungen der Bundesagentur für Arbeit'], ['Kapitalanlage', 'Sparen', 'Kapitalanlage']]) assert.equal(pairOf(t), pairKey(main, sub), t); for (const t of ['Palabra rara', '', 'Gax']) assert.equal(pairOf(t), null, t); });
test('blanquea igual con fondo oscuro y claro, y recuerda lo verde', () => {
  const px = (...c) => Uint8ClampedArray.from([...Array(20)].flatMap(() => c[0]).concat(c.slice(1).flat())); let d = px([0, 0, 0, 255], [255, 255, 255, 255], [80, 210, 90, 255], [40, 40, 40, 255]), g = whiten(d); assert.deepEqual([d[0] > 240, d[80] < 20, d[84] < 90, d[88] > 200], [true, true, true, true]); assert.deepEqual([...g.slice(20)], [0, 1, 0]);
  d = px([255, 255, 255, 255], [0, 0, 0, 255], [20, 150, 60, 255], [235, 235, 235, 255]); g = whiten(d); assert.deepEqual([d[0] > 240, d[80] < 20, d[84] < 90, d[88] > 200], [true, true, true, true]); assert.deepEqual([...g.slice(20)], [0, 1, 0]);
});

async function family() {
  const p = new MemoryProvider({ author: 'alba@example.com' }); await p.seed(); const h = { p, get model() { return buildModel(readData(p), TODAY); }, do: c => p.commit(c), id: n => p.getAccounts().find(a => a.name === n).id, cat: n => p.list('Categories').find(c => c.name === n)?.id, saldo: n => h.model.accounts.find(a => a.name === n).balance };
  for (const [name, type] of [['Banco', 'bank'], ['Fondo Ejemplo Alba', 'bank'], ['Fondo Ejemplo Bruno', 'bank'], ['Fondo valores Alba', 'investment'], ['Hucha', 'savings']]) await p.save('Accounts', { name, type, openingBalance: 100000, openingDate: '2027-03-01', currency: 'EUR', liquid: true, status: 'active' });
  h.move = (amount, date, description, category = null) => h.do(saveMovement(h.model, { type: amount < 0 ? 'expense' : 'income', amount: Math.abs(amount), accountId: h.id('Banco'), date, budgetDate: date, posted: true, description, categoryId: category && h.cat(category) }));
  h.plan = (list, choices) => { const st = joinShots([read(['17.03.2027', '1.000,00'], list)]); return planImport(h.model, { statement: shotStatement(h.model, st, h.id('Banco'), ['Alba Ejemplo Inventada']), accountId: h.id('Banco'), choices }); }; h.row = (plan, payee) => plan.rows.find(r => r.row.payee === payee); return h;
}
test('un envío a otra cuenta propia se propone como traspaso cuando el nombre dice a cuál', async () => {
  const h = await family(), plan = h.plan([['Fondo Ejemplo Bruno', '-50,00', 'Kapitalanlage', { swap: true }], ['Tienda A', '-10,00', 'Lebensmittel']]), r = h.row(plan, 'Fondo Ejemplo Bruno'); assert.deepEqual([r.what, r.on], [`t:${h.id('Fondo Ejemplo Bruno')}`, true]);
  await h.do(importChanges(h.model, plan).changes); assert.deepEqual([h.saldo('Banco'), h.saldo('Fondo Ejemplo Bruno')], [94000, 105000]); const m = h.model.result(h.model.current); assert.deepEqual([m.income, m.expense], [0, 1000]);
});
test('si el nombre vale para dos cuentas o es el de una persona, pregunta y no guarda nada por su cuenta', async () => {
  const h = await family(), plan = h.plan([['Fondo Ejemplo', '-50,00', 'Kapitalanlage'], ['Alba Ejemplo Inventada', '500,00', 'Sonstige Einnahmen'], ['Alguien', '20,00', 'Sparen']]); for (const r of plan.rows) { assert.match(r.problem, /entre vuestras cuentas/); assert.equal(r.on, false); }
});
test('lo que la familia ya dijo de ese nombre se propone en la captura siguiente, sin marcar', async () => {
  const h = await family(), one = h.plan([['Alguien', '20,00', 'Sparen']]), done = h.plan([['Alguien', '20,00', 'Sparen']], new Map([[one.rows[0].n, { what: `t:${h.id('Hucha')}`, on: true }]])); await h.do(importChanges(h.model, done).changes);
  const r = h.plan(['15.03. Mo', ['Alguien', '30,00', 'Sparen']]).rows[0]; assert.deepEqual([r.what, r.on, Boolean(r.unsure)], [`t:${h.id('Hucha')}`, false, true]);
});
test('si el saldo de la otra cuenta ya se comprobó después, no le añade nada sin preguntar', async () => { const h = await family(); await h.p.save('BalanceChecks', { accountId: h.id('Fondo Ejemplo Bruno'), date: '2027-03-18', balance: 100000 }); const r = h.plan([['Fondo Ejemplo Bruno', '-50,00', 'Kapitalanlage']]).rows[0]; assert.match(r.problem, /entre vuestras cuentas/); assert.equal(r.on, false); });
test('repetir las capturas no duplica, y deshacer lo deja como estaba', async () => {
  const h = await family(), list = [['Tienda A', '-10,00', 'Lebensmittel'], ['Casa', '-500,00', 'Miete', { fixed: true }]], plan = h.plan(list), made = importChanges(h.model, plan, { fileName: '1 captura' }); assert.equal(h.row(plan, 'Tienda A').what, `c:${h.cat('Supermercado')}`); await h.do(made.changes);
  assert.deepEqual(h.plan(list).rows.map(r => r.state), ['known', 'known']); await h.do(undoImport(h.p, h.model, made.batchId)); assert.equal(h.saldo('Banco'), 100000);
});
test('lo anotado a mano se une y a lo que estaba sin categoría se le propone', async () => {
  const h = await family(); await h.move(-1000, '2027-03-15', 'Compra', 'Ocio'); const plan = h.plan([['Tienda A', '-10,00', 'Lebensmittel']]); assert.equal(plan.rows[0].state, 'join'); await h.do(importChanges(h.model, plan).changes); assert.equal(h.saldo('Banco'), 99000);
});
test('leer otra vez el importe confirma el signo que faltaba o avisa si no sale lo mismo', () => {
  const [a, b, c] = read(['17.03.2027', '10,00'], [['Tienda A', '5,00', 'Shopping', { green: false }], ['Tienda B', '-6,00', 'Shopping'], ['Tienda C', '-7,00', 'Shopping']]).rows; recheck(a, '-5,00'); recheck(b, '-8,00'); recheck(c, ''); assert.deepEqual([a.doubt, Boolean(b.doubt), c.doubt], [null, true, null]);
});
test('en el concepto queda la categoría en español y si es fijo', () => { const s = joinShots([read(['17.03.2027', '10,00'], [['Tienda A', '-1,00', 'LebensmitteI', { fixed: true }], ['Tienda B', '-1,00', 'Rara']])]); assert.deepEqual(s.rows.map(r => r.text), ['Rara', 'Fijo, Alimentación']); });
test('un importe que no se leyó se busca otra vez en su sitio', () => {
  const s = shot(['17.03.2027', '10,00'], [['Tienda A', '-1,00', 'Shopping'], ['Tienda B', '-2,00', 'Shopping'], ['Tienda C', '-3,00', 'Shopping']]); for (const lost of ['-1,00', '-2,00']) {
    const words = s.words.filter(w => w.text !== lost), first = readShot({ ...s, words }, TODAY); assert.deepEqual([first.rows.length, first.gaps.length], [2, 1], lost); const z = first.gaps[0], again = readShot({ ...s, words: patch(words, z, `${lost}\n`) }, TODAY); assert.deepEqual(again.rows.map(r => r.amount), [-100, -200, -300]); assert.deepEqual([again.unread, again.gaps], [[], []]); assert.equal(patch(words, z, 'nada'), words); assert.match(joinShots([first]).warn, /importe no se ha leído: Tienda/); assert.equal(readShot({ ...s, words: patch(words, z, '-1.23456') }, TODAY).rows.find(r => r.amount === -123456).doubt, null);
  }
});
