// Guardar las operaciones con valores y cómo se sabe el precio de cada uno. Devuelve cambios para DataProvider.commit().
import { newId } from '../data/schema.js';
import { AppError } from '../data/errors.js';
import { BY_HAND, googleCode, named, QUOTE, SHARE, TRADE } from '../domain/holdings.js';
import { guessDecimal, micros } from '../import/values.js';
import { setting } from './salaries.js';

/** Las operaciones de un archivo que aún no están. Se reconocen por el identificador del banco, así que repetir el archivo no las repite. */
export function newTrades(model, statement) { const seen = new Set(); return statement.rows.map(r => r.trade).filter(t => { if (!t || seen.has(t.id) || TRADE + t.id in model.data.config) return false; seen.add(t.id); return true; }); }
export const tradeChanges = (model, statement, accountId) => newTrades(model, statement).map(t => ({ table: 'Config', op: 'create', record: { id: newId(), key: TRADE + t.id, value: JSON.stringify({ a: accountId, v: t.code, n: t.name, d: t.at, s: t.shares, c: t.cents, ...(t.kind ? { k: t.kind } : {}) }) } }));

/** code: el de Google, o una dirección de Google Finance pegada. price: el escrito a mano. Vacíos los dos, se olvida. */
export function saveQuote(model, id, { code, price }) {
  const typed = code.trim(), hand = price.trim(), google = typed ? googleCode(typed) : ''; if (google === null) throw new AppError('Escribe la bolsa y el código, como AMS:ABCD, o pega la dirección de Google Finance.', { at: 'code' });
  const cents = hand ? micros(hand, guessDecimal([hand])) : null; if (hand && !(cents > 0)) throw new AppError('Escribe el precio de un título, como 115,70.', { at: 'price' });
  const row = model.data.configRows.find(r => r.key === QUOTE + id); if (!google && !cents) return row ? [{ table: 'Config', op: 'delete', record: { id: row.id, version: row.version } }] : [];
  let old = null; try { old = JSON.parse(row?.value ?? 'null'); } catch { /* alguien lo cambió a mano en la hoja */ }
  return setting(model, QUOTE + id, JSON.stringify({ ...(google ? { code: google } : {}), ...(cents ? { price: cents, on: old?.price === cents && old.on ? old.on : model.today } : {}) }));
}

/** Los títulos de una compra o venta que no los decía, escritos a mano. Van aparte: el movimiento no cambia. */
export function writeShares({ data }, unclear, typed, codes = new Map()) {
  return unclear.flatMap(x => {
    const t = (typed.get(x.id) ?? '').trim(); if (!t || !x.account) return []; const n = /^\d+([.,]\d+)?$/.test(t) ? Math.round(Number(t.replace(',', '.')) * SHARE) : 0; if (!(n > 0) || !Number.isSafeInteger(n)) throw new AppError('Escribe los títulos como 0,4321.', { at: `shares-${x.id}` });
    return setting({ data }, TRADE + BY_HAND + x.id, JSON.stringify({ a: x.account, v: codes.get(x.name) ?? named(x.name), n: x.name, d: x.at, s: x.cents < 0 ? n : -n, c: x.cents }));
  });
}
