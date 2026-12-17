import type { ProcessTemplate, ProcessTemplateSource } from './processTemplateTypes';

export function serializeBundle(templates: ProcessTemplate[]): string {
  // `servers` travels along: a template scoped to some servers must not show
  // everywhere after a round trip (E2E editor-F3).
  const out = templates.map(({ name, description, source, servers }) => ({
    name,
    description,
    source,
    ...(servers ? { servers } : {}),
  }));
  return JSON.stringify(out, null, 2);
}

export function parseBundle(json: string): ProcessTemplate[] {
  const parsed = JSON.parse(json);
  if (!Array.isArray(parsed)) {
    throw new Error('Bundle must contain a JSON array of templates.');
  }
  const out: ProcessTemplate[] = [];
  for (const item of parsed) {
    if (typeof item !== 'object' || item === null) {
      continue;
    }
    const { name, description, source, servers } = item as Record<string, unknown>;
    if (typeof name !== 'string' || !name.trim()) {
      continue;
    }
    if (typeof source !== 'object' || source === null) {
      continue;
    }
    out.push({
      id: crypto.randomUUID(),
      name: name.trim(),
      description: typeof description === 'string' ? description : '',
      createdAt: new Date().toISOString(),
      source: source as ProcessTemplateSource,
      // Older bundles carry no filter: the template then shows on every server, as before.
      ...(typeof servers === 'string' && servers.trim() ? { servers } : {}),
    });
  }
  return out;
}
