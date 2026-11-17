import { describe, it, expect } from 'vitest';
import {
  addCents,
  subtractCents,
  multiplyCentsByInteger,
  formatCentsToUsd,
  parseUsdStringToCents,
} from '../money.js';

describe('money utilities (pure integer cents invariants)', () => {
  describe('addCents', () => {
    it('adds two integer amounts correctly', () => {
      expect(addCents(100, 250)).toBe(350);
      expect(addCents(0, 0)).toBe(0);
      expect(addCents(-50, 100)).toBe(50);
    });

    it('rejects non-safe-integer inputs with TypeError before arithmetic', () => {
      expect(() => addCents(10.5, 20)).toThrow(TypeError);
      expect(() => addCents(20, 10.5)).toThrow(TypeError);
      expect(() => addCents(NaN, 100)).toThrow(TypeError);
      expect(() => addCents(Infinity, 100)).toThrow(TypeError);
      expect(() => addCents(Number.MAX_SAFE_INTEGER + 1, 1)).toThrow(TypeError);
    });

    it('rejects overflow beyond MAX_SAFE_INTEGER with RangeError after arithmetic', () => {
      expect(() => addCents(Number.MAX_SAFE_INTEGER, 1)).toThrow(RangeError);
    });
  });

  describe('subtractCents', () => {
    it('subtracts two integer amounts correctly', () => {
      expect(subtractCents(350, 100)).toBe(250);
      expect(subtractCents(100, 250)).toBe(-150);
      expect(subtractCents(0, 50)).toBe(-50);
    });

    it('rejects non-safe-integer inputs with TypeError before arithmetic', () => {
      expect(() => subtractCents(10.5, 20)).toThrow(TypeError);
      expect(() => subtractCents(20, 10.5)).toThrow(TypeError);
      expect(() => subtractCents(NaN, 100)).toThrow(TypeError);
    });

    it('rejects underflow beyond MIN_SAFE_INTEGER with RangeError after arithmetic', () => {
      expect(() => subtractCents(Number.MIN_SAFE_INTEGER, 1)).toThrow(RangeError);
    });
  });

  describe('multiplyCentsByInteger', () => {
    it('multiplies integer cents by integer factors correctly', () => {
      expect(multiplyCentsByInteger(500, 3)).toBe(1500);
      expect(multiplyCentsByInteger(500, 0)).toBe(0);
      expect(multiplyCentsByInteger(-200, 4)).toBe(-800);
    });

    it('rejects non-integer multipliers with TypeError before arithmetic', () => {
      expect(() => multiplyCentsByInteger(100, 1.5)).toThrow(TypeError);
      expect(() => multiplyCentsByInteger(100.5, 2)).toThrow(TypeError);
      expect(() => multiplyCentsByInteger(100, NaN)).toThrow(TypeError);
    });

    it('rejects overflow beyond MAX_SAFE_INTEGER with RangeError after arithmetic', () => {
      expect(() => multiplyCentsByInteger(Number.MAX_SAFE_INTEGER, 2)).toThrow(RangeError);
    });
  });

  describe('formatCentsToUsd', () => {
    it('formats positive cents to standard USD format', () => {
      expect(formatCentsToUsd(0)).toBe('$0.00');
      expect(formatCentsToUsd(5)).toBe('$0.05');
      expect(formatCentsToUsd(50)).toBe('$0.50');
      expect(formatCentsToUsd(150)).toBe('$1.50');
      expect(formatCentsToUsd(100000)).toBe('$1000.00');
    });

    it('formats negative cents with negative sign preceding currency symbol', () => {
      expect(formatCentsToUsd(-5)).toBe('-$0.05');
      expect(formatCentsToUsd(-150)).toBe('-$1.50');
      expect(formatCentsToUsd(-100000)).toBe('-$1000.00');
    });

    it('rejects non-safe-integer inputs with TypeError', () => {
      expect(() => formatCentsToUsd(10.5)).toThrow(TypeError);
      expect(() => formatCentsToUsd(NaN)).toThrow(TypeError);
      expect(() => formatCentsToUsd(Infinity)).toThrow(TypeError);
    });
  });

  describe('parseUsdStringToCents', () => {
    it('parses valid positive USD strings with or without dollar sign', () => {
      expect(parseUsdStringToCents('$12.50')).toBe(1250);
      expect(parseUsdStringToCents('12.50')).toBe(1250);
      expect(parseUsdStringToCents('$12.5')).toBe(1250);
      expect(parseUsdStringToCents('$12')).toBe(1200);
      expect(parseUsdStringToCents('12')).toBe(1200);
      expect(parseUsdStringToCents('$0.05')).toBe(5);
      expect(parseUsdStringToCents('0.05')).toBe(5);
      expect(parseUsdStringToCents('$0')).toBe(0);
    });

    it('parses valid negative USD strings with or without dollar sign', () => {
      expect(parseUsdStringToCents('-$1.50')).toBe(-150);
      expect(parseUsdStringToCents('-1.50')).toBe(-150);
      expect(parseUsdStringToCents('-$12')).toBe(-1200);
      expect(parseUsdStringToCents('-12')).toBe(-1200);
      expect(parseUsdStringToCents('-$0.05')).toBe(-5);
    });

    it('rejects strings with more than two decimal places', () => {
      expect(() => parseUsdStringToCents('12.345')).toThrow(/too many decimal places/);
      expect(() => parseUsdStringToCents('$1.999')).toThrow(/too many decimal places/);
    });

    it('rejects non-numeric and malformed inputs', () => {
      expect(() => parseUsdStringToCents('abc')).toThrow(/Invalid USD string format/);
      expect(() => parseUsdStringToCents('$12.xx')).toThrow(/Invalid USD string format/);
      expect(() => parseUsdStringToCents('12.34.56')).toThrow(/Invalid USD string format/);
      expect(() => parseUsdStringToCents('--12')).toThrow(/Invalid USD string format/);
      expect(() => parseUsdStringToCents('$')).toThrow(/Invalid USD string format/);
      expect(() => parseUsdStringToCents('')).toThrow(/empty input/);
      expect(() => parseUsdStringToCents('   ')).toThrow(/empty input/);
    });

    it('rejects non-string types with TypeError', () => {
      // @ts-expect-error testing runtime type guard
      expect(() => parseUsdStringToCents(123)).toThrow(TypeError);
      // @ts-expect-error testing runtime type guard
      expect(() => parseUsdStringToCents(null)).toThrow(TypeError);
    });
  });
});
