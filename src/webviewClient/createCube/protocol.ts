// src/webviewClient/createCube/protocol.ts
//
// Messages between the "New Cube" dialog and its host
// (commands/cubeViewer/createCube.ts).

export type WebviewToHost =
  | { type: 'cancel' }
  | { type: 'submit'; name: string; dimensions: string[] }
  /** Sent 300 ms after typing stops; the name rule and the cube list live in the host. */
  | { type: 'checkName'; name: string };

export type HostToWebview =
  | { type: 'validationError'; message: string }
  /** Answer to checkName for `name`: an error blocks Create, a warning is only shown. */
  | { type: 'nameCheck'; name: string; error?: string; warning?: string };

/** window.__createCube: dimension names and the one client-side text. */
export interface CreateCubeBootstrap {
  dimensions: string[];
  texts: { minDims: string };
}
