// Valores de las cuentas de inversión: títulos, coste, valor de hoy y ganancia. Todos los datos son inventados.
import test from 'node:test'; import assert from 'node:assert/strict';
import { FakeGoogle } from './fake-google.js'; import { googleApi } from '../src/data/google-api.js'; import { SheetsProvider } from '../src/data/sheets.js'; import { inEuros, SHEET } from '../src/data/quotes.js'; import { MemoryProvider } from '../src/data/memory.js';
import { buildModel, readData } from '../src/domain/model.js'; import { googleCode, googlePage, holdings, portfolio, readTrades } from '../src/domain/holdings.js'; import { readBrokerExport } from '../src/import/broker.js'; import { planImport } from '../src/import/match.js'; import { importChanges, undoImport } from '../src/usecases/importing.js'; import { newTrades, saveQuote, tradeChanges } from '../src/usecases/holdings.js';
globalThis.ResizeObserver ??= class { observe() {} disconnect() {} }; globalThis.self ??= globalThis; globalThis.dispatchEvent ??= () => true; globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} }); globalThis.document ??= { addEventListener() {}, documentElement: { dataset: {} }, querySelector: () => null };
const { screen } = await import('../src/ui/screen.js'), { ACCOUNT_VIEWS } = await import('../src/ui/accounts.js'), { HOLDING_FORMS, lotLine } = await import('../src/ui/holdings.js'), { freshWithin } = await import('../src/ui/find.js');

const A = 'XX0000000001', B = 'XX0000000002', HEAD = ['datetime', 'date', 'account_type', 'category', 'type', 'asset_class', 'name', 'symbol', 'shares', 'price', 'amount', 'fee', 'tax', 'currency', 'transaction_id'];
let count = 0; const line = (date, category, type, symbol, shares, amount, more = {}) => HEAD.map(k => ({ datetime: `${date}T10:00:00Z`, date, account_type: 'DEFAULT', category, type, name: `Valor ${symbol.slice(-1)}`, symbol, shares, amount, currency: 'EUR', transaction_id: `op-${++count}`, ...more })[k] ?? '');
const buy = (date, symbol, shares, amount, more) => line(date, 'TRADING', 'BUY', symbol, shares, `-${amount}`, more), sell = (date, symbol, shares, amount, more) => line(date, 'TRADING', 'SELL', symbol, shares, amount, more);
const kept = rows => holdings(readBrokerExport(HEAD, rows).rows.filter(r => r.trade).map(r => ({ ...r.trade, account: 'x', moved: r.trade.kind === 'm', pays: r.trade.kind === 'p' }))), one = rows => { const { shares, cost, realised, missing, waiting } = kept(rows)[0]; return { shares: shares / 1e8, cost, realised, missing: missing / 1e8, waiting }; };
async function family(p = new MemoryProvider({ author: 'alba@example.com' })) {
  if (p instanceof MemoryProvider) await p.seed(); p.capabilities = { canEdit: true }; const model = () => buildModel(readData(p), '2027-03-17'), id = n => p.getAccounts().find(a => a.name === n).id;
  for (const [name, type] of [['Bróker', 'bank'], ['Fondo', 'investment']]) await p.save('Accounts', { name, type, openingBalance: 100000, openingDate: '2027-03-01', currency: 'EUR', liquid: type === 'bank', status: 'active' });
  const view = () => screen({ provider: p, user: { email: 'alba@example.com' }, model: model(), memory: { open: '', filter: 'todos', query: '', extra: null, accountId: '', months: 1, tampered: [], stuck: [], within: freshWithin(), pricing: false, priceError: '' } });
  return { p, model, id, view, load: rows => { const st = readBrokerExport(HEAD, rows), c = tradeChanges(model(), st, id('Fondo')); return c.length ? p.commit(c) : c; } };
}

test('se cuentan los títulos y lo pagado, con la comisión', () => assert.deepEqual(one([buy('2027-03-02', A, '2.5', '250.00', { fee: '-1.00' }), buy('2027-03-09', A, '0.12345678', '12.00')]), { shares: 2.62345678, cost: 26300, realised: 0, missing: 0, waiting: 0 }));
test('al vender salen antes los comprados antes', () => {
  const rows = [buy('2027-03-02', A, '10', '1000.00'), buy('2027-03-03', A, '10', '2000.00'), sell('2027-03-04', A, '-15', '2400.00', { tax: '-50.00' })]; assert.deepEqual(one(rows), { shares: 5, cost: 100000, realised: 35000, missing: 0, waiting: 0 });
  assert.deepEqual(one([...rows].reverse()), one(rows), 'da igual el orden del archivo'); assert.equal(one([sell('2027-03-04', A, '3', '30.00')]).missing, 3, 'se avisa si falta la compra');
});
test('un dividendo, unos intereses o algo anulado no cambian los títulos', () => assert.deepEqual(kept([line('2027-03-02', 'CASH', 'DIVIDEND', A, '10', '5.00'), line('2027-03-02', 'CASH', 'INTEREST_PAYMENT', '', '', '1.00'), line('2027-03-02', 'TRADING', 'BUY_CANCELLED', A, '1', '-5.00'), buy('2027-03-02', A, '', '5.00')]), []));
test('un fondo privado se paga antes de recibirlo y no se cuenta dos veces', () => {
  const pay = line('2027-03-02', 'CASH', 'PRIVATE_MARKET_BUY', A, '', '-100.00'), got = buy('2027-03-20', A, '4', '100.00', { asset_class: 'PRIVATE_FUND' });
  assert.deepEqual(one([pay]), { shares: 0, cost: 0, realised: 0, missing: 0, waiting: 10000 }); assert.deepEqual(one([pay, got]), { shares: 4, cost: 10000, realised: 0, missing: 0, waiting: 0 });
});
test('un canje lleva lo que costó al valor nuevo; un vencimiento se compara con lo cobrado', () => {
  const [a, b] = kept([buy('2027-03-02', A, '10', '1000.00'), line('2027-03-05', 'CORPORATE_ACTION', 'EXCHANGE', B, '100', ''), line('2027-03-05', 'CORPORATE_ACTION', 'EXCHANGE', A, '-10', '')]); assert.deepEqual([a.shares, a.realised, b.shares / 1e8, b.cost, b.odd], [0, 0, 100, 100000, true]);
  assert.deepEqual(one([buy('2027-03-02', A, '10', '1000.00'), line('2027-03-05', 'CORPORATE_ACTION', 'FINAL_MATURITY', A, '-10', ''), line('2027-03-05', 'CASH', 'FINAL_MATURITY', A, '10', '1100.00')]), { shares: 0, cost: 0, realised: 10000, missing: 0, waiting: 0 });
});
test('el código de Google se entiende como se pegue', () => {
  assert.deepEqual(['ams:abcd', ' ABCD:AMS ', 'https://www.google.com/finance/quote/ABCD:AMS?hl=es', 'https://www.google.com/finance/beta/quote/ABC:NASDAQ', 'https://www.google.com/finance/quote/BTC-EUR', 'BTC-EUR'].map(googleCode), ['AMS:ABCD', 'AMS:ABCD', 'AMS:ABCD', 'NASDAQ:ABC', 'CURRENCY:BTCEUR', 'CURRENCY:BTCEUR']);
  assert.deepEqual(['ABCD', 'IE00 0000', '=1+1', 'https://example.com/x', 'A:B:C'].map(googleCode), [null, null, null, null, null]);
});
test('la página de Google Finance sale del código', () => assert.deepEqual(['AMS:ABCD', 'CURRENCY:BTCEUR'].map(googlePage), ['https://www.google.com/finance/quote/ABCD:AMS', 'https://www.google.com/finance/quote/BTC-EUR']));
test('los precios se pasan a euros; sin moneda conocida no se inventan', () => {
  assert.deepEqual([['AMS:A', 11.5, 'EUR', 1], ['NYSE:A', 100, 'USD', 0.9], ['LON:A', 1000, 'GBX', 1.2], ['LON:A', 1000, 'GBp', 1.2], ['CURRENCY:BTCEUR', 50000, '#N/A', '#N/A'], ['AMS:A', 10, '#N/A', '#N/A']].map(inEuros), [11500000, 90000000, 12000000, 12000000, 50000000000, 10000000]);
  assert.deepEqual([['AMS:A', '#N/A', 'EUR', 1], ['NYSE:A', 100, '#N/A', '#N/A'], ['NYSE:A', 100, 'USD', 'Loading...'], ['AMS:A', 0, 'EUR', 1], ['AMS:A']].map(inEuros), [null, null, null, null, null]);
});
test('cargar el archivo dos veces no repite nada ni toca saldos', async () => {
  const h = await family(), rows = [buy('2027-02-02', A, '10', '1000.00'), buy('2027-03-02', B, '4', '400.00')], before = JSON.stringify(h.model().accounts.map(a => a.balance)); assert.equal((await h.load(rows)).length, 2); assert.equal((await h.load(rows)).length, 0);
  assert.equal(JSON.stringify(h.model().accounts.map(a => a.balance)), before); assert.equal(h.p.list('Transactions').length, 0); assert.equal(readTrades(h.p.getConfig()).length, 2);
  await h.p.commit(saveQuote(h.model(), A, { code: 'ABCD:AMS', price: '' })); await h.p.commit(saveQuote(h.model(), B, { code: '', price: '93' }));
  const p = portfolio(h.p.getConfig(), h.model().accounts, new Map([['AMS:ABCD', { price: 112000000, prev: 113000000 }]])); assert.deepEqual([p.cost, p.value, p.gain, p.priced, p.bare, p.codes], [140000, 149200, 9200, 2, 0, ['AMS:ABCD']]); assert.deepEqual(p.held.map(x => x.gain), [12000, -2800]); assert.deepEqual([p.day, p.before, p.still], [-1000, 113000, 1], 'un precio a mano no tiene variación del día');
  const none = portfolio(h.p.getConfig(), h.model().accounts); assert.deepEqual([none.cost, none.value, none.priced, none.bare], [40000, 37200, 1, 1], 'lo que no tiene precio no entra en las sumas');
  await h.p.commit(saveQuote(h.model(), B, { code: '', price: '' })); assert.equal(portfolio(h.p.getConfig(), h.model().accounts).priced, 0);
  assert.throws(() => saveQuote(h.model(), A, { code: 'no es', price: '' }), e => e.at === 'code'); assert.throws(() => saveQuote(h.model(), A, { code: '', price: 'x' }), e => e.at === 'price');
});
test('al importar los movimientos se guardan también los valores, y al deshacer se van', async () => {
  const h = await family(), st = readBrokerExport(HEAD, [buy('2027-02-02', A, '10', '100.00'), buy('2027-03-02', A, '1', '11.00')]), plan = planImport(h.model(), { statement: st, accountId: h.id('Bróker'), investmentId: h.id('Fondo') }), out = importChanges(h.model(), plan); await h.p.commit(out.changes);
  assert.equal(h.view().holdings.held[0].shares, 11e8, 'también lo comprado antes de empezar la cuenta'); assert.equal(newTrades(h.model(), st).length, 0); await h.p.commit(undoImport(h.p, h.model(), out.batchId)); assert.equal(h.view().holdings.any, false);
});
test('los movimientos ya importados bastan, y con el archivo no se cuentan dos veces', async () => {
  const h = await family(), rows = [buy('2027-02-02', A, '10', '100.00', { price: '10' }), buy('2027-03-02', A, '1.5', '16.50', { price: '11' }), buy('2027-03-02', A, '1.5', '16.50', { price: '11' }), sell('2027-03-05', A, '-2', '30.00', { price: '15' }), buy('2027-03-06', B, '1234.5', '50.00')], st = readBrokerExport(HEAD, rows), plan = planImport(h.model(), { statement: st, accountId: h.id('Bróker'), investmentId: h.id('Fondo') });
  await h.p.commit(importChanges(h.model(), plan).changes.filter(c => c.table !== 'Config')); const pick = () => h.view().holdings.held.map(x => [x.name, x.shares / 1e8, x.cost, x.realised]).sort(), before = pick();
  assert.deepEqual(before, [['Valor 1', 1, 1100, 800], ['Valor 2', 1234.5, 5000, 0]]); await h.p.commit(saveQuote(h.model(), h.view().holdings.held.find(x => x.name === 'Valor 1').code, { code: '', price: '12' })); assert.equal(h.view().holdings.value, 1200);
  const seen = () => { const s = h.view(), leg = h.p.list('Transactions').filter(t => t.accountId === h.id('Fondo') && t.amount === 1650); return leg.map(t => String(lotLine(s, t))); }, lines = seen(); assert.equal(lines.filter(x => /Lo que queda vale 12,00/.test(x) && /\+1,00/.test(x)).length, 1); assert.equal(lines.filter(x => !x).length, 1, 'lo vendido entero no lleva valor');
  await h.load(rows.slice(1)); assert.deepEqual(pick(), before, 'lo que está en los dos sitios cuenta una vez'); assert.equal(h.view().holdings.value, 1200, 'conserva el precio al saber el ISIN'); assert.equal(seen().filter(Boolean).length, 1);
});
test('una compra sin cantidad no se inventa: se dice cuántas faltan', async () => {
  const h = await family(), st = readBrokerExport(HEAD, [buy('2027-03-02', A, '', '16.50')]), plan = planImport(h.model(), { statement: st, accountId: h.id('Bróker'), investmentId: h.id('Fondo') }); await h.p.commit(importChanges(h.model(), plan).changes.filter(c => c.table !== 'Config'));
  assert.deepEqual([h.view().holdings.any, h.view().holdings.unclear.length], [false, 1]); assert.match(String(ACCOUNT_VIEWS.inversiones(h.view())), /Hay 1 compra o venta guardada, pero sin la cantidad/);
});
test('lo que falta se enumera, se empareja aunque cambie el día y se puede escribir a mano', async () => {
  const h = await family(), old = [buy('2027-03-02', A, '', '50.00'), buy('2027-03-09', A, '', '50.00'), buy('2027-03-16', A, '', '50.00')], st = readBrokerExport(HEAD, old), plan = planImport(h.model(), { statement: st, accountId: h.id('Bróker'), investmentId: h.id('Fondo') }); await h.p.commit(importChanges(h.model(), plan).changes.filter(c => c.table !== 'Config'));
  assert.deepEqual(h.view().holdings.unclear.map(x => [x.at, x.covered]), [['2027-03-16', false], ['2027-03-09', false], ['2027-03-02', false]]); assert.match(String(HOLDING_FORMS['no-shares'].open(h.view())), /De estas 3 aún no ha llegado/);
  await h.load([buy('2027-03-01', A, '1', '50.00'), buy('2027-03-10', A, '2', '50.00'), buy('2027-03-17', B, '9', '7.00')]); const [left, ...more] = h.view().holdings.unclear; assert.deepEqual([left.at, left.covered, more.length], ['2027-03-16', true, 0]); assert.match(String(HOLDING_FORMS['no-shares'].open(h.view())), /Esta no aparece/);
  const save = text => { const f = new FormData(); f.set(`shares-${left.id}`, text); const s = h.view(); return HOLDING_FORMS['no-shares'].save(s, f, HOLDING_FORMS['no-shares'].draft(s)).changes; }, mine = () => h.view().holdings.held.find(x => x.code === A).shares / 1e8; assert.throws(() => save('mucho'), x => x.at === `shares-${left.id}`); assert.throws(() => save(''));
  await h.p.commit(save('0,5')); assert.deepEqual([mine(), h.view().holdings.unclear.length], [3.5, 0]); await h.load([buy('2027-03-16', A, '0.4', '50.00')]); assert.equal(mine(), 3.4, 'el archivo manda sobre lo escrito a mano');
});
test('importar otra vez guarda los títulos aunque no haya movimientos nuevos', async () => {
  const h = await family(), st = readBrokerExport(HEAD, [buy('2027-03-02', A, '2', '20.00', { price: '10' }), buy('2027-02-02', A, '1', '10.00', { price: '10' })]), plan = () => planImport(h.model(), { statement: st, accountId: h.id('Bróker'), investmentId: h.id('Fondo') }); await h.p.commit(importChanges(h.model(), plan()).changes.filter(c => c.table !== 'Config'));
  assert.equal(h.view().holdings.held[0].shares, 2e8); const n = h.p.list('Transactions').length, out = importChanges(h.model(), plan()); assert.deepEqual([out.count, out.shares], [0, 2]); await h.p.commit(out.changes);
  assert.equal(h.view().holdings.held[0].shares, 3e8, 'también lo comprado antes de empezar la cuenta'); assert.equal(h.p.list('Transactions').length, n); assert.throws(() => importChanges(h.model(), plan()), /ningún movimiento/);
});
test('la pantalla enseña cada valor, y su detalle, cada compra', async () => {
  const h = await family(); assert.match(String(ACCOUNT_VIEWS.inversiones(h.view())), /Al importar los movimientos/); await h.load([buy('2027-02-02', A, '10', '1000.00'), buy('2027-03-02', A, '10', '1200.00'), buy('2027-03-02', B, '4', '400.00'), sell('2027-03-03', B, '4', '390.00')]); await h.p.commit(saveQuote(h.model(), A, { code: '', price: '115' }));
  const s = h.view(), seen = String(ACCOUNT_VIEWS.inversiones(s)); for (const t of [/Vale hoy/, /2\.300,00/, /\+100,00/, /\+4,55 %/, /\+150,00/, /\u221250,00/, /Poner|Cambiar el código/, /Ya vendidos \(1\)/, /\u221210,00/, /Anotado: /]) assert.match(seen, t);
  const [x] = s.holdings.held, detail = String(HOLDING_FORMS.security.open(s, { id: x.key })); assert.match(detail, /name="code"/); assert.deepEqual(HOLDING_FORMS.security.draft(s, { id: x.key }), { id: A });
});
test('los precios salen de una hoja aparte, sin tocar las tablas', async () => {
  const g = new FakeGoogle(); g.quotes = { 'AMS:ABCD': [112, 'EUR', 1, 110], 'NYSE:X': [100, 'USD', 0.9, '#N/A'] }; const link = email => googleApi({ getToken: () => email, fetch: g.as(email), wait: async () => {} }), wait = async () => {}, p = await SheetsProvider.create({ call: link('alba@example.com'), user: { name: 'Alba', email: 'alba@example.com' } }), doc = g.docs.get(p.documentId), tables = () => JSON.stringify(doc.sheets.filter(x => x.title !== SHEET).map(x => x.rows)), before = tables();
  await p.loadPrices(['AMS:ABCD', 'NYSE:X'], { wait }); assert.deepEqual(p.prices.list, [['AMS:ABCD', 112000000, 110000000], ['NYSE:X', 90000000, null]]); assert.deepEqual(doc.sheets.at(-1).formulas[1], [null, '=GOOGLEFINANCE(A2;"price")', '=GOOGLEFINANCE(A2;"currency")', '=IF(C2="EUR";1;GOOGLEFINANCE("CURRENCY:"&IF(C2="GBX";"GBP";C2)&"EUR"))', '=GOOGLEFINANCE(A2;"closeyest")']);
  await p.loadPrices(['AMS:ABCD', 'AMS:NADA'], { wait }); assert.deepEqual(p.prices.list, [['AMS:ABCD', 112000000, 110000000]]); assert.equal(doc.sheets.filter(x => x.title === SHEET).length, 1); assert.equal(tables(), before);
  await p.refresh(); assert.equal(p.damaged.length, 0); assert.deepEqual(SheetsProvider.restore(structuredClone(p.snapshot()), {}).prices, p.prices); const { prices, ...old } = p.snapshot(); assert.equal(SheetsProvider.restore(old, {}).prices, null, 'una copia anterior sigue valiendo');
  const sheet = doc.sheets.at(-1); sheet.cols = 4; sheet.rows = sheet.rows.map(r => r.slice(0, 4)); await p.loadPrices(['AMS:ABCD', 'AMS:NADA'], { wait }); assert.deepEqual([sheet.cols, p.prices.list[0][2]], [5, 110000000], 'una hoja anterior gana la columna que falta');
  doc.roles['bruno@example.com'] = 'reader'; doc.granted.add('bruno@example.com'); const r = new SheetsProvider({ call: link('bruno@example.com'), documentId: p.documentId }); await r.open(); await r.loadPrices(['AMS:ABCD', 'NYSE:X'], { wait }); assert.deepEqual(r.prices.list, [['AMS:ABCD', 112000000, 110000000]]);
  doc.sheets.pop(); await r.loadPrices(['AMS:ABCD'], { wait }); assert.deepEqual(r.prices.list, []); await p.loadPrices(['AMS:ABCD'], { wait }); assert.equal(p.prices.list.length, 1, 'si alguien la borra, vuelve');
});
