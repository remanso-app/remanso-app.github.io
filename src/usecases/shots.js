// Lo leído en unas capturas, traducido a la familia: qué categoría propone cada fila y si parece dinero entre cuentas propias.
import { isOff } from '../domain/aside.js';
import { isPerson } from '../import/own.js';
import { isLoosePair } from '../import/translate.js';
import { plain } from '../import/values.js';
import { canSpend } from './misplaced.js';
import { proposePairs } from './gathered.js';

const COMMON = new Set(['cuenta', 'konto', 'girokonto', 'bank', 'banco', 'ahorro', 'comun', 'der', 'die', 'das', 'del', 'para']), words = t => new Set(plain(t).split(/[^\p{L}\p{N}]+/u).filter(w => w.length > 2 && !COMMON.has(w)));
/** La cuenta propia que se llama como dice el banco, si solo encaja una mejor que las demás. */
function namedLike(payee, accounts) {
  const said = words(payee), found = accounts.map(a => [a.id, [...words(a.name)].filter(w => said.has(w)).length]).filter(([, n]) => n).sort((a, b) => b[1] - a[1]); return found.length && found[0][1] !== found[1]?.[1] ? found[0][0] : null;
}
/** people: nombres de la familia. near es solo una pista: planImport no la usa si el saldo de esa cuenta ya se comprobó. */
export function shotStatement(model, statement, accountId, people = []) {
  const others = model.data.accounts.filter(a => a.id !== accountId && canSpend(a) && !isOff(a)), keys = [...new Set(statement.rows.filter(r => r.pair && !r.own).map(r => r.pair))], what = proposePairs(model, { accounts: [{ key: 'captura', statement }], pairs: keys.map(key => ({ key })) }, new Map([['captura', accountId]]));
  return { ...statement, rows: statement.rows.map(r => { const person = isPerson(r.payee, people), own = r.own || person, [mode, id] = [(what.get(r.pair) ?? '')[0], (what.get(r.pair) ?? '').slice(2)]; return { ...r, own, near: own && !person ? namedLike(r.payee, others) : null, to: !own && mode === 't' && id !== accountId ? id : null, hint: !own && mode === 'c' ? id : null, loose: isLoosePair(r.pair ?? '') }; }) };
}
