// Eagle arcs are stored as a chord (x1,y1)->(x2,y2) plus a signed sweep angle.

import type { Point } from './transform';

export interface Arc {
  cx: number;
  cy: number;
  r: number;
  /** Start angle in radians (world, y-up, CCW positive). */
  start: number;
  /** Signed sweep in radians; positive = counter-clockwise. */
  sweep: number;
}

/** Arc through p1 and p2 sweeping `curveDeg` degrees CCW (negative = CW). */
export function arcFromChord(p1: Point, p2: Point, curveDeg: number): Arc {
  const theta = (curveDeg * Math.PI) / 180;
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const chord = Math.hypot(dx, dy);
  const r = chord / (2 * Math.abs(Math.sin(theta / 2)));
  // Centre lies on the chord's perpendicular bisector, left of p1->p2 for small CCW sweeps.
  const d = chord / 2 / Math.tan(theta / 2);
  const cx = (p1.x + p2.x) / 2 - (dy / chord) * d;
  const cy = (p1.y + p2.y) / 2 + (dx / chord) * d;
  return { cx, cy, r, start: Math.atan2(p1.y - cy, p1.x - cx), sweep: theta };
}

/** Is angle `a` (radians) within the arc's swept range? */
export function arcContainsAngle(arc: Arc, a: number): boolean {
  const twoPi = 2 * Math.PI;
  let rel = (a - arc.start) * Math.sign(arc.sweep);
  rel = ((rel % twoPi) + twoPi) % twoPi;
  return rel <= Math.abs(arc.sweep) + 1e-9;
}

/** Points along the arc, `segments` pieces (endpoints included). */
export function arcPoints(arc: Arc, segments: number): Point[] {
  const pts: Point[] = [];
  for (let i = 0; i <= segments; i++) {
    const a = arc.start + (arc.sweep * i) / segments;
    pts.push({ x: arc.cx + arc.r * Math.cos(a), y: arc.cy + arc.r * Math.sin(a) });
  }
  return pts;
}

/** How far a flattened curved polygon edge may stray from the true arc (mm). */
export const POLYGON_ARC_TOLERANCE = 0.001;

/**
 * A polygon's outline as points, its curved edges (a vertex's third value: the sweep in degrees
 * to the next vertex) flattened so that the result covers the curved shape: an arc bulging out of
 * the polygon becomes its tangent lines (corners just outside the arc), one bulging in becomes
 * chords (points on the arc). Nowhere more than `tol` from the arc. Copper drawn this way is
 * never smaller than the design, so clearances measured to it hold for the real shape.
 */
export function polygonPoints(vs: readonly (readonly number[])[], tol = POLYGON_ARC_TOLERANCE): Point[] {
  const n = vs.length;
  let area = 0;
  for (let i = 0; i < n; i++) {
    const a = vs[i]!, b = vs[(i + 1) % n]!;
    area += a[0]! * b[1]! - b[0]! * a[1]!;
  }
  const out: Point[] = [];
  for (let i = 0; i < n; i++) {
    const [x, y, curve] = vs[i]!;
    const next = vs[(i + 1) % n]!;
    out.push({ x: x!, y: y! });
    if (!curve) continue;
    const arc = arcFromChord({ x: x!, y: y! }, { x: next[0]!, y: next[1]! }, curve);
    if (!(arc.r > 0) || !Number.isFinite(arc.r)) continue;
    // Steps of at most 2·acos(r / (r + tol)): within tol of the arc either way.
    const maxStep = 2 * Math.acos(arc.r / (arc.r + tol));
    const k = Math.max(2, Math.ceil(Math.abs(arc.sweep) / maxStep));
    const step = arc.sweep / k;
    // The centre is on the polygon's inside (the arc bulges out) when the sweep turns the same
    // way as the polygon.
    if (Math.sign(arc.sweep) === Math.sign(area)) {
      const R = arc.r / Math.cos(step / 2);
      for (let j = 0; j < k; j++) {
        const t = arc.start + step * (j + 0.5);
        out.push({ x: arc.cx + R * Math.cos(t), y: arc.cy + R * Math.sin(t) });
      }
    } else {
      out.push(...arcPoints(arc, k).slice(1, -1));
    }
  }
  return out;
}
