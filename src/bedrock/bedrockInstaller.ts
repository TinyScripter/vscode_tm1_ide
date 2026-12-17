import type { Tm1Config } from '../tm1Rest/transport/types';
import type { BedrockManifestEntry } from './bedrockManifest';
import { errMsg, isPermissionError } from '../utils/errMsg';
import { BATCH_CHUNK } from '../tm1Rest/batch';

export interface InstallProgress {
  done: number;
  /** Processes written since the previous report (one `$batch` chunk). */
  step: number;
  total: number;
  current: string;
}

export interface InstallResult {
  installed: number;
  failed: Array<{ name: string; error: string }>;
}

/** Writes a slice of processes; per entry, the error or undefined. */
export type ProcessDeployer = (
  cfg: Tm1Config, entries: ReadonlyArray<{ name: string; payload: Record<string, any> }>,
) => Promise<Array<Error | undefined>>;

export async function installBedrockManifest(
  cfg: Tm1Config,
  manifest: BedrockManifestEntry[],
  deploy: ProcessDeployer,
  onProgress: (p: InstallProgress) => void,
): Promise<InstallResult> {
  const failed: Array<{ name: string; error: string }> = [];
  let installed = 0;
  for (let i = 0; i < manifest.length; i += BATCH_CHUNK) {
    const slice = manifest.slice(i, i + BATCH_CHUNK);
    const errors = await deploy(cfg, slice);
    slice.forEach((entry, k) => {
      const err = errors[k];
      if (err === undefined) { installed++; return; }
      // A missing right fails every process the same way: stop at the first.
      if (isPermissionError(err)) { throw err; }
      failed.push({ name: entry.name, error: errMsg(err) });
    });
    onProgress({ done: i + slice.length, step: slice.length, total: manifest.length, current: slice[slice.length - 1].name });
  }
  return { installed, failed };
}
