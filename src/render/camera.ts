/**
 * Simple pan/zoom camera over the hex world.
 * World coordinates: hex centers from hexToPixel(); the camera stores the
 * world point that sits in the middle of the viewport.
 */
export class Camera {
  x = 0;
  y = 0;
  zoom = 1;
  minZoom = 0.35;
  maxZoom = 2.6;

  private vw = 1;
  private vh = 1;

  setViewport(w: number, h: number): void {
    this.vw = w;
    this.vh = h;
  }

  /** World -> screen. */
  apply(x: number, y: number): { x: number; y: number } {
    return {
      x: (x - this.x) * this.zoom + this.vw / 2,
      y: (y - this.y) * this.zoom + this.vh / 2,
    };
  }

  /** Screen -> world. */
  invert(x: number, y: number): { x: number; y: number } {
    return {
      x: (x - this.vw / 2) / this.zoom + this.x,
      y: (y - this.vh / 2) / this.zoom + this.y,
    };
  }

  pan(dx: number, dy: number): void {
    this.x -= dx / this.zoom;
    this.y -= dy / this.zoom;
  }

  zoomAt(screenX: number, screenY: number, factor: number): void {
    const before = this.invert(screenX, screenY);
    this.zoom = Math.min(this.maxZoom, Math.max(this.minZoom, this.zoom * factor));
    const after = this.invert(screenX, screenY);
    this.x += before.x - after.x;
    this.y += before.y - after.y;
  }

  /** Center the view on the map and pick a fitting zoom. */
  fit(w: number, h: number, hexSize: number): void {
    const mapW = hexSize * Math.sqrt(3) * (w + h / 2);
    const mapH = hexSize * 1.5 * h;
    this.zoom = Math.min(this.vw / mapW, this.vh / mapH) * 0.95;
    this.zoom = Math.min(this.maxZoom, Math.max(this.minZoom, this.zoom));
    this.x = mapW / 2 - (hexSize * Math.sqrt(3) * h) / 4;
    this.y = mapH / 2;
  }
}
