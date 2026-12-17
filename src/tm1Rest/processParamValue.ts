/**
 * The `Value` of a process parameter as TM1 must receive it.
 *
 * TM1 types a parameter by the JSON type of `Value` and ignores `Type`: a quoted
 * `"2030"` with `Type: 'Numeric'` is stored as a String parameter (measured
 * 2026-10-14 on 11.8, again by E2E 108 on 2026-12-12). A Numeric parameter
 * therefore goes out as a JSON number. Empty or non-numeric text becomes 0.
 */
export function paramWireValue(type: string, value: unknown): string | number {
  if (type !== 'Numeric') { return String(value ?? ''); }
  if (typeof value === 'number') { return value; }
  const raw = String(value ?? '').trim();
  const n = Number(raw);
  return raw === '' || !Number.isFinite(n) ? 0 : n;
}

/**
 * The first Numeric parameter whose value is text that is no number (`abc`,
 * `1,5`); empty stays allowed and is sent as 0. paramWireValue would turn it
 * into 0 silently, so the editor refuses to save instead (E2E w-input-F8).
 */
export function firstNonNumericParam(
  params: ReadonlyArray<{ Name?: unknown; Type?: unknown; Value?: unknown }> | undefined,
): { name: string; value: string } | undefined {
  for (const p of params ?? []) {
    if (p.Type !== 'Numeric' || typeof p.Value === 'number') { continue; }
    const raw = String(p.Value ?? '').trim();
    if (raw !== '' && !Number.isFinite(Number(raw))) { return { name: String(p.Name ?? ''), value: raw }; }
  }
  return undefined;
}
