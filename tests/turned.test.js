// Un ingreso que quedó como gasto, y al revés: se puede cambiar, y al importar no se toma por una devolución si no hay de qué. Todo es inventado.
import test from 'node:test'; import assert from 'node:assert/strict';
import { MemoryProvider } from '../src/data/memory.js'; import { buildModel, readData } from '../src/domain/model.js'; import { planImport } from '../src/import/match.js'; import { importChanges } from '../src/usecases/importing.js'; import { finish } from '../src/import/statement.js'; import { freshWithin } from '../src/ui/find.js';
globalThis.ResizeObserver ??= class { observe() {} disconnect() {} }; globalThis.self ??= globalThis; globalThis.dispatchEvent ??= () => true; globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} }); globalThis.document ??= { addEventListener() {}, documentElement: { dataset: {} }, querySelector: () => null };
const { FORMS } = await import('../src/ui/forms.js'), { screen } = await import('../src/ui/screen.js');

const eur = n => Math.round(n * 100), PEOPLE = ['Alba Ejemplo', 'Bruno Ejemplo'];
async function family() {
  const p = new MemoryProvider({ author: 'alba@example.com' }); await p.seed(); const h = { p, get model() { return buildModel(readData(p), '2027-03-31'); }, id: n => p.getAccounts().find(a => a.name === n).id, cat: n => p.list('Categories').find(c => c.name === n).id, saldo: n => h.model.accounts.find(a => a.name === n).balance };
  for (const [name, type] of [['Común', 'bank'], ['Tarro Alba', 'bank'], ['Nómina', 'bank'], ['Valores', 'investment']]) await p.save('Accounts', { name, type, openingBalance: eur(5000), openingDate: '2027-02-01', currency: 'EUR', liquid: true, status: 'active' });
  for (const [name, kind] of [['Ocio', 'expense'], ['Sueldo', 'income']]) await p.save('Categories', { name, kind });
  h.plan = (account, rows, choices = new Map(), tails = new Map()) => planImport(h.model, { statement: finish({ rows: rows.map(([date, payee, amount, more]) => ({ date, payee, text: '', kind: '', amount: eur(amount), balance: null, iban: null, ...more })) }), accountId: h.id(account), choices, tails, people: PEOPLE });
  h.load = async (...a) => { await p.commit(importChanges(h.model, h.plan(...a)).changes); }; return h;
}
const as = what => new Map([[0, { on: true, what }]]);
const view = h => { h.p.capabilities = { canEdit: true }; return screen({ provider: h.p, user: { name: 'Alba Ejemplo', email: 'alba@example.com' }, model: h.model, memory: { open: '', filter: 'todos', query: '', extra: null, accountId: '', months: 1, tampered: [], stuck: [], within: freshWithin() } }); };
const kinds = (h, t) => [...String(FORMS.movement.open(view(h), { t })).matchAll(/name="type" value="(\w+)"([^>]*)>/g)].filter(m => !m[2].includes('disabled')).map(m => m[1]);
const save = async (h, t, type, cat, more = {}) => { const f = new FormData(); for (const [k, v] of Object.entries({ type, amount: String(Math.abs(t.amount) / 100).replace('.', ','), date: t.bankDate, accountId: t.accountId, description: t.description, categoryId: h.cat(cat), posted: 'on', merchant: '', notes: '', ...more })) f.set(k, v); await h.p.commit(FORMS.movement.save(view(h), f, { id: t.id, version: t.version }).changes); return h.p.getTransactions().find(x => x.id === t.id); };

test('un ingreso del banco guardado como gasto se pasa a ingreso, sin cambiar el saldo', async () => {
  const h = await family(); await h.load('Común', [['2027-03-10', 'Empresa Ejemplo', 2100]], as(`r:${h.cat('Ocio')}`)); let [t] = h.p.getTransactions(); assert.deepEqual([t.type, t.amount], ['expense', eur(2100)]); assert.ok(kinds(h, t).includes('income'));
  t = await save(h, t, 'income', 'Sueldo'); assert.deepEqual([t.type, t.amount, t.categoryId], ['income', eur(2100), h.cat('Sueldo')]); const r = h.model.result(h.model.current); assert.deepEqual([r.income, r.expense, h.saldo('Común')], [eur(2100), 0, eur(7100)]);
});
test('lo que entró según el banco sigue entrando aunque pase a gasto: es una devolución', async () => {
  const h = await family(); await h.load('Común', [['2027-03-10', 'Tienda', 30]], as(`c:${h.cat('Sueldo')}`)); let [t] = h.p.getTransactions(); assert.ok(kinds(h, t).includes('expense')); t = await save(h, t, 'expense', 'Ocio'); assert.deepEqual([t.type, t.amount, h.saldo('Común')], ['expense', eur(30), eur(5030)]);
});
test('un pago del banco no se puede pasar a ingreso; lo anotado a mano, sí', async () => {
  const h = await family(); await h.load('Común', [['2027-03-10', 'Tienda', -30]], as(`c:${h.cat('Ocio')}`)); assert.equal(kinds(h, h.p.getTransactions()[0]).includes('income'), false);
  const x = await h.p.save('Transactions', { accountId: h.id('Común'), bankDate: '2027-03-11', budgetDate: '2027-03-11', description: 'A mano', amount: -eur(20), type: 'expense', status: 'posted' }), t = h.p.getTransactions().find(y => y.description === 'A mano'); assert.ok(kinds(h, t).includes('income')); assert.equal((await save(h, t, 'income', 'Sueldo')).amount, eur(20));
});
test('al importar, una categoría de gasto no convierte en devolución lo que nunca se gastó ahí', async () => {
  const h = await family(), hint = h.cat('Ocio'), what = (...rows) => h.plan('Común', rows).rows.at(-1).what, row = amount => ['2027-03-12', 'Club Ejemplo', amount, { hint }]; assert.equal(what(row(2100)), '', 'se guarda como ingreso, por asignar');
  assert.equal(what(['2027-03-02', 'Club Ejemplo', -40], row(40)), `r:${hint}`, 'lo pagado antes está en el mismo archivo'); await h.load('Común', [['2027-03-02', 'Club Ejemplo', -40]]); assert.equal(what(row(40)), `r:${hint}`); assert.equal(what(row(2100)), '');
});
test('lo que el banco llama sueldo es un ingreso, aunque el archivo, una regla o lo de otras veces digan un gasto', async () => {
  const h = await family(), hint = h.cat('Ocio'), row = (more = {}) => ['2027-03-26', 'Empresa Ejemplo', 2100, { text: 'Lohn/Gehalt 03/2027', ...more }], what = more => h.plan('Común', [row(more)]).rows[0].what, income = `c:${h.cat('Sueldo')}`; assert.equal(what(), income); assert.equal(what({ hint }), income);
  assert.equal(what({ text: '', kind: 'LOHN  GEHALT', hint }), income); await h.p.save('Transactions', { accountId: h.id('Común'), bankDate: '2027-02-26', budgetDate: '2027-02-26', description: 'Empresa Ejemplo', amount: eur(2100), type: 'expense', status: 'posted', categoryId: hint }); assert.equal(what(), income, 'aunque la otra vez quedara como gasto');
  await h.p.save('CategoryRules', { pattern: 'Empresa Ejemplo', categoryId: hint }); assert.equal(what(), income);
});
