// Copper drawn in a footprint (here a solder jumper's arrow-shaped pads) is copper: DRC checks
// it against traces, the router keeps clear of it, and it takes the net of its pad.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { autoroute } from '../src/edit/autoroute';
import { Transaction } from '../src/edit/ops';
import { triangulate } from '../src/model/copper';
import { drc } from '../src/model/drc';
import { readProject } from '../src/model/file';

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
