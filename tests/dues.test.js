// La parte de los ingresos que paga cada persona: cuánto toca, qué está pagado y qué falta. Personas, empresas e importes inventados.
import test from 'node:test'; import assert from 'node:assert/strict';
import { MemoryProvider } from '../src/data/memory.js'; import { newId } from '../src/data/schema.js'; import { buildModel, readData } from '../src/domain/model.js'; import { dueBooks } from '../src/domain/dues.js';
import { deleteMovement, saveMovement } from '../src/usecases/movements.js'; import { closePeriod } from '../src/usecases/closing.js'; import { savePeriodType } from '../src/usecases/planning.js'; import { deleteCategory, joinCategories, saveCategory } from '../src/usecases/categories.js';
import { formatRate, markPaid, parseRate, pinNew, removeDue, saveDue, startDues, strayIncomes, tellPayment, unmarkPaid, untellPayment } from '../src/usecases/dues.js';

const eur = c => Math.round(c * 100);
/** Dos personas con su sueldo en su propia subcategoría y una categoría común para los pagos. */
async function family(today = '2027-06-20') {
  const p = new MemoryProvider({ author: 'alba@example.com', now: () => new Date(`${today}T10:00:00Z`) }); await p.seed();
  const h = { p, get model() { return buildModel(readData(p), today); }, do: c => p.commit(c), cat: n => p.list('Categories').find(c => c.name === n)?.id, one: n => p.getTransactions().find(t => t.description === n) };
  for (const [name, type] of [['Común', 'bank'], ['Bruno', 'bank']]) await p.save('Accounts', { name, type, openingBalance: eur(9000), openingDate: '2026-12-01', currency: 'EUR', liquid: true, status: 'active' });
  const account = n => p.getAccounts().find(a => a.name === n).id;
  for (const [name, kind, parent] of [['Sueldo Alba', 'income', 'Sueldo'], ['Sueldo Bruno', 'income', 'Sueldo'], ['Cuotas', 'expense'], ['Cuota mensual', 'expense', 'Cuotas'], ['Otras cuotas', 'expense', 'Cuotas']]) await h.do(saveCategory(h.model, { id: newId(), name, kind, parentId: parent ? h.cat(parent) : null }));
  h.account = account; const add = (type, description, amount, date, category, more = {}) => h.do(saveMovement(h.model, { type, amount: eur(amount), accountId: account(more.account ?? 'Común'), date, budgetDate: type === 'income' ? h.model.salaries.dateFor({ type, categoryId: category && h.cat(category), description }, date) : date, posted: true, description, categoryId: category && h.cat(category), ...more, account: undefined }));
  h.pay = (who, amount, date) => add('income', `Empresa de ${who}`, amount, date, `Sueldo ${who}`); h.income = (...a) => add('income', ...a); h.paid = (description, amount, date, category = 'Cuota mensual', more) => add('expense', description, amount, date, category, more);
  h.share = (name, more = {}) => h.do(saveDue(h.model, { id: more.id ?? newId(), name, rate: 800, incomes: [h.cat(`Sueldo ${name}`)], category: h.cat('Cuota mensual'), from: '2027-01-01', ...more }));
  h.book = name => dueBooks(h.model).list.find(b => b.name === name); h.months = name => h.book(name).months.map(m => [m.period.name, m.due / 100, (m.paid + m.marked) / 100, m.missing / 100]); h.stray = () => strayIncomes(h.model, dueBooks(h.model)).map(t => t.description);
  h.pays = () => dueBooks(h.model).payments; h.pay1 = d => h.pays().find(x => x.t.description === d); h.tell = (d, who, ...months) => h.do(tellPayment(h.model, h.one(d).id, h.book(who).id, months));
  return h;
}

test('toca un porcentaje de los sueldos de cada mes, y el de final de mes es del siguiente', async () => {
  const h = await family(); await h.pay('Alba', 2000, '2026-12-29'); await h.pay('Alba', 2345.67, '2027-01-28'); await h.pay('Alba', 100, '2027-02-05'); await h.income('Ayuda', 250, '2027-02-10', 'Ayudas'); await h.pay('Bruno', 1500, '2027-02-26'); await h.share('Alba'); await h.share('Bruno');
  assert.deepEqual(h.months('Alba'), [['Enero', 160, 0, 160], ['Febrero', 195.65, 0, 195.65]], 'ni ayudas ni el sueldo de la otra persona'); assert.deepEqual(h.months('Bruno'), [['Marzo', 120, 0, 120]]); assert.equal(h.book('Alba').missing, eur(355.65));
  await h.pay('Alba', 1000, '2027-06-20'); assert.deepEqual(h.months('Alba').at(-1), ['Julio', 80, 0, 80], 'el que ya ha entrado para el mes que viene se ve desde ahora');
});
test('nada sale como pagado hasta que se dice, y lo que no es de un mes son ofrendas', async () => {
  const h = await family(); for (const d of ['2026-12-29', '2027-01-28', '2027-02-26']) await h.pay('Alba', 2000, d); await h.share('Alba'); await h.paid('Entidad Ejemplo', 400, '2027-03-17'); await h.paid('Colecta', 20, '2027-01-03', 'Otras cuotas'); await h.paid('Quiosco', 5, '2027-01-03', 'Ocio');
  assert.equal(h.book('Alba').missing, eur(480)); assert.deepEqual(h.pays().map(p => [p.t.description, p.told, p.aim, p.rest / 100]), [['Entidad Ejemplo', false, true, 400], ['Colecta', false, false, 20]], 'salen todos los de la categoría, también los que no son de la cuota');
  await h.tell('Entidad Ejemplo', 'Alba', '2027-01-01', '2027-02-01'); assert.deepEqual(h.months('Alba').map(m => m[3]), [0, 0, 160]); let p = h.pay1('Entidad Ejemplo'); assert.deepEqual([p.due, p.rest, p.parts.map(x => x.month.period.name)], [eur(320), eur(80), ['Enero', 'Febrero']]);
  await h.tell('Entidad Ejemplo', 'Alba', '2027-03-01'); assert.deepEqual(h.months('Alba').map(m => m[3]), [160, 160, 0], 'se puede corregir'); await h.tell('Entidad Ejemplo', 'Alba'); p = h.pay1('Entidad Ejemplo'); assert.deepEqual([p.told, p.due, p.rest, h.book('Alba').missing], [true, 0, eur(400), eur(480)], 'todo ofrendas');
  await h.do(untellPayment(h.model, p.t.id)); assert.equal(h.pay1('Entidad Ejemplo').told, false);
});
test('un pago que no llega deja el mes por pagar con lo que falta, y otro lo completa', async () => {
  const h = await family(); await h.pay('Alba', 2000, '2026-12-29'); await h.pay('Alba', 2000, '2027-01-28'); await h.share('Alba'); await h.paid('Primero', 200, '2027-02-03'); await h.paid('Segundo', 130, '2027-02-20'); await h.tell('Primero', 'Alba', '2027-01-01', '2027-02-01'); assert.deepEqual(h.months('Alba'), [['Enero', 160, 160, 0], ['Febrero', 160, 40, 120]]);
  await h.tell('Segundo', 'Alba', '2027-02-01'); assert.deepEqual([h.book('Alba').missing, h.pay1('Segundo').due, h.pay1('Segundo').rest], [0, eur(120), eur(10)]); await h.tell('Primero', 'Alba', '2027-01-01', '2027-02-01'); assert.equal(h.pay1('Primero').due, eur(200), 'guardar lo mismo no cambia nada');
  await h.do(untellPayment(h.model, h.one('Segundo').id)); await h.pay('Alba', 2000, '2027-02-26'); await h.paid('Corto', 100, '2027-03-01'); await assert.rejects(async () => h.tell('Corto', 'Alba', '2027-02-01', '2027-03-01'), /no llega para marzo/); await assert.rejects(async () => h.do(tellPayment(h.model, h.one('Corto').id, null, [])), /de quién es/);
});
test('redondear al euro no deja restos, y si cambia el sueldo solo falta la diferencia', async () => {
  const h = await family(); await h.pay('Alba', 2210, '2027-01-28'); await h.share('Alba'); await h.paid('Redondo', 176, '2027-02-20'); await h.tell('Redondo', 'Alba', '2027-02-01'); assert.deepEqual([h.book('Alba').missing, h.book('Alba').months[0].done], [0, true]);
  await h.pay('Alba', 1000, '2027-02-05'); assert.equal(h.book('Alba').missing, eur(80.8)); assert.equal(h.pay1('Redondo').due, eur(176));
});
test('si el pago baja, se borra o ya no es un gasto, el mes vuelve a faltar', async () => {
  const h = await family(); await h.pay('Alba', 2000, '2026-12-29'); await h.pay('Alba', 2000, '2027-01-28'); await h.share('Alba'); await h.paid('Entidad Ejemplo', 320, '2027-02-03'); await h.tell('Entidad Ejemplo', 'Alba', '2027-01-01', '2027-02-01'); assert.equal(h.book('Alba').missing, 0);
  const t = h.one('Entidad Ejemplo'); await h.p.save('Transactions', { ...t, amount: eur(-200) }); assert.deepEqual(h.months('Alba').map(m => m[3]), [0, 120]); await h.do(deleteMovement(h.model, t.id)); assert.equal(h.book('Alba').missing, eur(320)); assert.deepEqual(h.pays(), []);
});
test('propone de quién es cada pago, y se puede cambiar', async () => {
  const h = await family(); await h.income('Empresa de Alba', 2000, '2027-01-28', 'Sueldo Alba'); await h.income('Empresa de Bruno', 1500, '2027-01-28', 'Sueldo Bruno', { account: 'Bruno' }); await h.share('Alba'); await h.share('Bruno'); const who = d => h.book('Alba').id === h.pay1(d).who ? 'Alba' : h.book('Bruno').id === h.pay1(d).who ? 'Bruno' : null;
  await h.paid('Uno', 120, '2027-02-05', undefined, { account: 'Bruno' }); await h.paid('Dos', 50, '2027-02-06'); await h.paid('Tres', 50, '2027-02-07', undefined, { notes: 'Aportación de Bruno' }); assert.deepEqual(['Uno', 'Dos', 'Tres'].map(who), ['Bruno', 'Alba', 'Bruno']);
  await h.tell('Uno', 'Alba', '2027-02-01'); assert.deepEqual([h.book('Alba').missing, h.book('Bruno').missing, who('Uno')], [eur(40), eur(120), 'Alba']); await h.paid('Cuatro', 10, '2027-02-09', undefined, { account: 'Bruno' }); assert.equal(who('Cuatro'), 'Alba', 'vale lo que se dijo de esa cuenta');
  const g = await family(); await g.pay('Alba', 2000, '2027-01-28'); await g.pay('Bruno', 1500, '2027-01-28'); await g.share('Alba'); await g.share('Bruno'); await g.paid('Dudoso', 50, '2027-02-06'); assert.equal(g.pay1('Dudoso').who, null, 'los dos cobran en la misma cuenta: se pregunta');
});
test('un mes se puede marcar como pagado sin movimiento, y quitar la marca', async () => {
  const h = await family(); await h.pay('Alba', 2000, '2026-12-29'); await h.pay('Alba', 2000, '2027-01-28'); await h.share('Alba'); const { id } = h.book('Alba'), before = h.p.getTransactions().length; await h.do(markPaid(h.model, id, '2027-01-01')); assert.deepEqual([h.months('Alba').map(m => m[3]), h.p.getTransactions().length], [[0, 160], before]); assert.throws(() => markPaid(h.model, id, '2027-01-01'), /ya está pagado/);
  await h.do(unmarkPaid(h.model, id, '2027-01-01')); assert.equal(h.book('Alba').missing, eur(320)); await h.paid('Parte', 100, '2027-02-01'); await h.tell('Parte', 'Alba', '2027-01-01'); await h.do(markPaid(h.model, id, '2027-01-01')); assert.deepEqual([h.book('Alba').months[0].marked, h.book('Alba').missing], [eur(60), eur(160)]);
});
test('el pago que se anota desde un mes es suyo, y lo que sobra son ofrendas', async () => {
  const h = await family(); await h.pay('Alba', 2000, '2026-12-29'); await h.pay('Alba', 2100, '2027-01-28'); await h.share('Alba'); const { id } = h.book('Alba');
  const add = async (description, amount, from) => { const changes = saveMovement(h.model, { type: 'expense', amount: eur(amount), accountId: h.p.getAccounts()[0].id, date: '2027-03-01', budgetDate: '2027-03-01', posted: true, description, categoryId: h.cat('Cuota mensual') }); await h.do([...changes, ...pinNew(h.model, { id, from }, changes)]); };
  await add('Nuevo', 180, '2027-02-01'); assert.deepEqual([h.months('Alba').map(m => m[3]), h.pay1('Nuevo').rest], [[160, 0], eur(12)]); await add('Corto', 100, '2027-01-01'); assert.deepEqual(h.months('Alba').map(m => m[3]), [60, 0]);
});
test('un registro de antes no enseña nada pendiente hasta elegir el mes, y sus marcas dejan de contar', async () => {
  const h = await family(); for (const d of ['2026-12-29', '2027-01-28', '2027-02-26']) await h.pay('Alba', 2000, d); await h.paid('Entidad Ejemplo', 160, '2027-02-20'); const old = { name: 'Alba', rate: 800, incomes: [h.cat('Sueldo Alba')], category: h.cat('Cuota mensual'), from: '2027-01-01' };
  await h.do([['cuota:a', JSON.stringify(old)], ['cuota-fuera:a:2027-02-01', '16000 2027-03-01'], [`cuota-pago:${h.one('Entidad Ejemplo').id}`, 'a 2027-01-01']].map(([key, value]) => ({ table: 'Config', op: 'create', record: { key, value } }))); let b = h.book('Alba'); assert.deepEqual([b.ready, b.missing, h.pays()], [false, 0, []]);
  assert.throws(() => startDues(h.model, new Map([['a', '']])), /desde qué mes empieza Alba/); await h.do(startDues(h.model, new Map([['a', '2027-02-01']]))); b = h.book('Alba'); assert.deepEqual([b.ready, h.months('Alba')], [true, [['Febrero', 160, 0, 160], ['Marzo', 160, 0, 160]]], 'enero queda cerrado'); assert.equal(h.pay1('Entidad Ejemplo').told, false);
  await h.do(removeDue(h.model, 'a')); assert.deepEqual(h.p.list('Config').filter(c => c.key.startsWith('cuota')), []);
});
test('al retrasar el mes de inicio, lo dicho de los meses cerrados se conserva', async () => {
  const h = await family(); for (const d of ['2026-12-29', '2027-01-28']) await h.pay('Alba', 2000, d); await h.share('Alba'); await h.paid('Entidad Ejemplo', 320, '2027-02-20'); await h.tell('Entidad Ejemplo', 'Alba', '2027-01-01', '2027-02-01'); const { id } = h.book('Alba'); await h.share('Alba', { id, from: '2027-02-01' });
  const p = h.pay1('Entidad Ejemplo'); assert.deepEqual([p.due, p.rest, p.parts[0].month, h.book('Alba').missing], [eur(320), 0, null, 0]); await h.tell('Entidad Ejemplo', 'Alba'); assert.deepEqual([h.pay1('Entidad Ejemplo').due, h.book('Alba').missing], [eur(160), eur(160)]);
});
test('una devolución se ve, pero no cambia nada sola', async () => {
  const h = await family(); await h.pay('Alba', 2000, '2026-12-29'); await h.share('Alba'); await h.paid('Entidad Ejemplo', 160, '2027-01-04'); await h.tell('Entidad Ejemplo', 'Alba', '2027-01-01'); await h.paid('Devuelto', 160, '2027-01-06', 'Cuota mensual', { refund: true }); assert.deepEqual([h.book('Alba').missing, h.pay1('Devuelto').amount, h.pay1('Devuelto').told], [0, eur(-160), false]);
});
test('un sueldo guardado solo en la categoría principal se avisa, porque no dice de quién es', async () => {
  const h = await family(); await h.pay('Alba', 2000, '2026-12-29'); await h.income('Empresa', 900, '2027-02-26', 'Sueldo'); await h.income('Nómina extra', 300, '2027-02-10', null); await h.income('Venta', 30, '2027-02-10', null); await h.pay('Bruno', 900, '2027-02-26'); assert.deepEqual(h.stray(), []); await h.share('Alba');
  assert.deepEqual(h.stray(), ['Empresa', 'Nómina extra'], 'el de Bruno se dejó fuera a propósito'); await h.share('Alba', { id: h.book('Alba').id, incomes: [h.cat('Sueldo'), h.cat('Sueldo Alba')] }); assert.deepEqual(h.stray(), ['Nómina extra']); assert.deepEqual(h.book('Alba').incomes, [h.cat('Sueldo')]);
});
test('lo que se configura se comprueba, y se puede cambiar o quitar', async () => {
  const h = await family(); await h.pay('Alba', 2000, '2026-12-29'); assert.deepEqual(['10', '7,5 %', '0.25', '100', '0', '101', '5,555', 'x', '-3'].map(parseRate), [1000, 750, 25, 10000, null, null, null, null, null]); assert.deepEqual([1000, 750, 25].map(formatRate), ['10 %', '7,5 %', '0,25 %']);
  await assert.rejects(async () => h.share(''), /de quién/); await assert.rejects(async () => h.share('Alba', { rate: null }), /porcentaje/); await assert.rejects(async () => h.share('Alba', { incomes: [] }), /al menos un ingreso/); await assert.rejects(async () => h.share('Alba', { category: '' }), /categoría de los pagos/);
  await h.share('Alba'); await assert.rejects(async () => h.share('alba'), /Ya hay/); await assert.rejects(async () => h.share('Bruno', { incomes: [h.cat('Sueldo')] }), /ya cuenta para Alba/); const { id } = h.book('Alba'); await h.share('Alba', { id, rate: 1000 }); assert.equal(h.book('Alba').missing, eur(200)); assert.equal(h.p.list('Config').filter(c => c.key.startsWith('cuota:')).length, 1);
  await h.paid('Entidad Ejemplo', 50, '2027-01-04'); await h.tell('Entidad Ejemplo', 'Alba', '2027-01-01'); await h.do(markPaid(h.model, id, '2027-01-01')); await h.do(removeDue(h.model, id)); assert.deepEqual(h.p.list('Config').filter(c => c.key.startsWith('cuota')), []); assert.equal(h.one('Entidad Ejemplo').amount, eur(-50));
  await h.do([{ table: 'Config', op: 'create', record: { key: 'cuota:roto', value: 'x{' } }]); assert.deepEqual(dueBooks(h.model).list, [], 'una fila estropeada no rompe nada');
});
test('al unir categorías se conserva, y no se borra una que se está usando', async () => {
  const h = await family(); await h.pay('Alba', 2000, '2026-12-29'); await h.share('Alba'); assert.throws(() => deleteCategory(h.model, h.cat('Cuota mensual')), /parte del sueldo de Alba/);
  await h.do(joinCategories(h.model, h.cat('Cuota mensual'), h.cat('Otras cuotas'))); assert.equal(h.book('Alba').category, h.cat('Otras cuotas')); await h.share('Bruno', { category: h.cat('Otras cuotas') }); assert.throws(() => joinCategories(h.model, h.cat('Sueldo Alba'), h.cat('Sueldo Bruno')), /personas distintas/);
});
test('en un mes cerrado también se puede decir qué incluye un pago, sin tocar el movimiento', async () => {
  const h = await family(); await h.pay('Alba', 2000, '2026-12-29'); await h.paid('Entidad Ejemplo', 160, '2027-01-04'); await h.share('Alba'); await closePeriod(h.p, h.model, 0); await closePeriod(h.p, h.model, 1); await h.tell('Entidad Ejemplo', 'Alba', '2027-01-01'); assert.deepEqual([h.book('Alba').missing, h.one('Entidad Ejemplo').amount, h.model.drifted(1)], [0, eur(-160), false]);
});
test('con un ciclo propio, los meses son los del ciclo y lo marcado se conserva por su fecha', async () => {
  const h = await family(); await h.do(savePeriodType(h.p.list('Config'), { type: 'customCycle', startDay: 28 })); await h.pay('Alba', 2000, '2027-01-28'); await h.pay('Alba', 1000, '2027-02-26'); await h.share('Alba'); assert.deepEqual(h.book('Alba').months.map(m => [m.period.from, m.due]), [['2027-01-28', eur(160)], ['2027-02-28', eur(80)]]);
});
test('de un pago dividido solo cuenta la parte de esas categorías', async () => {
  const h = await family(); await h.pay('Alba', 2000, '2026-12-29'); await h.share('Alba'); await h.do(saveMovement(h.model, { type: 'expense', amount: eur(300), accountId: h.account('Común'), date: '2027-01-04', budgetDate: '2027-01-04', posted: true, description: 'Pago conjunto', categoryId: h.cat('Ocio'), parts: [{ key: 0, categoryId: h.cat('Cuota mensual'), amount: eur(180) }] }));
  assert.equal(h.pay1('Pago conjunto').amount, eur(180)); await h.tell('Pago conjunto', 'Alba', '2027-01-01'); assert.deepEqual([h.pay1('Pago conjunto').rest, h.book('Alba').missing], [eur(20), 0]);
});
test('pase lo que pase, cada céntimo de un pago está en un mes o en ofrendas', async () => {
  let seed = 7; const any = n => (seed = seed * 48271 % 2147483647) % n, day = m => `2027-0${m}-${String(1 + any(28)).padStart(2, '0')}`;
  for (let round = 0; round < 8; round++) {
    const h = await family(); await h.share('Alba'); await h.share('Bruno'); for (let m = 1; m <= 5; m++) { await h.pay('Alba', 1000 + any(3) * 50, day(m)); await h.pay('Bruno', 1000 + any(3) * 50, day(m)); await h.paid(`P${m}`, [80, 84, 160, 400, 7 + any(90)][any(5)], day(m)); }
    for (let k = 0; k < 8; k++) { const { list, payments } = dueBooks(h.model), b = list[any(2)], p = payments[any(payments.length)], months = b.months.filter(m => (m.missing || p.parts.some(x => x.month === m)) && any(2)).map(m => m.period.from); try { await h.do(tellPayment(h.model, p.t.id, b.id, months)); } catch (e) { assert.match(e.message, /no llega/); } }
    const { list, payments } = dueBooks(h.model); for (const p of payments) assert.equal(p.parts.reduce((n, x) => n + x.amount, 0) + p.rest, p.amount); for (const b of list) for (const m of b.months) assert.ok(m.missing >= 0 && m.paid <= m.due, 'ningún mes recibe de más');
  }
});
