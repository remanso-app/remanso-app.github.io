// Ingresos estimados en la previsión. Familia, empresas e importes inventados.
import test from 'node:test'; import assert from 'node:assert/strict';
import { MemoryProvider } from '../src/data/memory.js'; import { buildModel, readData } from '../src/domain/model.js'; import { estimateIncome, forecast } from '../src/domain/forecast.js';
import { saveMovement } from '../src/usecases/movements.js';

const eur = c => c * 100;
/** Una cuenta desde enero de 2027. Hoy es 17 de agosto: julio es el último mes terminado. */
async function family(today = '2027-08-17') {
  const p = new MemoryProvider({ author: 'alba@example.com' }); await p.seed();
  const h = { p, get model() { return buildModel(readData(p), today); }, cat: n => p.list('Categories').find(c => c.name === n).id };
  for (const [name, type] of [['Común', 'bank'], ['Ahorro', 'savings']]) await p.save('Accounts', { name, type, openingBalance: eur(5000), openingDate: '2027-01-01', currency: 'EUR', liquid: true, status: 'active' });
  const id = n => p.getAccounts().find(a => a.name === n).id;
  h.gain = (amount, date, category = 'Sueldo', description = 'Ingreso') => p.commit(saveMovement(h.model, { type: 'income', amount: eur(amount), accountId: id('Común'), date, budgetDate: date, posted: true, description, categoryId: category && h.cat(category) }));
  h.move = (amount, date) => p.commit(saveMovement(h.model, { type: 'transfer', amount: eur(amount), accountId: id('Ahorro'), toAccountId: id('Común'), date, budgetDate: date, posted: true, description: 'Pase' }));
  h.rule = (amount, startDate) => p.save('IncomeRules', { name: 'Sueldo fijo', amount: eur(amount), startDate, day: +startDate.slice(8), frequency: 'monthly', accountId: id('Común'), categoryId: h.cat('Sueldo') });
  h.year = async () => { for (const [i, n] of [900, 2000, 2400, 2100, 2300, 1800, 2200].entries()) await h.gain(n, `2027-0${i + 1}-05`); };
  h.guess = () => { const g = estimateIncome(h.model); return g && [g.low / 100, g.usual / 100, g.lowName, g.months]; };
  h.ends = key => { const m = h.model, g = estimateIncome(m); return forecast(m.counted, m.result(m.current), m.periods[m.current], { months: 2, income: { amount: g[key], regular: g.regular } }).map(x => x.end / 100); };
  return h;
}

test('usa el mes más bajo y la mediana de los seis últimos meses terminados, sin el primero', async () => {
  const h = await family(); await h.year(); assert.deepEqual(h.guess(), [1800, 2150, 'Junio', 6]);
  await h.gain(100, '2027-08-05'); assert.deepEqual(h.guess(), [1800, 2150, 'Junio', 6], 'el mes actual no cuenta');
});
test('cuenta lo que entra todos los meses, pero no traspasos, bonificación ni ingresos sueltos', async () => {
  const h = await family(); await h.year(); await h.move(700, '2027-06-08'); await h.gain(500, '2027-06-09', 'Otros ingresos', 'Venta'); await h.gain(8, '2027-06-10', null, 'Bonificación de la tarjeta'); await h.gain(60, '2027-06-11', null, 'Regalo'); assert.deepEqual(h.guess(), [1800, 2150, 'Junio', 6]);
  for (const m of [2, 3, 4, 6, 7]) await h.gain(250, `2027-0${m}-10`, 'Ayudas'); assert.deepEqual(h.guess(), [2050, 2325, 'Junio', 6], 'puede faltar una vez');
});
test('un mes sin importar no baja el mínimo, y con menos de tres no se estima', async () => {
  const h = await family(); for (const m of [2, 3]) await h.gain(2000, `2027-0${m}-05`); assert.equal(h.guess(), null); await h.gain(1900, '2027-06-05'); assert.deepEqual(h.guess(), [1900, 2000, 'Junio', 3]);
});
test('la previsión sube con lo estimado y en el mes actual solo añade lo que falta por llegar', async () => {
  const h = await family(); await h.year(); const total = 10000 + 13700; assert.deepEqual(h.ends('low'), [1, 2, 3].map(n => total + 1800 * n)); assert.deepEqual(h.ends('usual'), [1, 2, 3].map(n => total + 2150 * n));
  await h.gain(1500, '2027-08-05'); assert.deepEqual(h.ends('low'), [1, 2, 3].map(n => total + 1800 * n)); await h.gain(1000, '2027-08-06'); assert.deepEqual(h.ends('low'), [0, 1, 2].map(n => total + 2500 + 1800 * n), 'ya ha entrado más');
});
test('un ingreso fijo no se suma dos veces: vale el mayor', async () => {
  const h = await family(); await h.year(); const total = 23700; await h.rule(1000, '2027-08-20'); assert.deepEqual(h.ends('low'), [1, 2, 3].map(n => total + 1800 * n));
  await h.p.save('IncomeRules', { ...h.p.list('IncomeRules')[0], amount: eur(2000) }); assert.deepEqual(h.ends('low'), [1, 2, 3].map(n => total + 2000 * n)); assert.deepEqual(h.ends('usual'), [1, 2, 3].map(n => total + 2150 * n));
});
test('la estimación solo está en la previsión: ni pendientes ni «Disponible hoy»', async () => {
  const h = await family(); await h.year(); const m = h.model, r = m.result(m.current); assert.ok(estimateIncome(m)); assert.deepEqual([r.due.length, r.ahead.length, r.expected, r.available], [0, 0, 0, 0]);
});
