import * as vscode from 'vscode';
import { checkObjectName, forbiddenNameChar, MAX_OBJECT_NAME, type ObjectNameIssue } from './objectNamePure';

/** The one place a name issue becomes text: every name check below goes through it. */
/** `kind` and `name` only matter for `exists`; the character checks leave them out. */
function issueText(issue: ObjectNameIssue, kind?: 'dimension' | 'cube', name = ''): string {
  switch (issue.code) {
    case 'empty': return vscode.l10n.t('Name must not be empty.');
    case 'tooLong': return vscode.l10n.t('Name is too long (max. {0} characters).', MAX_OBJECT_NAME);
    case 'badChar': return vscode.l10n.t('TM1 does not allow {0} in names.', issue.char === '\t' ? 'Tab' : issue.char);
    case 'exists': return kind === 'cube'
      ? vscode.l10n.t('Cube "{0}" already exists.', name)
      : vscode.l10n.t('Dimension "{0}" already exists.', name);
    case 'controlPrefix': return vscode.l10n.t('A name starting with "}" creates a control object.');
    case 'ruleChar': return vscode.l10n.t('"{0}" in a name gets in the way in rules.', issue.char);
  }
}

/** Localized {@link checkObjectName}: message plus whether it blocks (error) or only warns. */
export function objectNameIssue(
  kind: 'dimension' | 'cube', raw: string, existingNames: string[],
): { message: string; level: ObjectNameIssue['level'] } | undefined {
  const issue = checkObjectName(raw, existingNames);
  return issue && { message: issueText(issue, kind, (raw ?? '').trim()), level: issue.level };
}

/** {@link objectNameIssue} in the shape `showInputBox#validateInput` takes. */
export function validateObjectName(
  kind: 'dimension' | 'cube', raw: string, existingNames: string[],
): vscode.InputBoxValidationMessage | undefined {
  const issue = objectNameIssue(kind, raw, existingNames);
  return issue && {
    message: issue.message,
    severity: issue.level === 'error' ? vscode.InputBoxValidationSeverity.Error : vscode.InputBoxValidationSeverity.Warning,
  };
}

/** Characters only, for names of processes, chores, subsets, views and hierarchies (E2E w-input-O1). */
export function nameCharError(raw: string): string | undefined {
  const name = (raw ?? '').trim();
  const bad = name ? forbiddenNameChar(name) : undefined;
  const issue: ObjectNameIssue | undefined = !name ? { level: 'error', code: 'empty' }
    : bad !== undefined ? { level: 'error', code: 'badChar', char: bad } : undefined;
  return issue && issueText(issue);
}
