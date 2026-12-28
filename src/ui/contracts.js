// Último paso de un archivo con varias cuentas: elegir qué contratos suyos se añaden como gastos fijos.
import { html } from './html.js';
import { button, top } from './common.js';
import { FREQUENCY } from './plan.js';
import { formatMoney } from '../domain/money.js';
import { formatDate } from '../domain/dates.js';
import { contractsIn } from '../usecases/contracts.js';

/** Pasa a elegir los contratos. Devuelve false si no hay ninguno que añadir. */
export function toContracts(s, imp) {
  const found = contractsIn(s.model, imp.set, imp.who, imp.pairs ?? new Map()); if (!found.fresh.length) return false; Object.assign(imp, { step: 'contracts', found, chosen: new Set() }); return true;
}
export const chosenContracts = ({ found, chosen }) => found.fresh.filter(x => chosen.has(x.key));
export function contractsStep(s) {
  const { imp } = s, { found: { fresh, have, unclear }, chosen } = imp, n = chosen.size, account = id => s.accounts.find(a => a.id === id)?.name;
  const item = x => html`<li class="imp"><label class="check"><input type="checkbox" data-contract="${x.key}" ${chosen.has(x.key) ? 'checked' : ''}><span class="what"><span>${x.name}</span><small class="dim">${FREQUENCY[x.frequency]}, próximo el ${formatDate(x.next)}. ${s.label(x.categoryId) ?? 'Sin categoría'}, en «${account(x.accountId)}»</small></span></label><span class="num">${formatMoney(x.amount)}</span>${x.twin && html`<p class="linked neg">Se parece a «${x.twin}», que ya tienes. Si es el mismo, no lo marques.</p>`}</li>`;
  return html`${top('Importar', imp.name)}<div class="sheet">${s.notices}<h2>¿Qué contratos quieres añadir como gastos fijos?</h2><p class="lead">El archivo los trae y todavía no están en Planificación. Los que marques contarán como previstos en «Disponible hoy» desde su próxima fecha. El importe es el del último pago; después puedes cambiarlo o quitarlos.</p>
    <ul class="rows">${fresh.map(item)}</ul>
    ${unclear.length > 0 && html`<details class="after"><summary>No se sabe cada cuánto se pagan (${unclear.length})</summary><p class="dim lead">Si alguno te interesa, añádelo a mano en Planificación.</p><ul class="unread">${unclear.map(t => html`<li>${t}</li>`)}</ul></details>`}
    ${have.length > 0 && html`<details class="after"><summary>Ya los tienes (${have.length})</summary><ul class="unread">${have.map(t => html`<li>${t}</li>`)}</ul></details>`}
    <div class="savebar"><div class="acts"><button type="button" class="btn main" data-do="contracts-save" ${n ? '' : 'disabled'}>${n ? `Añadir ${n === 1 ? '1 gasto fijo' : `${n} gastos fijos`}` : 'Marca los que quieras'}</button>${button('No añadir ninguno', 'contracts-skip')}</div></div></div>`;
}
