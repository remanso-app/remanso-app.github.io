// IBAN de cada cuenta propia. Devuelve cambios para DataProvider.commit().
import { AppError } from '../data/errors.js';
import { compact, IBAN_KEY, ibanOf, isIban } from '../domain/iban.js';
import { setting } from './salaries.js';

const drop = ({ data }, id) => data.configRows.filter(r => r.key === IBAN_KEY + id).map(({ id, version }) => ({ table: 'Config', op: 'delete', record: { id, version } }));
/** Guarda el IBAN de una cuenta o, si está vacío, lo quita. */
export function saveIban(model, accountId, text) {
  const iban = compact(text); if (iban === ibanOf(model.data.config, accountId)) return []; if (!iban) return drop(model, accountId);
  if (!isIban(iban)) throw new AppError('Ese IBAN no es correcto. Revisa que no falte ni sobre ninguna cifra.', { at: 'iban' });
  const other = model.data.accounts.find(a => a.id !== accountId && ibanOf(model.data.config, a.id) === iban); if (other) throw new AppError(`Ese IBAN ya lo tiene «${other.name}».`, { at: 'iban' });
  return setting(model, IBAN_KEY + accountId, iban);
}
export const forgetIban = drop;
