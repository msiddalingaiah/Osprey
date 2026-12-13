// Copper drawn in a footprint (here a solder jumper's arrow-shaped pads, and a SOT-89's tab) is
// copper: DRC checks it against traces, the router keeps clear of it, pours keep their isolate
// from it, and it takes the net of its pad. CAM won't write a board whose copper shorts.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runCam } from '../src/cam/job';
import { polygonPoints } from '../src/geom/arc';
import { runSteps, type StepEnv } from '../src/cli/steps';
import { autoroute } from '../src/edit/autoroute';
import { Transaction } from '../src/edit/ops';
import { boxOf, collect, gap, triangulate, type Item, type Shape } from '../src/model/copper';
import { ProjectIndex } from '../src/model/derive';
import { drc } from '../src/model/drc';
import { readProject } from '../src/model/file';
import { pourFills, pourIsolate } from '../src/model/pour';
import { DesignRules, designRules } from '../src/model/rules';
import { plotGerber, raster } from './gerber-raster';

// The a2i board as first routed: the pull-up trace grazes SJ1's VCC-side arrow copper.
const text = readFileSync(join(__dirname, 'fixtures', 'a2i-jumper.osprey'), 'utf8');

describe('copper drawn in footprints', () => {
  it('a trace touching a jumper pad\'s drawn copper is a short', () => {
    const v = drc(readProject(text)).violations;
    expect(v.some((x) => x.kind === 'overlap' && /copper of pad SJ1\.2 \(VCC\)/.test(x.message))).toBe(true);
  });

  it('the router keeps clear of it', () => {
    const p = readProject(text);
    for (const n of p.nets) if (n.name === 'PULLUP') { delete n.traces; delete n.vias; }
    autoroute(p, new Transaction('route'));
    expect(drc(p).violations).toEqual([]);
  });

  it('a footprint\'s own copper and pads are not checked against each other', () => {
    const p = readProject(text);
    for (const n of p.nets) if (n.name === 'PULLUP') { delete n.traces; delete n.vias; }
    // The jumper's two halves are well under the clearance apart, by design.
    expect(drc(p).violations.filter((x) => /SJ1/.test(x.message) && /SJ1/.test(x.message.replace(/^[^S]*SJ1/, '')))).toEqual([]);
  });

  it('triangulates a concave outline into triangles of the same area', () => {
    // The jumper's arrow-notched half.
    const pts = [[-0.077, 0.6866], [0.5842, 0], [-0.077, -0.6866], [1.293, -0.6866], [1.293, 0.6866]].map(([x, y]) => ({ x: x!, y: y! }));
    const area = (q: { x: number; y: number }[]) => Math.abs(q.reduce((s, a, i) => { const b = q[(i + 1) % q.length]!; return s + a.x * b.y - b.x * a.y; }, 0)) / 2;
    const tris = triangulate(pts);
    expect(tris.every((t) => t.length === 3)).toBe(true);
    expect(tris.reduce((s, t) => s + area(t), 0)).toBeCloseTo(area(pts), 9);
  });
});

// fuelpump-412: U2 is a 78L05 in SOT-89, whose tab is a copper polygon in the footprint touching
// pad 2 (GND); the +5V pour on top reaches pad 1 (VO) and runs down to the tab. Boards made
// before pours knew about footprint copper (Nov 2026) had the pour filled over the tab: +5V
// shorted to GND.
const fuelpump = readFileSync(join(__dirname, 'fixtures', 'fuelpump-412.osprey'), 'utf8');

describe('a pour beside a SOT-89 tab', () => {
  const p = readProject(fuelpump);
  const index = new ProjectIndex(p);
  const tab = collect(p, new DesignRules(designRules(p)), index).find((i) => i.graphic && i.part === 'U2')!;
  const fill = [...pourFills(p, index).values()].find((f) => f.net === '+5V' && f.layer === 'copper.top')!;

  it('the tab takes the net of the pad it touches', () => {
    expect(tab.net).toBe('GND');
    expect(tab.label).toBe('copper of pad U2.2 (GND)');
  });

  it("the tab's rounded corners are copper out to the true arc", () => {
    // U2 at (3.81, 16.51), turned 270°: the corner facing the pour on the left is a -90° arc
    // about (3.685, 16.76), radius 0.625, drawn 0.3 wide. Its middle bulges ~0.18 mm beyond
    // the chord; just inside the true edge must be copper.
    const at = (r: number): Item => {
      const c = { x: 3.685 - r * Math.SQRT1_2, y: 16.76 + r * Math.SQRT1_2 };
      const s: Shape[] = [{ t: 'cap', a: c, b: c, r: 0 }];
      return { kind: 'wire', net: 'x', label: 'x', layers: new Set(['copper.top']), shapes: s, box: boxOf(s), obj: {}, ref: {} };
    };
    expect(gap(at(0.625 + 0.15 - 0.002), tab).d).toBeLessThanOrEqual(0);
    expect(gap(at(0.625 + 0.15 + 0.01), tab).d).toBeGreaterThan(0);
  });

  it('keeps the pour its isolate away from the tab', () => {
    const edges: Shape[] = fill.islands.flatMap((isl) => [isl.outer, ...isl.holes].flatMap((ring) =>
      ring.map((q, i): Shape => { const r = ring[(i + 1) % ring.length]!; return { t: 'cap', a: { x: q[0], y: q[1] }, b: { x: r[0], y: r[1] }, r: 0 }; })));
    const pour: Item = { kind: 'wire', net: '+5V', label: 'pour', layers: new Set(['copper.top']), shapes: edges, box: boxOf(edges), obj: {}, ref: {} };
    const d = gap(pour, tab).d;
    expect(d).toBeGreaterThanOrEqual(pourIsolate(fill.pour) - 1e-3);
    expect(d).toBeLessThan(pourIsolate(fill.pour) + 0.05); // the pour does come up to it
    expect(drc(p).violations.filter((v) => /U2/.test(v.message))).toEqual([]);
    expect(runCam(p).shorts).toEqual([]);
  });

  it('keeps the isolate in the Gerber the fab sees', () => {
    // Plot the top copper written by CAM, take the tab's copper and the +5V pour's (each joined
    // copper from a point inside it), and measure the gap between them.
    const gtl = [...runCam(p).files].find(([n]) => n.endsWith('.GTL'))![1];
    const r = raster(1, 14.5, 7.5, 18.6, 0.005);
    plotGerber(gtl, r);
    const fill = (x: number, y: number): Uint8Array => {
      const mark = new Uint8Array(r.w * r.h);
      const start = Math.floor((y - r.y0) / r.res) * r.w + Math.floor((x - r.x0) / r.res);
      expect(r.px[start]).toBe(1);
      const stack = [start];
      mark[start] = 1;
      while (stack.length) {
        const k = stack.pop()!;
        const i = k % r.w, j = (k - i) / r.w;
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
          const ii = i + di, jj = j + dj;
          if (ii < 0 || jj < 0 || ii >= r.w || jj >= r.h) continue;
          const q = jj * r.w + ii;
          if (r.px[q] && !mark[q]) { mark[q] = 1; stack.push(q); }
        }
      }
      return mark;
    };
    const tabPx = fill(4.5, 16.5);
    const pourPx = fill(5, 18.3);
    expect(tabPx[Math.floor((18.3 - r.y0) / r.res) * r.w + Math.floor((5 - r.x0) / r.res)]).toBe(0); // no short
    const reach = Math.ceil(0.4 / r.res);
    let best = Infinity;
    for (let k = 0; k < tabPx.length; k++) {
      if (!tabPx[k]) continue;
      const i = k % r.w, j = (k - i) / r.w;
      if (tabPx[k - 1] && tabPx[k + 1] && tabPx[k - r.w] && tabPx[k + r.w]) continue; // inside, not edge
      for (let jj = Math.max(0, j - reach); jj <= Math.min(r.h - 1, j + reach); jj++) {
        for (let ii = Math.max(0, i - reach); ii <= Math.min(r.w - 1, i + reach); ii++) {
          if (pourPx[jj * r.w + ii]) best = Math.min(best, Math.hypot(ii - i, jj - j) * r.res);
        }
      }
    }
    // Pixel centres: the true gap is within about a pixel of this.
    expect(best).toBeGreaterThanOrEqual(pourIsolate([...pourFills(p).values()].find((f) => f.net === '+5V')!.pour) - 2 * r.res);
    expect(best).toBeLessThan(0.4);
  });

  it('CAM reports a short, and the cam step writes nothing', () => {
    const q = readProject(fuelpump);
    q.nets.find((n) => n.name === '+5V')!.traces = [{ line: [[4, 16.5], [5, 16.5]], width: 0.3, layer: 'copper.top' }];
    const shorts = runCam(q).shorts;
    expect(shorts.some((s) => /^Short: copper of pad U2\.2 \(GND\) and wire on \+5V touch on top at \(\d+\.\d\d, \d+\.\d\d\) mm$/.test(s))).toBe(true);
    const written: string[] = [];
    const env: StepEnv = {
      listUserDir: () => [], readUserDir: () => '', readPath: () => undefined,
      writeOutput: (name) => { written.push(name); return name; }, save: () => 'saved.osprey',
    };
    const r = runSteps(q, ['cam'], env);
    expect(r.ok).toBe(false);
    expect(r.steps[0]!.summary).toMatch(/short.*no files written/);
    expect(r.steps[0]!.problems.every((x) => x.kind === 'cam-short' && x.severity === 'error')).toBe(true);
    expect(written).toEqual([]);
  });
});

describe('flattening curved polygon edges', () => {
  // A 2 × 2 square with its right side bulging out (a semicircle, CCW polygon) and its top
  // bulging in (a CW 90° arc).
  const square = [[0, 0], [2, 0, 180], [2, 2, -90], [0, 2]];
  const pts = polygonPoints(square, 0.001);

  it('keeps an outward bulge outside the arc, within the tolerance', () => {
    const right = pts.filter((q) => q.x > 2 + 1e-9);
    expect(right.length).toBeGreaterThan(10);
    for (const q of right) {
      const d = Math.hypot(q.x - 2, q.y - 1);
      expect(d).toBeGreaterThanOrEqual(1 - 1e-9);
      expect(d).toBeLessThanOrEqual(1 + 0.001 + 1e-9);
    }
  });

  it('keeps an inward bulge on the arc', () => {
    // The chord from (2, 2) to (0, 2) sweeping -90°: centre (1, 3), radius √2.
    const top = pts.filter((q) => q.y < 2 - 1e-9 && q.x > 0 && q.x < 2 && q.y > 1.5);
    expect(top.length).toBeGreaterThan(5);
    for (const q of top) expect(Math.hypot(q.x - 1, q.y - 3)).toBeCloseTo(Math.SQRT2, 9);
  });
});
