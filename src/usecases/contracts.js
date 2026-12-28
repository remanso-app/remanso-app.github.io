// Contratos que trae un archivo con las cuentas de varios bancos: se proponen como gastos fijos los que aún no están. Devuelve cambios para DataProvider.commit().
import { newId } from '../data/schema.js';
import { addDays } from '../domain/dates.js';
import { dates } from '../domain/recurrence.js';
import { isOff } from '../domain/aside.js';
import { alike, buildBook, guess, payeeKey, realPayee } from '../import/classify.js';
import { fold } from '../import/gathered.js';
import { days } from '../import/match.js';
import { canSpend } from './misplaced.js';
import { saveRule } from './planning.js';

const WORDS = [[/zwei ?wochent|14 ?tag|2 ?wochent/, null], [/wochent/, 'weekly'], [/halb|6 ?-?monat|sechs/, 'halfyearly'], [/viertel|quartal|3 ?-?monat|drei/, 'quarterly'], [/zwei|2 ?-?monat/, 'bimonthly'], [/monat/, 'monthly'], [/^jahr|12 ?-?monat/, 'yearly']];
/** Días entre un pago y el siguiente. */
const GAPS = [['weekly', 6, 8], ['monthly', 26, 35], ['bimonthly', 56, 66], ['quarterly', 85, 97], ['halfyearly', 175, 190], ['yearly', 350, 380]];
/** Días de retraso con los que un contrato todavía se da por vivo, y días que se espera un pago que ya tocaba. */
const GRACE = { weekly: 7, monthly: 20 }, LONG = 40, WAIT = 5, NEAR = 0.25;

/** Cada cuánto se paga: lo que dice el archivo o, si no se entiende, lo que suele pasar entre sus pagos. null si no se sabe. on: fechas de los pagos, en orden. */
export function howOften(turn, on) {
  const word = fold(turn ?? ''), told = word && WORDS.find(([re]) => re.test(word)); if (told) return told[1];
  const gaps = on.slice(1).map((d, i) => days(on[i], d)).filter(Boolean).sort((a, b) => a - b), usual = gaps[gaps.length >> 1]; return GAPS.find(([, a, b]) => usual >= a && usual <= b)?.[0] ?? null;
}
/**
 * who y what: a qué cuenta y a qué categoría corresponde cada una del archivo. Solo los pagos de cuentas en uso.
 * fresh: los que se pueden añadir, { key, name, amount, frequency, next, accountId, categoryId, twin }. twin: gasto fijo que ya está y se le parece, por si es el mismo.
 * have: nombres de los que ya están. unclear: los que no se sabe cada cuánto se pagan. Los que dejaron de pagarse no salen.
 */
export function contractsIn(model, { accounts }, who, what) {
  const { data, today } = model, book = buildBook(data), groups = new Map(), open = new Set(data.accounts.filter(a => !isOff(a) && canSpend(a)).map(a => a.id)), rules = data.recurringExpenses.filter(r => !r.endDate || r.endDate >= today), out = { fresh: [], have: [], unclear: [] };
  for (const a of accounts) for (const r of a.statement.rows) if (r.contract && r.amount < 0 && !r.own && !r.skip && r.date <= today) groups.set(r.contract, [...(groups.get(r.contract) ?? []), { ...r, accountId: who.get(a.key) }]);
  for (const [key, rows] of groups) {
    rows.sort((a, b) => a.date.localeCompare(b.date)); const last = rows.at(-1), name = realPayee(last).slice(0, 80), { accountId } = last; if (!open.has(accountId)) continue;
    const frequency = howOften(last.turn, [...new Set(rows.map(r => r.date))]); if (!frequency) { if (days(last.date, today) <= LONG) out.unclear.push(name); continue; }
    const after = dates({ anchor: last.date, frequency }, addDays(last.date, 1), addDays(today, 800)); if (addDays(after[0], GRACE[frequency] ?? LONG) < today) continue;
    const saved = data.transactions.filter(t => t.accountId === accountId && t.bankDate === last.date && t.amount === last.amount), linked = rows.some(r => data.transactions.some(t => t.recurringExpenseId && t.accountId === r.accountId && t.bankDate === r.date && t.amount === r.amount)), payee = payeeKey(name);
    if (linked || rules.some(r => r.name === name || (payee && payeeKey(r.name) === payee) || book.byRule.get(r.id)?.has(payee))) { out.have.push(name); continue; }
    const [mode, id] = [(what.get(last.pair) ?? '')[0], (what.get(last.pair) ?? '').slice(2)], own = [saved.length === 1 && saved[0].categoryId, guess({ ...last, hint: mode === 'c' ? id : null }, book, 'expense').id].find(x => x && book.kinds.get(x) === 'expense') ?? null, amount = -last.amount, close = r => Math.abs(r.amount - amount) <= amount * NEAR;
    const twin = rules.find(r => alike(r.name, name) || (close(r) && r.frequency === frequency && own && r.categoryId && book.tree.root(r.categoryId) === book.tree.root(own)))?.name ?? null;
    out.fresh.push({ key, name, amount, frequency, next: after.find(d => d >= addDays(today, -WAIT)), accountId, categoryId: own, twin });
  }
  out.fresh.sort((a, b) => Boolean(a.twin) - Boolean(b.twin) || b.amount - a.amount); return out;
}
export const saveContracts = (model, list) => list.flatMap(({ name, amount, frequency, next, accountId, categoryId }) => saveRule(model, 'expense', { id: newId(), name, amount, frequency, next, endDate: null, accountId, categoryId, reserveId: null }));
