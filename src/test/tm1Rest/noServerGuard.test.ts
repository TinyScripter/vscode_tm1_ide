import { describe, it, expect } from 'vitest';
import { apiRequest, apiRequestBinary, getConfig } from '../../tm1Rest/client';
import { NO_SERVER_MESSAGE } from '../../utils/errMsg';

describe('no-server placeholder', () => {
  it('never reaches the network', async () => {
    await expect(apiRequest('GET', 'Cubes', undefined, undefined, getConfig())).rejects.toThrow(NO_SERVER_MESSAGE);
    await expect(apiRequestBinary('GET', 'Files', undefined, getConfig())).rejects.toThrow(NO_SERVER_MESSAGE);
  });
});
