import { describe, it, expect, afterEach } from 'vitest';
import { _connectedConfigs, formatServerLabel, getServerNameByConfig, setServerNameResolver } from '../../serverState/state';
import type { Tm1Config } from '../../tm1Rest/transport/types';

const url = 'https://tm1.example:8016';
const admin = { serverUrl: url, username: 'admin', password: 'x', authType: 'basic' } as unknown as Tm1Config;
const reader = { serverUrl: url, username: 'reader', password: 'y', authType: 'basic' } as unknown as Tm1Config;

describe('server name by config (w-nonadmin F1)', () => {
  afterEach(() => { _connectedConfigs.clear(); setServerNameResolver(() => undefined); });

  it('two profiles on one URL each get their own name; the URL alone gives the first', () => {
    _connectedConfigs.set('p-admin', admin);
    _connectedConfigs.set('p-reader', reader);
    setServerNameResolver(() => 'Admin profile', (id) => ({ 'p-admin': 'Admin profile', 'p-reader': 'Reader profile' } as Record<string, string>)[id]);
    expect(getServerNameByConfig(reader)).toBe('Reader profile');
    expect(formatServerLabel(reader)).toBe('Reader profile');
    expect(formatServerLabel(admin)).toBe('Admin profile');
    expect(formatServerLabel(url)).toBe('Admin profile');
  });

  it('an unknown config falls back to the URL name, then to host:port', () => {
    setServerNameResolver(() => undefined);
    expect(formatServerLabel(reader)).toBe('tm1.example:8016');
  });
});
