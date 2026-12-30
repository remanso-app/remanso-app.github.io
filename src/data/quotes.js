// Los precios de hoy. Una hoja aparte del documento se los pide a Google (GOOGLEFINANCE) y la app lee el resultado. No forma parte del modelo: se puede borrar y la app la vuelve a crear.
import { AppError } from './errors.js';

export const SHEET = 'Precios de hoy', MOST = 150;
const HEAD = ['codigo', 'precio', 'moneda', 'cambio', 'cierre anterior'], text = v => ({ userEnteredValue: { stringValue: v } }), formula = v => ({ userEnteredValue: { formulaValue: v } });
// Con punto y coma, la fórmula vale en cualquier idioma del documento. El código va en su celda como texto, nunca dentro de la fórmula.
const rowOf = (code, i) => { const n = i + 2; return { values: [text(code), formula(`=GOOGLEFINANCE(A${n};"price")`), formula(`=GOOGLEFINANCE(A${n};"currency")`), formula(`=IF(C${n}="EUR";1;GOOGLEFINANCE("CURRENCY:"&IF(C${n}="GBX";"GBP";C${n})&"EUR"))`), formula(`=GOOGLEFINANCE(A${n};"closeyest")`)] }; };
const EURO = /^((AMS|EPA|EBR|ELI|BIT|BME|ETR|FRA|VIE|HEL):|CURRENCY:[A-Z]+EUR$)/, good = v => typeof v === 'number' && Number.isFinite(v) && v > 0;

/** Precio en euros, en millonésimas, o null si Google no lo da o no se sabe en qué moneda está. */
export function inEuros([code, price, currency, rate]) {
  if (!good(price)) return null; const known = /^[A-Z]{3}$/i.test(currency ?? '') ? currency : EURO.test(code) ? 'EUR' : ''; if (!known) return null;
  // Londres cotiza en peniques: GBX, o GBp según el valor.
  const by = known === 'EUR' ? 1 : good(rate) ? rate / (known === 'GBX' || known === 'GBp' ? 100 : 1) : null; return by && Math.round(price * by * 1e6) || null;
}
/** El precio y el del cierre anterior (prev), si Google lo da. */
const both = r => ({ price: inEuros(r), prev: inEuros([r[0], r[4], r[2], r[3]]) });
/** Deja en la hoja esos códigos y devuelve Map código → { price, prev }. Quien solo puede consultar lee los que haya. */
export async function askPrices({ call, url, canEdit, codes, wait = ms => new Promise(r => setTimeout(r, ms)) }) {
  const wanted = codes.slice(0, MOST), last = HEAD.length, find = async () => (await call(`${url}?fields=sheets.properties(sheetId,title,gridProperties.columnCount)`)).sheets.find(s => s.properties.title === SHEET)?.properties;
  // Una hoja hecha por una versión anterior tiene una columna menos.
  const read = async cols => { const { valueRanges } = await call(`${url}/values:batchGet?ranges=${encodeURIComponent(`'${SHEET}'!A2:${'ABCDE'[Math.min(cols, last) - 1]}`)}&valueRenderOption=UNFORMATTED_VALUE&majorDimension=ROWS`); return (valueRanges[0].values ?? []).filter(r => r[0]); };
  const old = await find(); let fresh = false; if (!old && !canEdit) return new Map();
  const fill = sheetId => ({ updateCells: { range: { sheetId, startRowIndex: 0, endRowIndex: MOST + 1, startColumnIndex: 0, endColumnIndex: last }, fields: 'userEnteredValue', rows: [{ values: HEAD.map(text) }, ...wanted.map(rowOf)] } }), send = requests => call(`${url}:batchUpdate`, { method: 'POST', body: { requests } });
  let rows = old ? await read(old.gridProperties?.columnCount ?? last) : null; const narrow = old ? last - (old.gridProperties?.columnCount ?? last) : 0;
  if (!rows) {
    const sheetId = 1000 + crypto.getRandomValues(new Uint32Array(1))[0] % 1e9;
    try { await send([{ addSheet: { properties: { sheetId, title: SHEET, gridProperties: { rowCount: MOST + 1, columnCount: last, frozenRowCount: 1 } } } }, fill(sheetId)]); } catch (e) { if (!(e instanceof AppError) || !await find()) throw e; /* la ha creado la otra persona a la vez */ }
    fresh = true; rows = await read(last);
  } else if (canEdit && (JSON.stringify(rows.map(r => r[0])) !== JSON.stringify(wanted) || rows.some(r => !(r.length >= last)))) { await send([...(narrow > 0 ? [{ appendDimension: { sheetId: old.sheetId, dimension: 'COLUMNS', length: narrow } }] : []), fill(old.sheetId)]); fresh = true; rows = await read(last); }
  // Recién puestas, las fórmulas tardan unos segundos.
  for (let i = 0; fresh && i < 4 && rows.some(r => !good(r[1])); i++) { await wait(1500); rows = await read(last); }
  return new Map(rows.map(r => [r[0], both(r)]).filter(([, x]) => x.price));
}
