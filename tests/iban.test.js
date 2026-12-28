// IBAN de las cuentas propias y número de la otra parte de cada movimiento. Todos los números son inventados.
import test from 'node:test'; import assert from 'node:assert/strict';
import { MemoryProvider } from '../src/data/memory.js'; import { buildModel, readData } from '../src/domain/model.js'; import { isIban, otherTail, ownTails, showIban, withOther } from '../src/domain/iban.js'; import { forgetIban, saveIban } from '../src/usecases/ibans.js';
import { planImport } from '../src/import/match.js'; import { importChanges, undoImport } from '../src/usecases/importing.js'; import { finish } from '../src/import/statement.js'; import { likelyPairs } from '../src/usecases/transfers.js'; import { closePeriod } from '../src/usecases/closing.js';

/** Un IBAN alemán inventado con sus cifras de control. */
const iban = account => { const body = `00000000${account}`, rest = BigInt(`${body}131400`) % 97n; return `DE${String(98n - rest).padStart(2, '0')}${body}`; }, A = iban('1111111111'), B = iban('2222222222'), OUT = '9999999999', eur = n => n * 100;
async function family(today = '2027-03-17') {
  const p = new MemoryProvider({ author: 'alba@example.com' }); await p.seed(); const h = { p, today, get model() { return buildModel(readData(p), h.today); }, do: c => p.commit(c), id: n => p.getAccounts().find(a => a.name === n).id, saldo: n => h.model.accounts.find(a => a.name === n).balance, get now() { return h.model.result(h.model.current); }, one: n => p.getTransactions().find(t => t.description === n) };
  for (const [name, type] of [['Común', 'bank'], ['Bruno', 'bank'], ['Valores', 'investment']]) await p.save('Accounts', { name, type, openingBalance: eur(1000), openingDate: '2027-02-01', currency: 'EUR', liquid: true, status: 'active' });
  h.plan = (account, rows, choices) => planImport(h.model, { statement: finish({ rows: rows.map(([date, payee, amount, tail = null]) => ({ date, payee, text: '', kind: '', amount, balance: null, iban: tail })) }), accountId: h.id(account), choices, tails: ownTails(h.model.data) });
  h.load = async (...a) => { const made = importChanges(h.model, h.plan(...a)); await h.do(made.changes); return made; }; h.own = async (n, x) => h.do(saveIban(h.model, h.id(n), x)); return h;
}
test('un IBAN con una cifra cambiada no vale', () => { assert.ok(isIban(A)); assert.ok(isIban(showIban(A).toLowerCase())); assert.equal(isIban(A.replace('1111111111', '1111111112')), false); assert.equal(isIban(A.slice(0, -1)), false); assert.equal(isIban(''), false); });
test('cada cuenta guarda el suyo, sin repetir, y se puede quitar', async () => {
  const h = await family(); await h.own('Común', showIban(A)); assert.deepEqual([...ownTails(h.model.data)], [['1111111111', h.id('Común')]]); assert.throws(() => saveIban(h.model, h.id('Bruno'), A), /ya lo tiene «Común»/); assert.throws(() => saveIban(h.model, h.id('Bruno'), 'DE12'), /no es correcto/); assert.deepEqual(saveIban(h.model, h.id('Común'), A), []);
  await h.own('Común', ''); assert.equal(ownTails(h.model.data).size, 0); await h.own('Común', A); await h.do(forgetIban(h.model, h.id('Común'))); assert.equal(ownTails(h.model.data).size, 0);
});
test('al importar se guarda el número de la otra parte', async () => { const h = await family(); await h.load('Común', [['2027-03-02', 'Tienda', -eur(20), OUT], ['2027-03-03', 'Quiosco', -eur(2)]]); assert.equal(otherTail(h.one('Tienda').notes), OUT); assert.equal(h.one('Quiosco').notes, null); });
test('con el IBAN se sabe a qué cuenta fue, sin mirar el nombre', async () => {
  const h = await family(); await h.own('Bruno', B); await h.load('Común', [['2027-03-02', 'Un nombre cualquiera', -eur(20), '2222222222']]); assert.deepEqual([h.saldo('Común'), h.saldo('Bruno'), h.now.expense], [eur(980), eur(1020), 0]);
  const legs = h.p.getTransactions(); assert.equal(otherTail(legs.find(t => t.accountId === h.id('Común')).notes), '2222222222'); assert.equal(legs.find(t => t.accountId === h.id('Bruno')).notes, null, 'la otra parte no lleva su propio número');
});
test('si solo un banco da el número, sirve para unir la parte del otro', async () => {
  const h = await family(); await h.own('Común', A); await h.load('Bruno', [['2027-03-02', 'Ingreso', eur(5), '1111111111']], new Map([[0, { what: '', on: true }]])); assert.equal(h.now.income, eur(5));
  const plan = h.plan('Común', [['2027-03-03', 'Pago', -eur(5)]]); assert.equal(plan.rows[0].state, 'pair', 'aunque sea poco dinero'); await h.do(importChanges(h.model, plan).changes); assert.deepEqual([h.now.income, h.now.expense, h.saldo('Común'), h.saldo('Bruno')], [0, 0, eur(995), eur(1005)]);
});
test('a lo que ya estaba solo se le añade el número, y deshacer lo quita', async () => {
  const h = await family(), rows = tail => [['2027-03-02', 'Tienda', -eur(20), tail]]; await h.load('Común', rows(null)); await h.own('Bruno', B); const before = JSON.stringify([h.now, h.saldo('Común'), h.saldo('Bruno')]), plan = h.plan('Común', rows('2222222222')); assert.deepEqual(plan.rows.map(r => [r.state, r.on]), [['note', true]]);
  const made = importChanges(h.model, plan); assert.deepEqual([made.count, made.completed], [0, 1]); await h.do(made.changes); assert.equal(otherTail(h.one('Tienda').notes), '2222222222'); assert.equal(JSON.stringify([h.now, h.saldo('Común'), h.saldo('Bruno')]), before, 'ninguna cifra cambia'); assert.equal(h.plan('Común', rows('2222222222')).rows[0].state, 'known');
  await h.do(undoImport(h.p, h.model, made.batchId)); assert.equal(h.one('Tienda').notes, null);
});
test('en un mes cerrado no se toca nada', async () => { const h = await family(), rows = t => [['2027-02-10', 'Tienda', -eur(20), t]]; await h.load('Común', rows(null)); await closePeriod(h.p, h.model, 0); assert.equal(h.plan('Común', rows(OUT)).rows[0].state, 'known'); });
test('si dos iguales el mismo día no se distinguen, no se les pone número', async () => { const h = await family(); await h.load('Común', [['2027-03-02', 'UNO', -eur(5)], ['2027-03-02', 'DOS', -eur(5)]]); assert.deepEqual(h.plan('Común', [['2027-03-02', 'Aa', -eur(5), OUT], ['2027-03-02', 'Bb', -eur(5), '8888888888']]).rows.map(r => r.state), ['known', 'known']); });
test('lo guardado como gasto con un número propio se propone como traspaso, sin cambiarlo solo', async () => {
  const h = await family(); await h.load('Común', [['2027-03-02', 'Un nombre', -eur(5), '2222222222']]); assert.equal(h.now.expense, eur(5)); assert.equal(likelyPairs(h.model).groups.length, 0); await h.own('Bruno', B); assert.equal(h.now.expense, eur(5)); const [g] = likelyPairs(h.model).groups; assert.deepEqual([g.to, g.list.length, g.places[0].id, g.places[0].why], [h.id('Bruno'), 1, h.id('Bruno'), 'number']);
  await h.load('Bruno', [['2027-03-04', 'Otro nombre', eur(5)]], new Map([[0, { apart: true }]])); const { pairs, groups } = likelyPairs(h.model); assert.deepEqual([pairs.length, pairs[0].sure, groups.length], [1, true, 0]);
});
