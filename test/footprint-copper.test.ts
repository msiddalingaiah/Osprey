// Copper drawn in a footprint (here a solder jumper's arrow-shaped pads, and a SOT-89's tab) is
// copper: DRC checks it against traces, the router keeps clear of it, pours keep their isolate
// from it, and it takes the net of its pad. CAM won't write a board whose copper shorts.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runCam } from '../src/cam/job';
import { runSteps, type StepEnv } from '../src/cli/steps';
import { autoroute } from '../src/edit/autoroute';
import { Transaction } from '../src/edit/ops';
import { boxOf, collect, gap, triangulate, type Item, type Shape } from '../src/model/copper';
import { ProjectIndex } from '../src/model/derive';
import { drc } from '../src/model/drc';
import { readProject } from '../src/model/file';
import { pourFills, pourIsolate } from '../src/model/pour';
import { DesignRules, designRules } from '../src/model/rules';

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

  it('CAM reports a short, and the cam step writes nothing', () => {
    const q = readProject(fuelpump);
    q.nets.find((n) => n.name === '+5V')!.traces = [{ line: [[4, 16.5], [5, 16.5]], width: 0.3, layer: 'copper.top' }];
    const shorts = runCam(q).shorts;
    expect(shorts).toContain('Short: copper of pad U2.2 (GND) and wire on +5V touch on top at (4.00, 16.38) mm');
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
