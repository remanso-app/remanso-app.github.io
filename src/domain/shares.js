// Un pago puede repartirse entre varias categorías. Sigue siendo un solo movimiento, con el importe del banco: las partes solo dicen en qué se fue.

/** Clave de la tabla Config: `partes:<movimiento>` → [[categoría, céntimos], …]. La categoría del movimiento se queda con lo demás, así que todo suma siempre lo que dice el banco. */
export const SPLIT = 'partes:', MOST = 10;
export function readParts(value) {
  let list = null; try { list = JSON.parse(value || 'null'); } catch { /* alguien lo cambió a mano en la hoja */ }
  return Array.isArray(list) ? list.filter(x => Array.isArray(x) && typeof x[0] === 'string' && Number.isSafeInteger(x[1]) && x[1] > 0).map(([categoryId, amount]) => ({ categoryId, amount })) : [];
}
/**
 * Devuelve sharesOf(movimiento, cubierto, own): [{ categoryId, amount, covered }], con el signo del movimiento. covered es lo que paga una reserva, y cubre antes la categoría principal, salvo lo que ya se sabe de qué categoría es (own: [[categoría, céntimos], …]).
 * Sin partes, o si ya no caben porque el importe cambió, todo es de la categoría del movimiento.
 */
export function sharing(config = {}) {
  const partsOf = t => t.type === 'expense' ? readParts(config[SPLIT + t.id]) : [];
  const sharesOf = (t, covered = 0, own = []) => {
    const parts = partsOf(t), whole = Math.abs(t.amount), rest = whole - parts.reduce((n, p) => n + p.amount, 0); if (!parts.length || rest <= 0) return [{ categoryId: t.categoryId ?? null, amount: t.amount, covered }];
    const sizes = new Map([[t.categoryId ?? null, rest]]); for (const p of parts) sizes.set(p.categoryId, (sizes.get(p.categoryId) ?? 0) + p.amount);
    const known = new Map(); for (const [id, n] of own) known.set(id, Math.min(sizes.get(id) ?? 0, (known.get(id) ?? 0) + n));
    let left = covered - [...known.values()].reduce((n, x) => n + x, 0); return [...sizes].map(([categoryId, size]) => { const mine = known.get(categoryId) ?? 0, more = Math.min(left, size - mine); left -= more; return { categoryId, amount: t.amount < 0 ? -size : size, covered: mine + more }; });
  };
  return Object.assign(sharesOf, { partsOf });
}
