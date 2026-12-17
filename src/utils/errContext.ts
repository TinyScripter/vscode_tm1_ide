// Pure, no vscode: the context prefixes `tm1Rest/` puts in front of
// `HTTP nnn:`. One list for both sides, so errMsg's localization cannot
// drift from the text tm1Rest throws (thermo 2026-12-13).

/** Prefixes errMsg localizes (each one is also an l10n key). */
export const ERR_CONTEXT = {
  processSave: 'Process could not be saved',
  processCreate: 'Process could not be created',
  processLookup: 'Process lookup failed',
  processDelete: 'Process could not be deleted',
  rulesSave: 'Rules could not be saved',
  cubeCreate: 'Cube could not be created',
  viewUpdate: 'View could not be updated',
  viewCreate: 'View could not be created',
  viewDelete: 'View could not be deleted',
  choreCreate: 'Chore could not be created',
  choreSave: 'Chore could not be saved',
  choreDelete: 'Chore could not be deleted',
} as const;

/** Prefixes that name a transport step and are dropped from the display. */
export const TRANSPORT_STEP = { patch: 'PATCH failed', post: 'POST failed' } as const;
