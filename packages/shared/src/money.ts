/**
 * Money utilities enforcing pure integer cents arithmetic (NFR-011, AR-57).
 * Floating-point arithmetic is strictly prohibited for monetary calculations.
 * Safe integer bounds are enforced before and after every operation.
 */

export function addCents(a: number, b: number): number {
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b)) {
    throw new TypeError(`Input amounts must be safe integers. Received a: ${a}, b: ${b}`);
  }
  const result = a + b;
  if (!Number.isSafeInteger(result)) {
    throw new RangeError(`Integer cents overflow: result ${result} exceeds safe integer bounds.`);
  }
  return result;
}

export function subtractCents(a: number, b: number): number {
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b)) {
    throw new TypeError(`Input amounts must be safe integers. Received a: ${a}, b: ${b}`);
  }
  const result = a - b;
  if (!Number.isSafeInteger(result)) {
    throw new RangeError(`Integer cents overflow: result ${result} exceeds safe integer bounds.`);
  }
  return result;
}

export function multiplyCentsByInteger(cents: number, factor: number): number {
  if (!Number.isSafeInteger(cents) || !Number.isSafeInteger(factor)) {
    throw new TypeError(`Cents and factor must be safe integers. Received cents: ${cents}, factor: ${factor}`);
  }
  const result = cents * factor;
  if (!Number.isSafeInteger(result)) {
    throw new RangeError(`Integer cents overflow: result ${result} exceeds safe integer bounds.`);
  }
  return result;
}

export function formatCentsToUsd(cents: number): string {
  if (!Number.isSafeInteger(cents)) {
    throw new TypeError(`Amount must be a safe integer. Received: ${cents}`);
  }
  const isNegative = cents < 0;
  const absCents = Math.abs(cents);
  const dollars = Math.trunc(absCents / 100);
  const remCents = String(absCents % 100).padStart(2, '0');
  const prefix = isNegative ? '-$' : '$';
  return `${prefix}${dollars}.${remCents}`;
}

export function parseUsdStringToCents(usdStr: string): number {
  if (typeof usdStr !== 'string') {
    throw new TypeError(`Expected a string. Received: ${typeof usdStr}`);
  }

  const trimmed = usdStr.trim();
  if (!trimmed) {
    throw new Error('Invalid USD string: empty input.');
  }

  const match = trimmed.match(/^([+-]?)\$?(\d+)(?:\.(\d+))?$/);
  if (!match) {
    throw new Error(`Invalid USD string format: "${usdStr}"`);
  }

  const [, sign, dollarStr, decimalStr] = match;

  if (decimalStr !== undefined && decimalStr.length > 2) {
    throw new Error(`Invalid USD string: too many decimal places in "${usdStr}"`);
  }

  const dollars = parseInt(dollarStr, 10);
  if (!Number.isSafeInteger(dollars)) {
    throw new RangeError(`Dollar amount exceeds safe integer bounds in "${usdStr}"`);
  }

  let cents = 0;
  if (decimalStr !== undefined) {
    const padded = decimalStr.padEnd(2, '0');
    cents = parseInt(padded, 10);
  }

  const totalCents = dollars * 100 + cents;
  if (!Number.isSafeInteger(totalCents)) {
    throw new RangeError(`Integer cents overflow when parsing "${usdStr}"`);
  }

  return sign === '-' ? -totalCents : totalCents;
}
