// Placing a board by optimisation (edit/autoplace.ts), on the wwvbfind sample with its routing
// taken out: every part placed with its clearances inside the board outline, a score better
// than the hand layout's, locked parts left alone, the layout rules followed, and one undo step.
// The tests run with a light effort (test/setup.ts); the score test asks for more.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Editor } from '../src/app/editor';
import { computePlacement, DEFAULT_PLACE_PREFS, measurePlan, refinePlacement, type PlacementPlan } from '../src/edit/autoplace';
import { DEFAULT_PLACEMENT_RULES } from '../src/model/placement';
import { readProject, writeProject } from '../src/model/file';
import { boardArea, footprintInfos, isGroundNet, onBoard, placementIssues, placementScore, SCORE_WEIGHTS } from '../src/model/placement';
import { unroutedSample } from './unrouted';

const SAMPLE = unroutedSample('wwvbfind');

function placed() {
  const p = readProject(SAMPLE);
  const editor = new Editor(p, () => {});
  const res = editor.autoplace();
  return { p, editor, res };
}

describe('autoplace', () => {
  it('places every part with its clearances, inside the board outline', () => {
    const { p, res } = placed();
    expect(res.parts).toBe(p.board!.footprints.filter((f) => !f.locked).length);
    expect(placementIssues(p)).toEqual([]);
    const area = boardArea(p.board!)!;
    expect(res.width).toBeCloseTo(area.outline.maxX - area.outline.minX, 3);
    expect(res.height).toBeCloseTo(area.outline.maxY - area.outline.minY, 3);
    for (const i of footprintInfos(p)) expect(onBoard(i.box, area.outline), i.part).toBe(true);
  });

  it('scores better than the hand layout', { timeout: 120000 }, () => {
    const p = readProject(SAMPLE);
    new Editor(p, () => {}).autoplace(undefined, { runs: 2, movesPerPart: 1500 });
    // Leaving out connectors on the edge and the area: the outline is the hand layout's own.
    const without = (s: ReturnType<typeof placementScore>) => s.total - SCORE_WEIGHTS.connectorEdge * s.connectorEdge - SCORE_WEIGHTS.area * s.area;
    expect(without(placementScore(p))).toBeLessThan(without(placementScore(readProject(SAMPLE))));
  });

  it('places wwvbfind2, a changed design, with its clearances', { timeout: 60000 }, () => {
    const p = readProject(readFileSync(join(__dirname, '..', 'samples', 'osprey', 'wwvbfind2.osprey'), 'utf8'));
    const res = new Editor(p, () => {}).autoplace();
    expect(res.parts).toBeGreaterThan(0);
    expect(placementIssues(p)).toEqual([]);
  });

  it('places parts at 45° and on the bottom with their clearances, all on the board', () => {
    const p = readProject(SAMPLE);
    for (const f of p.board!.footprints) {
      if (f.part === 'R1' || f.part === 'R11') f.rot = 45;
      if (/^(C9|C10|C11|R12|R13|C12|C13|R14|D1)$/.test(f.part)) f.side = 'bottom';
    }
    new Editor(p, () => {}).autoplace();
    expect(placementIssues(p)).toEqual([]);
    for (const f of p.board!.footprints) expect((f.rot ?? 0) % 90, f.part).toBe(0);
    const area = boardArea(p.board!)!;
    for (const i of footprintInfos(p)) expect(onBoard(i.box, area.outline), i.part).toBe(true);
  });

  it('leaves locked parts where they are', () => {
    const p = readProject(SAMPLE);
    const locked = p.board!.footprints.slice(0, 3);
    for (const f of locked) f.locked = true;
    const before = locked.map((f) => [f.part, [...f.at], f.rot ?? 0]);
    new Editor(p, () => {}).autoplace();
    expect(locked.map((f) => [f.part, [...f.at], f.rot ?? 0])).toEqual(before);
  });

  it('turns two-pin connectors with a ground pin ground pin down (a layout rule)', () => {
    const p = readProject(SAMPLE);
    new Editor(p, () => {}).autoplace(undefined, { prefs: { ...DEFAULT_PLACE_PREFS, groundPinDown: true } });
    const berg2 = footprintInfos(p).filter((i) => i.pads.length === 2 && i.pads.some((q) => q.net && isGroundNet(q.net)) && /BERG/.test(p.parts.find((x) => x.name === i.part)!.component));
    expect(berg2.length).toBeGreaterThan(0);
    for (const i of berg2) {
      const g = i.pads.find((q) => q.net && isGroundNet(q.net))!, o = i.pads.find((q) => q !== g)!;
      expect(g.at.y, i.part).toBeLessThan(o.at.y);
    }
  });

  it('works out a plan without changing the project (as in a worker), which applied places as Place does', { timeout: 60000 }, () => {
    const p = readProject(SAMPLE);
    const plan = computePlacement(p);
    expect(plan?.units.length).toBeGreaterThan(0);
    expect(writeProject(p)).toBe(SAMPLE);
    const editor = new Editor(p, () => {});
    expect(editor.applyPlacement(plan!)).toBeGreaterThan(0);
    expect(writeProject(p)).toBe(writeProject(placed().p));
    editor.undo();
    expect(writeProject(p)).toBe(SAMPLE);
  });

  it('is one undo step, and gives the same placement every time', { timeout: 60000 }, () => {
    const { p, editor } = placed();
    const once = writeProject(p);
    expect(writeProject(placed().p)).toBe(once);
    editor.undo();
    expect(writeProject(p)).toBe(SAMPLE);
  });
});

describe('refining a placement that leaves connections unrouted', () => {
  // A placement of wwvbfind2 (by an earlier Place) with the UPDI header mid-board, where its one
  // signal can't be routed to U1.
  const p = readProject(readFileSync(join(__dirname, 'fixtures', 'wwvbfind2-updi.osprey'), 'utf8'));

  it('moves the part with fewer connections near the other end, and the board routes', () => {
    const opts = { movesPerPart: 1000 };
    const plan: PlacementPlan = { units: [], cost: 0 };
    plan.routed = measurePlan(p, DEFAULT_PLACEMENT_RULES, opts, plan);
    expect(plan.routed.left?.map((l) => l.net)).toEqual(['UPDI']);
    const r = refinePlacement(p, DEFAULT_PLACEMENT_RULES, opts, plan);
    expect(r.routed!.unrouted).toBe(0);
    expect(r.routed!.drc).toBe(0);
    const updi = r.units.find((u) => u.parts[0] === 'UPDI')!;
    const u1 = r.units.find((u) => u.parts[0] === 'U1')!;
    expect(Math.hypot(updi.at[0] - u1.at[0], updi.at[1] - u1.at[1])).toBeLessThan(14);
  }, 300_000);

  it('leaves a fully routed plan alone', () => {
    const plan: PlacementPlan = { units: [], cost: 0, routed: { length: 1, vias: 0, unrouted: 0, drc: 0, viaInPad: 0, detour: 0 } };
    expect(refinePlacement(p, DEFAULT_PLACEMENT_RULES, {}, plan)).toBe(plan);
  });
});
