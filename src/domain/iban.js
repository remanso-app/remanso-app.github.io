// Números de cuenta. El IBAN de cada cuenta propia va en la tabla Config; el de la otra parte de un movimiento, en su nota, y solo su final, que basta para reconocerlo.
export const IBAN_KEY = 'iban:', TAIL = 10, NOTE = 'Otra cuenta: ';
export const compact = t => String(t ?? '').replace(/\s/g, '').toUpperCase();
/** ¿Es un IBAN sin errores? Sus dos cifras de control detectan una letra o un número mal escritos. */
export function isIban(text) {
  const t = compact(text); if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(t) || (t.startsWith('DE') && t.length !== 22)) return false;
  let rest = 0; for (const c of t.slice(4) + t.slice(0, 4)) for (const d of String(parseInt(c, 36))) rest = (rest * 10 + Number(d)) % 97; return rest === 1;
}
export const showIban = t => compact(t).replace(/(.{4})(?=.)/g, '$1 ');
export const ibanOf = (config, accountId) => config[IBAN_KEY + accountId] ?? '';
/** Final de cada IBAN propio → su cuenta. saved: además, lo aprendido de extractos anteriores; manda lo que ha escrito la persona. */
export function ownTails({ accounts, config, importProfiles = [] }) {
  const ids = new Set(accounts.map(a => a.id)), out = new Map(); for (const p of importProfiles) try { const { iban } = JSON.parse(p.settings || '{}'); if (iban && ids.has(p.accountId)) out.set(iban, p.accountId); } catch { /* no dice nada */ }
  for (const a of accounts) if (ibanOf(config, a.id)) out.set(ibanOf(config, a.id).slice(-TAIL), a.id); return out;
}
/** Final del número de la otra parte que lleva una nota, o null. */
export const otherTail = notes => /Otra cuenta: ([A-Z0-9]{10})(?![A-Z0-9])/.exec(notes ?? '')?.[1] ?? null;
/** La nota con ese número añadido, si no lo llevaba y cabe. */
export const withOther = (notes, tail) => !tail || otherTail(notes) || (notes ?? '').length > 960 ? notes || null : [notes, NOTE + tail].filter(Boolean).join('. ');
