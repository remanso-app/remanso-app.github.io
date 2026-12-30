// Los valores de cada cuenta de inversión: lo pagado, lo que valen hoy y lo ganado o perdido.
import { html } from './html.js';
import { icon, TINT } from './drawings.js';
import { button, head, money, sums } from './common.js';
import { field, form, select, text } from './forms.js';
import { AppError } from '../data/errors.js';
import { formatMoney } from '../domain/money.js';
import { asOf, formatDate, shortDate } from '../domain/dates.js';
import { SHARE, worthOf } from '../domain/holdings.js';
import { ACCEPT } from './import.js';
import { newTrades, saveQuote, tradeChanges } from '../usecases/holdings.js';

const number = (n, min, max) => n.toLocaleString('es-ES', { minimumFractionDigits: min, maximumFractionDigits: max, useGrouping: 'always' }).replace('-', '\u2212');
const units = shares => `${number(shares / SHARE, 0, 6)} ${shares === SHARE ? 'título' : 'títulos'}`, unit = price => `${number(price / 1e6, 2, 4)} €`, day = at => at.slice(0, 10);
const signed = c => `${c > 0 ? '+' : ''}${formatMoney(c)}`, tone = c => c > 0 ? 'pos' : c < 0 ? 'neg' : '', rate = (gain, cost) => cost > 0 ? `${gain > 0 ? '+' : ''}${number(gain / cost * 100, 1, 1)} %` : '';
const change = (gain, cost) => html`<small class="num ${tone(gain)}">${signed(gain)}${rate(gain, cost) && ` (${rate(gain, cost)})`}</small>`;

/** Por qué un valor no tiene precio, o de dónde sale el que tiene. */
const source = (s, h) => h.now?.from === 'google' ? `${unit(h.now.price)} por título` : h.now ? `${unit(h.now.price)} por título, escrito a mano${h.now.on ? ` el ${shortDate(h.now.on)}` : ''}` : !h.rule?.code ? 'Falta su código o su precio' : s.pricing || !s.prices?.codes.split(' ').includes(h.rule.code) ? 'Precio por pedir a Google' : 'Google no da su precio';
const row = (s, h) => html`<li class="mov"><button type="button" data-do="security" data-id="${h.key}" aria-haspopup="dialog"><span class="tile" style="--t:${TINT.investment}">${icon('investment')}</span><span class="what"><span>${h.name}</span><small class="dim">${h.shares > 0 ? `${units(h.shares)}, pagado ${formatMoney(h.cost)}. ${source(s, h)}` : `Pagado ${formatMoney(h.waiting)}, sin entregar todavía`}${h.far && html` <span class="tag wait">Comprueba el código</span>`}</small></span><span class="worth">${h.value !== null && h.shares > 0 ? html`${money(h.value)}${change(h.gain, h.cost)}` : html`<span class="dim">Sin precio</span>`}</span></button></li>`;
const picker = label => html`<label class="btn file">${label}<input type="file" id="trades-file" accept="${ACCEPT}"></label>`;
const summary = p => sums([['Pagado', p.cost], ['Vale hoy', p.value, 1], ['Ganado o perdido', html`<span class="num ${tone(p.gain)}">${signed(p.gain)}${rate(p.gain, p.cost) && ` (${rate(p.gain, p.cost)})`}</span>`]]);

/** list: las cuentas de inversión en uso. */
export function holdingsSection(s, list) {
  const p = s.holdings; if (!p.any) return s.canEdit && html`<section class="stocks">${head('Vuestros valores')}<p class="dim">${p.unclear > 0 ? `${p.unclear === 1 ? 'Hay 1 compra o venta guardada, pero sin' : `Hay ${p.unclear} compras y ventas guardadas, pero sin`} la cantidad de títulos. Elige otra vez el CSV del bróker para completarlas: no se repite ningún movimiento ni cambia ningún saldo.` : 'Al importar el CSV de vuestro bróker salen aquí vuestros valores, con lo que pagasteis, lo que valen hoy y lo ganado o perdido.'}</p><p class="lead">${picker('Elegir el archivo')}</p></section>`;
  const { prices } = s, asks = p.codes.length > 0;
  return html`<section class="stocks">${head('Vuestros valores', s.canEdit && picker('Añadir compras'))}
    ${p.priced > 0 ? summary(p) : html`<p>Falta el precio de hoy de cada valor. Toca uno para poner su código de Google o escribir el precio.</p>`}
    ${p.priced > 0 && p.bare > 0 && html`<p class="why">${p.bare === 1 ? 'Hay 1 valor sin precio. No está en estas sumas.' : `Hay ${p.bare} valores sin precio. No están en estas sumas.`}</p>`}
    ${p.unclear > 0 && html`<p class="why">${p.unclear === 1 ? '1 compra o venta no dice' : `${p.unclear} compras o ventas no dicen`} cuántos títulos son y no ${p.unclear === 1 ? 'está' : 'están'} aquí.${s.canEdit && ' Se completan con «Añadir compras» y el CSV del bróker.'}</p>`}
    ${asks && html`<p class="dim" role="status">${s.pricing ? 'Pidiendo los precios a Google…' : s.priceError ? `No se han podido pedir los precios. ${s.priceError}` : prices ? `Precios ${asOf(prices.at)}. Google puede dar el precio con retraso.` : 'Toca el botón de actualizar para pedir los precios a Google.'}</p>`}
    ${list.map(a => { const own = p.of(a.id); return own.list.length > 0 && html`${list.filter(x => p.of(x.id).list.length).length > 1 && html`<div class="head"><h3>${a.name}</h3>${own.priced > 0 && html`<span class="worth">${money(own.value)}${change(own.gain, own.cost)}</span>`}</div>`}<ul class="rows">${own.list.map(h => row(s, h))}</ul>`; })}
    ${p.gone.length > 0 && html`<details class="off"><summary>Ya vendidos (${p.gone.length})</summary><ul class="rows">${p.gone.map(h => html`<li class="mov"><button type="button" data-do="security" data-id="${h.key}" aria-haspopup="dialog"><span class="tile" style="--t:${TINT.investment}">${icon('investment')}</span><span class="what"><span>${h.name}</span></span><span class="num ${tone(h.realised)}">${signed(h.realised)}</span></button></li>`)}</ul></details>`}
    ${p.realised !== 0 && html`<p class="dim lead">Con lo ya vendido: ${signed(p.realised)}, después de comisiones e impuestos.</p>`}</section>`;
}

const find = (s, key) => [...s.holdings.held, ...s.holdings.gone].find(h => h.key === key);
export const HOLDING_FORMS = {
  security: {
    open(s, { id }) {
      const h = find(s, id), lots = h.lots.filter(l => l.shares > 0).reverse(), now = h.now?.price, ask = s.canEdit && h.shares > 0;
      const body = html`<p class="dim">${h.name.startsWith(h.code) ? 'En' : `${h.code}, en`} «${s.accounts.find(a => a.id === h.account)?.name}»</p>${h.shares > 0 && sums([['Títulos', number(h.shares / SHARE, 0, 6)], ['Pagado', h.cost], ...(h.value === null ? [] : [['Precio de hoy', unit(now)], ['Vale hoy', h.value, 1], ['Ganado o perdido', html`<span class="num ${tone(h.gain)}">${signed(h.gain)}${rate(h.gain, h.cost) && ` (${rate(h.gain, h.cost)})`}</span>`]])])}
        ${h.waiting > 0 && html`<p>Pagado y aún sin entregar: ${formatMoney(h.waiting)}.</p>`}${h.realised !== 0 && html`<p>Con lo ya vendido: <span class="${tone(h.realised)}">${signed(h.realised)}</span>, después de comisiones e impuestos.</p>`}
        ${h.missing > 0 && html`<p class="why">Faltan compras: se vendieron ${units(h.missing)} cuya compra no está en la app. Usa «Añadir compras» con un archivo que empiece antes.</p>`}${h.odd && html`<p class="why">Ha tenido entregas, canjes o divisiones. Compara los títulos con los que ves en tu banco.</p>`}
        ${h.far && html`<p class="why">Este precio se aleja mucho del de la última compra, ${unit(h.last.price)}. Comprueba que el código sea de este valor.</p>`}`;
      const list = lots.length > 0 && html`<h3>Compras</h3><ul class="rows">${lots.slice(0, 200).map(l => { const worth = now ? worthOf(l.shares, now) : null; return html`<li class="two"><p>${formatDate(day(l.at))}<small class="dim lot">${units(l.shares)}${l.shares < l.bought ? `, quedan de ${number(l.bought / SHARE, 0, 6)}` : ''}${l.cost > 0 ? ` a ${unit(Math.round(l.cost / 100 / (l.shares / SHARE) * 1e6))}` : ''}</small></p><span class="worth">${money(l.cost)}${worth !== null && change(worth - l.cost, l.cost)}</span></li>`; })}</ul>`;
      if (!ask) return html`<h2 id="dlg-t">${h.name}</h2>${body}${list}<div class="acts shut">${button('Cerrar', 'close')}</div>`;
      return form(h.name, html`${body}<details class="quote" ${h.now ? '' : 'open'}><summary>${h.now ? 'Cambiar el código o el precio' : 'Poner el precio'}</summary>${field('Código de Google', 'code', html`maxlength="300" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="AMS:ABCD" value="${h.rule?.code ?? ''}"`)}<p class="dim">Es la bolsa y el código, como AMS:ABCD. También puedes pegar la dirección de su página. <a href="https://www.google.com/search?q=${encodeURIComponent(`${h.code} google finance`)}" target="_blank" rel="noopener noreferrer">Buscarlo en Google</a>. Las bolsas alemanas no suelen dar precio; prueba con Ámsterdam (AMS), París (EPA) o Milán (BIT).</p>${field('O el precio de un título, a mano (€)', 'price', html`inputmode="decimal" autocomplete="off" placeholder="0,00" value="${h.rule?.price ? number(h.rule.price / 1e6, 2, 6).replaceAll('.', '') : ''}"`)}<p class="dim">Solo se usa si Google no da el suyo.</p></details>${list}`);
    },
    draft: (s, { id }) => ({ id: find(s, id)?.code }),
    save: (s, f, { id }) => ({ changes: saveQuote(s.model, id, { code: text(f, 'code'), price: text(f, 'price') }), message: 'Precio guardado', prices: true })
  },
  'load-trades': {
    open(s, { statement, name }) {
      const fresh = newTrades(s.model, statement), all = statement.rows.filter(r => r.trade).length, list = s.accounts.filter(a => a.status === 'active' && a.type === 'investment');
      if (!all || !fresh.length) return html`<h2 id="dlg-t">Compras de valores</h2><p>${all ? 'Todas las operaciones de este archivo ya estaban.' : 'Este archivo no trae compras con su cantidad de títulos. Elige el CSV de movimientos del bróker.'}</p><div class="acts">${button('Cerrar', 'close')}</div>`;
      return form('Compras de valores', html`<p>«${name}» trae ${fresh.length === 1 ? '1 operación nueva' : `${fresh.length} operaciones nuevas`} de ${new Set(fresh.map(t => t.code)).size === 1 ? '1 valor' : `${new Set(fresh.map(t => t.code)).size} valores`}, desde el ${formatDate(fresh.map(t => day(t.at)).sort()[0])}.</p>${select('Son de la cuenta', 'accountId', [...(list.length > 1 ? [['', 'Elige la cuenta']] : []), ...list.map(a => [a.id, a.name])])}<p class="dim">Solo se guardan los títulos y lo que costaron. No se añaden movimientos ni cambia ningún saldo.</p>`);
    },
    draft: (s, { statement }) => ({ statement }),
    save(s, f, { statement }) { const id = text(f, 'accountId'); if (!id) throw new AppError('Elige la cuenta.', { at: 'accountId' }); const changes = tradeChanges(s.model, statement, id); return { changes, message: changes.length === 1 ? '1 operación guardada' : `${changes.length} operaciones guardadas` }; }
  }
};
