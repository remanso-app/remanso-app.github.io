// Lee en el propio dispositivo las capturas de una lista de movimientos. Las imágenes no se guardan ni se envían: se descartan al terminar.
import { AppError } from '../data/errors.js';
import { amountIn, joinShots, patch, readShot, recheck, whiten } from '../import/shots.js';
import { openReader } from './scan.js';

const WIDE = 1600, TALL = 12000, MOST = 20;
/** Lleva la captura a un ancho fijo, con la letra oscura sobre blanco, y dice qué hay en una zona. */
async function prepare(file) {
  let image; try { image = await createImageBitmap(file); } catch { throw new AppError(`No se puede abrir «${file.name}». Elige capturas en PNG o JPG.`); }
  const k = Math.min(WIDE / image.width, TALL / image.height), width = Math.round(image.width * k), height = Math.round(image.height * k), page = Object.assign(document.createElement('canvas'), { width, height }), c = page.getContext('2d', { willReadFrequently: true });
  c.imageSmoothingQuality = 'high'; c.drawImage(image, 0, 0, width, height); image.close(); const all = c.getImageData(0, 0, width, height), { data } = all, greens = whiten(data); c.putImageData(all, 0, 0);
  // Parte de la zona que cumple algo. La letra ocupa una parte pequeña de su caja.
  const share = ({ x0, y0, x1, y1 }, test) => { let n = 0, hit = 0; for (let y = Math.max(0, y0 | 0); y < Math.min(height, y1); y++) for (let x = Math.max(0, x0 | 0); x < Math.min(width, x1); x++) { n++; if (test(y * width + x)) hit++; } return n ? hit / n : 0; };
  return { page, width, height, green: box => share(box, i => greens[i]) > 0.08, ink: box => share(box, i => data[i * 4] < 110) > 0.03 };
}

/** tell(texto) avisa del progreso. Devuelve un extracto con todas las filas, sin cuenta. */
export async function scanShots(files, today, tell) {
  if (files.length > MOST) throw new AppError(`Elige como mucho ${MOST} capturas cada vez.`);
  let worker = null, said = '', doing = 'Preparando el lector…'; const shots = [], blank = [];
  try {
    worker = await openReader(() => { if (doing !== said) tell(said = doing); });
    for (const [i, file] of files.entries()) {
      tell(said = doing = files.length > 1 ? `Leyendo la captura ${i + 1} de ${files.length}…` : 'Leyendo la captura…'); const shot = await prepare(file);
      await worker.setParameters({ tessedit_pageseg_mode: '11', tessedit_char_whitelist: '' }); const { blocks } = (await worker.recognize(shot.page, {}, { blocks: true })).data, found = (blocks ?? []).flatMap(b => b.paragraphs.flatMap(p => p.lines.flatMap(l => l.words)));
      const look = async (x0, y0, x1, y1) => { const left = Math.max(0, x0 | 0), top = Math.max(0, y0 | 0); return (await worker.recognize(shot.page, { rectangle: { left, top, width: Math.min(shot.width, x1 | 0) - left, height: Math.min(shot.height, y1 | 0) - top } })).data.text; };
      let words = found, read = readShot({ ...shot, words }, today);
      // Cada importe se lee otra vez por separado. Si no sale lo mismo, se avisa.
      await worker.setParameters({ tessedit_pageseg_mode: '7', tessedit_char_whitelist: '0123456789.,-' });
      if (read.gaps.length) { for (const z of read.gaps) words = patch(words, z, await look(z.x0, z.y0, z.x1, z.y1)); read = readShot({ ...shot, words }, today); }
      // Un saldo leído de dos maneras no sirve para comprobar nada.
      if (read.top && read.balance !== null) { const again = amountIn(await look(read.top.x0, read.top.y0, read.top.x1, read.top.y1)); if (again && again.cents !== read.balance) read.balance = null; }
      for (const r of read.rows) { const { x0, y0, x1, y1 } = r.box; recheck(r, await look(x0 - 40, y0 - 12, x1 + 8, y1 + 12)); }
      shot.page.width = shot.page.height = 0; if (read.rows.length) shots.push(read); else blank.push(file.name);
    }
  } catch (e) { throw e instanceof AppError ? e : new AppError('No se han podido leer las capturas. La primera vez hace falta conexión.'); }
  finally { await worker?.terminate(); }
  if (!shots.length) throw new AppError(`No encuentro una lista de movimientos en ${files.length > 1 ? 'esas capturas' : 'esa captura'}. Tienen que verse los días, los nombres y los importes.`);
  const statement = joinShots(shots); return { ...statement, unread: [...blank.map(n => `${n}: no parece una lista de movimientos`), ...statement.unread] };
}
