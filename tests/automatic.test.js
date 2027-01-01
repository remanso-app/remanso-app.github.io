// Reservas que apartan su dinero y pagan solas. Personas, importes y categorías inventados.
import test from 'node:test'; import assert from 'node:assert/strict';
import { MemoryProvider } from '../src/data/memory.js'; import { newId } from '../src/data/schema.js'; import { buildModel, readData } from '../src/domain/model.js'; import { DUE } from '../src/domain/automatic.js'; import { breakdown } from '../src/domain/breakdown.js';
import { deleteMovement, reserveBalance, saveMovement } from '../src/usecases/movements.js'; import { contribute, contributeAll, contributeAlways, pendingContributions, release, saveReserve } from '../src/usecases/reserves.js'; import { closePeriod } from '../src/usecases/closing.js'; import { deleteCategory, joinCategories, saveCategory } from '../src/usecases/categories.js'; import { removeDue, saveDue, tellPayment } from '../src/usecases/dues.js';

const eur = c => Math.round(c * 100);
async function family(today = '2027-03-17') {
  const p = new MemoryProvider({ author: 'alba@example.com' }); await p.seed(); let day = today;
  const h = { p, get model() { return buildModel(readData(p), day); }, at: d => { day = d; return h; }, do: c => p.commit(c), cat: n => p.list('Categories').find(c => c.name === n)?.id, one: n => p.getTransactions().find(t => t.description === n),
    get now() { const m = h.model; m.periods.forEach((x, i) => assert.ok(m.live(i).ok, `${x.name} cuadra`)); return m.result(m.current); }, jar: id => reserveBalance(h.model, id) / 100, month: i => h.model.live(i) };
  await p.save('Accounts', { name: 'Común', type: 'bank', openingBalance: eur(12000), openingDate: '2027-01-01', currency: 'EUR', liquid: true, status: 'active' }); h.main = p.getAccounts()[0].id;
  for (const [name, parent] of [['Cuotas'], ['Cuota mensual', 'Cuotas']]) await h.do(saveCategory(h.model, { id: newId(), name, kind: 'expense', parentId: parent ? h.cat(parent) : null }));
  h.move = (type, description, amount, date, category, more = {}) => h.do(saveMovement(h.model, { type, amount: eur(amount), accountId: h.main, date, budgetDate: date, posted: true, description, categoryId: category && h.cat(category), ...more })); h.spend = (...a) => h.move('expense', ...a);
  h.reserve = async (name, { category = null, monthly = 0, initial = 0 } = {}) => { const id = newId(); await h.do(saveReserve(h.model, { id, name, status: 'active', monthlyAmount: Number.isInteger(monthly) ? monthly || null : null }, eur(initial), { category: category && h.cat(category), monthly })); return id; };
  h.tell = (n, ...months) => h.do(tellPayment(h.model, h.one(n).id, 'alba', months));
  h.edit = (id, auto, more = {}) => h.do(saveReserve(h.model, { ...p.get('Reserves', id), ...more }, 0, auto));
  return h;
}

test('aparta cada mes y paga sola los gastos de su categoría, sin guardar apuntes', async () => {
  const h = await family(), id = await h.reserve('Seguros', { category: 'Seguros', monthly: eur(50) }); assert.equal(h.jar(id), 50); assert.equal(h.now.available, eur(-50)); assert.equal(pendingContributions(h.model).length, 0);
  h.at('2027-05-10'); assert.equal(h.jar(id), 150); await h.p.save('Budgets', { categoryId: h.cat('Seguros'), amount: eur(100) }); await h.spend('Seguro anual', 120, '2027-05-04', 'Seguros');
  const r = h.now; assert.deepEqual([r.available, r.resUsed, r.expense, r.reserved, r.budgets[0].left].map(c => c / 100), [-50, 120, 120, 30, 100]); assert.equal(h.p.list('ReserveMovements').length, 0);
  await h.spend('Otro seguro', 80, '2027-05-08', 'Seguros'); assert.deepEqual([h.now.available, h.now.reserved, h.now.budgets[0].left].map(c => c / 100), [-100, 0, 50], 'lo que no alcanza sale del mes');
  await h.do(deleteMovement(h.model, h.one('Seguro anual').id)); assert.equal(h.jar(id), 70);
});
test('no cambia los meses anteriores ni los gastos de antes', async () => {
  const h = await family('2027-03-17'); await h.spend('Febrero', 40, '2027-02-10', 'Seguros'); await h.spend('Marzo', 40, '2027-03-02', 'Seguros'); const before = h.month(1);
  const id = await h.reserve('Seguros', { category: 'Seguros', monthly: eur(50) }); assert.deepEqual(h.month(1), { ...before, reserves: h.month(1).reserves }); assert.equal(h.jar(id), 10); assert.ok(h.now);
  h.at('2027-05-02'); await h.edit(id, null, { monthlyAmount: eur(80) }); assert.equal(h.jar(id), 10 + 50 + 80, 'el importe nuevo vale desde este mes');
});
test('lo apartado a mano antes de activarla no se repite, y lo de después es de más', async () => {
  const h = await family(), id = await h.reserve('Coche'); await h.edit(id, null, { monthlyAmount: eur(50) }); await h.do(contributeAll(h.model)); assert.equal(h.jar(id), 50); await h.edit(id, { category: null, monthly: eur(50) }); assert.equal(h.jar(id), 50); await h.do(contribute(h.model, { reserveId: id, amount: eur(20), source: 'period' })); assert.equal(h.jar(id), 70); h.at('2027-04-01'); assert.equal(h.jar(id), 120); assert.ok(h.now);
  const other = await h.reserve('Viaje'); await h.edit(other, null, { monthlyAmount: eur(30) }); assert.equal(pendingContributions(h.model).length, 1); await h.do(contributeAlways(h.model)); assert.equal(pendingContributions(h.model).length, 0); assert.equal(h.jar(other), 30);
});
test('al desactivarla se conserva lo hecho este mes', async () => {
  const h = await family(), id = await h.reserve('Seguros', { category: 'Seguros', monthly: eur(50) }); await h.spend('Seguro', 30, '2027-03-04', 'Seguros'); const was = h.now;
  await h.edit(id, { category: null, monthly: 0 }); assert.deepEqual([h.now.available, h.now.reserved], [was.available, was.reserved]); h.at('2027-04-05'); assert.equal(h.jar(id), 20); await h.edit(id, { category: h.cat('Seguros'), monthly: eur(50) }); assert.equal(h.jar(id), 70);
  await h.do(release(h.model, { reserveId: id, amount: eur(70), source: 'savings' })); await assert.rejects(async () => h.edit(id, { category: h.cat('Seguros'), monthly: eur(10) }), /ya se ha usado/); await h.edit(id, null, { status: 'closed' }); assert.equal(h.jar(id), 0); h.at('2027-05-05'); assert.equal(h.jar(id), 0); assert.ok(h.now);
});
test('en un gasto manda lo que elige la persona', async () => {
  const h = await family(), id = await h.reserve('Seguros', { category: 'Seguros', monthly: eur(50) }), other = await h.reserve('Coche', { initial: 100 }); await h.spend('Seguro', 30, '2027-03-04', 'Seguros'); const again = more => { const t = h.one('Seguro'); return h.do(saveMovement(h.model, { id: t.id, type: 'expense', amount: -t.amount, accountId: h.main, date: t.bankDate, budgetDate: t.budgetDate, posted: true, description: t.description, categoryId: t.categoryId, ...more })); };
  assert.equal(h.jar(id), 20); await again({ reserveId: '' }); assert.equal(h.jar(id), 50); await again({ reserveId: other }); assert.deepEqual([h.jar(id), h.jar(other)], [50, 70]); await again({ reserveId: 'auto' }); assert.deepEqual([h.jar(id), h.jar(other)], [20, 100]); await again({ reserveId: '' }); await h.do(deleteMovement(h.model, h.one('Seguro').id)); assert.ok(!h.p.list('Config').some(c => c.key.startsWith('sin-reserva:')));
});
test('un pago dividido, una devolución y dos reservas', async () => {
  const h = await family(), id = await h.reserve('Cuotas', { category: 'Cuotas', monthly: eur(100) }), sub = await h.reserve('Mensual', { category: 'Cuota mensual', monthly: eur(40) }); await h.p.save('Budgets', { categoryId: h.cat('Ropa'), amount: eur(200) }); await h.p.save('Budgets', { categoryId: h.cat('Cuotas'), amount: eur(200) });
  await h.spend('Mezcla', 150, '2027-03-05', 'Ropa', { parts: [{ key: 1, categoryId: h.cat('Cuotas'), amount: eur(60) }, { key: 2, categoryId: h.cat('Cuota mensual'), amount: eur(30) }] }); assert.deepEqual([h.jar(id), h.jar(sub)], [40, 10], 'manda la más concreta');
  const left = c => h.now.budgets.find(b => b.categoryId === h.cat(c)).left / 100; assert.deepEqual([left('Ropa'), left('Cuotas')], [140, 200]); assert.ok(breakdown(h.model, h.model.current, 'spent', h.cat('Ropa')).exact); assert.ok(breakdown(h.model, h.model.current, 'apart').exact); assert.ok(breakdown(h.model, h.model.current, 'used').exact);
  await h.spend('Vuelve', 60, '2027-03-09', 'Cuotas', { refund: true }); assert.equal(h.jar(id), 100); assert.equal(h.now.available, eur(-140 - 60)); await assert.rejects(async () => h.reserve('Repetida', { category: 'Cuotas' }), /ya la paga/);
});
test('un gasto fijo previsto de su categoría no compromete el mes', async () => {
  const h = await family('2027-03-05'); await h.reserve('Seguros', { category: 'Seguros', monthly: eur(50), initial: 100 }); await h.p.save('RecurringExpenses', { name: 'Seguro', amount: eur(170), frequency: 'yearly', nextDate: '2027-03-20', startDate: '2027-03-20', accountId: h.main, categoryId: h.cat('Seguros') }); assert.equal(h.now.committed, eur(20));
  const [o] = h.now.due; await h.do(saveMovement(h.model, { ...o, id: undefined, amount: eur(170), date: '2027-03-05', posted: true, reserveId: 'auto' })); assert.deepEqual([h.now.committed, h.now.reserved, h.now.available], [0, 0, eur(-70)]);
});
test('según el sueldo: aparta lo que toca y un pago de varios meses sale de la reserva', async () => {
  const h = await family('2027-01-20'); await h.do(saveDue(h.model, { id: 'alba', name: 'Alba', rate: 800, incomes: [h.cat('Sueldo')], category: h.cat('Cuota mensual'), from: '2027-01-01' })); await assert.rejects(async () => h.reserve('Ropa', { category: 'Ropa', monthly: DUE }), /Donaciones/);
  const id = await h.reserve('Cuotas', { category: 'Cuotas', monthly: DUE }); assert.equal(h.jar(id), 0); for (const [i, n] of [1000, 2000, 1500, 1000, 1000].entries()) { h.at(`2027-0${i + 1}-20`); await h.move('income', `Sueldo ${i}`, n, `2027-0${i + 1}-02`, 'Sueldo'); }
  assert.equal(h.jar(id), 520); assert.equal(h.now.available, eur(1000 - 80)); await h.spend('Cinco meses', 560, '2027-05-20', 'Cuotas'); assert.deepEqual([h.jar(id), h.now.available], [520, eur(1000 - 80 - 560)], 'nada sale de la reserva hasta decir qué incluye');
  await h.tell('Cinco meses', ...[1, 2, 3, 4, 5].map(m => `2027-0${m}-01`)); assert.equal(h.jar(id), 0); assert.equal(h.now.available, eur(880), 'el mes solo lleva lo suyo y las ofrendas'); assert.ok(h.now);
  h.at('2027-06-20'); await h.do(contribute(h.model, { reserveId: id, amount: eur(5), source: 'period' })); await h.move('income', 'Sueldo 6', 1000, '2027-06-02', 'Sueldo'); await h.do(removeDue(h.model, 'alba')); assert.equal(h.jar(id), 85, 'al quitar el registro se queda lo apartado'); assert.ok(h.now);
});
test('lo adelantado con dinero del mes no se aparta otra vez', async () => {
  const h = await family('2027-01-20'); await h.do(saveDue(h.model, { id: 'alba', name: 'Alba', rate: 1000, incomes: [h.cat('Sueldo')], category: h.cat('Cuota mensual'), from: '2027-01-01' })); const id = await h.reserve('Cuotas', { category: 'Cuota mensual', monthly: DUE });
  await h.move('income', 'Uno', 1000, '2027-01-02', 'Sueldo'); await h.spend('Dos meses', 200, '2027-01-10', 'Cuota mensual'); assert.equal(h.jar(id), 100); h.at('2027-02-20'); await h.move('income', 'Dos', 1000, '2027-02-02', 'Sueldo'); assert.equal(h.jar(id), 200); await h.tell('Dos meses', '2027-01-01', '2027-02-01'); assert.equal(h.jar(id), 0); h.at('2027-03-20'); await h.move('income', 'Tres', 1000, '2027-03-02', 'Sueldo'); assert.equal(h.jar(id), 100); assert.ok(h.now);
});
test('cierres, uniones de categorías y borrado', async () => {
  const h = await family(), id = await h.reserve('Seguros', { category: 'Seguros', monthly: eur(50) }); await h.spend('Seguro', 30, '2027-03-04', 'Seguros'); h.at('2027-04-03'); for (const i of [0, 1, 2]) await closePeriod(h.p, h.model, i); assert.equal(h.model.result(2).reserved, eur(20)); assert.equal(h.jar(id), 70); assert.ok(breakdown(h.model, 2, 'jar-out', id).exact);
  await h.spend('Cuota', 10, '2027-04-02', 'Cuotas'); await h.do(saveReserve(h.model, { id: newId(), name: 'Cuotas', status: 'active' }, 0, { category: h.cat('Cuotas'), monthly: 0 })); assert.throws(() => deleteCategory(h.model, h.cat('Cuotas')), /subcategorías/); await h.do(deleteCategory(h.model, h.cat('Cuota mensual'))); assert.throws(() => deleteCategory(h.model, h.cat('Cuotas')), /reserva/); assert.throws(() => joinCategories(h.model, h.cat('Cuotas'), h.cat('Seguros')), /reservas distintas/);
  await h.do(joinCategories(h.model, h.cat('Cuotas'), h.cat('Ropa'))); await h.spend('Abrigo', 5, '2027-04-03', 'Ropa'); assert.equal([...h.model.solo.values()].filter(x => x.category === h.cat('Ropa')).length, 1); assert.ok(h.now);
});
test('una fila estropeada a mano en la hoja no rompe nada', async () => {
  const h = await family(), id = await h.reserve('Seguros', { category: 'Seguros', monthly: eur(50) }), row = h.p.list('Config').find(c => c.key.startsWith('reserva-sola:')); await h.p.save('Config', { ...row, value: '{nada' }); assert.equal(h.jar(id), 0); assert.ok(h.now);
});
