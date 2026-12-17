// E2E git-F2: deploy compare showed a chore header difference because v12 writes
// StartTime without seconds. Both spellings must give the same instant.
import { describe, it, expect } from 'vitest';
import { startInstant } from '../../commands/chore/choreOverviewPure';

describe('startInstant', () => {
  it('reads 04:00+01:00 and 04:00:00+01:00 as the same instant', () => {
    expect(startInstant('2030-01-01T04:00+01:00')).toBe('2030-01-01T03:00:00.000Z');
    expect(startInstant('2030-01-01T04:00:00+01:00')).toBe('2030-01-01T03:00:00.000Z');
  });

  it('a different offset stays different', () => {
    expect(startInstant('2030-01-01T04:00+02:00')).not.toBe(startInstant('2030-01-01T04:00+01:00'));
  });

  it('unparseable or out-of-range text stays as it is', () => {
    expect(startInstant('nonsense')).toBe('nonsense');
    expect(startInstant(null)).toBeNull();
  });
});
