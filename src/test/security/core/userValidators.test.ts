import { describe, it, expect } from 'vitest';
import {
  validatePassword, validateUserName, validateGroupName, userNameHasReservedChars,
} from '../../../security/core/userValidators';

describe('userValidators', () => {
  it('PW < 8 → error', () => expect(validatePassword('short').ok).toBe(false));
  it('PW >= 8 → ok', () => expect(validatePassword('long-enough').ok).toBe(true));
  it('PW empty → error', () => expect(validatePassword('').ok).toBe(false));

  it('UserName valid', () => expect(validateUserName('sales_01').ok).toBe(true));
  it('UserName with spaces, dots, @, umlauts and a domain', () => {
    for (const n of ['sales 01', 'j.doe', 'a@b.com', 'ünï', 'DOMÄNE\\user']) expect(validateUserName(n).ok).toBe(true);
  });
  it('UserName with a control character or over 255 bytes', () => {
    expect(validateUserName('a\tb').ok).toBe(false);
    expect(validateUserName('x'.repeat(256)).ok).toBe(false);
  });
  it('reserved characters only warn', () => {
    expect(userNameHasReservedChars('DOM\\user')).toBe(true);
    expect(userNameHasReservedChars('j.doe@x')).toBe(false);
  });
  it('UserName empty', () => expect(validateUserName('').ok).toBe(false));

  it('GroupName valid', () => expect(validateGroupName('Sales', []).ok).toBe(true));
  it('GroupName collision case-insensitive', () => expect(validateGroupName('SALES', ['Sales']).ok).toBe(false));
  it('GroupName empty', () => expect(validateGroupName('', []).ok).toBe(false));
  it('GroupName over 255 characters', () => {
    expect(validateGroupName('g'.repeat(256), []).ok).toBe(false);
    expect(validateGroupName('g'.repeat(255), []).ok).toBe(true);
    expect(validateGroupName('ä'.repeat(128), []).ok).toBe(false); // 256 bytes
  });
});
