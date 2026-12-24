/**
 * Axial hex-grid math (pointy-top layout, "odd-r"-like rows via axial coordinates).
 * Map is a w×h block of axial coordinates: q in [0..w), r in [0..h).
 */

export interface Axial {
  q: number;
  r: number;
}

/** The six axial directions: E, NE, NW, W, SW, SE. */
export const HEX_DIRS: ReadonlyArray<Axial> = [
  { q: 1, r: 0 },
  { q: 1, r: -1 },
  { q: 0, r: -1 },
  { q: -1, r: 0 },
  { q: -1, r: 1 },
  { q: 0, r: 1 },
];

/**
 * The six axial directions indexed by hex EDGE, not by neighbor order:
 * edge d is the side between corner d and corner d+1 of a pointy-top hex
 * (see hexCorners), so it faces [E, SE, SW, W, NW, NE]. Drawing a border
 * for neighbor HEX_DIRS[d] on edge d puts diagonal borders on the wrong
 * side; use this array for per-edge rendering.
 */
export const EDGE_DIRS: ReadonlyArray<Axial> = [
  { q: 1, r: 0 }, // E — right vertical edge
  { q: 0, r: 1 }, // SE — lower-right edge
  { q: -1, r: 1 }, // SW — lower-left edge
  { q: -1, r: 0 }, // W — left vertical edge
  { q: 0, r: -1 }, // NW — upper-left edge
  { q: 1, r: -1 }, // NE — upper-right edge
];

export function axialAdd(a: Axial, b: Axial): Axial {
  return { q: a.q + b.q, r: a.r + b.r };
}

export function hexDistance(a: Axial, b: Axial): number {
  const dq = a.q - b.q;
  const dr = a.r - b.r;
  return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2;
}

/** Pointy-top pixel center for an axial hex of the given size. */
export function hexToPixel(q: number, r: number, size: number): { x: number; y: number } {
  return {
    x: size * Math.sqrt(3) * (q + r / 2),
    y: size * 1.5 * r,
  };
}

/** Convert a pixel point to fractional axial coordinates (pointy-top). */
export function pixelToAxial(x: number, y: number, size: number): { q: number; r: number } {
  const r = (y * 2) / (3 * size);
  const q = x / (size * Math.sqrt(3)) - r / 2;
  return { q, r };
}

/** Cube rounding of fractional axial coordinates. */
export function axialRound(qf: number, rf: number): Axial {
  const sf = -qf - rf;
  let q = Math.round(qf);
  let r = Math.round(rf);
  const s = Math.round(sf);
  const dq = Math.abs(q - qf);
  const dr = Math.abs(r - rf);
  const ds = Math.abs(s - sf);
  if (dq > dr && dq > ds) {
    q = -r - s;
  } else if (dr > ds) {
    r = -q - s;
  }
  return { q, r };
}

export function pixelToHex(x: number, y: number, size: number): Axial {
  const f = pixelToAxial(x, y, size);
  return axialRound(f.q, f.r);
}

/** Corner points of a pointy-top hexagon centered at (cx, cy). */
export function hexCorners(cx: number, cy: number, size: number): Array<{ x: number; y: number }> {
  const pts: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < 6; i++) {
    const angle = Math.PI / 180 * (60 * i - 30);
    pts.push({ x: cx + size * Math.cos(angle), y: cy + size * Math.sin(angle) });
  }
  return pts;
}
