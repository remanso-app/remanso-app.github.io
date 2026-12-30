// Los valores de cada cuenta de inversión: lo pagado, lo que valen hoy y lo ganado o perdido.
import { html } from './html.js';
import { button, money, sums } from './common.js';
import { field, form, text } from './forms.js';
import { AppError } from '../data/errors.js';
import { formatMoney } from '../domain/money.js';
import { asOf, formatDate, shortDate } from '../domain/dates.js';
import { dayOf, googlePage, SHARE, worthOf } from '../domain/holdings.js';
import { saveQuote, writeShares } from '../usecases/holdings.js';

const number = (n, min, max) => n.toLocaleString('es-ES', { minimumFractionDigits: min, maximumFractionDigits: max, useGrouping: 'always' }).replace('-', '\u2212');
const units = shares => `${number(shares / SHARE, 0, 6)} ${shares === SHARE ? 'título' : 'títulos'}`, unit = price => `${number(price / 1e6, 2, 4)} €`, day = at => at.slice(0, 10);
const signed = c => `${c > 0 ? '+' : ''}${formatMoney(c)}`, tone = c => c > 0 ? 'pos' : c < 0 ? 'neg' : '', rate = (gain, cost) => cost > 0 ? `${gain > 0 ? '+' : ''}${number(gain / cost * 100, 2, 2)} %` : '';
const change = (gain, base) => `${signed(gain)}${rate(gain, base) && ` (${rate(gain, base)})`}`, figure = (cls, gain, base, before = '') => html`<span class="${cls} num ${tone(gain)}">${before && html`<i>${before} </i>`}${signed(gain)}${rate(gain, base) && html` <span class="rt">(${rate(gain, base)})</span>`}</span>`;

/** Por qué un valor no tiene precio, o de dónde sale el que tiene. */
const source = (s, h) => h.now?.from === 'google' ? `${unit(h.now.price)} por título` : h.now ? `${unit(h.now.price)} por título, escrito a mano${h.now.on ? ` el ${shortDate(h.now.on)}` : ''}` : !h.rule?.code ? 'Falta su código o su precio' : s.pricing || !s.prices?.codes.split(' ').includes(h.rule.code) ? 'Precio por pedir a Google' : 'Google no da su precio';
/** Las mismas cifras para un valor y para cada compra. En el móvil van en dos columnas; en pantallas anchas, en una tabla. */
const cells = (name, shares, price, value, gain, cost, day) => html`<span class="nm">${name}</span><span class="qt">${number(shares / SHARE, 0, 6)}<i> ×</i></span><span class="px">${price ? unit(price) : '?'}</span><span class="vl num">${value === null ? '' : formatMoney(value)}</span>${day === null ? html`<span class="dy dim"></span>` : figure('dy', day, value - day, 'hoy')}${gain === null ? html`<span class="gn dim">Sin precio</span>` : figure('gn', gain, cost)}`;
const heads = (name, price) => html`<div class="line heads" aria-hidden="true">${[['nm', name], ['qt', 'Cantidad'], ['px', price], ['vl', 'Vale hoy'], ['dy', 'Variación del día'], ['gn', 'Ganado o perdido']].map(([c, x]) => html`<span class="${c}">${x}</span>`)}</div>`;
const lot = (h, l) => { const worth = h.now ? worthOf(l.shares, h.now.price) : null; return html`<li class="line">${cells(html`${formatDate(day(l.at))}${l.shares < l.bought && html`<small class="dim">quedan de ${number(l.bought / SHARE, 0, 6)}</small>`}`, l.shares, l.cost > 0 ? Math.round(l.cost / 100 / (l.shares / SHARE) * 1e6) : null, worth, worth === null ? null : worth - l.cost, l.cost, dayOf(l.shares, h.now))}</li>`; };
const FIRST = 15;
/** Un valor, que se despliega para ver sus compras. */
function stock(s, h) {
  const lots = h.lots.filter(l => l.shares > 0).reverse(), code = h.now?.from === 'google' ? h.rule.code : '', id = `valor-${h.key}`, ticker = h.rule?.code?.split(':')[1], price = button(h.now ? 'Cambiar el código o el precio' : 'Poner el precio', 'security', { id: h.key }, h.now ? 'btn' : 'btn main');
  return html`<li><details class="stock" data-fold="${id}" ${s.folds?.has(id) ? 'open' : ''}><summary class="line">${h.shares > 0 ? cells(html`<b>${ticker ?? h.name}</b>${ticker && html`<small class="dim">${h.name}</small>`}${h.far && html`<span class="tag wait">Comprueba el código</span>`}`, h.shares, h.now?.price ?? null, h.value, h.gain, h.cost, h.day) : html`<span class="nm"><b>${h.name}</b><small class="dim">Pagado ${formatMoney(h.waiting)}, sin entregar todavía</small></span>`}</summary><div class="inside">
    ${h.shares > 0 && html`<p class="dim">Pagado ${formatMoney(h.cost)}. ${source(s, h)}.${!h.name.startsWith(h.code) && ` ${h.code}.`}</p>`}
    ${h.far && html`<p class="why">El precio se aleja mucho del de la última compra, ${unit(h.last.price)}. Comprueba que el código sea de este valor.</p>`}
    ${h.shares > 0 && h.waiting > 0 && html`<p>Pagado y aún sin entregar: ${formatMoney(h.waiting)}.</p>`}${h.realised !== 0 && html`<p>Con lo ya vendido: <span class="${tone(h.realised)}">${signed(h.realised)}</span>, después de comisiones e impuestos.</p>`}
    ${h.missing > 0 && html`<p class="why">Faltan compras: se vendieron ${units(h.missing)} cuya compra no está en la app. Importa un archivo que empiece antes.</p>`}${h.odd && html`<p class="why">Ha tenido entregas, canjes o divisiones. Compara los títulos con los que ves en tu banco.</p>`}
    ${lots.length > 0 && html`${heads('Fecha de la compra', 'Precio de compra')}<ul class="lots">${lots.slice(0, FIRST).map(l => lot(h, l))}</ul>${lots.length > FIRST && html`<details data-fold="${id}-todas" ${s.folds?.has(`${id}-todas`) ? 'open' : ''}><summary>Compras anteriores (${lots.length - FIRST})</summary><ul class="lots">${lots.slice(FIRST).map(l => lot(h, l))}</ul></details>`}`}
    <div class="acts">${s.canEdit && h.shares > 0 && price}${code && html`<a class="btn" href="${googlePage(code)}" target="_blank" rel="noopener noreferrer">Ver su gráfico en Google</a>`}</div></div></details></li>`;
}
const summary = p => html`<div class="worth"><p class="big num">${formatMoney(p.value)}</p>${p.day !== null && html`<p class="num ${tone(p.day)}">${change(p.day, p.before)} hoy</p>`}</div>${p.day !== null && p.still > 0 && html`<p class="dim">La variación de hoy no incluye ${p.still === 1 ? '1 valor del' : `${p.still} valores de los`} que Google no da el cierre anterior.</p>`}${sums([['Pagado', p.cost], ['Ganado o perdido', html`<span class="num ${tone(p.gain)}">${change(p.gain, p.cost)}</span>`]])}`;

/** Lo que vale hoy una compra de la lista de movimientos, y lo ganado o perdido con ella. */
export function lotLine(s, t) {
  const x = s.holdings.lotOf(t.id); if (!x?.h.now) return ''; const { h, l } = x, worth = worthOf(l.shares, h.now.price), today = dayOf(l.shares, h.now);
  return html`<p class="lotline">${l.shares < l.bought ? `Lo que queda vale ${formatMoney(worth)}` : `Vale ${formatMoney(worth)}`} ${figure('', worth - l.cost, l.cost)}${today !== null && html` ${figure('', today, worth - today, 'hoy')}`}</p>`;
}
/** Una sola lista: cada cuenta de inversión en uso, sus valores y, al desplegarlos, sus compras. card: la tarjeta de una cuenta, con lo que valen sus valores en vez de lo anotado. */
export function holdingsSection(s, list, card) {
  const p = s.holdings, n = p.unclear.length, { prices } = s, asks = p.codes.length > 0, load = html`<p class="dim">${n ? `${n === 1 ? 'Hay 1 compra o venta guardada, pero sin' : `Hay ${n} compras y ventas guardadas, pero sin`} la cantidad de títulos. Se completan al importar otra vez el archivo del bróker: no se repite ningún movimiento ni cambia ningún saldo.` : 'Al importar los movimientos de vuestro bróker salen aquí vuestros valores, con lo que pagasteis, lo que valen hoy y lo ganado o perdido.'}</p>${s.canEdit && html`<p class="lead"><a class="btn" href="#importar">Importar</a></p>`}`;
  const see = button('Ver cuáles son', 'no-shares', {}, 'link'), sum = own => own.priced > 0 ? html`<span class="sum">${money(own.value)}${figure('', own.gain, own.cost)}${own.day !== null && figure('', own.day, own.before, 'hoy')}</span>` : null;
  return html`<section class="stocks">${p.any && html`${p.priced > 0 ? summary(p) : html`<p>Falta el precio de hoy de cada valor. Ábrelos y pon su código de Google o escribe el precio.</p>`}
    ${p.priced > 0 && p.bare > 0 && html`<p class="why">${p.bare === 1 ? 'Hay 1 valor sin precio. No está en estas sumas.' : `Hay ${p.bare} valores sin precio. No están en estas sumas.`}</p>`}
    ${n > 0 && html`<p class="why">${n === 1 ? '1 compra o venta no dice' : `${n} compras o ventas no dicen`} cuántos títulos son y no ${n === 1 ? 'está' : 'están'} en estas cifras. ${see}</p>`}
    ${asks && html`<p class="dim" role="status">${s.pricing ? 'Pidiendo los precios a Google…' : s.priceError ? `No se han podido pedir los precios. ${s.priceError}` : prices ? `Precios ${asOf(prices.at)}. Google puede dar el precio con retraso.` : 'Toca el botón de actualizar para pedir los precios a Google.'}</p>`}`}
    <div class="folders">${list.map(a => { const own = p.of(a.id); return html`<div class="folder"><ul class="accs">${card(a, sum(own))}</ul>${own.list.length > 0 && html`${heads('Valor', 'Precio')}<ul class="stocklist">${own.list.map(h => stock(s, h))}</ul>`}</div>`; })}</div>
    ${p.gone.length > 0 && html`<details class="off"><summary>Ya vendidos (${p.gone.length})</summary><ul class="rows">${p.gone.map(h => html`<li class="two"><p>${h.name}</p><span class="num ${tone(h.realised)}">${signed(h.realised)}</span></li>`)}</ul></details>`}
    ${p.realised !== 0 && html`<p class="dim lead">Con lo ya vendido: ${signed(p.realised)}, después de comisiones e impuestos.</p>`}${!p.any && html`${load}${n > 0 && html`<p>${see}</p>`}`}</section>`;
}

const find = (s, key) => s.holdings.held.find(h => h.key === key);
export const HOLDING_FORMS = {
  security: {
    open(s, { id }) {
      const h = find(s, id); return form(h.name, html`${field('Código de Google', 'code', html`maxlength="300" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="AMS:ABCD" value="${h.rule?.code ?? ''}"`)}<p class="dim">Es la bolsa y el código, como AMS:ABCD. También puedes pegar la dirección de su página. <a href="https://www.google.com/search?q=${encodeURIComponent(`${h.code} google finance`)}" target="_blank" rel="noopener noreferrer">Buscarlo en Google</a>. Las bolsas alemanas no suelen dar precio; prueba con Ámsterdam (AMS), París (EPA) o Milán (BIT).</p>${field('O el precio de un título, a mano (€)', 'price', html`inputmode="decimal" autocomplete="off" placeholder="0,00" value="${h.rule?.price ? number(h.rule.price / 1e6, 2, 6).replaceAll('.', '') : ''}"`)}<p class="dim">Solo se usa si Google no da el suyo.</p>`);
    },
    draft: (s, { id }) => ({ id: find(s, id)?.code }),
    save: (s, f, { id }) => ({ changes: saveQuote(s.model, id, { code: text(f, 'code'), price: text(f, 'price') }), message: 'Precio guardado', prices: true })
  },
  /** Las compras y ventas de las que no se saben los títulos, por cuenta, con lo que se puede hacer. */
  'no-shares': {
    open(s) {
      const all = s.holdings.unclear, name = id => s.accounts.find(a => a.id === id)?.name, banks = [...new Set(all.map(x => x.bank))], line = x => html`<li class="${s.canEdit && x.account ? 'two' : ''}"><p>${x.name}<small class="dim lot">${formatDate(x.at)}, ${x.cents < 0 ? 'compra' : 'venta'} de ${formatMoney(Math.abs(x.cents))}</small></p>${s.canEdit && x.account && html`<input class="few" name="shares-${x.id}" inputmode="decimal" autocomplete="off" placeholder="Títulos" aria-label="Títulos de ${x.name}, ${formatDate(x.at)}">`}</li>`;
      const body = html`${banks.map(id => {
        const mine = all.filter(x => x.bank === id), out = mine.filter(x => !x.covered), lost = mine.filter(x => x.covered);
        return html`<h3>${name(id)}</h3>${out.length > 0 && html`<p class="dim">${out.length === 1 ? 'De esta' : `De estas ${out.length}`} aún no ha llegado el dato. Importa otra vez el CSV de <b>esta cuenta</b>, desde el ${formatDate(out.map(x => x.at).sort()[0])}, y pulsa «Guardar».</p><ul class="rows">${out.map(line)}</ul>`}${lost.length > 0 && html`<p class="dim">${lost.length === 1 ? 'Esta no aparece' : `Estas ${lost.length} no aparecen`} en el archivo que importaste con ese importe y una fecha parecida. Puedes escribir los títulos.</p><ul class="rows">${lost.map(line)}</ul>`}`;
      })}`;
      const go = html`<a class="btn" href="#importar" data-shut>Ir a Importar</a>`;
      return s.canEdit ? form('Compras y ventas sin títulos', html`<p>${go}</p>${body}`) : html`<h2 id="dlg-t">Compras y ventas sin títulos</h2>${body}<div class="acts shut">${button('Cerrar', 'close')}</div>`;
    },
    draft: s => ({ unclear: s.holdings.unclear }),
    save(s, f, { unclear }) { const changes = writeShares(s.model, unclear, new Map(unclear.map(x => [x.id, text(f, `shares-${x.id}`)])), new Map(s.holdings.held.map(h => [h.name, h.code]))); if (!changes.length) throw new AppError('Escribe los títulos de alguna, o importa el archivo.'); return { changes, message: changes.length === 1 ? 'Títulos guardados' : `Títulos de ${changes.length} guardados`, prices: true }; }
  }
};
