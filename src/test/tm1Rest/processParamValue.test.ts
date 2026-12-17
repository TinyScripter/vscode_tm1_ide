import { describe, it, expect } from 'vitest';
import { firstNonNumericParam, paramWireValue } from '../../tm1Rest/processParamValue';

describe('paramWireValue', () => {
  it('turns Numeric text into a JSON number', () => {
    expect(paramWireValue('Numeric', '2030')).toBe(2030);
    expect(paramWireValue('Numeric', ' 1.5 ')).toBe(1.5);
  });

  it('keeps a Numeric number as it is', () => {
    expect(paramWireValue('Numeric', 7)).toBe(7);
  });

  it('sends 0 for empty or non-numeric Numeric text', () => {
    expect(paramWireValue('Numeric', '')).toBe(0);
    expect(paramWireValue('Numeric', 'abc')).toBe(0);
    expect(paramWireValue('Numeric', undefined)).toBe(0);
  });

  it('keeps a String parameter as text, numbers included', () => {
    expect(paramWireValue('String', '2030')).toBe('2030');
    expect(paramWireValue('String', 5)).toBe('5');
    expect(paramWireValue('String', null)).toBe('');
  });
});

describe('firstNonNumericParam', () => {
  it('names the first numeric parameter whose text is no number', () => {
    expect(firstNonNumericParam([
      { Name: 'pEmpty', Type: 'Numeric', Value: '' },
      { Name: 'pNum', Type: 'Numeric', Value: 3 },
      { Name: 'pText', Type: 'String', Value: 'abc' },
      { Name: 'pComma', Type: 'Numeric', Value: ' 1,5 ' },
      { Name: 'pAbc', Type: 'Numeric', Value: 'abc' },
    ])).toEqual({ name: 'pComma', value: '1,5' });
  });
  it('accepts numbers, numeric text and empty values', () => {
    expect(firstNonNumericParam([
      { Name: 'a', Type: 'Numeric', Value: '1.5' },
      { Name: 'b', Type: 'Numeric', Value: '' },
      { Name: 'c', Type: 'Numeric', Value: -2 },
    ])).toBeUndefined();
    expect(firstNonNumericParam(undefined)).toBeUndefined();
  });
});
