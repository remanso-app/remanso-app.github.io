// Al importar, la app no une ni añade nada en otra cuenta si solo coinciden el importe, la fecha o un nombre: lo deja sin marcar y pregunta. Todo es inventado.
import test from 'node:test'; import assert from 'node:assert/strict';
import { MemoryProvider } from '../src/data/memory.js'; import { buildModel, readData } from '../src/domain/model.js'; import { planImport } from '../src/import/match.js'; import { importChanges } from '../src/usecases/importing.js'; import { finish } from '../src/import/statement.js'; import { freshWithin } from '../src/ui/find.js';
globalThis.ResizeObserver ??= class { observe() {} disconnect() {} }; globalThis.self ??= globalThis; globalThis.dispatchEvent ??= () => true; globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} }); globalThis.document ??= { addEventListener() {}, documentElement: { dataset: {} }, querySelector: () => null };
const { choose, importView } = await import('../src/ui/import.js'), { screen } = await import('../src/ui/screen.js');

const eur = n => Math.round(n * 100), PEOPLE = ['Alba Ejemplo', 'Bruno Ejemplo'];
async function family() {
  const p = new MemoryProvider({ author: 'alba@example.com' }); await p.seed(); const h = { p, get model() { return buildModel(readData(p), '2027-03-31'); }, id: n => p.getAccounts().find(a => a.name === n).id, cat: n => p.list('Categories').find(c => c.name === n).id, saldo: n => h.model.accounts.find(a => a.name === n).balance };
  for (const [name, type] of [['Común', 'bank'], ['Tarro Alba', 'bank'], ['Nómina', 'bank'], ['Valores', 'investment']]) await p.save('Accounts', { name, type, openingBalance: eur(5000), openingDate: '2027-02-01', currency: 'EUR', liquid: true, status: 'active' });
  await p.save('Categories', { name: 'Ocio', kind: 'expense' });
  h.plan = (account, rows, choices = new Map(), tails = new Map()) => planImport(h.model, { statement: finish({ rows: rows.map(([date, payee, amount, more]) => ({ date, payee, text: '', kind: '', amount: eur(amount), balance: null, iban: null, ...more })) }), accountId: h.id(account), choices, tails, people: PEOPLE });
  h.load = async (...a) => { await p.commit(importChanges(h.model, h.plan(...a)).changes); }; return h;
}
const yes = what => new Map([[0, { on: true, ...(what && { what }) }]]), brief = r => [r.state, r.on, Boolean(r.unsure)];

test('el mismo importe en fechas cercanas no se une solo: se propone sin marcar', async () => {
  const h = await family(); await h.load('Común', [['2027-03-10', 'Comedor Escolar', -50]], yes(`c:${h.cat('Ocio')}`)); const rows = [['2027-03-11', 'Alba Ejemplo', 50]], r = h.plan('Tarro Alba', rows).rows[0]; assert.deepEqual(brief(r), ['pair', false, true]); assert.match(r.unsure, /importe y la fecha/);
  assert.throws(() => importChanges(h.model, h.plan('Tarro Alba', rows)), /ningún movimiento marcado/); await h.load('Tarro Alba', rows, yes()); assert.equal(h.p.getTransactions().filter(t => t.type === 'transfer').length, 2, 'si la persona lo marca, se unen');
});
test('aunque una parte diga que es un traspaso, si la otra es un gasto con categoría se pregunta', async () => {
  const h = await family(); await h.load('Común', [['2027-03-10', 'Comedor Escolar', -50]], yes(`c:${h.cat('Ocio')}`)); assert.deepEqual(brief(h.plan('Tarro Alba', [['2027-03-11', 'Einzahlung', 50]]).rows[0]), ['pair', false, true]);
});
test('si el texto dice que es un traspaso o nombra la cuenta, se une sin preguntar', async () => {
  const h = await family(); await h.load('Común', [['2027-03-10', 'Umbuchung', -50], ['2027-03-15', 'Tarro', -70]]); assert.deepEqual(h.plan('Tarro Alba', [['2027-03-11', 'Umbuchung', 50], ['2027-03-15', 'Alba Ejemplo', 70]]).rows.map(brief), [['pair', true, false], ['pair', true, false]]);
});
test('si hay dos cuentas donde encaja, se pregunta', async () => {
  const h = await family(); await h.load('Común', [['2027-03-10', 'Umbuchung', -50]]); await h.load('Nómina', [['2027-03-11', 'Umbuchung', -50]]); assert.deepEqual(brief(h.plan('Tarro Alba', [['2027-03-11', 'Umbuchung', 50]]).rows[0]), ['pair', false, true]);
});
test('el IBAN manda: no se une con otra cuenta aunque coincida el importe', async () => {
  const h = await family(); await h.load('Común', [['2027-03-10', 'Umbuchung', -50]]); const r = h.plan('Tarro Alba', [['2027-03-11', 'Umbuchung', 50, { iban: '2222222222' }]], new Map(), new Map([['2222222222', h.id('Nómina')]])).rows[0]; assert.deepEqual([r.state, r.what, r.on], ['new', `t:${h.id('Nómina')}`, true]);
});
test('un nombre de la familia propone la cuenta de otras veces, sin marcar', async () => {
  const h = await family(); await h.load('Común', [['2027-03-02', 'Alba Ejemplo', -50]], yes(`t:${h.id('Nómina')}`)); const rows = [['2027-03-12', 'Alba Ejemplo', -5000]], r = h.plan('Común', rows).rows[0];
  assert.deepEqual([r.what, r.on], [`t:${h.id('Nómina')}`, false]); assert.match(r.unsure, /nombre/); assert.equal(h.plan('Común', rows, yes()).rows[0].on, true); assert.equal(h.plan('Común', rows, yes(`c:${h.cat('Ocio')}`)).rows[0].unsure, null);
});
test('si el nombre es también el de esa cuenta, no se pregunta; el nombre de una persona no cuenta', async () => {
  const h = await family(); await h.load('Común', [['2027-03-02', 'Tarro Bank', -50]], yes(`t:${h.id('Tarro Alba')}`)); await h.load('Nómina', [['2027-03-02', 'Alba Ejemplo', -20]], yes(`t:${h.id('Tarro Alba')}`));
  assert.equal(h.plan('Común', [['2027-03-09', 'Tarro Bank', -50]]).rows[0].on, true); assert.equal(h.plan('Nómina', [['2027-03-09', 'Alba Ejemplo', -50]]).rows[0].on, false);
});
test('una categoría del archivo no manda dinero a una cuenta de inversión sin preguntar', async () => {
  const h = await family(), r = h.plan('Común', [['2027-03-10', 'Caja Ejemplo', -400, { to: h.id('Valores') }]]).rows[0]; assert.deepEqual([r.what, r.on, Boolean(r.unsure)], [`t:${h.id('Valores')}`, false, true]);
});
test('un envío devuelto vuelve de la misma cuenta, y allí se anula', async () => {
  const h = await family(); await h.load('Común', [['2027-03-02', 'Alba Ejemplo', -2000]], yes(`t:${h.id('Nómina')}`)); await h.load('Tarro Alba', [['2027-03-05', 'Mueblería', -2000]], yes(`c:${h.cat('Ocio')}`));
  const back = [['2027-03-06', 'Alba Ejemplo', 2000, { text: 'Rücküberweisung, Konto geschlossen' }]], r = h.plan('Común', back).rows[0]; assert.deepEqual([r.state, r.what, r.on, r.returned], ['new', `t:${h.id('Nómina')}`, true, true]);
  await h.load('Común', back); assert.deepEqual([h.saldo('Común'), h.saldo('Nómina')], [eur(5000), eur(5000)]);
});
test('ida y vuelta en el mismo archivo; sin texto de devolución se pregunta', async () => {
  const h = await family(), tails = new Map([['3333333333', h.id('Nómina')]]), rows = text => [['2027-03-02', 'Alba Ejemplo', -2000, { iban: '3333333333' }], ['2027-03-06', 'Alba Ejemplo', 2000, { text }]];
  assert.deepEqual(h.plan('Común', rows('Retoure'), new Map(), tails).rows.map(r => [r.what, r.on]), [[`t:${h.id('Nómina')}`, true], [`t:${h.id('Nómina')}`, true]]); assert.deepEqual(h.plan('Común', rows(''), new Map(), tails).rows.map(r => r.on), [true, false]);
});
test('la devolución de una compra no es un envío devuelto', async () => {
  const h = await family(); await h.load('Común', [['2027-03-02', 'Mueblería', -80]], yes(`c:${h.cat('Ocio')}`)); assert.equal(Boolean(h.plan('Común', [['2027-03-06', 'Mueblería', 80, { text: 'Retoure' }]]).rows[0].returned), false);
});
test('elegir una cuenta para uno solo se aplica a los del mismo nombre e importe', async () => {
  const h = await family(), imp = { choices: new Map() }; imp.plan = h.plan('Común', [['2027-03-02', 'Alba Ejemplo', -50], ['2027-03-09', 'Alba Ejemplo', -50], ['2027-03-10', 'Alba Ejemplo', -5000]]); assert.equal(choose(imp, 0, `t:${h.id('Nómina')}`), 1); assert.deepEqual([...imp.choices.keys()], [0, 1]);
});
test('la revisión enseña lo dudoso aparte, dice por qué y lo cuenta como sin marcar', async () => {
  const h = await family(); await h.load('Común', [['2027-03-10', 'Comedor Escolar', -50]], yes(`c:${h.cat('Ocio')}`)); h.p.capabilities = { canEdit: true }; const statement = finish({ rows: [{ date: '2027-03-11', payee: 'Alba Ejemplo', text: '', kind: '', amount: 5000, balance: null, iban: null }] });
  const imp = { name: 'a.csv', step: 'review', format: 'csv', statement: { ...statement, unread: [] }, accountId: h.id('Tarro Alba'), investmentId: '', choices: new Map(), start: { date: '', other: false, cash: null, worth: null }, show: {} }, text = () => String(importView(screen({ provider: h.p, user: { name: 'Alba Ejemplo', email: 'alba@example.com' }, model: h.model, memory: { imp, open: '', filter: 'todos', query: '', extra: null, accountId: '', months: 1, tampered: [], stuck: [], within: freshWithin() } })));
  const out = text(); assert.match(out, /Revisa estos/); assert.match(out, /Solo coinciden el importe y la fecha\. Márcalo si es el mismo dinero/); assert.match(out, /No es el mismo/); assert.doesNotMatch(out, /Se unen a lo que ya teníais/); assert.match(out, /Nada que guardar/);
  imp.choices.set(0, { on: true }); assert.match(text(), /Guardar 1 movimiento/);
});
