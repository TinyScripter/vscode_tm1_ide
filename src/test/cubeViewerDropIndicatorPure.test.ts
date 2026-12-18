import { describe, it, expect } from 'vitest';
import {
  computeDropIndex,
  computeDropLinePos,
  findDropZone,
  resolveDropPlacement,
  type DropRect,
} from '../webviewClient/cubeViewerMonaco/dropIndicatorPure';

/** Two chips side by side in one row (y 0..20). */
const ONE_ROW: DropRect[] = [
  { left: 0, right: 100, top: 0, bottom: 20 },
  { left: 110, right: 200, top: 0, bottom: 20 },
];

/** Three chips, the third wraps into a second row (y 24..44). */
const TWO_ROWS: DropRect[] = [
  { left: 0, right: 100, top: 0, bottom: 20 },
  { left: 110, right: 200, top: 0, bottom: 20 },
  { left: 0, right: 100, top: 24, bottom: 44 },
];

describe('computeDropIndex', () => {
  it('returns 0 for an empty zone', () => {
    expect(computeDropIndex([], { x: 50, y: 10 })).toBe(0);
  });

  it('the left half of a chip means before it', () => {
    expect(computeDropIndex(ONE_ROW, { x: 20, y: 10 })).toBe(0);
  });

  it('the right half of a chip means after it', () => {
    expect(computeDropIndex(ONE_ROW, { x: 80, y: 10 })).toBe(1);
  });

  it('the right half of the last chip means at the end', () => {
    expect(computeDropIndex(ONE_ROW, { x: 190, y: 10 })).toBe(2);
  });

  it('left of the first chip means at the start', () => {
    expect(computeDropIndex(ONE_ROW, { x: -5, y: 10 })).toBe(0);
  });

  it('hits the second row and does not fall back to the first', () => {
    expect(computeDropIndex(TWO_ROWS, { x: 20, y: 30 })).toBe(2);
    expect(computeDropIndex(TWO_ROWS, { x: 80, y: 30 })).toBe(3);
  });

  it('below all rows means at the end', () => {
    expect(computeDropIndex(TWO_ROWS, { x: 5, y: 80 })).toBe(3);
  });

  it('above all rows means at the start', () => {
    expect(computeDropIndex(TWO_ROWS, { x: 190, y: -5 })).toBe(0);
  });

  it('in the vertical gap between two rows the lower row counts', () => {
    expect(computeDropIndex(TWO_ROWS, { x: 20, y: 22 })).toBe(2);
  });
});

describe('resolveDropPlacement', () => {
  it('recognizes the rest position: the same place the dimension already has', () => {
    expect(resolveDropPlacement(['A', 'B', 'C'], 'B', 1))
      .toEqual({ beforeDim: 'C', resting: true });
  });

  it('reports no rest position for a real change of position', () => {
    expect(resolveDropPlacement(['A', 'B', 'C'], 'B', 0))
      .toEqual({ beforeDim: 'A', resting: false });
  });

  it('returns null for appending at the end', () => {
    expect(resolveDropPlacement(['A', 'B', 'C'], 'B', 2))
      .toEqual({ beforeDim: null, resting: false });
    expect(resolveDropPlacement(['A', 'B'], 'B', 1))
      .toEqual({ beforeDim: null, resting: true });
  });

  it('skips the dragged dimension when resolving beforeDim', () => {
    expect(resolveDropPlacement(['A', 'B', 'C'], 'A', 1))
      .toEqual({ beforeDim: 'C', resting: false });
  });

  it('never knows a rest position for a move from a foreign zone', () => {
    expect(resolveDropPlacement(['A', 'B'], 'X', 1))
      .toEqual({ beforeDim: 'B', resting: false });
    expect(resolveDropPlacement([], 'X', 0))
      .toEqual({ beforeDim: null, resting: false });
  });

  it('clamps an index that is too large to the end', () => {
    expect(resolveDropPlacement(['A', 'B'], 'A', 99))
      .toEqual({ beforeDim: null, resting: false });
  });
});

describe('findDropZone', () => {
  const ZONES = [
    { id: 'rows', rect: { left: 0, right: 200, top: 100, bottom: 146 } },
    { id: 'cols', rect: { left: 236, right: 600, top: 100, bottom: 146 } },
    { id: 'titles', rect: { left: 0, right: 600, top: 44, bottom: 90 } },
  ];

  it('returns the zone containing the pointer', () => {
    expect(findDropZone(ZONES, { x: 50, y: 120 })).toBe('rows');
    expect(findDropZone(ZONES, { x: 300, y: 120 })).toBe('cols');
    expect(findDropZone(ZONES, { x: 300, y: 60 })).toBe('titles');
  });

  it('snaps to the nearest zone within tolerance around the edge', () => {
    // 8px past the right edge of rows (inside the swap-button gap)
    expect(findDropZone(ZONES, { x: 208, y: 120 }, 14)).toBe('rows');
    // 6px left of cols
    expect(findDropZone(ZONES, { x: 230, y: 120 }, 14)).toBe('cols');
  });

  it('returns null when pointer is far outside all zones', () => {
    expect(findDropZone(ZONES, { x: 300, y: 300 }, 14)).toBeNull();
  });
});

describe('computeDropLinePos', () => {
  const FALLBACK = { x: 70, top: 108, height: 28 };

  it('uses the fallback anchor for an empty zone', () => {
    expect(computeDropLinePos([], 0, FALLBACK)).toEqual(FALLBACK);
  });

  it('places the line before the first chip for index 0', () => {
    expect(computeDropLinePos(ONE_ROW, 0, FALLBACK)).toEqual({ x: -4, top: 0, height: 20 });
  });

  it('places the line at the midpoint between two chips on the same row', () => {
    expect(computeDropLinePos(ONE_ROW, 1, FALLBACK)).toEqual({ x: 105, top: 0, height: 20 });
  });

  it('places the line after the last chip when appending', () => {
    expect(computeDropLinePos(ONE_ROW, 2, FALLBACK)).toEqual({ x: 204, top: 0, height: 20 });
  });

  it('places the line before the wrapped chip when crossing a row break', () => {
    expect(computeDropLinePos(TWO_ROWS, 2, FALLBACK)).toEqual({ x: -4, top: 24, height: 20 });
  });
});
