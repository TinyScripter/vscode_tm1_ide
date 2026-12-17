// src/webviewClient/newProcess/protocol.ts
//
// Messages between the "New Process" wizard and its host
// (commands/processEditor/newProcess.ts). Field names of `finish` are the form
// keys commands/datasource/fromForm.ts#toDatasourceConfig reads.

export interface WizardParam { name: string; type: string; defaultValue: string; prompt: string }
export interface WizardVar { name: string; type: string; position: string; ignored: boolean }

export interface WizardFinish {
  name: string;
  templateId: string | null;
  dsType: string;
  datasourceName?: string;
  viewSubsetName?: string;
  delimiter?: string;
  quoteChar?: string;
  decimalSep?: string;
  thousandSep?: string;
  titleRows?: string;
  odbcUsername?: string;
  odbcPassword?: string;
  usesUnicode?: boolean;
  sqlQuery?: string;
  params: WizardParam[];
  variables: WizardVar[];
}

/** The data-source fields of `finish`, also what a template pre-fills. */
export type WizardDsFields = Omit<WizardFinish, 'name' | 'templateId' | 'params' | 'variables'>;

/**
 * What a template puts into the wizard steps (E2E editor-F4). `ds` is null when
 * the wizard does not offer the template's data-source type; the step then
 * stays as it is and shows `unknownDsType`.
 */
export interface WizardPrefill {
  params: WizardParam[];
  variables: WizardVar[];
  ds: WizardDsFields | null;
  unknownDsType?: string;
}

export type WebviewToHost =
  | { command: 'cancel' }
  | { command: 'getViews'; cube: string }
  | { command: 'getSubsets'; dimension: string }
  | { command: 'getCubeDimensions'; cube: string }
  | { command: 'finish'; data: WizardFinish };

export type HostToWebview =
  | { command: 'viewsLoaded'; views: string[] }
  | { command: 'subsetsLoaded'; subsets: string[] }
  | { command: 'cubeDimensionsLoaded'; dimensions: string[] };

/** window.__newProcess: the texts the script writes itself. */
export interface NewProcessBootstrap {
  texts: {
    nameRequired: string; description: string; paramDup: string;
    varsFromCube: string; varsEnterCube: string; varsCubeHint: string;
    varsSubset: string; varsSqlHint: string; varsAscii: string; varsNone: string;
    dsNotPrefilled: string;
  };
  /** Template id to pre-fill; the empty process ('') has none. */
  prefills: Record<string, WizardPrefill>;
}
