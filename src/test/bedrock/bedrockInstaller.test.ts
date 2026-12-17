import { describe, it, expect, vi } from 'vitest';
import { installBedrockManifest } from '../../bedrock/bedrockInstaller';
import { BATCH_CHUNK } from '../../tm1Rest/batch';

describe('installBedrockManifest', () => {
  it('hands the manifest to deploy in one slice and reports progress', async () => {
    const manifest = [
      { name: 'bedrock.a', payload: { PrologProcedure: 'a' } as any },
      { name: 'bedrock.b', payload: { PrologProcedure: 'b' } as any },
    ];
    const deploy = vi.fn().mockResolvedValue([undefined, undefined]);
    const progress: Array<{ done: number; total: number; current: string }> = [];
    const result = await installBedrockManifest(undefined as any, manifest, deploy, p => progress.push(p));
    expect(deploy).toHaveBeenCalledTimes(1);
    expect(result.installed).toBe(2);
    expect(result.failed).toEqual([]);
    expect(progress.at(-1)).toMatchObject({ done: 2, total: 2, current: 'bedrock.b' });
  });

  it('collects failures without aborting', async () => {
    const manifest = [
      { name: 'bedrock.a', payload: {} as any },
      { name: 'bedrock.b', payload: {} as any },
    ];
    const deploy = vi.fn().mockResolvedValue([undefined, new Error('boom')]);
    const result = await installBedrockManifest(undefined as any, manifest, deploy, () => {});
    expect(result.installed).toBe(1);
    expect(result.failed).toEqual([{ name: 'bedrock.b', error: 'boom' }]);
  });

  it('stops at the first missing right instead of failing every process (w-nonadmin O3)', async () => {
    // Two slices: the refusal in the first must keep the second from being sent.
    const manifest = Array.from({ length: BATCH_CHUNK + 1 }, (_, i) => ({ name: `bedrock.${i}`, payload: {} as any }));
    const refused = new Error('HTTP 400: {"error":{"code":"63","message":"ObjectSecurityNoAdminRights"}}');
    const deploy = vi.fn(async (_c: unknown, slice: readonly unknown[]) => slice.map(() => refused));
    await expect(installBedrockManifest(undefined as any, manifest, deploy, () => {})).rejects.toThrow(/ObjectSecurityNoAdminRights/);
    expect(deploy).toHaveBeenCalledTimes(1);
  });
});
