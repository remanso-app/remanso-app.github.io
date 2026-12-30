// Los precios de hoy. Una hoja aparte del documento se los pide a Google (GOOGLEFINANCE) y la app lee el resultado. No forma parte del modelo: se puede borrar y la app la vuelve a crear.
import { AppError } from './errors.js';

export const SHEET = 'Precios de hoy', MOST = 150;
const HEAD = ['codigo', 'precio', 'moneda', 'cambio'], text = v => ({ userEnteredValue: { stringValue: v } }), formula = v => ({ userEnteredValue: { formulaValue: v } });
// Con punto y coma, la fórmula vale en cualquier idioma del documento. El código va en su celda como texto, nunca dentro de la fórmula.
const rowOf = (code, i) => { const n = i + 2; return { values: [text(code), formula(`=GOOGLEFINANCE(A${n};"price")`), formula(`=GOOGLEFINANCE(A${n};"currency")`), formula(`=IF(C${n}="EUR";1;GOOGLEFINANCE("CURRENCY:"&IF(C${n}="GBX";"GBP";C${n})&"EUR"))`)] }; };
const EURO = /^((AMS|EPA|EBR|ELI|BIT|BME|ETR|FRA|VIE|HEL):|CURRENCY:[A-Z]+EUR$)/, good = v => typeof v === 'number' && Number.isFinite(v) && v > 0;

/** Precio en euros, en millonésimas, o null si Google no lo da o no se sabe en qué moneda está. */
export function inEuros([code, price, currency, rate]) {
  if (!good(price)) return null; const known = /^[A-Z]{3}$/i.test(currency ?? '') ? currency : EURO.test(code) ? 'EUR' : ''; if (!known) return null;
  // Londres cotiza en peniques: GBX, o GBp según el valor.
  const by = known === 'EUR' ? 1 : good(rate) ? rate / (known === 'GBX' || known === 'GBp' ? 100 : 1) : null; return by && Math.round(price * by * 1e6) || null;
}
/** Deja en la hoja esos códigos y devuelve Map código → precio. Quien solo puede consultar lee los que haya. */
export async function askPrices({ call, url, canEdit, codes, wait = ms => new Promise(r => setTimeout(r, ms)) }) {
  const wanted = codes.slice(0, MOST), find = async () => (await call(`${url}?fields=sheets.properties(sheetId,title)`)).sheets.find(s => s.properties.title === SHEET)?.properties.sheetId, read = async () => { const { valueRanges } = await call(`${url}/values:batchGet?ranges=${encodeURIComponent(`'${SHEET}'!A2:D`)}&valueRenderOption=UNFORMATTED_VALUE&majorDimension=ROWS`); return (valueRanges[0].values ?? []).filter(r => r[0]); };
  let id = await find(), fresh = false; if (id === undefined && !canEdit) return new Map();
  const fill = sheetId => ({ updateCells: { range: { sheetId, startRowIndex: 0, endRowIndex: MOST + 1, startColumnIndex: 0, endColumnIndex: HEAD.length }, fields: 'userEnteredValue', rows: [{ values: HEAD.map(text) }, ...wanted.map(rowOf)] } }), send = requests => call(`${url}:batchUpdate`, { method: 'POST', body: { requests } });
  let rows = id === undefined ? null : await read();
  if (!rows) {
    const sheetId = 1000 + crypto.getRandomValues(new Uint32Array(1))[0] % 1e9;
    try { await send([{ addSheet: { properties: { sheetId, title: SHEET, gridProperties: { rowCount: MOST + 1, columnCount: HEAD.length, frozenRowCount: 1 } } } }, fill(sheetId)]); } catch (e) { if (!(e instanceof AppError) || await find() === undefined) throw e; /* la ha creado la otra persona a la vez */ }
    fresh = true; rows = await read();
  } else if (canEdit && JSON.stringify(rows.map(r => r[0])) !== JSON.stringify(wanted)) { await send([fill(id)]); fresh = true; rows = await read(); }
  // Recién puestas, las fórmulas tardan unos segundos.
  for (let i = 0; fresh && i < 4 && rows.some(r => !good(r[1])); i++) { await wait(1500); rows = await read(); }
  return new Map(rows.map(r => [r[0], inEuros(r)]).filter(([, p]) => p));
}
