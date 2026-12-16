/**
 * Pure drop geometry for dragging dimensions between the axis zones
 * (no DOM, no vscode). Consumer: axis.ts.
 */

/** Excerpt of `DOMRect` that the index computation needs. */
export interface DropRect { left: number; right: number; top: number; bottom: number }

interface Band { top: number; bottom: number; from: number; to: number }

/** Group the chips of a wrapping zone into row bands. Neighbours whose
 *  vertical extents overlap belong to the same row. */
function _bands(rects: DropRect[]): Band[] {
  const bands: Band[] = [];
  rects.forEach((r, i) => {
    const cur = bands[bands.length - 1];
    if (cur && r.top < cur.bottom && r.bottom > cur.top) {
      cur.top = Math.min(cur.top, r.top);
      cur.bottom = Math.max(cur.bottom, r.bottom);
      cur.to = i;
    } else {
      bands.push({ top: r.top, bottom: r.bottom, from: i, to: i });
    }
  });
  return bands;
}

/**
 * Insertion index 0..rects.length for a pointer over a wrapping chip row.
 * `rects` are the boxes of the counted entries in zone order, WITHOUT the
 * dragged entry. Within a row, the midpoint of each chip decides: left of it
 * means before, right of it means after.
 */
export function computeDropIndex(rects: DropRect[], pointer: { x: number; y: number }): number {
  if (rects.length === 0) { return 0; }
  const bands = _bands(rects);
  if (pointer.y < bands[0].top) { return 0; }
  const last = bands[bands.length - 1];
  if (pointer.y >= last.bottom) { return rects.length; }
  // First row that ends below the pointer - in the gap between two rows this
  // is the lower one, which the pointer is heading toward.
  const band = bands.find((b) => pointer.y < b.bottom) ?? last;
  for (let i = band.from; i <= band.to; i++) {
    if (pointer.x < (rects[i].left + rects[i].right) / 2) { return i; }
  }
  return band.to + 1;
}

/**
 * Translates the index into what axis.ts needs: `beforeDim` for
 * `moveDimToZone` and `resting` - the index corresponds to the current position
 * of the dragged dimension in this zone, so releasing would have no effect.
 * `zoneDims` is the zone list INCLUDING the dragged dimension.
 */
export function resolveDropPlacement(
  zoneDims: string[], draggedDim: string, index: number,
): { beforeDim: string | null; resting: boolean } {
  const rest = zoneDims.filter((d) => d !== draggedDim);
  const at = Math.max(0, Math.min(index, rest.length));
  return { beforeDim: rest[at] ?? null, resting: zoneDims.indexOf(draggedDim) === at };
}

/** Euclidean distance from a point to an axis-aligned rectangle (0 when inside). */
function _distToRect(r: DropRect, p: { x: number; y: number }): number {
  const dx = p.x < r.left ? r.left - p.x : p.x > r.right ? p.x - r.right : 0;
  const dy = p.y < r.top ? r.top - p.y : p.y > r.bottom ? p.y - r.bottom : 0;
  return Math.hypot(dx, dy);
}

/**
 * Pick the target drop zone for a pointer coordinate. Direct hits always win;
 * otherwise the closest zone within `tolerancePx` is returned so drops near a
 * zone edge (or across the narrow swap divider) feel forgiving instead of aborting.
 */
export function findDropZone(
  zones: ReadonlyArray<{ id: string; rect: DropRect }>,
  pointer: { x: number; y: number },
  tolerancePx = 12,
): string | null {
  let bestId: string | null = null;
  let bestDist = tolerancePx;
  for (const z of zones) {
    const d = _distToRect(z.rect, pointer);
    if (d === 0) { return z.id; }
    if (d <= bestDist) {
      bestDist = d;
      bestId = z.id;
    }
  }
  return bestId;
}

export interface DropLinePos {
  x: number;
  top: number;
  height: number;
}

/**
 * Viewport coordinates for a non-shifting vertical drop indicator line.
 * `rects` are the boxes of the target zone's entries WITHOUT the dragged entry.
 * Because the line is positioned in fixed coordinates rather than inserted into
 * the flex flow, neighbouring chips never jump while hovering.
 */
export function computeDropLinePos(
  rects: readonly DropRect[],
  index: number,
  fallbackAnchor: DropLinePos,
): DropLinePos {
  if (rects.length === 0) { return fallbackAnchor; }
  const at = Math.max(0, Math.min(index, rects.length));
  const gap = 4;
  if (at === 0) {
    const r = rects[0];
    return { x: r.left - gap, top: r.top, height: Math.max(16, r.bottom - r.top) };
  }
  if (at >= rects.length) {
    const r = rects[rects.length - 1];
    return { x: r.right + gap, top: r.top, height: Math.max(16, r.bottom - r.top) };
  }
  const prev = rects[at - 1];
  const next = rects[at];
  const sameRow = prev.top < next.bottom && prev.bottom > next.top;
  if (sameRow) {
    const top = Math.min(prev.top, next.top);
    const bottom = Math.max(prev.bottom, next.bottom);
    return { x: (prev.right + next.left) / 2, top, height: Math.max(16, bottom - top) };
  }
  return { x: next.left - gap, top: next.top, height: Math.max(16, next.bottom - next.top) };
}
