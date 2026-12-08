// A basic autorouter for the easy part of a board, the way one is often finished by hand:
//
// 1. Each SMD pad on ground gets a short trace to its own via (a dogbone: the via set back from
//    every pad, outside the part), for the ground pour below.
// 2. Signal connections (airwires), shortest first, on the top layer; where the top is blocked,
//    a short run on the bottom through two vias; where that fails too, a run of any length on
//    the bottom in a band along a long edge of the board (a bus passed straight through a
//    crowded board, say), where it hardly disturbs the ground plane. Nothing is ripped up: what
//    doesn't route stays an airwire to finish by hand.
// 3. Pours over the whole board: the main supply (VCC) on top, ground on the bottom.
// 4. Supply pads the pours leave unconnected (an island cut off by traces) are routed like
//    signals.
//
// Traces are the net's width (10 mil by default), clear of everything by the design rules: each
// route is found around obstacles (walkaround.ts) and checked exactly before it is added.

import { ProjectIndex } from '../model/derive';
import { ClearanceChecker, type ObstacleGrid } from '../model/drc';
import { boardArea, footprintInfos, isGroundNet, rectCenter, supplyNets, type Rect } from '../model/placement';
import { ratsnest, type Airwire } from '../model/ratsnest';
import type * as O from '../model/types';
import type { Transaction } from './ops';
import { addPour } from './pours';
import { addRoute, anchors, copperLayers, traceWidth, viaDrill, type Anchor, type Leg } from './route';
import { findDetour } from './walkaround';

export interface AutorouteOptions {
  /** Longest run on the bottom layer, through two vias, when the top is blocked (mm; 0: top only). */
  maxBottomRun?: number;
  /** Ground vias under their pad's own part: never (default), when nothing else fits, or first. */
  groundViasUnder?: 'no' | 'allow' | 'prefer';
}

export interface AutorouteResult {
  /** Connections routed. */
  routed: number;
  /** Connections left as airwires. */
  left: Airwire[];
  /** Ground vias added for SMD pads. */
  groundVias: number;
  /** Pours added, as "NET on layer". */
  pours: string[];
}

const TOP = 'copper.top';
const BOTTOM = 'copper.bottom';
/** The search raster's step (mm): 5 mil, fine enough for 10 mil traces at 6 mil clearance. */
const STEP = 0.127;
/** Room between an SMD pad's via and any pad's copper, for a solder mask dam (mm, ≈ 12 mil). */
const VIA_PAD_GAP = 0.3;
/** A route longer than this many times its connection, plus DETOUR_ALLOWANCE mm, is a wild detour, not taken. */
const MAX_DETOUR = 2.5;
const DETOUR_ALLOWANCE = 4;
/** The least gap from a signal via's copper to any SMD pad (mm): a solder mask dam between them. */
const SIGNAL_VIA_PAD_GAP = 0.1;
/** How far from an SMD ground pad its via may go (mm). */
const VIA_REACH = 2.5;
const DEFAULT_BOTTOM_RUN = 8;
/** How far in from a long edge a bottom run that would otherwise be too long may go (mm). */
const EDGE_BAND = 6;
const r4 = (v: number) => Math.round(v * 1e4) / 1e4;

export function autoroute(project: O.Project, tx: Transaction, opts: AutorouteOptions = {}): AutorouteResult {
  const board = project.board;
  const result: AutorouteResult = { routed: 0, left: [], groundVias: 0, pours: [] };
  if (!board) return result;
  const stack = copperLayers(project);
  const twoLayers = stack.includes(TOP) && stack.includes(BOTTOM);
  const maxBottom = twoLayers ? opts.maxBottomRun ?? DEFAULT_BOTTOM_RUN : 0;

  const supplies = supplyNets(project);
  const ground = project.nets.filter((n) => isGroundNet(n.name)).map((n) => n.name);
  const index0 = new ProjectIndex(project);
  const padCount = new Map<string, number>();
  for (const a of anchors(project, index0)) if (a.kind === 'pad') padCount.set(a.net, (padCount.get(a.net) ?? 0) + 1);
  // The supply poured on top: the one with the most pads.
  const power = [...supplies].filter((n) => !isGroundNet(n)).sort((a, b) => (padCount.get(b) ?? 0) - (padCount.get(a) ?? 0))[0];
  const poured = new Set([...ground, ...(power ? [power] : [])]);

  // The model changes with every route: re-read the copper before each one.
  let checker = new ClearanceChecker(project);
  let anchorList = anchors(project);
  const grids = new Map<string, ObstacleGrid>();
  const refresh = () => {
    const index = new ProjectIndex(project);
    checker = new ClearanceChecker(project, index);
    anchorList = anchors(project, index);
    grids.clear();
    smdBoxes = undefined;
  };
  const grid = (net: string, layer: string, width: number) => {
    const key = `${net}|${layer}|${width}`;
    let g = grids.get(key);
    if (!g) grids.set(key, (g = checker.obstacles(net, layer, width, STEP)));
    return g;
  };
  // The bottom layer's grid kept to a band along the board's two long edges (EDGE_BAND mm in from
  // the outline), for long runs that can't go anywhere else.
  const bandGrid = (net: string, width: number) => {
    const key = `${net}|band|${width}`;
    let g = grids.get(key);
    if (!g) {
      const base = grid(net, BOTTOM, width);
      const o = boardArea(board)!.outline;
      const horiz = o.maxX - o.minX >= o.maxY - o.minY;
      const blocked = Uint8Array.from(base.blocked);
      for (let j = 0; j < base.h; j++) for (let i = 0; i < base.w; i++) {
        const x = base.x0 + i * base.step, y = base.y0 + j * base.step;
        const d = horiz ? Math.min(y - o.minY, o.maxY - y) : Math.min(x - o.minX, o.maxX - x);
        if (d > EDGE_BAND) blocked[j * base.w + i] = 1;
      }
      grids.set(key, (g = { ...base, blocked }));
    }
    return g;
  };
  let smdBoxes: Rect[] | undefined;
  const smdPadBoxes = () => (smdBoxes ??= footprintInfos(project).filter((f) => f.smd).flatMap((f) => f.pads.map((q) => q.box)));
  const viaGrid = (net: string, drill: number, padGap = SIGNAL_VIA_PAD_GAP) => {
    const D = checker.rules.viaDiameter(drill, 0);
    const key = `${net}|via|${D}|${padGap}`;
    let g = grids.get(key);
    if (!g) {
      const per = stack.map((l) => checker.obstacles(net, l, D, STEP, 'via'));
      const blocked = new Uint8Array(per[0]!.blocked.length);
      for (const p of per) for (let i = 0; i < blocked.length; i++) blocked[i] = blocked[i]! | p.blocked[i]!;
      // No via on an SMD pad, of any net (its own included): solder would wick down it in reflow.
      // Its copper keeps `padGap` from the pad: room for a solder mask dam, or at least off it.
      const { x0, y0, w, h, step } = per[0]!;
      const reach = D / 2 + padGap;
      for (const b of smdPadBoxes()) {
        const i0 = Math.max(0, Math.floor((b.minX - reach - x0) / step)), i1 = Math.min(w - 1, Math.ceil((b.maxX + reach - x0) / step));
        const j0 = Math.max(0, Math.floor((b.minY - reach - y0) / step)), j1 = Math.min(h - 1, Math.ceil((b.maxY + reach - y0) / step));
        for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
          if (rectDistance(b, [x0 + i * step, y0 + j * step]) < reach - 1e-9) blocked[j * w + i] = 1;
        }
      }
      grids.set(key, (g = { ...per[0]!, blocked }));
    }
    return g;
  };
  const anchorAt = (net: string, p: O.Pt): Anchor | undefined =>
    anchorList.filter((a) => a.net === net).sort((a, b) => Math.hypot(a.at[0] - p[0], a.at[1] - p[1]) - Math.hypot(b.at[0] - p[0], b.at[1] - p[1]))[0];

  // ---- 1. ground vias for SMD pads ----------------------------------------------------------
  if (twoLayers) {
    for (const net of ground) {
      const drill = viaDrill(project, net);
      const width = traceWidth(project, net);
      // Pads with a trace of the net already leaving them (routed by hand, or by an earlier run)
      // are left as they are.
      const ends = (project.nets.find((n) => n.name === net)?.traces ?? []).filter((t) => t.layer === TOP).flatMap((t) => t.line);
      const padBoxes = new Map(footprintInfos(project).flatMap((f) => f.pads.map((q) => [`${f.part}\u0000${q.name}`, q.box] as const)));
      const reached = (a: Anchor) => {
        const b = a.pad && padBoxes.get(`${a.pad.part}\u0000${a.pad.pad}`);
        return !!b && ends.some((e) => e[0] >= b.minX - 1e-6 && e[0] <= b.maxX + 1e-6 && e[1] >= b.minY - 1e-6 && e[1] <= b.maxY + 1e-6);
      };
      const pads = anchorList.filter((a) => a.net === net && a.kind === 'pad' && a.layers.length === 1 && a.layers[0] === TOP && !reached(a));
      const viaR = checker.rules.viaDiameter(drill, 0) / 2;
      for (const pad of pads) {
        // Every pad's copper (any net) and the centre of this pad's part, for the via's spacing
        // and side; the vias already placed count as copper to keep clear of as well.
        const infos = footprintInfos(project);
        const boxes = infos.flatMap((f) => f.pads.map((q) => q.box));
        const part = infos.find((f) => f.part === pad.pad?.part);
        const centre = part ? rectCenter(part.box) : { x: pad.at[0], y: pad.at[1] };
        const padBox = part?.pads.find((q) => q.name === pad.pad?.pad)?.box;
        const spot = (padBox && tidyViaSpot(checker, net, pad.at, padBox, [centre.x, centre.y], boxes, viaR, drill, width, opts.groundViasUnder ?? 'no'))
          ?? viaSpot(checker, net, pad.at, [centre.x, centre.y], boxes, viaR, drill, width, opts.groundViasUnder !== 'no' ? undefined : part?.box);
        if (!spot) continue;
        addRoute(project, net, [{ line: [pad.at, spot], layer: TOP }], [spot], tx);
        result.groundVias++;
        refresh();
      }
    }
  }

  // ---- 2. signals, shortest first ------------------------------------------------------------
  const routeAll = (nets: (n: string) => boolean) => {
    const wires = ratsnest(project).filter((a) => nets(a.net)).sort((a, b) => length(a) - length(b));
    for (const a of wires) {
      if (routeOne(a)) result.routed++;
      else result.left.push(a);
    }
  };
  const routeOne = (a: Airwire): boolean => {
    const from = anchorAt(a.net, a.from);
    const to = anchorAt(a.net, a.to);
    if (!from || !to) return false;
    const width = traceWidth(project, a.net);
    const drill = viaDrill(project, a.net);
    const startOn = from.layers.includes(TOP) ? TOP : from.layers[0]!;
    const tryRoute = (layers: string[], vias: boolean, padGap = SIGNAL_VIA_PAD_GAP, edgeBand = false) => {
      const order = [startOn, ...layers.filter((l) => l !== startOn)].filter((l) => layers.includes(l));
      return findDetour(checker, {
        net: a.net,
        width,
        layers: order.map((name) => ({ name, grid: edgeBand && name === BOTTOM ? bandGrid(a.net, width) : grid(a.net, name, width) })),
        ...(vias ? { vias: { grid: viaGrid(a.net, drill, padGap), drill } } : {}),
        from: from.at,
        to: to.at,
        endLayers: to.layers.filter((l) => layers.includes(l)),
        ...(edgeBand ? { maxExpansions: 2_000_000 } : {}),
      });
    };
    let found = from.layers.includes(TOP) && to.layers.includes(TOP) ? tryRoute([TOP], false) : undefined;
    // Vias with a mask dam from every SMD pad first; where that finds no way, vias just off them.
    for (const gap of [SIGNAL_VIA_PAD_GAP, 0]) {
      if (found || maxBottom <= 0) break;
      const d = tryRoute([TOP, BOTTOM], true, gap);
      const bottom = d?.runs.filter((r) => r.layer === BOTTOM).reduce((s, r) => s + polyLength(r.pts), 0) ?? 0;
      if (d && bottom <= maxBottom + 1e-9) found = d;
    }
    // Still blocked (a long net across a crowded board, such as a bus passed straight through):
    // on the bottom along a long edge of the board, where it hardly disturbs the ground plane,
    // however long the run.
    if (!found && maxBottom > 0) found = tryRoute([TOP, BOTTOM], true, SIGNAL_VIA_PAD_GAP, true);
    if (!found) return false;
    let legs: Leg[] = [];
    for (const run of found.runs) for (let i = 1; i < run.pts.length; i++) legs.push({ line: [run.pts[i - 1]!, run.pts[i]!], layer: run.layer });
    // A route on one layer that runs into its own net's copper on the way joins it there,
    // rather than crossing it and running on (a loop of the net's own copper).
    // So does one that passes closer to its own net's pad than the clearance (a near miss
    // would run past the pad with a sliver of gap): it ends in the pad, with a short stub.
    const near = width / 2 + Math.max(checker.rules.clearance('wire', 'smd'), checker.rules.clearance('wire', 'pad'));
    if (!found.vias.length && legs.length) legs = joinAtContacts(project, a.net, legs, from.at, to.at, near);
    // A wild detour (a route many times the connection's length) is no route: it winds round
    // other parts, crosses its own net and looks like an overlap at a glance. Left as an
    // airwire, to route by hand (or for Place to find a placement that routes cleanly).
    const direct = Math.hypot(to.at[0] - from.at[0], to.at[1] - from.at[1]);
    if (legs.reduce((t, l) => t + Math.hypot(l.line[1][0] - l.line[0][0], l.line[1][1] - l.line[0][1]), 0) > MAX_DETOUR * direct + DETOUR_ALLOWANCE) return false;
    // Checked again as a whole: the pieces were found one at a time.
    for (const l of legs) if (!checker.clear(a.net, l.line[0], l.line[1], l.layer, width)) return false;
    for (const v of found.vias) if (checker.via(a.net, v, drill).length) return false;
    addRoute(project, a.net, legs, found.vias, tx);
    refresh();
    return true;
  };
  routeAll((n) => !poured.has(n) && !supplies.has(n));
  // Supplies other than the poured ones (a second rail) are routed like signals.
  routeAll((n) => supplies.has(n) && !poured.has(n));

  // ---- 3. pours --------------------------------------------------------------------------------
  const area = boardArea(board);
  if (area) {
    const o = area.outline;
    const rect: O.PolyPt[] = [[r4(o.minX), r4(o.minY)], [r4(o.maxX), r4(o.minY)], [r4(o.maxX), r4(o.maxY)], [r4(o.minX), r4(o.maxY)]];
    const pour = (net: string, layer: string) => {
      if (project.nets.find((n) => n.name === net)?.pours?.some((p) => p.layer === layer)) return;
      addPour(project, net, rect, layer, tx);
      result.pours.push(`${net} on ${layer.replace('copper.', '')}`);
    };
    if (power) pour(power, TOP);
    if (twoLayers && ground[0]) pour(ground[0], BOTTOM);
    refresh();
  }

  // ---- 4. supply pads the pours don't reach ----------------------------------------------------
  routeAll((n) => poured.has(n));
  return result;
}

/**
 * Where an SMD pad's via goes: a "dogbone", a short trace out to a via set back from the pad.
 * The via's copper keeps VIA_PAD_GAP from every pad (room for a solder mask dam: an untented via
 * next to a pad wicks solder away from the joint in reflow, and one in the pad sinks the iron's
 * heat into the plane), and it goes on the pad's outer side, away from its part's other pads,
 * where it can. The nearest such spot within VIA_REACH that fits and the trace reaches.
 */
function viaSpot(checker: ClearanceChecker, net: string, pad: O.Pt, partCentre: O.Pt, pads: Rect[], viaR: number, drill: number, width: number, notUnder?: Rect): O.Pt | undefined {
  const out = { x: pad[0] - partCentre[0], y: pad[1] - partCentre[1] };
  const outLen = Math.hypot(out.x, out.y);
  let best: { at: O.Pt; score: number } | undefined;
  for (let r = 0.3; r <= VIA_REACH + 1e-9; r += 0.1) {
    const n = Math.max(8, Math.round((2 * Math.PI * r) / 0.15));
    for (let k = 0; k < n; k++) {
      const t = (2 * Math.PI * k) / n;
      const s: O.Pt = [r4(pad[0] + r * Math.cos(t)), r4(pad[1] + r * Math.sin(t))];
      if (pads.some((b) => rectDistance(b, s) < viaR + VIA_PAD_GAP - 1e-9)) continue;
      if (notUnder && rectDistance(notUnder, s) < viaR - 1e-9) continue;
      // Toward the part's middle (between its pads) costs extra length.
      const inward = outLen > 1e-6 ? -((s[0] - pad[0]) * out.x + (s[1] - pad[1]) * out.y) / (outLen * r) : 0;
      const score = r + Math.max(0, inward) * 1.0;
      if (best && score >= best.score - 1e-9) continue;
      if (checker.via(net, s, drill).length) continue;
      if (!checker.clear(net, pad, s, TOP, width)) continue;
      best = { at: s, score };
    }
  }
  return best?.at;
}

/**
 * A tidy spot for an SMD pad's ground via: on a straight stub in line with the pad, VIA_PAD_GAP
 * from the pad's edge to the via's copper, the same for every pad. Straight out from the part
 * first, then to either side, then inward under the part when `under` allows it (first when it
 * prefers it). Undefined when none fits (viaSpot then searches around the pad).
 */
function tidyViaSpot(checker: ClearanceChecker, net: string, pad: O.Pt, padBox: Rect, partCentre: O.Pt, pads: Rect[], viaR: number, drill: number, width: number, under: 'no' | 'allow' | 'prefer'): O.Pt | undefined {
  const ox = pad[0] - partCentre[0], oy = pad[1] - partCentre[1];
  const hw = (padBox.maxX - padBox.minX) / 2, hh = (padBox.maxY - padBox.minY) / 2;
  const cx = (padBox.minX + padBox.maxX) / 2, cy = (padBox.minY + padBox.maxY) / 2;
  const dirs = ([[1, 0], [-1, 0], [0, 1], [0, -1]] as const).map(([dx, dy]) => {
    const dot = dx * ox + dy * oy;
    const rank = Math.abs(dot) < 1e-6 ? 1 : dot > 0 ? 0 : 2;
    return { dx, dy, rank: under === 'prefer' && rank === 2 ? -1 : rank };
  }).filter((d) => under !== 'no' || d.rank !== 2).sort((a, b) => a.rank - b.rank);
  for (const d of dirs) {
    const reach = (d.dx ? hw : hh) + VIA_PAD_GAP + viaR;
    const s: O.Pt = [r4(cx + d.dx * reach), r4(cy + d.dy * reach)];
    if (pads.some((b) => rectDistance(b, s) < viaR + VIA_PAD_GAP - 1e-6)) continue;
    if (checker.via(net, s, drill).length) continue;
    if (!checker.clear(net, pad, s, TOP, width)) continue;
    return s;
  }
  return undefined;
}

/**
 * Trim a route (legs on one layer, from `from` to `to`) to the stretch between its last contact
 * with the copper already joined to `from` and its first contact after that with the copper
 * joined to `to`: a route that meets its net's copper on the way joins it there instead of
 * crossing it. Contact: the route's centre line inside that copper (a trace's width, a pad's
 * box). Copper of the net joined to neither end is crossed as it is (it joins all three).
 */
function joinAtContacts(project: O.Project, net: string, legs: Leg[], from: O.Pt, to: O.Pt, near = 0): Leg[] {
  const layer = legs[0]!.layer;
  const n = project.nets.find((x) => x.name === net);
  // The net's copper on this layer: traces, and pads (boxes) and vias as points with a reach.
  type Item = { kind: 'seg'; a: O.Pt; b: O.Pt; r: number } | { kind: 'box'; b: Rect };
  const items: Item[] = [];
  for (const t of n?.traces ?? []) if (t.layer === layer) items.push({ kind: 'seg', a: t.line[0], b: t.line[1], r: t.width / 2 });
  for (const v of n?.vias ?? []) items.push({ kind: 'seg', a: v.at, b: v.at, r: (v.diameter ?? v.drill * 2) / 2 });
  for (const f of footprintInfos(project)) for (const q of f.pads) {
    if (q.net === net && (!f.smd || (layer === TOP) === (f.placement.side !== 'bottom'))) items.push({ kind: 'box', b: q.box });
  }
  if (!items.length) return legs;
  // In a pad: its box's middle 70% each way (a round pad doesn't fill its box's corners).
  const inside = (it: Item, p: O.Pt, grow = 0) => it.kind === 'box'
    ? Math.abs(p[0] - (it.b.minX + it.b.maxX) / 2) <= 0.35 * (it.b.maxX - it.b.minX) + grow + 1e-6
      && Math.abs(p[1] - (it.b.minY + it.b.maxY) / 2) <= 0.35 * (it.b.maxY - it.b.minY) + grow + 1e-6
    : pointSegDist(p, it.a, it.b) <= it.r + grow + 1e-6;
  // Which pieces are joined: union-find over items that touch (an end inside the other).
  const parent = items.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
  const ends = (it: Item): O.Pt[] => (it.kind === 'seg' ? [it.a, it.b] : [[(it.b.minX + it.b.maxX) / 2, (it.b.minY + it.b.maxY) / 2]]);
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const A = items[i]!, B = items[j]!;
      const touch = ends(A).some((p) => inside(B, p)) || ends(B).some((p) => inside(A, p))
        || (A.kind === 'box' && B.kind === 'box' && rectDistance(A.b, [(B.b.minX + B.b.maxX) / 2, (B.b.minY + B.b.maxY) / 2]) <= 1e-6);
      if (touch) parent[find(i)] = find(j);
    }
  }
  const pieceAt = (p: O.Pt) => new Set(items.map((it, i) => (inside(it, p, 0.01) ? find(i) : -1)).filter((x) => x >= 0));
  const startPieces = pieceAt(from), endPieces = pieceAt(to);
  if (!startPieces.size || !endPieces.size) return legs;
  // Walk the route in small steps, noting where it is inside start or end copper.
  const pts: O.Pt[] = [legs[0]!.line[0], ...legs.map((l) => l.line[1])];
  const samples: { p: O.Pt; leg: number }[] = [];
  for (let i = 0; i < legs.length; i++) {
    const [a, b] = legs[i]!.line, len = Math.hypot(b[0] - a[0], b[1] - a[1]), k = Math.max(1, Math.ceil(len / 0.05));
    for (let j = i === 0 ? 0 : 1; j <= k; j++) samples.push({ p: [a[0] + ((b[0] - a[0]) * j) / k, a[1] + ((b[1] - a[1]) * j) / k], leg: i });
  }
  // The piece's item a point is in (or, for pads, within `grow` of: a near miss).
  const itemIn = (p: O.Pt, pieces: Set<number>, grow: number) =>
    items.find((it, i) => pieces.has(find(i)) && (inside(it, p) || (grow > 0 && it.kind === 'box' && rectDistance(it.b, p) <= grow + 1e-6)));
  // Where a stub from p goes into an item: the nearest point of its inner part.
  const into = (it: Item, p: O.Pt): O.Pt => {
    if (it.kind === 'seg') {
      const dx = it.b[0] - it.a[0], dy = it.b[1] - it.a[1], L = dx * dx + dy * dy;
      const t = L === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - it.a[0]) * dx + (p[1] - it.a[1]) * dy) / L));
      return [it.a[0] + t * dx, it.a[1] + t * dy];
    }
    const cx = (it.b.minX + it.b.maxX) / 2, cy = (it.b.minY + it.b.maxY) / 2;
    const hx = 0.35 * (it.b.maxX - it.b.minX), hy = 0.35 * (it.b.maxY - it.b.minY);
    return [Math.max(cx - hx, Math.min(cx + hx, p[0])), Math.max(cy - hy, Math.min(cy + hy, p[1]))];
  };
  let s0 = 0;
  for (let k = 0; k < samples.length; k++) if (itemIn(samples[k]!.p, startPieces, near)) s0 = k;
  let s1 = samples.length - 1;
  for (let k = s0 + 1; k < samples.length; k++) if (itemIn(samples[k]!.p, endPieces, near)) { s1 = k; break; }
  if (s0 === 0 && s1 === samples.length - 1) return legs;
  // The route between those two samples, along its own corners, with a stub into the copper
  // at either end the route only came near.
  const A = samples[s0]!, B = samples[s1]!;
  const stub = (p: O.Pt, pieces: Set<number>): O.Pt[] => {
    if (itemIn(p, pieces, 0)) return [];
    const it = itemIn(p, pieces, near);
    return it ? [into(it, p)] : [];
  };
  const cut: O.Pt[] = [
    ...stub(A.p, startPieces), [r4(A.p[0]), r4(A.p[1])], ...pts.slice(A.leg + 1, B.leg + 1), [r4(B.p[0]), r4(B.p[1])], ...stub(B.p, endPieces),
  ].map((q) => [r4(q[0]!), r4(q[1]!)] as O.Pt);
  const out: Leg[] = [];
  for (let i = 1; i < cut.length; i++) {
    const p = cut[i - 1]!, q = cut[i]!;
    if (Math.hypot(q[0] - p[0], q[1] - p[1]) > 1e-6) out.push({ line: [p, q], layer });
  }
  return out.length ? out : legs;
}

function pointSegDist(p: O.Pt, a: O.Pt, b: O.Pt): number {
  const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy;
  const t = L === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

/** Distance from a point to a box (0 inside). */
function rectDistance(b: Rect, p: O.Pt): number {
  const dx = Math.max(b.minX - p[0], 0, p[0] - b.maxX);
  const dy = Math.max(b.minY - p[1], 0, p[1] - b.maxY);
  return Math.hypot(dx, dy);
}

const length = (a: Airwire) => Math.hypot(a.to[0] - a.from[0], a.to[1] - a.from[1]);

function polyLength(pts: O.Pt[]): number {
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]);
  return s;
}
