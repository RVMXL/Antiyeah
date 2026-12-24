import { hexCorners, hexToPixel, EDGE_DIRS } from '../core/hex';
import { NEUTRAL_COLOR, PLAYER_COLORS, UNIT_STATS } from '../core/constants';
import { visibleSet } from '../core/rules';
import type { GameState, Hex } from '../core/types';
import type { Camera } from './camera';

export interface Highlights {
  selected: number | null;
  reach: Set<number>;
  capture: Set<number>;
  merge: Set<number>;
  chop: Set<number>;
  build: Set<number>;
}

export const EMPTY_HIGHLIGHTS: Highlights = {
  selected: null,
  reach: new Set(),
  capture: new Set(),
  merge: new Set(),
  chop: new Set(),
  build: new Set(),
};

const HEX_SIZE = 30;

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private visibleCache: Set<number> | null = null;
  private visibleFor = -1;
  private visibleTurn = -1;
  private visibleRev = -1;
  private rev = 0;
  time = 0;

  constructor(private canvas: HTMLCanvasElement, public cam: Camera) {
    this.ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  }

  /** Bump when the state changed so fog gets recomputed. */
  invalidate(): void {
    this.rev++;
  }

  resize(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = this.canvas.getBoundingClientRect();
    this.canvas.width = Math.max(1, Math.floor(rect.width * dpr));
    this.canvas.height = Math.max(1, Math.floor(rect.height * dpr));
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.cam.setViewport(rect.width, rect.height);
  }

  private visibility(state: GameState, viewer: number): Set<number> | null {
    if (!state.fog) return null;
    if (this.visibleCache && this.visibleFor === viewer && this.visibleTurn === state.turn + state.cur * 1000 && this.visibleRev === this.rev) {
      return this.visibleCache;
    }
    this.visibleCache = visibleSet(state, viewer);
    this.visibleFor = viewer;
    this.visibleTurn = state.turn + state.cur * 1000;
    this.visibleRev = this.rev;
    return this.visibleCache;
  }

  render(state: GameState, viewer: number, hl: Highlights, hover: number | null): void {
    const ctx = this.ctx;
    const rect = this.canvas.getBoundingClientRect();
    ctx.clearRect(0, 0, rect.width, rect.height);
    ctx.fillStyle = '#144a7c';
    ctx.fillRect(0, 0, rect.width, rect.height);

    const visible = this.visibility(state, viewer);
    // Under fog of war a hex outside the viewer's sight reveals only terrain:
    // its owner's color, borders, buildings and units stay hidden. Own hexes
    // are always drawn as their own (the player knows their own land).
    const hiddenAt = (i: number): boolean => visible !== null && !visible.has(i) && state.hexes[i].owner !== viewer;
    const drawnOwner = (i: number): number => (hiddenAt(i) ? -1 : state.hexes[i].owner);
    const size = HEX_SIZE;
    const corners = (i: number): Array<{ x: number; y: number }> => {
      const { q, r } = axialOf(state, i);
      const p = hexToPixel(q, r, size);
      return hexCorners(p.x, p.y, size * 0.985);
    };
    const toScreen = (p: { x: number; y: number }): { x: number; y: number } => this.cam.apply(p.x, p.y);

    // --- terrain pass ---
    for (let i = 0; i < state.hexes.length; i++) {
      const hex = state.hexes[i];
      const scr = corners(i).map(toScreen);
      ctx.beginPath();
      ctx.moveTo(scr[0].x, scr[0].y);
      for (let k = 1; k < 6; k++) ctx.lineTo(scr[k].x, scr[k].y);
      ctx.closePath();
      if (hex.terrain === 'water') {
        ctx.fillStyle = '#2a83c2';
        ctx.fill();
        continue;
      }
      if (hex.owner >= 0 && !hiddenAt(i)) {
        const c = PLAYER_COLORS[state.players[hex.owner]?.color % PLAYER_COLORS.length] ?? NEUTRAL_COLOR;
        ctx.fillStyle = c.base;
      } else {
        ctx.fillStyle = NEUTRAL_COLOR.base;
      }
      ctx.fill();
      // grid stroke
      ctx.strokeStyle = 'rgba(0,0,0,0.18)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // --- province borders ---
    ctx.lineCap = 'round';
    for (let i = 0; i < state.hexes.length; i++) {
      const hex = state.hexes[i];
      if (hex.terrain !== 'land') continue;
      const owner = drawnOwner(i);
      const { q, r } = axialOf(state, i);
      const center = hexToPixel(q, r, size);
      const pts = hexCorners(center.x, center.y, size);
      for (let d = 0; d < 6; d++) {
        // Edge d lies between corners d and d+1 and faces EDGE_DIRS[d] —
        // not HEX_DIRS[d] (the diagonal neighbor order differs).
        const nq = q + EDGE_DIRS[d].q;
        const nr = r + EDGE_DIRS[d].r;
        let border = false;
        if (nq < 0 || nr < 0 || nq >= state.w || nr >= state.h) {
          border = true;
        } else {
          const ni = nr * state.w + nq;
          const nh = state.hexes[ni];
          const ownerN = nh.terrain === 'land' ? drawnOwner(ni) : -1;
          if (ownerN !== owner) border = true;
        }
        if (!border) continue;
        // Edge between corner d and corner d+1.
        const a = pts[d];
        const b = pts[(d + 1) % 6];
        const sa = toScreen(a);
        const sb = toScreen(b);
        if (owner >= 0) {
          const c = PLAYER_COLORS[state.players[owner]?.color % PLAYER_COLORS.length] ?? NEUTRAL_COLOR;
          ctx.strokeStyle = c.dark;
          ctx.lineWidth = Math.max(3, size * 0.16);
        } else {
          ctx.strokeStyle = 'rgba(60,60,60,0.7)';
          ctx.lineWidth = 1.6;
        }
        ctx.beginPath();
        ctx.moveTo(sa.x, sa.y);
        ctx.lineTo(sb.x, sb.y);
        ctx.stroke();
      }
    }

    // --- highlights ---
    const pulse = 0.5 + 0.25 * Math.sin(this.time / 300);
    const fillHexes = (set: Set<number>, color: string): void => {
      for (const i of set) {
        const scr = corners(i).map(toScreen);
        ctx.beginPath();
        ctx.moveTo(scr[0].x, scr[0].y);
        for (let k = 1; k < 6; k++) ctx.lineTo(scr[k].x, scr[k].y);
        ctx.closePath();
        ctx.fillStyle = color;
        ctx.fill();
      }
    };
    fillHexes(hl.reach, 'rgba(255,255,255,0.30)');
    fillHexes(hl.chop, 'rgba(255,255,255,0.30)');
    fillHexes(hl.merge, `rgba(80,255,120,${0.35 + pulse * 0.2})`);
    fillHexes(hl.capture, `rgba(255,70,70,${0.40 + pulse * 0.25})`);
    fillHexes(hl.build, `rgba(90,170,255,${0.35 + pulse * 0.25})`);
    if (hover !== null && hover >= 0) {
      fillHexes(new Set([hover]), 'rgba(255,255,255,0.14)');
    }
    if (hl.selected !== null && hl.selected >= 0) {
      const scr = corners(hl.selected).map(toScreen);
      ctx.beginPath();
      ctx.moveTo(scr[0].x, scr[0].y);
      for (let k = 1; k < 6; k++) ctx.lineTo(scr[k].x, scr[k].y);
      ctx.closePath();
      ctx.strokeStyle = 'rgba(255,255,255,0.95)';
      ctx.lineWidth = 3;
      ctx.stroke();
    }

    // --- objects pass (respect fog) ---
    for (let i = 0; i < state.hexes.length; i++) {
      const hex = state.hexes[i];
      const hidden = visible !== null && !visible.has(i);
      const { q, r } = axialOf(state, i);
      const center = hexToPixel(q, r, size);
      const c = toScreen(center);
      if (hex.tree) {
        this.drawTree(ctx, c.x, c.y, hex, size * this.cam.zoom, hidden);
      }
      if (hex.bld && (!hidden || hex.owner === viewer)) {
        this.drawBuilding(ctx, c.x, c.y, hex, size * this.cam.zoom);
      }
      if (hex.unit && (!hidden || hex.owner === viewer)) {
        this.drawUnit(ctx, c.x, c.y, state, hex, size * this.cam.zoom);
      }
      if (hex.bld === 'farm' && !hidden) {
        // farms show nothing extra; drawn above
      }
    }

    // --- fog pass ---
    if (visible !== null) {
      for (let i = 0; i < state.hexes.length; i++) {
        if (visible.has(i)) continue;
        const scr = corners(i).map(toScreen);
        ctx.beginPath();
        ctx.moveTo(scr[0].x, scr[0].y);
        for (let k = 1; k < 6; k++) ctx.lineTo(scr[k].x, scr[k].y);
        ctx.closePath();
        ctx.fillStyle = 'rgba(6,18,34,0.72)';
        ctx.fill();
      }
    }
  }

  private drawTree(ctx: CanvasRenderingContext2D, x: number, y: number, hex: Hex, s: number, hidden: boolean): void {
    const scale = s / 30;
    if (hidden) ctx.globalAlpha = 0.35;
    if (hex.tree === 1) {
      // palm
      ctx.strokeStyle = '#6d4c2f';
      ctx.lineWidth = Math.max(1.5, 3 * scale);
      ctx.beginPath();
      ctx.moveTo(x, y + 8 * scale);
      ctx.quadraticCurveTo(x + 2 * scale, y, x, y - 4 * scale);
      ctx.stroke();
      ctx.strokeStyle = '#2f9e44';
      ctx.lineWidth = Math.max(1.5, 2.5 * scale);
      for (let a = 0; a < 5; a++) {
        const ang = Math.PI * (0.15 + 0.175 * a);
        ctx.beginPath();
        ctx.moveTo(x, y - 4 * scale);
        ctx.lineTo(x + Math.cos(ang) * 9 * scale, y - 4 * scale + Math.sin(ang) * 6 * scale);
        ctx.stroke();
      }
    } else {
      // pine
      ctx.fillStyle = hidden ? '#1e5a2e' : '#2f7d3b';
      ctx.beginPath();
      ctx.moveTo(x, y - 10 * scale);
      ctx.lineTo(x + 7 * scale, y + 7 * scale);
      ctx.lineTo(x - 7 * scale, y + 7 * scale);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#5d4037';
      ctx.fillRect(x - 1.5 * scale, y + 6 * scale, 3 * scale, 4 * scale);
    }
    ctx.globalAlpha = 1;
  }

  private drawBuilding(ctx: CanvasRenderingContext2D, x: number, y: number, hex: Hex, s: number): void {
    const scale = s / 30;
    switch (hex.bld) {
      case 'castle': {
        const w = 16 * scale;
        ctx.fillStyle = '#eceff1';
        ctx.fillRect(x - w / 2, y - 6 * scale, w, 12 * scale);
        ctx.fillStyle = '#b0bec5';
        ctx.fillRect(x - w / 2 - 2 * scale, y - 12 * scale, 5 * scale, 8 * scale);
        ctx.fillRect(x + w / 2 - 3 * scale, y - 12 * scale, 5 * scale, 8 * scale);
        ctx.fillRect(x - 3 * scale, y - 14 * scale, 6 * scale, 10 * scale);
        ctx.fillStyle = '#37474f';
        ctx.fillRect(x - 2.5 * scale, y + 1 * scale, 5 * scale, 5 * scale);
        break;
      }
      case 'farm': {
        ctx.fillStyle = '#ffd54f';
        ctx.beginPath();
        ctx.moveTo(x - 9 * scale, y + 6 * scale);
        ctx.lineTo(x, y - 8 * scale);
        ctx.lineTo(x + 9 * scale, y + 6 * scale);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#8d6e63';
        ctx.fillRect(x - 4 * scale, y + 1 * scale, 8 * scale, 5 * scale);
        break;
      }
      case 'tower':
      case 'strong': {
        const tall = hex.bld === 'strong';
        ctx.fillStyle = tall ? '#546e7a' : '#90a4ae';
        ctx.fillRect(x - 5 * scale, y - (tall ? 14 : 10) * scale, 10 * scale, (tall ? 20 : 16) * scale);
        ctx.fillStyle = tall ? '#37474f' : '#607d8b';
        ctx.fillRect(x - 6.5 * scale, y - (tall ? 17 : 13) * scale, 13 * scale, 4 * scale);
        break;
      }
      default:
        break;
    }
  }

  private drawUnit(ctx: CanvasRenderingContext2D, x: number, y: number, state: GameState, hex: Hex, s: number): void {
    if (!hex.unit) return;
    const scale = s / 30;
    const r = 9.5 * scale;
    const c = PLAYER_COLORS[state.players[hex.owner]?.color % PLAYER_COLORS.length] ?? NEUTRAL_COLOR;
    ctx.globalAlpha = hex.unit.moved ? 0.75 : 1;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = c.light;
    ctx.fill();
    ctx.lineWidth = Math.max(1.5, 2.2 * scale);
    ctx.strokeStyle = c.dark;
    ctx.stroke();
    // power pips
    const power = UNIT_STATS[hex.unit.type].power;
    ctx.fillStyle = '#263238';
    const pipR = Math.max(1.2, 1.6 * scale);
    for (let k = 0; k < power; k++) {
      const px = x - ((power - 1) * 3.2 * scale) / 2 + k * 3.2 * scale;
      ctx.beginPath();
      ctx.arc(px, y, pipR, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  /** Hex index under a screen point, or -1. */
  pickHex(state: GameState, screenX: number, screenY: number): number {
    const w = this.cam.invert(screenX, screenY);
    const size = HEX_SIZE;
    // approximate then refine among neighbors
    const frac = { q: w.x / (size * Math.sqrt(3)), r: (w.y * 2) / (3 * size) };
    const qf = frac.q - frac.r / 2;
    let best = -1;
    let bestD = Infinity;
    for (let dq = -1; dq <= 1; dq++) {
      for (let dr = -1; dr <= 1; dr++) {
        const q = Math.round(qf) + dq;
        const r = Math.round(frac.r) + dr;
        if (q < 0 || r < 0 || q >= state.w || r >= state.h) continue;
        const i = r * state.w + q;
        const p = hexToPixel(q, r, size);
        const d = (p.x - w.x) ** 2 + (p.y - w.y) ** 2;
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
    }
    return best;
  }

  /** True when the screen point is inside the picked hex shape. */
  containsHex(state: GameState, i: number, screenX: number, screenY: number): boolean {
    const { q, r } = axialOf(state, i);
    const p = hexToPixel(q, r, 30);
    const s = this.cam.apply(p.x, p.y);
    const pts = hexCorners(s.x, s.y, 30 * this.cam.zoom);
    let inside = false;
    for (let a = 0, b = pts.length - 1; a < pts.length; b = a++) {
      const pa = pts[a];
      const pb = pts[b];
      if (pa.y > screenY !== pb.y > screenY && screenX < ((pb.x - pa.x) * (screenY - pa.y)) / (pb.y - pa.y) + pa.x) {
        inside = !inside;
      }
    }
    return inside;
  }
}

function axialOf(state: GameState, i: number): { q: number; r: number } {
  return { q: i % state.w, r: Math.floor(i / state.w) };
}
