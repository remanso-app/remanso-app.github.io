// Viajes: gastos que se pagan en unos meses y son para otro. Todos los datos son inventados.
import test from 'node:test'; import assert from 'node:assert/strict';
import { MemoryProvider } from '../src/data/memory.js'; import { newId } from '../src/data/schema.js'; import { buildModel, readData } from '../src/domain/model.js'; import { breakdown } from '../src/domain/breakdown.js'; import { tripBook, tripCost } from '../src/domain/trips.js';
import { deleteMovement, saveMovement } from '../src/usecases/movements.js'; import { closePeriod } from '../src/usecases/closing.js'; import { markTrip, proposeTrips, removeTrip, saveTrip, settleTrips } from '../src/usecases/trips.js'; import { soundsAbroad, soundsLikeTravel } from '../src/import/travel.js'; import { boughtOn, byCard, withCard } from '../src/import/card.js'; import { cells, pickDay } from '../src/domain/range.js'; import { importChanges } from '../src/usecases/importing.js'; import { planImport } from '../src/import/match.js';

const eur = c => Math.round(c * 100), DAY = '2027-03-17';
async function family() {
  const p = new MemoryProvider({ author: 'alba@example.com' }); await p.seed(); await p.save('Accounts', { name: 'Común', type: 'bank', openingBalance: eur(5000), openingDate: '2027-01-01', currency: 'EUR', liquid: true, status: 'active' });
  const h = { p, get model() { return buildModel(readData(p), DAY); }, do: c => p.commit(c), account: p.getAccounts()[0].id, find: id => p.list('Transactions').find(t => t.id === id), keys: k => p.list('Config').filter(r => r.key.startsWith(k)).length };
  h.pay = async (amount, date, description, more = {}) => { const id = newId(); await h.do(saveMovement(h.model, { id, type: 'expense', amount: eur(amount), accountId: h.account, date, budgetDate: date, posted: date <= DAY, description, ...more })); return id; };
  h.trip = async (name, from, to) => { const id = newId(); await h.do(saveTrip(h.model, { id, name, from, to })); return id; };
  h.tag = async (id, trip) => h.do(markTrip(h.model, h.find(id), trip)); h.of = id => tripBook(h.model.data.config).of(h.find(id))?.id ?? null; h.ideas = () => proposeTrips(h.model).map(x => [x.t.id, x.trip.id]);
  h.cost = id => tripCost(h.model, tripBook(h.model.data.config).list.find(x => x.id === id)); h.part = (i, key) => { const b = breakdown(h.model, i, key); assert.ok(b.exact, key); return b.total; }; return h;
}
test('un viaje pagado en varios meses: cada gasto sigue en su mes, separado, y el viaje tiene su total', async () => {
  const h = await family(), trip = await h.trip('Costa', '2027-03-10', '2027-03-20'), hotel = await h.pay(300, '2027-02-05', 'Alojamiento'), food = await h.pay(40, '2027-03-12', 'Mercado'), back = await h.pay(50, '2027-03-13', 'Alojamiento', { refund: true }), later = await h.pay(25, '2027-03-19', 'Museo'); await h.pay(90, '2027-02-06', 'Mercado');
  const before = [1, 2].map(i => h.model.result(i)); for (const id of [hotel, food, back, later]) await h.tag(id, trip);
  assert.deepEqual([1, 2].map(i => h.model.result(i)), before, 'marcar un viaje no cambia ninguna cifra'); assert.deepEqual([h.part(1, 'expense'), h.part(1, 'daily'), h.part(1, 'trips')], [eur(390), eur(90), eur(300)]); assert.deepEqual([h.part(2, 'daily'), h.part(2, 'trips')], [0, eur(-10)]);
  const c = h.cost(trip); assert.deepEqual([c.paid, c.waiting, c.total], [eur(290), eur(25), eur(315)]); assert.deepEqual(c.months.map(m => [m.period.name, m.amount]), [['Febrero', eur(300)], ['Marzo', eur(-10)]]); assert.equal(c.rows.length, 4);
});
test('se puede marcar un gasto de un mes ya cerrado sin tocar el cierre', async () => {
  const h = await family(), hotel = await h.pay(300, '2027-01-05', 'Hotel'); await closePeriod(h.p, h.model, 0); const trip = await h.trip('Costa', '2027-03-10', '2027-03-20'); await h.tag(hotel, trip); assert.equal(h.model.drifted(0), false); assert.deepEqual([h.part(0, 'daily'), h.part(0, 'trips')], [0, eur(300)]);
});
test('propone reservas y vuelos antes del viaje, y lo del extranjero solo en sus fechas', async () => {
  const h = await family(), booking = await h.pay(200, '2027-01-20', 'Booking.com'), abroad = await h.pay(30, '2027-03-12', 'Tienda', { notes: 'TIENDA//ROMA/IT' }), early = await h.pay(30, '2027-02-12', 'Tienda', { notes: 'TIENDA//ROMA/IT' }), home = await h.pay(30, '2027-03-13', 'Mercado'); assert.deepEqual(h.ideas(), [], 'sin viajes no propone nada');
  const late = await h.trip('Montaña', '2027-07-01', '2027-07-10'), trip = await h.trip('Costa', '2027-03-10', '2027-03-20'); assert.deepEqual(h.ideas().sort(), [[booking, trip], [abroad, trip], [home, trip]].sort(), 'para el primero que viene; lo anotado en sus fechas, también'); assert.ok(early);
  // Lo que no se marca no se vuelve a proponer para ese viaje, pero sí para otro.
  await h.do(settleTrips(h.model, proposeTrips(h.model).map(x => [x.trip.id, x.t.id]), [[trip, abroad], [trip, home]])); assert.deepEqual([h.of(abroad), h.of(home), h.of(booking)], [trip, trip, null]); assert.deepEqual(h.ideas(), [[booking, late]]); await h.do(settleTrips(h.model, [[late, booking]], [])); assert.deepEqual(h.ideas(), []);
  // Quitarlo a mano tampoco lo vuelve a proponer.
  await h.tag(abroad, ''); assert.equal(h.of(abroad), null); assert.deepEqual(h.ideas(), []); await h.tag(home, ''); assert.deepEqual(h.ideas(), []); const later = await h.pay(5, '2027-03-05', 'Mercado'); await h.do(markTrip(h.model, h.find(later), trip)); await h.tag(later, ''); assert.equal(h.keys(`de-viaje:${later}`), 0, 'si no se iba a proponer, no apunta nada');
});
test('quitar el viaje a mano vale para todos los que hay, no solo para el que tenía', async () => {
  const h = await family(), costa = await h.trip('Costa', '2027-03-10', '2027-03-20'), verano = await h.trip('Verano', '2027-07-01', '2027-07-10'), id = await h.pay(99, '2027-03-12', 'Ryanair'); assert.deepEqual(h.ideas(), [[id, costa]]);
  await h.tag(id, verano); await h.tag(id, ''); assert.deepEqual(h.ideas(), []); await h.do(removeTrip(h.model, verano)); assert.deepEqual(h.ideas(), []); const nuevo = await h.trip('Otro', '2027-03-12', '2027-03-14'); assert.deepEqual(h.ideas(), [[id, nuevo]]);
});
test('un gasto fijo o de otro tipo no se propone', async () => {
  const h = await family(); await h.trip('Costa', '2027-03-10', '2027-03-20'); await h.do(saveMovement(h.model, { type: 'income', amount: 100, accountId: h.account, date: '2027-03-12', budgetDate: '2027-03-12', posted: true, description: 'Hotel' })); const rule = await h.p.save('RecurringExpenses', { name: 'Hotel', amount: 100, frequency: 'monthly', nextDate: '2027-03-12', accountId: h.account, startDate: '2027-03-12' }); await h.pay(1, '2027-03-12', 'Hotel', { recurringExpenseId: rule.id, expectedDate: '2027-03-12' }); assert.deepEqual(h.ideas(), []);
});
test('borrar el viaje conserva sus gastos; borrar el gasto quita su marca', async () => {
  const h = await family(), trip = await h.trip('Costa', '2027-03-10', '2027-03-20'), a = await h.pay(10, '2027-03-11', 'Museo'), b = await h.pay(20, '2027-03-12', 'Museo'); await h.tag(a, trip); await h.tag(b, trip); assert.deepEqual(markTrip(h.model, h.find(a), trip), []); await h.do(deleteMovement(h.model, a)); assert.equal(h.keys('de-viaje:'), 1);
  await h.do(saveTrip(h.model, { id: trip, name: 'Costa sur', from: '2027-03-09', to: '2027-03-20' })); assert.equal(tripBook(h.model.data.config).of(h.find(b)).name, 'Costa sur'); await h.do(removeTrip(h.model, trip)); assert.equal(h.keys('viaje:') + h.keys('de-viaje:'), 0); assert.ok(h.find(b));
});
test('comprueba los datos del viaje y aguanta una hoja cambiada a mano', async () => {
  const h = await family(), bad = (x, at) => assert.throws(() => saveTrip(h.model, { id: newId(), name: 'Costa', from: '2027-03-10', to: '2027-03-20', ...x }), e => e.at === at); bad({ name: ' ' }, 'tripName'); bad({ from: '' }, 'tripFrom'); bad({ to: '2027-03-09' }, 'tripTo');
  assert.deepEqual(tripBook({ 'viaje:a': 'nada', 'viaje:b': '{}', 'viaje:c': '{"name":"x","from":"2027-03-10","to":"ayer"}', 'viaje:d': 'null' }).list, []); assert.equal(tripBook({ 'de-viaje:t': 'zzz' }).of({ id: 't', type: 'expense' }), null);
});
test('reconoce reservas, vuelos y pagos en el extranjero', () => {
  const t = (merchant, notes = '') => ({ merchant, description: 'x', notes }); for (const x of ['BOOKING.COM', 'Booking com Amsterdam', 'Airbnb', 'Ryanair', 'HOTEL AZUL', 'Vueling']) assert.ok(soundsLikeTravel(t(x)), x); for (const x of ['Mercado', 'Deutsche Bahn', 'Condoruniform']) assert.ok(!soundsLikeTravel(t(x)), x);
  for (const x of ['TIENDA//PORTO/PT 2027-03-12', 'TIENDA ATENAS GRC', 'Kurs 1,0523 CHF 20,00', 'Entgelt Auslandseinsatz']) assert.ok(soundsAbroad(t('Tienda', x)), x); assert.ok(soundsAbroad(t('Mercadona'))); for (const x of ['TIENDA//BERLIN/DE', 'TIENDA BERLIN DEU', 'Ihr Einkauf bei Tienda', 'EUR 20,00']) assert.ok(!soundsAbroad(t('Tienda', x)), x);
});
test('lo pagado con tarjeta va al viaje de sus fechas, sin guardar nada', async () => {
  const h = await family(), pay = (d, notes, name = 'Tienda') => h.pay(10, d, name, { notes }), inside = await pay('2027-03-12', 'NR XXXX 1234 KAUFUMSATZ 11.03'), late = await pay('2027-03-16', 'KAUFUMSATZ 14.03 VISA'), past = await pay('2027-03-16', 'KAUFUMSATZ 16.03 VISA'), early = await pay('2027-03-11', 'KAUFUMSATZ 09.03 VISA'), shop = await pay('2027-03-12', 'VISA KAUFUMSATZ 12.03', 'AMZN Mktp'), debit = await pay('2027-03-12', 'Lastschrift Mandat 77');
  const rows = h.p.rows.Config.length, trip = await h.trip('Costa', '2027-03-10', '2027-03-14'); assert.equal(h.p.rows.Config.length, rows + 1, 'solo se guarda el viaje'); assert.deepEqual([inside, late, past, early, shop, debit].map(h.of), [trip, trip, null, null, null, null], 'cuenta el día de la compra, no el del banco'); assert.deepEqual(h.ideas(), []); assert.equal(h.cost(trip).paid, eur(20));
  await h.tag(inside, trip); assert.equal(h.keys('de-viaje:'), 0); await h.tag(inside, ''); assert.equal(h.of(inside), null, 'se puede quitar'); await h.tag(inside, trip); assert.equal(h.of(inside), trip);
  await h.do(saveTrip(h.model, { id: trip, name: 'Costa', from: '2027-03-08', to: '2027-03-10' })); assert.deepEqual([late, early].map(h.of), [null, trip], 'al cambiar las fechas cambian sus gastos');
});
test('a mano se puede poner en un viaje un gasto de cualquier fecha', async () => {
  const h = await family(), trip = await h.trip('Costa', '2027-03-10', '2027-03-14'), before = await h.pay(10, '2027-01-08', 'Zapatería', { notes: 'VISA KAUFUMSATZ 07.01' }), after = await h.pay(20, '2027-03-16', 'Tintorería'); assert.deepEqual(h.ideas(), []);
  await h.tag(before, trip); await h.tag(after, trip); assert.deepEqual([before, after].map(h.of), [trip, trip]); assert.equal(h.cost(trip).paid, eur(30));
});
test('un viaje de una sola persona solo recoge lo pagado con sus cuentas', async () => {
  const h = await family(), own = (await h.p.save('Accounts', { name: 'Personal', type: 'bank', openingBalance: eur(100), openingDate: '2027-01-01', currency: 'EUR', liquid: true, status: 'active' })).id, card = { notes: 'VISA KAUFUMSATZ 12.03' }, mine = await h.pay(10, '2027-03-12', 'Tienda', { ...card, accountId: own }), shared = await h.pay(20, '2027-03-12', 'Tienda', card), noted = await h.pay(5, '2027-03-12', 'Café', { accountId: own }), home = await h.pay(6, '2027-03-12', 'Panadería');
  const id = newId(), save = x => h.do(saveTrip(h.model, { id, name: 'Curso', from: '2027-03-10', to: '2027-03-14', who: ' Alba ', ...x })); await save({}); assert.deepEqual([mine, shared].map(h.of), [null, null], 'sin cuentas no recoge nada solo'); assert.deepEqual(h.ideas(), []);
  await save({ accounts: [own] }); assert.deepEqual([mine, shared].map(h.of), [id, null]); assert.deepEqual(h.ideas(), [[noted, id]]); assert.equal(tripBook(h.model.data.config).list[0].who, 'Alba'); await h.tag(shared, id); assert.equal(h.of(shared), id, 'a mano, cualquiera');
  const all = await h.trip('Costa', '2027-03-01', '2027-03-20'); assert.equal(h.of(mine), id, 'el de la persona va antes que el de todos'); assert.deepEqual(h.ideas().sort(), [[noted, id], [home, all]].sort()); await save({ who: '', accounts: [own] }); assert.equal('who' in tripBook(h.model.data.config).list.find(x => x.id === id), false);
});
test('el día de la compra sale del texto del banco, también a caballo de dos años', () => {
  const t = (bankDate, notes) => ({ bankDate, budgetDate: bankDate, notes, description: 'x' }); assert.equal(boughtOn(t('2027-01-03', 'VISA KAUFUMSATZ 30.12')), '2026-12-30'); assert.equal(boughtOn(t('2027-01-03', 'Kartenzahlung TIENDA//ROMA/IT 2027-01-02T10:11:12')), '2027-01-02'); assert.equal(boughtOn(t('2027-03-03', 'VISA KAUFUMSATZ 31.02')), '2027-03-03'); assert.equal(boughtOn(t('2027-03-03', 'VISA KAUFUMSATZ 04.09')), '2027-03-03'); assert.equal(boughtOn(t('2027-03-03', 'Rechnung 01.03')), '2027-03-03', 'solo con tarjeta');
  for (const n of ['Kartenzahlung', 'girocard', 'Pago con tarjeta', 'NR XXXX 12 KAUFUMSATZ']) assert.ok(byCard({ notes: n }), n); for (const n of ['Lastschrift', 'Bargeldauszahlung VISA CARD', 'Visado', null]) assert.ok(!byCard({ notes: n }), String(n)); assert.equal(withCard('Hola', 'Kartenzahlung'), 'Hola. Pago con tarjeta'); assert.equal(withCard('VISA 1', 'Kartenzahlung'), 'VISA 1'); assert.equal(withCard(null, 'Lastschrift'), null);
});
test('al importar se conserva que fue con tarjeta, aunque el texto no lo diga', async () => {
  const h = await family(), trip = await h.trip('Costa', '2027-03-10', '2027-03-14'), rows = ['Pago con tarjeta', 'Recibo domiciliado'].map((kind, n) => ({ n, date: '2027-03-12', payee: `Tienda ${'AB'[n]}`, text: '', kind, amount: -1000 - n })), plan = planImport(h.model, { statement: { from: '2027-03-12', to: '2027-03-12', closing: null, rows }, accountId: h.account }); await h.do(importChanges(h.model, plan).changes);
  assert.deepEqual(h.p.list('Transactions').sort((a, b) => b.amount - a.amount).map(t => h.of(t.id)), [trip, null]);
});
test('un solo selector: primer día, último día y los de en medio', () => {
  let r = pickDay({}, '2027-03-30'); assert.deepEqual(r, { from: '2027-03-30', to: '' }); assert.deepEqual(pickDay(r, '2027-03-28'), { from: '2027-03-28', to: '' }, 'si el segundo es anterior, se empieza por él'); r = pickDay(r, '2027-04-02'); assert.deepEqual(r, { from: '2027-03-30', to: '2027-04-02' }); assert.deepEqual(pickDay(r, '2027-04-01'), { from: '2027-04-01', to: '' }, 'con los dos puestos, se empieza de nuevo'); assert.deepEqual(pickDay({ from: '2027-03-30', to: '' }, '2027-03-30'), { from: '2027-03-30', to: '2027-03-30' });
  const march = cells('2027-03-01', r), april = cells('2027-04-01', r), at = (l, d) => l.find(c => c?.date === d)?.part; assert.equal(march[0].date, '2027-03-01'); assert.equal(april.findIndex(Boolean), 3, 'empieza en jueves'); assert.deepEqual([at(march, '2027-03-29'), at(march, '2027-03-30'), at(march, '2027-03-31'), at(april, '2027-04-01'), at(april, '2027-04-02'), at(april, '2027-04-03')], ['', 'first', 'mid', 'mid', 'last', '']);
});

test('los días del viaje son un campo con las fechas, y el calendario está cerrado hasta que se toca', async () => {
  globalThis.document ??= { querySelector: () => null }; const { range } = await import('../src/ui/range.js'), field = x => String(range('Días del viaje', x, '2027-03-01')), shown = x => /<button[^>]*data-do="range-open"[^>]*aria-expanded="false"[^>]*>.*?<span>([^<]*)<\/span>/s.exec(field(x))?.[1];
  assert.equal(shown({ from: '2027-03-10', to: '2027-03-14' }), '10.03.2027 – 14.03.2027'); assert.equal(shown({ from: '2027-03-10', to: '2027-03-10' }), '10.03.2027'); assert.equal(shown(null), 'Elegir fechas');
  assert.match(field(null), /<div id="range-days" hidden>/); assert.match(field({ from: '2027-03-10', to: '2027-03-14' }), /name="tripTo" value="2027-03-14"/);
});
