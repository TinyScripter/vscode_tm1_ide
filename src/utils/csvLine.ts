/**
 * One CSV line: a field holding the separator, a quote or a line break is
 * wrapped in quotes, with quotes doubled.
 */
export function csvLine(fields: readonly (string | number)[], sep = ';'): string {
  return fields.map(f => {
    const v = String(f);
    return v.includes(sep) || /["\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  }).join(sep);
}
