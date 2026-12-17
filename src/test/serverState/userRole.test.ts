import { describe, it, expect, vi, beforeEach } from 'vitest';

const apiRequest = vi.fn();
vi.mock('../../tm1Rest/client', () => ({ apiRequest: (...a: unknown[]) => apiRequest(...a) }));

import { errMsgForServer, getUserRole, isModelAdmin, mayUseSecurity, readUserRole, forgetUserRole } from '../../serverState/userRole';

const cfg = {} as never;

describe('userRole (w-nonadmin)', () => {
  beforeEach(() => { apiRequest.mockReset(); forgetUserRole('s'); });

  it('stores the ActiveUser type and reports a change once', async () => {
    apiRequest.mockResolvedValue({ statusCode: 200, body: '{"Type":"DataAdmin"}' });
    expect(await readUserRole('s', cfg)).toBe(true);
    expect(getUserRole('s')).toBe('DataAdmin');
    apiRequest.mockResolvedValue({ statusCode: 200, body: '{"Type":"DataAdmin"}' });
    expect(await readUserRole('s', cfg)).toBe(false);
  });

  it('an unknown type, an error status or a throw leaves the role unknown', async () => {
    apiRequest.mockResolvedValue({ statusCode: 200, body: '{"Type":"Root"}' });
    await readUserRole('s', cfg);
    expect(getUserRole('s')).toBeUndefined();
    apiRequest.mockResolvedValue({ statusCode: 401, body: '' });
    await readUserRole('s', cfg);
    expect(getUserRole('s')).toBeUndefined();
    apiRequest.mockRejectedValue(new Error('net'));
    await readUserRole('s', cfg);
    expect(getUserRole('s')).toBeUndefined();
  });

  it('security tools: Admin, SecurityAdmin and unknown only', () => {
    expect(mayUseSecurity(undefined)).toBe(true);
    expect(mayUseSecurity('Admin')).toBe(true);
    expect(mayUseSecurity('SecurityAdmin')).toBe(true);
    expect(mayUseSecurity('DataAdmin')).toBe(false);
    expect(mayUseSecurity('OperationsAdmin')).toBe(false);
    expect(mayUseSecurity('User')).toBe(false);
  });

  it('empty-list hint: not for Admin, DataAdmin or an unknown role', () => {
    expect([undefined, 'Admin', 'DataAdmin'].map((r) => isModelAdmin(r as never))).toEqual([true, true, true]);
    expect((['SecurityAdmin', 'OperationsAdmin', 'User'] as const).map(isModelAdmin)).toEqual([false, false, false]);
  });

  it('a 404 for a reader says "no access", for an admin "no longer exists"', async () => {
    const err = new Error("HTTP 404: {\"error\":{\"code\":\"278\",\"message\":\"'p1' can not be found in collection of type 'Process'.\"}}");
    apiRequest.mockResolvedValue({ statusCode: 200, body: '{"Type":"User"}' });
    await readUserRole('s', cfg);
    expect(errMsgForServer(err, 's')).toMatch(/^No access to "p1"/);
    apiRequest.mockResolvedValue({ statusCode: 200, body: '{"Type":"Admin"}' });
    await readUserRole('s', cfg);
    expect(errMsgForServer(err, 's')).toBe('"p1" no longer exists on the server.');
  });
});
