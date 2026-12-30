// Repasar los traspasos unidos: los que pueden estar mal, primero. Todos los datos son inventados.
import test from 'node:test'; import assert from 'node:assert/strict';
import { MemoryProvider } from '../src/data/memory.js'; import { buildModel, readData } from '../src/domain/model.js'; import { joinedPairs } from '../src/usecases/joined.js'; import { formatMoney } from '../src/domain/money.js'; import { freshWithin } from '../src/ui/find.js';
globalThis.ResizeObserver ??= class { observe() {} disconnect() {} }; globalThis.self ??= globalThis; globalThis.dispatchEvent ??= () => true; globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} }); globalThis.document ??= { addEventListener() {}, documentElement: { dataset: {} }, querySelector: () => null };
const { screen } = await import('../src/ui/screen.js'), { OWN_FORMS } = await import('../src/ui/own.js');

const PEOPLE = ['Alba Müller']; let k = 0;
async function family() {
  const p = new MemoryProvider({ author: 'alba@example.com' }); await p.seed(); for (const [name, type] of [['Común', 'bank'], ['Bróker', 'bank'], ['Fondo', 'investment']]) await p.save('Accounts', { name, type, openingBalance: 0, openingDate: '2027-01-01', currency: 'EUR', liquid: true, status: 'active' });
  await p.save('ImportBatches', { fileName: 'x.csv', importedAt: '2027-03-01', accepted: 1, rejected: 0 }); const batch = p.list('ImportBatches')[0].id, id = n => p.getAccounts().find(a => a.name === n).id;
  const h = { p, model: () => buildModel(readData(p), '2027-03-17'), put: (account, date, amount, description, { bank = true, transferId = null } = {}) => p.save('Transactions', { accountId: id(account), bankDate: date, budgetDate: date, description, amount: amount * 100, type: transferId ? 'transfer' : 'income', status: 'posted', transferId, importBatchId: bank ? batch : null }) };
  h.pair = async (amount, [a, da, ta, ba = true], [b, db, tb, bb = true]) => { const transferId = `t${String(++k).padStart(14, '0')}`; await h.put(a, da, -amount, ta, { bank: ba, transferId }); await h.put(b, db, amount, tb, { bank: bb, transferId }); }; h.list = () => joinedPairs(h.model(), PEOPLE).map(g => [g.why, g.out.description, g.into.description, g.list.length]); return h;
}
test('avisa de un pago unido por casualidad y de una parte que el banco no trae', async () => {
  const h = await family(); await h.put('Bróker', '2027-01-05', 1, 'Intereses'); await h.put('Bróker', '2027-03-10', 1, 'Intereses');
  await h.pair(50, ['Común', '2027-02-15', 'Comedor Ficción'], ['Bróker', '2027-02-15', 'Alba Mueller']); await h.pair(5000, ['Común', '2027-02-16', 'ALBA MÜLLER'], ['Bróker', '2027-02-16', 'Alba Müller', false]);
  for (const d of ['2027-02-01', '2027-02-08']) await h.pair(20, ['Común', d, 'Broker Ejemplo'], ['Bróker', d, 'Alba Müller']); await h.pair(30, ['Común', '2027-03-12', 'Alba Müller'], ['Bróker', '2027-03-12', 'Alba Müller', false]); await h.pair(9, ['Común', '2027-02-20', 'Compra de Fondo'], ['Fondo', '2027-02-20', 'Compra de Fondo', false]);
  assert.deepEqual(h.list(), [['bank', 'ALBA MÜLLER', 'Alba Müller', 1], ['text', 'Comedor Ficción', 'Alba Mueller', 1], [null, 'Broker Ejemplo', 'Alba Müller', 2], [null, 'Alba Müller', 'Alba Müller', 1]], 'lo que aún no se ha importado de esos días no extraña, y las inversiones no salen');
});
test('la lista enseña las dos partes, con lo extraño antes', async () => {
  const h = await family(), show = () => { h.p.capabilities = { canEdit: true }; return String(OWN_FORMS['own-joined'].open(screen({ provider: h.p, user: { email: 'alba@example.com' }, model: h.model(), memory: { open: '', filter: 'todos', query: '', extra: null, accountId: '', months: 1, tampered: [], stuck: [], within: freshWithin() } }))); }; assert.match(show(), /Todavía no hay ninguno/);
  await h.pair(50, ['Común', '2027-02-15', 'Traspaso'], ['Bróker', '2027-02-15', 'Traspaso']); assert.match(show(), /Ninguno extraña/); await h.pair(50, ['Común', '2027-02-15', 'Comedor Ficción'], ['Bróker', '2027-02-16', 'Traspaso']); const seen = show();
  assert.match(seen, /Puede ser un gasto o un ingreso \(1\)[\s\S]*Comedor Ficción[\s\S]*Los demás, sin nada extraño \(1\)/); assert.ok(seen.includes(formatMoney(-5000)));
});
test('un nombre que sale en traspasos de varias cuentas es de la familia, y cada uno se puede abrir', async () => {
  const h = await family(), list = () => joinedPairs(h.model(), ['Alba']).map(g => g.why); await h.pair(50, ['Común', '2027-02-15', 'Traspaso'], ['Bróker', '2027-02-15', 'Alba Müller']); assert.deepEqual(list(), ['text']);
  await h.pair(70, ['Común', '2027-02-20', 'Mueller, Alba'], ['Bróker', '2027-02-20', 'Traspaso']); assert.deepEqual(list(), [null, null]);
  h.p.capabilities = { canEdit: true }; const s = screen({ provider: h.p, user: { email: 'alba@example.com' }, model: h.model(), memory: { open: '', filter: 'todos', query: '', extra: null, accountId: '', months: 1, tampered: [], stuck: [], within: freshWithin() } }), ids = [...String(OWN_FORMS['own-joined'].open(s)).matchAll(/data-do="movement"[^>]*data-id="(\w+)"/g)].map(m => m[1]); assert.equal(ids.length, 2); assert.ok(ids.every(id => s.find(id)));
});
test('un envío devuelto no extraña: en la otra cuenta se anula', async () => {
  const h = await family(), why = () => joinedPairs(h.model(), PEOPLE).map(g => g.why); await h.put('Bróker', '2027-01-05', 1, 'Intereses'); await h.put('Bróker', '2027-03-10', 1, 'Intereses');
  await h.pair(2000, ['Común', '2027-02-10', 'Alba Müller'], ['Bróker', '2027-02-10', 'Alba Müller', false]); assert.deepEqual(why(), ['bank']);
  await h.pair(2000, ['Bróker', '2027-02-13', 'Alba Müller', false], ['Común', '2027-02-13', 'Alba Müller']); assert.deepEqual(why(), [null, null]);
});
