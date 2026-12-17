// Conflict dialog of the process editor: someone else saved the process while
// it was open here. The dialog itself is shared (../_shared/mergeDialog.ts);
// this adapter feeds it the four code sections and the header fields, and on
// "Apply" writes the result into the editor (undo still reaches the old text).
// The next save builds on the server version shown (`resolvedEtag`).
import * as monaco from 'monaco-editor';
import { getL10n } from '../_shared/l10n';
import { openMergeDialog } from '../_shared/mergeDialog';
import { models, sharedState, vscode } from './state';
import { currentSections } from './sections';
import { getParameters, getSecurity, setSecurity } from './parameters';
import { getDataSource } from './dataSource';
import { getVariables } from './variables';
import { rerenderDataSource, rerenderParameters, rerenderVariables } from './init';
import { planSectionEdits } from './fileModePure';
import { markContentChanged } from './draftSync';
import { buildSavePayload } from './save';
import type { HostToWebview } from './protocol';

const L = getL10n();

type SectionKey = 'prolog' | 'metadata' | 'data' | 'epilog';
const SECTIONS: SectionKey[] = ['prolog', 'metadata', 'data', 'epilog'];
const SECTION_LABEL: Record<SectionKey, string> = { prolog: 'Prolog', metadata: 'Metadata', data: 'Data', epilog: 'Epilog' };

export function openConflictDialog(msg: Extract<HostToWebview, { type: 'conflictOpen' }>): void {
  const { server, base } = msg;
  const mineSections = currentSections();
  const mine = { parameters: getParameters(), variables: getVariables(), dataSource: getDataSource(), hasSecurity: getSecurity() };
  openMergeDialog({
    name: msg.processName,
    language: 'ti',
    sections: SECTIONS.map(k => ({ key: k, label: SECTION_LABEL[k], base: base.sections[k], server: server.sections[k], mine: mineSections[k] })),
    fields: [
      { key: 'parameters', label: L.mergeParameters, base: base.parameters, server: server.parameters, mine: mine.parameters },
      { key: 'variables', label: L.mergeVariables, base: base.variables, server: server.variables, mine: mine.variables },
      { key: 'dataSource', label: L.mergeDataSource, base: base.dataSource, server: server.dataSource, mine: mine.dataSource },
      { key: 'hasSecurity', label: L.securityAccess, base: base.hasSecurity, server: server.hasSecurity, mine: mine.hasSecurity },
    ],
    onApply(result, serverFields, save) {
      for (const { section, edit } of planSectionEdits(currentSections(), result as Record<SectionKey, string>)) {
        const model = models[section];
        const range = monaco.Range.fromPositions(model.getPositionAt(edit.offset), model.getPositionAt(edit.offset + edit.length));
        model.pushStackElement();
        model.pushEditOperations([], [{ range, text: edit.text }], () => null);
        model.pushStackElement();
      }
      if (serverFields.has('parameters')) { rerenderParameters(server.parameters); }
      if (serverFields.has('variables')) { rerenderVariables(server.variables); }
      if (serverFields.has('dataSource')) { rerenderDataSource(server.dataSource); }
      if (serverFields.has('hasSecurity')) { setSecurity(server.hasSecurity); }
      sharedState.resolvedEtag = msg.etag;
      markContentChanged();
      if (save) { vscode.postMessage(buildSavePayload('save')); }
    },
  });
}
