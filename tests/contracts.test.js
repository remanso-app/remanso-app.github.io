// Contratos que trae un archivo de varios bancos, propuestos como gastos fijos. Todos los datos son inventados.
import test from 'node:test'; import assert from 'node:assert/strict';
import { MemoryProvider } from '../src/data/memory.js'; import { buildModel, readData } from '../src/domain/model.js'; import { contractsIn, howOften, saveContracts } from '../src/usecases/contracts.js'; import { saveRule } from '../src/usecases/planning.js'; import { SKIP } from '../src/usecases/gathered.js';

const row = (date, payee, amount, id, turn = '', more = {}) => ({ date, payee, text: '', kind: '', amount, pair: 'casa|x', own: false, contract: id, turn, ...more }), T = '2027-03-17';
async function family() {
  const p = new MemoryProvider({ author: 'alba@example.com' }); await p.seed(); const h = { p, get model() { return buildModel(readData(p), T); }, do: c => p.commit(c), id: n => p.getAccounts().find(a => a.name === n).id, cat: n => p.list('Categories').find(c => c.name === n)?.id };
  for (const name of ['Común', 'Otra']) await p.save('Accounts', { name, type: 'bank', openingBalance: 100000, openingDate: '2027-01-01', currency: 'EUR', liquid: true, status: 'active' });
  h.find = (rows, who = h.id('Común')) => contractsIn(h.model, { accounts: [{ key: 'a', statement: { rows } }] }, new Map([['a', who]]), new Map([['casa|x', `c:${h.cat('Vivienda')}`]])); return h;
}
test('cada cuánto se paga: por la palabra del archivo o por las fechas', () => {
  for (const [t, f] of [['wöchentlich', 'weekly'], ['monatlich', 'monthly'], ['Zweimonatlich', 'bimonthly'], ['vierteljährlich', 'quarterly'], ['halbjährlich', 'halfyearly'], ['jaehrlich', 'yearly'], ['zweiwöchentlich', null]]) assert.equal(howOften(t, []), f, t);
  assert.equal(howOften('', ['2027-01-05', '2027-02-04', '2027-03-05']), 'monthly'); assert.equal(howOften('raro', ['2026-03-05', '2027-03-06']), 'yearly'); assert.equal(howOften('', ['2027-03-05']), null); assert.equal(howOften('', ['2027-03-01', '2027-03-15']), null);
});
test('se propone el último importe, la próxima fecha y la categoría', async () => {
  const h = await family(), { fresh, have, unclear } = h.find([row('2027-01-05', 'Gimnasio Sol', -2000, 'c1', 'monatlich'), row('2027-03-05', 'Gimnasio Sol', -2500, 'c1', 'monatlich'), row('2027-03-10', 'Sueldo', 90000, 'c2', 'monatlich'), row('2027-03-01', 'Café', -300, ''), row('2026-09-01', 'Dado de baja', -900, 'c3', 'monatlich'), row('2027-03-02', 'Misterio', -100, 'c4'), row('2027-03-03', 'Traspaso', -100, 'c5', 'monatlich', { own: true })]);
  assert.deepEqual(fresh.map(({ name, amount, frequency, next, accountId, categoryId, twin }) => [name, amount, frequency, next, accountId, categoryId, twin]), [['Gimnasio Sol', 2500, 'monthly', '2027-04-05', h.id('Común'), h.cat('Vivienda'), null]]); assert.deepEqual(have, []); assert.deepEqual(unclear, ['Misterio']);
  await h.do(saveContracts(h.model, fresh)); const [r] = h.model.data.recurringExpenses; assert.deepEqual([r.name, r.amount, r.nextDate, r.frequency], ['Gimnasio Sol', 2500, '2027-04-05', 'monthly']); assert.deepEqual([h.find([row('2027-03-05', 'Gimnasio Sol', -2500, 'c1', 'monatlich')]).fresh.length, h.find([row('2027-03-05', 'Gimnasio Sol', -2500, 'c1', 'monatlich')]).have], [0, ['Gimnasio Sol']], 'no se propone dos veces');
});
test('uno parecido a otro que ya está se avisa, y no se da por el mismo', async () => {
  const h = await family(); await h.do(saveRule(h.model, 'expense', { name: 'Alquiler', amount: 80000, frequency: 'monthly', next: '2027-04-01', endDate: null, accountId: h.id('Común'), categoryId: h.cat('Vivienda') }));
  const [x] = h.find([row('2027-03-01', 'Inmobiliaria Norte', -81000, 'c1', 'monatlich')]).fresh; assert.equal(x.twin, 'Alquiler'); assert.equal(h.find([row('2027-03-01', 'Seguro del hogar', -1500, 'c2', 'monatlich')]).fresh[0].twin, null);
});
test('uno por contrato aunque cambie de cuenta, y nada de las que no se traen', async () => {
  const h = await family(), rows = [row('2027-03-01', 'Zeta Kappa', -3000, 'c1', 'monatlich')]; assert.equal(h.find(rows, SKIP).fresh.length, 0);
  const both = contractsIn(h.model, { accounts: [{ key: 'a', statement: { rows: [row('2027-02-01', 'Zeta Kappa', -2900, 'c1', 'monatlich')] } }, { key: 'b', statement: { rows } }] }, new Map([['a', h.id('Común')], ['b', h.id('Otra')]]), new Map()); assert.deepEqual(both.fresh.map(x => [x.accountId, x.amount, x.categoryId]), [[h.id('Otra'), 3000, null]]);
});
