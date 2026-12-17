/**
 * Formats the four code sections of a `.pro` file and nothing else.
 *
 * A `.pro` is a record file: only the bodies of `572`–`575` are TI code. Running
 * the TI formatter over the whole file rewrote the records themselves — `567,","`
 * became `567, ", "` (a different data source delimiter), header and footer lines
 * were indented, the form feed in `576` vanished. Here every line outside a code
 * body keeps its exact bytes, line endings included.
 *
 * `572,N` states the line count of its body. The formatter may change it, so the
 * header is rewritten with the new count. The body is found the same way
 * `parseSections` finds it: the count decides when it holds, otherwise the body
 * runs to the next record line.
 */
const SECTION_RE = /^(572|573|574|575),(\d*)$/;
const RECORD_RE = /^\d{3},/;

/** Null when the text has no `572`–`575` header, i.e. is no `.pro` file. */
export function formatProSections(text: string, format: (code: string) => string): string | null {
  // [line, eol, line, eol, …, lastLine] — eols kept so untouched lines stay byte-identical.
  const parts = text.split(/(\r?\n)/);
  const lines: string[] = [];
  const eols: string[] = [];
  for (let i = 0; i < parts.length; i += 2) {
    lines.push(parts[i]);
    eols.push(parts[i + 1] ?? '');
  }
  if (!lines.some(l => SECTION_RE.test(l))) { return null; }
  const bodyEol = text.includes('\r\n') ? '\r\n' : '\n';

  let out = '';
  let i = 0;
  while (i < lines.length) {
    const m = SECTION_RE.exec(lines[i]);
    if (!m) { out += lines[i] + eols[i]; i++; continue; }

    const start = i + 1;
    let next = start;
    while (next < lines.length && !RECORD_RE.test(lines[next])) { next++; }
    const count = m[2] === '' ? NaN : parseInt(m[2], 10);
    const countHolds = count <= lines.length - start
      && lines.slice(start + count, next).every(l => l.trim() === '');
    const end = countHolds ? start + count : next;

    const body = lines.slice(start, end);
    if (body.length === 0) { out += lines[i] + eols[i]; i++; continue; }

    const formatted = format(body.join('\n')).replace(/\n$/, '').split('\n');
    out += `${m[1]},${formatted.length}${eols[i]}`;
    out += formatted.join(bodyEol) + eols[end - 1];
    i = end;
  }
  return out;
}
