import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { errMsg, rawErrMsg, ERR_MSG_KEYS, ERR_CONTEXT_KEYS, NO_SERVER_MESSAGE } from '../../utils/errMsg';

describe('errMsg', () => {
  it('replaces a refused name, keeping the context prefix', () => {
    const e = new Error("POST failed: HTTP 400: TM1ObjectEx::Register: Failed to register object 'a<b'");
    expect(errMsg(e)).toBe('TM1 does not accept this name (forbidden character or too long).');
    expect(errMsg(new Error('HTTP 400: ObjectNameInvalid'))).toBe('TM1 does not accept this name (forbidden character or too long).');
  });

  it('turns 403 into a permission sentence', () => {
    expect(errMsg(new Error('Save: HTTP 403: Forbidden'))).toBe('Save: No permission for this action on the TM1 server.');
  });
  it('turns the 400 rights refusals TM1 sends (Code 63/67) into the same sentence', () => {
    const want = 'Save: No permission for this action on the TM1 server.';
    for (const detail of [
      '{"error":{"code":"67","message":"Insufficient security privileges to put process in edit mode."}}',
      '{"error":{"code":"63","message":"ObjectSecurityNoAdminRights"}}',
      '{"error":{"code":"67","message":"ObjectSecurityNoWriteRights"}}',
      '{"error":{"code":"63","message":"You do not have the required permissions to create a user."}}',
    ]) {
      expect(errMsg(new Error(`Save: HTTP 400: ${detail}`))).toBe(want);
    }
    // Control: an ordinary 400 keeps TM1's text.
    expect(errMsg(new Error('Save: HTTP 400: {"error":{"code":"285","message":"StringCellUpdateError"}}'))).toContain('StringCellUpdateError');
  });

  it('names the missing object on 404', () => {
    const e = new Error("Process could not be deleted: HTTP 404: 'p1' can not be found in collection of type 'Process'.");
    expect(errMsg(e)).toBe('Process could not be deleted: "p1" no longer exists on the server.');
    // A bare 404 is a wrong route, not a deleted object: the raw text stays.
    expect(errMsg(new Error('HTTP 404: Not Found'))).toBe('HTTP 404: Not Found');
  });

  it('passes other errors through and cuts long quoted names', () => {
    expect(errMsg(new Error('connect ECONNREFUSED'))).toBe('connect ECONNREFUSED');
    expect(errMsg(new Error(`HTTP 400: bad '${'x'.repeat(200)}'`))).toBe(`HTTP 400: bad '${'x'.repeat(60)}…'`);
    expect(errMsg('plain')).toBe('plain');
  });

  it('drops the transport step and keeps known context', () => {
    expect(errMsg(new Error('Could not create process: POST failed: HTTP 400: ObjectNameInvalid')))
      .toBe('Could not create process: TM1 does not accept this name (forbidden character or too long).');
  });

  it('leaves rawErrMsg untouched', () => {
    expect(rawErrMsg(new Error('HTTP 404: x'))).toBe('HTTP 404: x');
  });

  it('every emitted key is in the English bundle', () => {
    const bundle = JSON.parse(fs.readFileSync(path.join(__dirname, '../../../l10n/bundle.l10n.json'), 'utf8'));
    for (const k of [...ERR_MSG_KEYS, ...ERR_CONTEXT_KEYS, NO_SERVER_MESSAGE]) { expect(bundle[k], k).toBe(k); }
  });
});
