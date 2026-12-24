import { describe, expect, it } from 'vitest';
import { EDGE_DIRS, HEX_DIRS, hexCorners, hexToPixel } from '../src/core/hex';

/**
 * Edge d of a pointy-top hex lies between corner d and corner d+1. The
 * renderer decides each edge's border against EDGE_DIRS[d]; if the mapping
 * drifts, thick province borders land on the wrong side (missing on some,
 * spurious inside provinces).
 */
describe('edge-to-neighbor geometry', () => {
  const size = 30;

  it('covers every axial direction exactly once', () => {
    const key = ({ q, r }: { q: number; r: number }): string => `${q},${r}`;
    expect(new Set(EDGE_DIRS.map(key))).toEqual(new Set(HEX_DIRS.map(key)));
  });

  it('edge d midpoint equals the midpoint towards the EDGE_DIRS[d] neighbor', () => {
    const corners = hexCorners(0, 0, size);
    for (let d = 0; d < 6; d++) {
      const a = corners[d];
      const b = corners[(d + 1) % 6];
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const n = hexToPixel(EDGE_DIRS[d].q, EDGE_DIRS[d].r, size);
      const between = { x: n.x / 2, y: n.y / 2 };
      expect(Math.hypot(mid.x - between.x, mid.y - between.y)).toBeCloseTo(0, 6);
    }
  });

  it('vertical edges are E and W, diagonal edges match their corners', () => {
    expect(EDGE_DIRS[0]).toEqual({ q: 1, r: 0 }); // right vertical edge -> E
    expect(EDGE_DIRS[3]).toEqual({ q: -1, r: 0 }); // left vertical edge -> W
    // The old HEX_DIRS order decided the SE edge from the NE neighbor's state
    // (and mirrored NW/SW the same way) — regression guard.
    expect(EDGE_DIRS[1]).toEqual({ q: 0, r: 1 }); // lower-right edge -> SE
    expect(EDGE_DIRS[2]).toEqual({ q: -1, r: 1 }); // lower-left edge -> SW
    expect(EDGE_DIRS[4]).toEqual({ q: 0, r: -1 }); // upper-left edge -> NW
    expect(EDGE_DIRS[5]).toEqual({ q: 1, r: -1 }); // upper-right edge -> NE
  });
});
