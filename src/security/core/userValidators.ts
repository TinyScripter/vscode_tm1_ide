export interface ValidationResult { ok: boolean; reason?: string; }

/**
 * TM1 11.8 crashes on POST /Groups with a name over 255 characters (measured
 * 2026-12-12 with ASCII); 255 works. Counted in UTF-8 bytes: whether the limit
 * is bytes or characters is unmeasured, and too strict is harmless here.
 */
export const MAX_GROUP_NAME_LENGTH = 255;

export function groupNameTooLong(name: string): boolean {
  return new TextEncoder().encode(name).length > MAX_GROUP_NAME_LENGTH;
}


export function validatePassword(pw: string): ValidationResult {
  if (!pw || pw.length < 8) return { ok: false, reason: 'Password must be at least 8 characters' };
  return { ok: true };
}

/**
 * IBM sets no character rule for user names, and TM1 took j.doe, a@b.com,
 * "a b" and umlauts (E2E w-input-F7). Only empty names, control characters and
 * the group-name length limit are refused; DOMAIN\user must stay possible.
 */
export function validateUserName(name: string): ValidationResult {
  if (!name) return { ok: false, reason: 'Name required' };
  if (/[\x00-\x1f\x7f]/.test(name)) return { ok: false, reason: 'Name must not contain control characters' };
  if (groupNameTooLong(name)) return { ok: false, reason: `Name must be at most ${MAX_GROUP_NAME_LENGTH} bytes (UTF-8)` };
  return { ok: true };
}

/** IBM: "User names that include reserved characters cannot save private objects." */
export function userNameHasReservedChars(name: string): boolean {
  return /[\\/:*?"<>|]/.test(name);
}

export function validateGroupName(name: string, existing: string[]): ValidationResult {
  if (!name) return { ok: false, reason: 'Group name required' };
  if (groupNameTooLong(name)) return { ok: false, reason: `Group name must be at most ${MAX_GROUP_NAME_LENGTH} bytes (UTF-8)` };
  const lower = name.toLowerCase();
  if (existing.some(e => e.toLowerCase() === lower)) {
    return { ok: false, reason: 'Group name already exists' };
  }
  return { ok: true };
}
