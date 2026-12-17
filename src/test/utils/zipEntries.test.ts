import { describe, it, expect } from 'vitest';
import JSZip = require('jszip');
import { zipEntries } from '../../utils/zipEntries';

describe('zipEntries', () => {
  it('reads stored and deflated entries behind a zip comment; non-zip is null', async () => {
    const zip = new JSZip();
    zip.file('a/stored.txt', 'plain', { compression: 'STORE' });
    zip.file('a/packed.xml', '<x>Grüße</x>'.repeat(500), { compression: 'DEFLATE' });
    const buf = await zip.generateAsync({ type: 'nodebuffer', comment: 'a comment' });
    const files = zipEntries(buf);
    expect([...(files?.keys() ?? [])].sort()).toEqual(['a/', 'a/packed.xml', 'a/stored.txt']);
    expect(files?.get('a/stored.txt')?.().toString()).toBe('plain');
    expect(files?.get('a/packed.xml')?.().toString('utf8')).toBe('<x>Grüße</x>'.repeat(500));
    expect(zipEntries(Buffer.from('PK not really a zip'))).toBeNull();
  });
});
