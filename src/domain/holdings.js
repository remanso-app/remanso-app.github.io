// Los valores que tiene cada cuenta de inversión: cuántos títulos quedan, lo que costaron y lo que valen hoy. Solo informa: no cambia saldos ni «Disponible hoy».
// Las cantidades van en cienmillonésimas, porque las criptomonedas tienen 8 decimales; los precios, en millonésimas, y los importes, en céntimos.
export const SHARE = 1e8;

/** Claves de la tabla Config: una por operación y una por valor, con su código de Google o el precio escrito a mano. */
export const TRADE = 'titulos:', QUOTE = 'cotizacion:';
const parse = value => { try { return JSON.parse(value); } catch { return null; } }, whole = Number.isSafeInteger;

/** Operaciones guardadas: { id, account, code, name, at, shares, cents, moved, pays }. shares y cents llevan signo; moved: títulos que entran o salen sin compra ni venta (canjes, divisiones); pays: se paga ahora y se entrega después. */
export function readTrades(config) {
  const out = [];
  for (const [key, value] of Object.entries(config)) if (key.startsWith(TRADE)) { const x = parse(value); if (x && typeof x.v === 'string' && x.v && typeof x.d === 'string' && whole(x.s) && whole(x.c)) out.push({ id: key.slice(TRADE.length), account: x.a, code: x.v, name: x.n || x.v, at: x.d, shares: x.s, cents: x.c, moved: x.k === 'm', pays: x.k === 'p' }); }
  return out;
}
/** Un valor del que solo se sabe el nombre se reconoce por él. */
export const named = name => name.trim().slice(0, 45).trim(), same = name => named(name).toLowerCase();
const DEAL = /^(?:Compra|Venta) de (.+)$/, AMOUNT = /(\d[\d.]*(?:,\d+)?) títulos?/;
/** Cuántos días puede separar el banco y otro archivo la misma operación. Menos de media semana: hay compras iguales cada siete días. */
const NEAR = 3, apart = (a, b) => Math.abs(Date.parse(a.slice(0, 10)) - Date.parse(b.slice(0, 10))) / 864e5;
/** Lo que alguien escribió a mano mientras no llegaba el archivo. */
export const BY_HAND = 'mano-';
/** Junta cada elemento con la operación más parecida: mismo importe y cuenta y, si hace falta, unos días antes o después o en otra cuenta, pero con el mismo nombre. Ninguna se usa dos veces. */
function pairUp(items, trades) {
  const out = new Map(), used = new Set(), by = new Map(); for (const x of trades) if (x.cents) by.set(x.cents, [...(by.get(x.cents) ?? []), x]);
  const ways = [(i, x) => i.account === x.account && apart(i.at, x.at) === 0 && same(i.name) === same(x.name), (i, x) => i.account === x.account && apart(i.at, x.at) === 0, (i, x) => i.account === x.account && apart(i.at, x.at) <= NEAR, (i, x) => apart(i.at, x.at) <= NEAR && same(i.name) === same(x.name)];
  for (const fits of ways) for (const i of items) { if (out.has(i)) continue; const x = (by.get(i.cents) ?? []).filter(x => !used.has(x) && fits(i, x)).sort((a, b) => apart(i.at, a.at) - apart(i.at, b.at))[0]; if (x) { out.set(i, x); used.add(x); } }
  return out;
}
/**
 * Las compras y ventas que ya están entre los movimientos, con la cantidad en su nota. Las que además vinieron del archivo (stored) no se repiten.
 * links: de cada movimiento, con sus dos partes, a su operación. unclear: las que no dicen la cantidad, { id, account, bank, name, at, cents, covered }; covered: el archivo guardado abarca esa fecha y no la trae.
 */
export function tradesIn(transactions, accounts, stored = []) {
  const kinds = new Map(accounts.map(a => [a.id, a.type])), mine = accounts.filter(a => a.type === 'investment'), pairs = new Map(), home = new Map(), codes = new Map(stored.map(t => [same(t.name), t.code]));
  for (const t of transactions) if (t.transferId) pairs.set(t.transferId, [...(pairs.get(t.transferId) ?? []), t]);
  const deals = transactions.filter(t => t.status === 'posted' && ['transfer', 'adjustment'].includes(t.type) && t.bankDate && kinds.get(t.accountId) !== 'investment' && DEAL.test(t.description)).map(t => ({ t, other: (pairs.get(t.transferId) ?? []).find(x => kinds.get(x.accountId) === 'investment') }));
  for (const { t, other } of deals) if (other) home.set(t.accountId, other.accountId);
  // De una compra anterior al saldo inicial solo está la parte del banco: va a la cuenta de inversión que se usa con él.
  for (const d of deals) Object.assign(d, { account: d.other?.accountId ?? home.get(d.t.accountId) ?? (mine.length === 1 ? mine[0].id : null), at: d.t.bankDate, cents: d.t.amount, name: DEAL.exec(d.t.description)[1].trim() });
  const met = pairUp(deals, stored), list = [], links = new Map(), unclear = [], spans = new Map(), days = stored.filter(x => !x.id.startsWith(BY_HAND)); for (const x of days) { const at = x.at.slice(0, 10), [a, b] = spans.get(x.account) ?? [at, at]; spans.set(x.account, [at < a ? at : a, at > b ? at : b]); }
  for (const d of deals) {
    const { t, other, account, at, cents, name } = d, hit = met.get(d), link = id => { links.set(t.id, id); if (other) links.set(other.id, id); }; if (hit) { link(hit.id); continue; }
    const said = AMOUNT.exec(t.notes ?? '') ?? AMOUNT.exec(other?.notes ?? ''), shares = said ? Math.round(Number(said[1].replaceAll('.', '').replace(',', '.')) * SHARE) : 0, span = spans.get(account);
    if (!account || !shares || name === 'valores') { unclear.push({ id: t.id, account, bank: t.accountId, name, at, cents, covered: Boolean(span && span[0] <= at && at <= span[1]) }); continue; }
    link(t.id); list.push({ id: t.id, account, code: codes.get(same(name)) ?? named(name), name, at, shares: cents < 0 ? shares : -shares, cents, moved: false, pays: false });
  }
  return { list, unclear: unclear.sort((a, b) => b.at.localeCompare(a.at)), links };
}
/** Las operaciones guardadas. Lo escrito a mano sobra en cuanto llega lo mismo en un archivo. */
export function storedTrades(config) {
  const all = readTrades(config), hand = all.filter(x => x.id.startsWith(BY_HAND)); if (!hand.length) return all; const met = pairUp(hand, all.filter(x => !x.id.startsWith(BY_HAND))); return all.filter(x => !met.has(x));
}
/** Cómo se sabe el precio de cada valor: { code } de Google, { price, on } a mano, o los dos. */
export function readQuoting(config) {
  const out = new Map(); for (const [key, value] of Object.entries(config)) if (key.startsWith(QUOTE)) { const x = parse(value); if (x) out.set(key.slice(QUOTE.length), { code: typeof x.code === 'string' ? x.code : '', price: whole(x.price) && x.price > 0 ? x.price : null, on: x.on ?? null }); } return out;
}
export const worthOf = (shares, price) => Math.round(shares / SHARE * (price / 1e6) * 100);

/** Lo que han cambiado unos títulos desde el cierre anterior, o null si no se sabe. */
export const dayOf = (shares, now) => now?.prev ? Math.round(shares / SHARE * ((now.price - now.prev) / 1e6) * 100) : null;
/** El precio de hoy en euros. Manda el de Google; si no lo hay, el escrito a mano. */
export function priceOf(rule, live) { const now = rule?.code && live?.get(rule.code); return now ? { price: now.price, prev: now.prev ?? null, from: 'google' } : rule?.price ? { price: rule.price, from: 'hand', on: rule.on } : null; }

/**
 * Un valor por cuenta. Al vender salen antes los títulos comprados antes. lots: las compras de las que quedan títulos.
 * realised: lo ganado o perdido con lo vendido. waiting: pagado y aún sin entregar. missing: títulos vendidos sin su compra. odd: ha tenido canjes o divisiones.
 */
export function holdings(trades) {
  const all = new Map(), carried = new Map(), step = t => t.pays ? 0 : t.moved ? t.shares < 0 ? 2 : 3 : t.shares > 0 ? 1 : 4;
  // En un mismo día: pagos, compras, canjes (antes lo que sale) y ventas.
  const order = [...trades].sort((a, b) => a.at.slice(0, 10).localeCompare(b.at.slice(0, 10)) || step(a) - step(b) || a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
  for (const t of order) {
    const key = `${t.account} ${t.code}`, h = all.get(key) ?? { key, account: t.account, code: t.code, lots: [], paid: [], realised: 0, missing: 0, odd: false, last: null }; all.set(key, h); h.name = t.name;
    if (t.pays) { h.paid.push(-t.cents); continue; }
    if (t.moved) h.odd = true; const swap = `${t.account} ${t.at.slice(0, 10)}`;
    if (t.shares > 0) {
      let cost = -t.cents; if (t.moved && carried.has(swap)) { cost += carried.get(swap).cost; carried.delete(swap); } else if (!t.cents && h.paid.length) cost = h.paid.shift();
      h.lots.push({ id: t.id, at: t.at, bought: t.shares, shares: t.shares, cost }); if (cost > 0) h.last = { price: Math.round(cost / 100 / (t.shares / SHARE) * 1e6), at: t.at };
    } else {
      let left = -t.shares, cost = 0;
      while (left > 0 && h.lots.length) { const l = h.lots[0], n = Math.min(left, l.shares), part = n === l.shares ? l.cost : Math.round(l.cost * n / l.shares); cost += part; l.cost -= part; l.shares -= n; left -= n; if (!l.shares) h.lots.shift(); }
      h.missing += left;
      // Un canje se lleva lo que costó al valor nuevo; no se gana ni se pierde.
      if (t.moved && !t.cents) { const was = carried.get(swap); carried.set(swap, { h: was?.h ?? h, cost: cost + (was?.cost ?? 0) }); } else h.realised += t.cents - cost;
    }
  }
  for (const { h, cost } of carried.values()) h.realised -= cost;
  return [...all.values()].map(h => ({ ...h, shares: h.lots.reduce((n, l) => n + l.shares, 0), cost: h.lots.reduce((n, l) => n + l.cost, 0), waiting: h.paid.reduce((n, c) => n + c, 0) }));
}

/** Los valores con su precio de hoy y las sumas. Lo que no tiene precio no entra en las sumas: priced dice cuántos entran. */
export function portfolio(config, accounts, live = null, transactions = []) {
  const names = new Set(accounts.filter(a => a.type === 'investment' && a.status === 'active').map(a => a.id)), rules = readQuoting(config), stored = storedTrades(config), { list: known, unclear, links } = tradesIn(transactions, accounts, stored), all = holdings([...stored, ...known].filter(t => names.has(t.account)));
  const seen = all.map(h => { const rule = rules.get(h.code) ?? rules.get(named(h.name)) ?? null, now = priceOf(rule, live), value = now ? worthOf(h.shares, now.price) : null; return { ...h, rule, now, value, gain: value === null ? null : value - h.cost, day: dayOf(h.shares, now), far: Boolean(now?.from === 'google' && h.last && (now.price > h.last.price * 1.5 || now.price < h.last.price / 1.5)) }; });
  const held = seen.filter(h => h.shares > 0 || h.waiting > 0).sort((a, b) => (b.value ?? b.cost) - (a.value ?? a.cost) || a.name.localeCompare(b.name, 'es')), gone = seen.filter(h => !(h.shares > 0 || h.waiting > 0));
  const lots = new Map(held.flatMap(h => h.lots.filter(l => l.shares > 0).map(l => [l.id, { h, l }])));
  const add = (list, f) => list.reduce((n, h) => n + f(h), 0), sums = list => { const ok = list.filter(h => h.value !== null && h.shares > 0), cost = add(ok, h => h.cost), value = add(ok, h => h.value), moving = ok.filter(h => h.day !== null); return { cost, value, gain: value - cost, day: moving.length ? add(moving, h => h.day) : null, still: ok.length - moving.length, before: add(moving, h => h.value - h.day), priced: ok.length, bare: list.filter(h => h.shares > 0 && h.value === null).length }; };
  return { held, gone, unclear, lotOf: id => lots.get(links.get(id)) ?? null, any: seen.length > 0, ...sums(held), realised: add(seen, h => h.realised), of: id => { const list = held.filter(h => h.account === id); return { list, ...sums(list) }; }, codes: [...new Set(held.map(h => h.rule?.code).filter(Boolean))].sort() };
}

/** La página de un código en Google Finance, con su gráfico. */
export function googlePage(code) { const [place, name] = code.split(':'); return `https://www.google.com/finance/quote/${place === 'CURRENCY' ? `${name.slice(0, -3)}-${name.slice(-3)}` : `${name}:${place}`}`; }
const PLACES = 'AMS|EPA|EBR|ELI|BIT|BME|ETR|FRA|LON|SWX|VTX|VIE|STO|CPH|HEL|WSE|NASDAQ|NYSE|NYSEARCA|NYSEAMERICAN|BATS|OTCMKTS|TSE|TYO|HKG|ASX|CURRENCY', PLACE = new RegExp(`^(${PLACES})$`);
/** Lo que se pega → «AMS:ABCD», o null. Google Finance escribe al revés en su dirección: ABCD:AMS. */
export function googleCode(text) {
  let t = String(text ?? '').trim(); const url = /\/quote\/([^/?#]+)/.exec(t); if (url) try { t = decodeURIComponent(url[1]); } catch { return null; } t = t.toUpperCase().replace(/\s/g, '');
  const pair = /^([A-Z]{3,5})-([A-Z]{3})$/.exec(t); if (pair) return `CURRENCY:${pair[1]}${pair[2]}`;
  const m = /^([A-Z0-9.\-]{1,12}):([A-Z0-9.\-]{1,12})$/.exec(t); if (!m) return null; const [, a, b] = m; return PLACE.test(b) && !PLACE.test(a) ? `${b}:${a}` : `${a}:${b}`;
}
