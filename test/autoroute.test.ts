import { readFileSync } from 'node:fs';
import { join } from 'node:path';
// The basic autorouter: ground vias for SMD pads, signals on top (short bottom hops if blocked),
// VCC poured on top and GND on the bottom; everything clear by the design rules, one undo step.

import { describe, expect, it } from 'vitest';
import { Editor } from '../src/app/editor';
import { anchors } from '../src/edit/route';
import { drc } from '../src/model/drc';
import { boardArea, footprintInfos } from '../src/model/placement';
import { readProject, writeProject } from '../src/model/file';
import { unroutedSample } from './unrouted';

/** DRC problems other than unrouted connections, as messages. */
const problems = (p: ReturnType<typeof readProject>) => drc(p).violations.filter((v) => v.kind !== 'unrouted').map((v) => v.message);

describe('autoroute', () => {
  // wwvbfind's CLK only fits through a via in an SMD pad, which the router doesn't make (solder
  // wicks down it in reflow): it is left for routing by hand.
  for (const [name, left] of [['wwvbfind', ['CLK']], ['wwvbfind2-hand', []]] as const) {
    it(`routes ${name}${left.length ? ` but ${left.join(', ')}` : ' in full'}, adding no DRC problems and no via on an SMD pad`, () => {
      const text = unroutedSample(name);
      const p = readProject(text);
      const before = problems(p);
      const editor = new Editor(p, () => {});
      const r = editor.autoroute();
      expect(r.left.map((a) => a.net)).toEqual(left);
      expect(drc(p).violations.filter((v) => v.kind === 'unrouted').length).toBe(left.length);
      const smdPads = footprintInfos(p).filter((f) => f.smd).flatMap((f) => f.pads.map((q) => q.box));
      for (const v of p.nets.flatMap((n) => n.vias ?? [])) {
        const gap = Math.min(...smdPads.map((b) => Math.hypot(Math.max(b.minX - v.at[0], 0, v.at[0] - b.maxX), Math.max(b.minY - v.at[1], 0, v.at[1] - b.maxY))));
        expect(gap).toBeGreaterThanOrEqual(0.302 - 1e-6);
      }
      // Whatever DRC finds was there before (placement), not made by the routes.
      expect(problems(p).filter((m) => !before.includes(m))).toEqual([]);
      expect(r.pours).toEqual(['VCC on top', 'GND on bottom']);
      expect(editor.history.undoLabel).toBe('Autoroute');
      editor.undo();
      expect(writeProject(p)).toBe(text);
    });
  }

  it('gives every SMD ground pad its own via, and routes signals on top', () => {
    const p = readProject(unroutedSample('wwvbfind'));
    const smdGround = anchors(p).filter((a) => a.net === 'GND' && a.kind === 'pad' && a.layers.length === 1).length;
    const r = new Editor(p, () => {}).autoroute();
    expect(r.groundVias).toBe(smdGround);
    const vias = p.nets.find((n) => n.name === 'GND')!.vias!;
    expect(vias).toHaveLength(smdGround);
    // Dogbones: each via's copper (0.604 mm across for a 0.35 mm drill) keeps 0.3 mm from every
    // pad, room for a solder mask dam, so solder doesn't wick away and the iron's heat stays put;
    // on a straight stub in line with its pad (tidy), where one fits.
    const pads = footprintInfos(p).flatMap((f) => f.pads.map((q) => q.box));
    for (const v of vias) {
      const gap = Math.min(...pads.map((b) => Math.hypot(Math.max(b.minX - v.at[0], 0, v.at[0] - b.maxX), Math.max(b.minY - v.at[1], 0, v.at[1] - b.maxY))));
      expect(gap - 0.302).toBeGreaterThanOrEqual(0.3 - 1e-6);
    }
    // Signals go on top; any bottom run is a short hop (8 mm at most).
    const len = (t: { line: [number, number][] }) => Math.hypot(t.line[1]![0] - t.line[0]![0], t.line[1]![1] - t.line[0]![1]);
    const traces = p.nets.flatMap((n) => n.traces ?? []);
    const top = traces.filter((t) => t.layer === 'copper.top').reduce((s2, t) => s2 + len(t), 0);
    const bottom = traces.filter((t) => t.layer === 'copper.bottom');
    expect(bottom.reduce((s2, t) => s2 + len(t), 0)).toBeLessThan(0.1 * top);
    for (const t of bottom) expect(len(t)).toBeLessThanOrEqual(8 + 1e-6);
  });

  it('hops under a wall on the top layer through two vias', () => {
    const p = readProject(unroutedSample('wwvbfind'));
    // A ground trace on top across the whole board, along the line that crosses fewest parts:
    // signals crossing it must go under it.
    const infos = footprintInfos(p);
    const o = boardArea(p.board!)!.outline;
    let x: number | undefined;
    let fewest = Infinity;
    for (let t = o.minX + 8; t < o.maxX - 8; t += 0.25) {
      const n = infos.filter((f) => f.box.maxX >= t - 0.6 && f.box.minX <= t + 0.6).length;
      if (n < fewest) (fewest = n), (x = t);
    }
    const gnd = p.nets.find((n) => n.name === 'GND')!;
    gnd.traces = [...(gnd.traces ?? []), { line: [[x!, o.minY], [x!, o.maxY]], width: 0.5, layer: 'copper.top' }];
    const before = problems(p);
    const r = new Editor(p, () => {}).autoroute();
    // Signals crossing the wall went under it, a short way, and nothing else broke.
    const bottom = p.nets.flatMap((n) => (n.traces ?? []).filter((t) => t.layer === 'copper.bottom').map((t) => ({ net: n.name, t })));
    expect(bottom.length).toBeGreaterThan(0);
    expect(bottom.some(({ t }) => Math.min(t.line[0][0], t.line[1][0]) < x! && Math.max(t.line[0][0], t.line[1][0]) > x!)).toBe(true);
    // Short hops (8 mm at most), or a longer run kept to a band along a long edge (6 mm).
    const nearEdge = (y: number) => Math.min(y - o.minY, o.maxY - y) <= 6 + 1e-6;
    for (const { t } of bottom) {
      const long = Math.hypot(t.line[1][0] - t.line[0][0], t.line[1][1] - t.line[0][1]) > 8 + 1e-6;
      if (long) expect(nearEdge(t.line[0][1]) && nearEdge(t.line[1][1])).toBe(true);
    }
    expect(problems(p).filter((m) => !before.includes(m))).toEqual([]);
    expect(r.routed).toBeGreaterThan(0);
  });

  it('keeps what is routed: a second run adds nothing', () => {
    const p = readProject(unroutedSample('wwvbfind'));
    const editor = new Editor(p, () => {});
    editor.autoroute();
    const once = writeProject(p);
    const again = editor.autoroute();
    // (CLK is left both times: it fits only through a via in a pad.)
    expect(again).toMatchObject({ routed: 0, groundVias: 0, pours: [] });
    expect(again.left.map((a) => a.net)).toEqual(['CLK']);
    expect(writeProject(p)).toBe(once);
    // Nothing changed, so nothing to undo: the last step is still the first run.
    expect(editor.history.undoLabel).toBe('Autoroute');
  });

  it('keeps to the top layer when bottom hops are off', () => {
    const p = readProject(unroutedSample('wwvbfind2-hand'));
    new Editor(p, () => {}).autoroute({ maxBottomRun: 0 });
    for (const n of p.nets) for (const t of n.traces ?? []) expect(t.layer).toBe('copper.top');
  });

  // A route that winds round parts and crosses its own net reads as an overlap at a glance: the
  // router joins its own net's copper where it meets it, and leaves a wild detour (more than
  // 2.5 times the connection, plus 4 mm) as an airwire instead.
  for (const name of ['wwvbfind-placed', 'wwvbfind2-placed']) {
    it(`routes ${name} with no trace crossing another of its own net`, () => {
      const p = readProject(readFileSync(join(__dirname, '..', 'samples', 'osprey', `${name}.osprey`), 'utf8'));
      new Editor(p, () => {}).autoroute();
      const o = (a: number[], b: number[], c: number[]) => (b[0]! - a[0]!) * (c[1]! - a[1]!) - (b[1]! - a[1]!) * (c[0]! - a[0]!);
      const crossings: string[] = [];
      for (const n of p.nets) {
        const ts = n.traces ?? [];
        for (let i = 0; i < ts.length; i++) {
          for (let j = i + 1; j < ts.length; j++) {
            if (ts[i]!.layer !== ts[j]!.layer) continue;
            const [a, b] = ts[i]!.line, [c, e] = ts[j]!.line;
            const d = [o(c, e, a), o(c, e, b), o(a, b, c), o(a, b, e)];
            if (d.every((x) => Math.abs(x) > 1e-9) && (d[0]! > 0) !== (d[1]! > 0) && (d[2]! > 0) !== (d[3]! > 0)) crossings.push(`${n.name} at ${a} ${b} / ${c} ${e}`);
          }
        }
      }
      expect(crossings).toEqual([]);
    });
  }
});

describe('near misses of a net\'s own pads', () => {
  // a2i placed, signals unrouted: SDA's long route used to run 0.12 mm past R5's SDA pad (its
  // own net, so no DRC problem) and on to J2, with a sliver of gap beside the pad.
  it('a route that passes its own pad closer than the clearance ends in it', async () => {
    const { readProject } = await import('../src/model/file');
    const { collect, gap } = await import('../src/model/copper');
    const { ProjectIndex } = await import('../src/model/derive');
    const { DesignRules, designRules } = await import('../src/model/rules');
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { Transaction } = await import('../src/edit/ops');
    const { autoroute } = await import('../src/edit/autoroute');
    const p = readProject(readFileSync(join(__dirname, 'fixtures', 'a2i-unrouted.osprey'), 'utf8'));
    autoroute(p, new Transaction('route'));
    const rules = new DesignRules(designRules(p));
    const items = collect(p, rules, new ProjectIndex(p));
    const pads = items.filter((i) => (i.kind === 'smd' || i.kind === 'pad') && !i.graphic && !i.net.startsWith('\u0000'));
    const wires = items.filter((i) => i.kind === 'wire');
    const slivers: string[] = [];
    for (const w of wires) for (const q of pads) {
      if (q.net !== w.net || ![...w.layers].some((l) => q.layers.has(l))) continue;
      const n = gap(w, q);
      if (n.d <= 1e-6 || n.d >= rules.clearance('wire', q.kind) - 1e-6) continue;
      // Running past (closest along the trace's length), not coming in to it at an end.
      const [a, b] = (w.obj as { line: [number, number][] }).line;
      const atEnd = [a!, b!].some((e) => Math.hypot(e[0] - n.p.x, e[1] - n.p.y) < 0.05);
      if (!atEnd) slivers.push(`${q.label}: ${n.d.toFixed(3)} mm`);
    }
    expect(slivers).toEqual([]);
  }, 120_000);
});

describe('runs along an edge', () => {
  // The mixer board (wren mix7358) as placed: SDA and the bus supply pass straight through,
  // end to end, past a row of through-hole coils, where the top has no way through.
  it('routes a long blocked connection on the bottom along a long edge', () => {
    const p = readProject(readFileSync(join(__dirname, 'fixtures', 'mix7358-placed.osprey'), 'utf8'));
    const r = new Editor(p, () => {}).autoroute();
    expect(r.left).toEqual([]);
    const o = boardArea(p.board!)!.outline;
    const sda = p.nets.find((n) => n.name === 'SDA')!;
    const bottom = (sda.traces ?? []).filter((t) => t.layer === 'copper.bottom');
    expect(bottom.reduce((s, t) => s + Math.hypot(t.line[1][0] - t.line[0][0], t.line[1][1] - t.line[0][1]), 0)).toBeGreaterThan(30);
    for (const t of bottom) for (const q of t.line) expect(Math.min(q[1] - o.minY, o.maxY - q[1])).toBeLessThanOrEqual(6 + 1e-6);
    expect(drc(p).violations).toEqual([]);
  }, 60_000);
});
