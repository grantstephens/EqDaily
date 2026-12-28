/**
 * parseLooseNumber reads what a person types into a number field: "1,000",
 * "2,5", "1.000,5". With both separators present the last one is the decimal
 * point. One kind alone separates thousands only for whole-number fields and
 * well-formed groups ("1,000", "1.000"); otherwise it is the decimal point.
 * Returns null for anything that is not a plain number.
 */
export function parseLooseNumber(text: string, decimals: number): number | null {
  let t = text.trim();
  if (!/^-?[\d.,]+$/.test(t)) return null;
  const dot = t.lastIndexOf('.');
  const comma = t.lastIndexOf(',');
  if (dot >= 0 && comma >= 0) {
    const decimal = dot > comma ? '.' : ',';
    const thousands = decimal === '.' ? ',' : '.';
    t = t.split(thousands).join('').replace(decimal, '.');
  } else if (decimals === 0 && /^-?[1-9]\d{0,2}([.,]\d{3})+$/.test(t)) {
    t = t.replace(/[.,]/g, '');
  } else {
    t = t.replace(',', '.');
  }
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}
