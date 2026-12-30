// Los traspasos que ya están unidos, para repasarlos. No cambia nada: solo dice cuáles pueden estar mal y por qué.
import { offAccounts } from '../domain/aside.js';
import { otherTail, ownTails } from '../domain/iban.js';
import { alike, payeeKey } from '../import/classify.js';
import { soundsLikeTransfer } from '../import/match.js';
import { ownName, saysOwn } from '../import/own.js';
import { plain } from '../import/values.js';

/** Días que puede tardar en volver un envío. */
const BACK = 20;
/** Palabras de un nombre. «Müller» y «Mueller» son la misma. */
const tokens = t => new Set(plain(t).replace(/([aou])e/g, '$1').split(/[^\p{L}]+/u).filter(w => w.length > 2));
const folded = text => [...tokens(text)].sort().join(' ');
const isFamily = (text, people) => { const all = tokens(text); return people.some(n => [...tokens(n)].filter(w => all.has(w)).length > 1); };

/**
 * Cada traspaso hecho entre dos cuentas en uso, sin los de inversión, junto a los que tienen los mismos textos y las mismas cuentas: { why, out, into, list: [{ out, into }], total, strange, absent }. out e into son los del último.
 * why: 'bank' si una parte la añadió la app y el banco de esa cuenta no la trae, aunque de esos días sí hay movimientos suyos: puede descuadrar un saldo;
 *   'text' si lo que pone el banco en una parte no nombra a la familia ni a sus cuentas ni dice que sea un traspaso: puede ser un gasto; null si nada extraña.
 * Primero los que más pesan. absent: la cuenta que no lo trae. strange: el texto que extraña.
 */
export function joinedPairs({ data }, people = []) {
  const names = new Map(data.accounts.map(a => [a.id, a.name])), hidden = new Set([...offAccounts(data), ...data.accounts.filter(a => a.type === 'investment').map(a => a.id)]), tails = ownTails(data), spans = new Map(), legs = new Map(), groups = new Map();
  for (const t of data.transactions) {
    if (t.importBatchId && t.bankDate) { const [from, to] = spans.get(t.accountId) ?? [t.bankDate, t.bankDate]; spans.set(t.accountId, [t.bankDate < from ? t.bankDate : from, t.bankDate > to ? t.bankDate : to]); }
    if (t.transferId && t.status === 'posted') legs.set(t.transferId, [...(legs.get(t.transferId) ?? []), t]);
  }
  // Quien sale en traspasos de varias cuentas es de la familia, aunque en Google se llame de otra forma. Un comercio suele salir en una sola.
  const places = new Map(); for (const t of [...legs.values()].flat()) if (t.importBatchId && !hidden.has(t.accountId)) { const name = folded(t.description); places.set(name, (places.get(name) ?? new Set()).add(t.accountId)); }
  const covered = t => { const s = spans.get(t.accountId); return Boolean(s) && t.bankDate >= s[0] && t.bankDate <= s[1]; };
  // Un envío devuelto: la app añadió la entrada y también la salida, así que en esa cuenta se anulan.
  const added = data.transactions.filter(t => t.transferId && t.status === 'posted' && !t.importBatchId), undone = t => added.some(x => x.accountId === t.accountId && x.amount === -t.amount && Math.abs(Date.parse(x.bankDate) - Date.parse(t.bankDate)) <= BACK * 864e5 && legs.get(x.transferId).some(o => o !== x && legs.get(t.transferId).some(y => y !== t && y.accountId === o.accountId)));
  const ours = (t, other) => { const text = [t.description, t.notes].filter(Boolean).join(' '); return !ownName(t.description) || isFamily(text, people) || places.get(folded(t.description))?.size > 1 || saysOwn(text) || soundsLikeTransfer(text) || [t, other].some(x => alike(t.description, names.get(x.accountId))) || tails.get(otherTail(t.notes)) === other.accountId; };
  for (const pair of legs.values()) {
    const out = pair.find(t => t.amount < 0), into = pair.find(t => t.amount > 0); if (pair.length !== 2 || !out || !into || pair.some(t => hidden.has(t.accountId))) continue;
    const absent = pair.find((t, i) => !t.importBatchId && pair[1 - i].importBatchId && covered(t) && !undone(t)) ?? null, odd = [[out, into], [into, out]].find(([t, other]) => t.importBatchId && !ours(t, other))?.[0] ?? null, why = absent ? 'bank' : odd ? 'text' : null;
    const key = [why, absent?.accountId, out.accountId, into.accountId, payeeKey(out.description), payeeKey(into.description)].join('|'), g = groups.get(key) ?? { why, list: [], total: 0, absent: absent?.accountId ?? null, strange: odd?.description ?? null }; g.list.push({ out, into }); g.total += into.amount; groups.set(key, g);
  }
  return [...groups.values()].map(g => { g.list.sort((a, b) => b.out.bankDate.localeCompare(a.out.bankDate)); return { ...g, ...g.list[0] }; }).sort((a, b) => b.total - a.total);
}
