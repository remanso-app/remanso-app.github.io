// Cuántos títulos se compraron o vendieron y a qué precio. Va en la nota del movimiento, tal como se lee.
const number = (micros, min, max) => (Math.abs(micros) / 1e6).toLocaleString('es-ES', { minimumFractionDigits: min, maximumFractionDigits: max, useGrouping: 'always' });
/** Cantidad y precio en millonésimas → «0,4321 títulos a 115,70 €». '' si falta la cantidad. */
export const unitsText = (shares, price) => shares ? `${number(shares, 0, 6)} ${Math.abs(shares) === 1e6 ? 'título' : 'títulos'}${price ? ` a ${number(price, 2, 4)} €` : ''}` : '';
/** Lo que dice de ello una nota, o ''. */
export const unitsIn = notes => /\d[\d.,]* títulos?(?: a \d[\d.,]* €)?/.exec(notes ?? '')?.[0] ?? '';
