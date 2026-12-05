// Placing vias on their own: the net comes from the pad, trace or via under the cursor, else
// a new net of its own (a pour doesn't count: it clears around the via); the drill from the
// board, and clearance is checked. A placed via can move to another net by name.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { Editor } from '../src/app/editor';
import { anchors, DEFAULT_VIA_DRILL, viaDrill } from '../src/edit/route';
import { nextNetName } from '../src/edit/wire';
import { readProject, writeProject } from '../src/model/file';
import { inIsland, pourFills } from '../src/model/pour';
import type * as O from '../src/model/types';

const ORIGINAL = readFileSync(join(__dirname, '..', 'samples', 'osprey', 'TA7358A.osprey'), 'utf8');

let p: O.Project;
let editor: Editor;
beforeEach(() => {
  p = readProject(ORIGINAL);
  editor = new Editor(p, () => {});
});

const net = (name: string) => p.nets.find((n) => n.name === name)!;
const grid = () => 0.127;

/** A grid point well inside a pour's copper, clear of everything else. */
function inPour(name: string): { x: number; y: number } {
  const f = [...pourFills(p).values()].find((x) => x.net === name)!;
  const s = editor.beginVias(grid)!;
  for (let y = 2; y < 35; y += 0.635) {
    for (let x = 2; x < 35; x += 0.635) {
      if (!f.islands.some((isl) => inIsland(isl, { x, y }))) continue;
      s.moveTo({ x, y }, false, 0.01);
      if (!s.over && !s.snapped && s.conflicts.length === 0) return s.at;
    }
  }
  throw new Error(`no free spot in the ${name} pour`);
}

describe('placing vias', () => {
  it("defaults to Eagle's usual drill (0.35 mm) on a board without vias", () => {
    expect(DEFAULT_VIA_DRILL).toBe(0.35);
    for (const n of p.nets) delete n.vias;
    expect(viaDrill(p, 'GND')).toBe(0.35);
  });

  it('a click away from pads, traces and vias (in a pour too) adds a via on a new net, as one undo step', () => {
    const at = inPour('GND');
    const fresh = nextNetName(p);
    const s = editor.beginVias(grid)!;
    s.moveTo(at, false, 0.01);
    expect(s.newNet).toBe(true);
    expect(s.net).toBe(fresh);
    expect(s.click()).toBe('placed');
    expect(net(fresh).vias).toEqual([{ at: [at.x, at.y], drill: viaDrill(p, fresh) }]);
    expect(editor.history.undoLabel).toBe(`Via on ${fresh}`);
    // On the via just placed: its net, and a second click adds nothing.
    expect(s.net).toBe(fresh);
    expect(s.click()).toBe('exists');
    // Elsewhere, the next via gets another new net.
    s.moveTo(inPour('GND'), false, 0.01);
    expect(s.net).not.toBe(fresh);
    editor.undo();
    expect(writeProject(p)).toBe(ORIGINAL);
  });

  it('snaps onto a pad and takes its net', () => {
    const pad = anchors(p).find((a) => a.kind === 'pad' && a.net === 'N$1')!;
    const s = editor.beginVias(grid)!;
    s.moveTo({ x: pad.at[0] + 0.1, y: pad.at[1] }, false, 0.3);
    expect(s.snapped).toBe(true);
    expect(s.at).toEqual({ x: pad.at[0], y: pad.at[1] });
    expect(s.net).toBe('N$1');
    expect(s.newNet).toBe(false);
  });

  it('snaps onto a via and takes its net', () => {
    const v = anchors(p).find((a) => a.kind === 'via')!;
    const s = editor.beginVias(grid)!;
    s.moveTo({ x: v.at[0] + 0.05, y: v.at[1] }, false, 0.3);
    expect(s.net).toBe(v.net);
    expect(s.newNet).toBe(false);
  });

  it('refuses a via that breaks clearance unless forced', () => {
    // Beside a pad of another net, on the edge of its copper.
    const pad = anchors(p).find((a) => a.kind === 'pad' && a.net === 'N$1')!;
    const s = editor.beginVias(grid)!;
    // Step out from the pad until off its copper (another net there), still too close to it.
    for (let dx = 0; dx < 3; dx += 0.127) {
      s.moveTo({ x: pad.at[0] + dx, y: pad.at[1] }, false, 0.01);
      if (s.net !== 'N$1' && s.conflicts.length) break;
    }
    expect(s.net).not.toBe('N$1');
    expect(s.conflicts.length).toBeGreaterThan(0);
    const name = s.net!;
    const n = net(name)?.vias?.length ?? 0;
    expect(s.click()).toBe('blocked');
    expect(net(name)?.vias?.length ?? 0).toBe(n);
    expect(s.click(true)).toBe('placed');
    expect(net(name).vias).toHaveLength(n + 1);
  });
});

describe('a via on another net', () => {
  const place = () => {
    const s = editor.beginVias(grid)!;
    s.moveTo(inPour('GND'), false, 0.01);
    const name = s.net!;
    s.click();
    return net(name);
  };

  it('a via alone on its net: naming it renames the net, or connects it to the net of that name', () => {
    const n = place();
    const via = n.vias![0]!;
    expect(editor.renameVia(n, via, 'TP1')).toBeUndefined();
    expect(n.name).toBe('TP1');
    const gnd = net('GND').vias?.length ?? 0;
    expect(editor.renameVia(n, via, 'gnd')).toBeUndefined();
    expect(p.nets.includes(n)).toBe(false);
    expect(net('GND').vias).toHaveLength(gnd + 1);
    expect(net('GND').vias).toContain(via);
  });

  it('a via of a net with more: just it moves (to a new net or one of that name); undo restores', () => {
    const gnd = net('GND');
    const via = gnd.vias![0]!;
    const count = gnd.vias!.length;
    expect(editor.renameVia(gnd, via, 'Stitch')).toBeUndefined();
    expect(gnd.vias ?? []).toHaveLength(count - 1);
    expect(net('Stitch').vias).toEqual([via]);
    expect(editor.history.undoLabel).toBe('Move via of GND to new net Stitch');
    editor.undo();
    expect(writeProject(p)).toBe(ORIGINAL);
    const vcc = net('VCC').vias?.length ?? 0;
    expect(editor.renameVia(gnd, via, 'VCC')).toBeUndefined();
    expect(net('VCC').vias).toHaveLength(vcc + 1);
    expect(editor.history.undoLabel).toBe('Move via of GND into VCC');
    editor.undo();
    expect(writeProject(p)).toBe(ORIGINAL);
  });
});
