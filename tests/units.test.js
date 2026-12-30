// Compras de valores: una a una en su cuenta, con la cantidad y el precio. Todos los datos son inventados.
import test from 'node:test'; import assert from 'node:assert/strict';
import { MemoryProvider } from '../src/data/memory.js'; import { buildModel, readData } from '../src/domain/model.js'; import { saveMovement } from '../src/usecases/movements.js'; import { importChanges } from '../src/usecases/importing.js';
import { besideBuys } from '../src/domain/history.js'; import { planImport } from '../src/import/match.js'; import { readBrokerExport } from '../src/import/broker.js'; import { unitsIn, unitsText } from '../src/domain/units.js'; import { formatMoney } from '../src/domain/money.js';
globalThis.ResizeObserver ??= class { observe() {} disconnect() {} }; globalThis.self ??= globalThis; globalThis.dispatchEvent ??= () => true; globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} }); globalThis.document ??= { addEventListener() {}, documentElement: { dataset: {} }, querySelector: () => null };
const { screen } = await import('../src/ui/screen.js'), { accountMoves, TOGETHER } = await import('../src/ui/accounts.js'), { freshWithin } = await import('../src/ui/find.js');

const HEAD = ['date', 'account_type', 'category', 'type', 'name', 'shares', 'price', 'amount', 'fee', 'tax', 'currency', 'transaction_id'], buy = (date, amount, shares, price, id) => [date, 'DEFAULT', 'TRADING', amount < 0 ? 'BUY' : 'SELL', 'Fondo Ejemplo', shares, price, String(amount), '', '', 'EUR', id];
const ROWS = [buy('2027-03-02', -50, '0.432100', '115.700000', 'a'), buy('2027-03-09', -50, '0.430000', '116.279100', 'b')], bare = ROWS.map(r => r.map((c, i) => i === 5 || i === 6 ? '' : c));
async function family() {
  const p = new MemoryProvider({ author: 'alba@example.com' }); await p.seed(); const model = () => buildModel(readData(p), '2027-03-17'), id = n => p.getAccounts().find(a => a.name === n).id;
  for (const [name, type] of [['Común', 'bank'], ['Bróker', 'bank'], ['Fondo', 'investment']]) await p.save('Accounts', { name, type, openingBalance: 100000, openingDate: '2027-01-01', currency: 'EUR', liquid: type === 'bank', status: 'active' });
  await p.commit(saveMovement(model(), { type: 'transfer', amount: 5000, accountId: id('Común'), toAccountId: id('Bróker'), date: '2027-03-01', budgetDate: '2027-03-01', posted: true, description: 'Aportación' }));
  const plan = rows => planImport(model(), { statement: readBrokerExport(HEAD, rows), accountId: id('Bróker'), investmentId: id('Fondo') }), bring = async rows => { const x = plan(rows); await p.commit(importChanges(model(), x).changes); return x.rows.map(r => r.state); };
  const view = n => { p.capabilities = { canEdit: true }; const s = screen({ provider: p, user: { email: 'alba@example.com' }, model: model(), memory: { open: '', filter: 'todos', query: '', extra: null, accountId: n === TOGETHER ? n : id(n), months: 1, tampered: [], stuck: [], within: freshWithin() } }); return String(accountMoves(s)); };
  return { p, plan, bring, view, balances: () => model().accounts.map(a => a.balance) };
}

test('la cantidad y el precio se escriben y se leen igual', () => {
  assert.deepEqual([unitsText(432100, 115700000), unitsText(-1000000, 50000000), unitsText(1234500000, null), unitsText(null, 1)], ['0,4321 títulos a 115,70 €', '1 título a 50,00 €', '1.234,5 títulos', '']);
  assert.deepEqual([unitsIn('Algo. 0,4321 títulos a 115,70 €. Otra cuenta: ABCDEFGHIJ'), unitsIn('1.234,5 títulos'), unitsIn(null), unitsIn('Entradas de cine')], ['0,4321 títulos a 115,70 €', '1.234,5 títulos', '', '']);
});
test('en la cuenta del banco cada compra sale por separado con su signo, y lo que entra, en verde', async () => {
  const h = await family(); await h.bring(ROWS); const seen = h.view('Bróker'); assert.equal(seen.match(/Compra de Fondo Ejemplo/g).length, 2); assert.equal(seen.split(formatMoney(-5000)).length - 1, 2); assert.ok(seen.includes(`<span class="num pos">+${formatMoney(5000)}`)); assert.match(seen, /0,4321 títulos a 115,70 €/); assert.doesNotMatch(seen, /Inversiones/);
  assert.match(h.view('Fondo'), /0,4321 títulos a 115,70 €/); const all = h.view(TOGETHER); assert.match(all, /2 movimientos, con lo que ha cambiado su valor/); assert.doesNotMatch(all, /Compra de/); assert.doesNotMatch(all, /pos">\+/, 'entre cuentas juntas no entra nada');
});
test('importar otra vez el archivo completa la cantidad y el precio, sin repetir compras ni tocar saldos', async () => {
  const h = await family(); await h.bring(bare); const before = h.balances(), n = h.p.list('Transactions').length; assert.doesNotMatch(h.view('Bróker'), /títulos/);
  assert.deepEqual(await h.bring(ROWS), ['note', 'note']); assert.deepEqual([h.balances(), h.p.list('Transactions').length], [before, n]); assert.match(h.view('Bróker'), /0,43 títulos a 116,2791 €/); assert.deepEqual(h.plan(ROWS).rows.map(r => r.state), ['known', 'known']);
  const t = h.p.list('Transactions').find(x => x.notes?.startsWith('0,43 ')); await h.p.save('Transactions', { ...t, notes: 'Mi nota' }); assert.deepEqual(await h.bring(ROWS), ['known', 'note']); assert.ok(h.p.get('Transactions', t.id).notes.startsWith('Mi nota. 0,43 títulos'));
});
test('lo que entra va justo debajo de la compra que se hace con ello', () => {
  const t = (id, bankDate, amount, buy = false) => ({ id, bankDate, amount, buy }), order = list => besideBuys(list, x => x.buy).map(x => x.id).join(' ');
  assert.equal(order([t('compra2', '2027-03-10', -50, true), t('café', '2027-03-09', -3), t('entra2', '2027-03-08', 50), t('compra1', '2027-03-03', -50, true), t('pan', '2027-03-02', -2), t('entra1', '2027-03-01', 50)]), 'compra2 entra2 café compra1 entra1 pan');
  assert.equal(order([t('entra', '2027-03-02', 50), t('compra', '2027-03-02', -50, true)]), 'compra entra', 'el mismo día');
  const apart = [t('después', '2027-03-20', 50), t('compra', '2027-03-15', -50, true), t('otro', '2027-03-14', 49), t('lejos', '2027-03-01', 50)]; assert.equal(order(apart), 'después compra otro lejos'); assert.equal(order([t('gasto', '2027-03-03', -50), t('x', '2027-03-02', 1), t('entra', '2027-03-01', 50)]), 'gasto x entra', 'un gasto no es una compra de valores');
});
