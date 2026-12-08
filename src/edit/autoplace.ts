// Placing a board's parts by optimisation: a cost that scores a placement the way a designer
// judges one, searched by simulated annealing, the best few routed to pick the winner.
//
// The cost (lower is better, in mm of signal airwire):
//   length        pad-to-pad minimum spanning tree per signal net (oscillator nets count double,
//                 hinted short nets triple)
//   crossings     pairs of signal airwires that cross
//   over parts    signal airwires passing over another part's body (the router must go around)
//   decoupling    each decoupling cap's current loop: the IC's power pin to the cap (through the
//                 VCC pour: more for each signal airwire in the way), across it, and back from
//                 its ground pad to the IC's ground pin
//   misalignment  parts off a neighbour's row or column (as model/placement.ts measures it)
//   connector     movable connectors in from the board edge
//   plane         VCC SMD pads the top pour can't reach from where power comes in, with the
//                 signal airwires as walls
//   ground via    ground SMD pads with no room for a tidy via (a straight stub off the pad)
//   overlap       legality: part outlines closer than the body gap, copper too close, parts off
//                 the board or on holes, a connector turned against the rules; must end at zero
//
// Start: each run builds a layout from the connections (construct()): the most connected parts
// first, a decoupling cap right after its IC at its supply pin, each part at the legal spot
// nearest what it connects to; the board's placement hints put the signal path's stages in
// order along it (board.placement: flow, short). The seed picks among near-best spots, so each
// Place gives a new layout. Polish starts from the placement as it is instead.
//
// Search: simulated annealing over position (on a grid) and quarter-turn rotation, with shift,
// nudge, turn and swap moves, scored incrementally (only what involves the moved parts is
// worked out again); cool and short-reached for a constructed start, so it refines rather than
// scrambles it, and with small moves polishing. The legal results
// are then routed (edit/autoroute.ts, on a copy) and ranked by the routed board: unrouted, DRC
// problems and vias on SMD pads first, then trace length, vias and detours. If the best leaves
// connections unrouted, the part at one end with fewer signal connections (a connector with
// one, say) is tried at the cheapest spots near the other end, the rest settled around it with a
// short polish, each routed, and the best kept.
//
// Locked parts stay put. A layout group (a subcircuit's tuned layout, model/groups.ts) moves and
// turns whole, its copper with it. Nets whose pads are all on parts that stay put keep their
// traces (a bus passed straight through, say), and the other parts keep clear of them; every
// other net's traces and vias are taken up, as moving the parts would leave them dangling.
// With no board outline, one is made: twice the parts' area, 2:1, rounded to 1.27 mm.

import { ProjectIndex } from '../model/derive';
import { drc } from '../model/drc';
import { readProject, writeProject } from '../model/file';
import { copperBox, layoutGroups } from '../model/groups';
import {
  boardArea, DEFAULT_PLACEMENT_RULES, footprintInfo, footprintInfos, isConnector, isGroundNet, supplyNets,
  type PlacementRules, type Rect,
} from '../model/placement';
import type * as O from '../model/types';
import type { Target } from '../scene/types';
import { Arrange } from './arrange';
import { autoroute } from './autoroute';
import { insert, remove, Transaction } from './ops';
import { rotationAbout, transformTargets, translation } from './transform';

// ---------------------------------------------------------------------------
// Options

/** A designer's layout rules (Preferences ▸ Placement). */
export interface PlacePrefs {
  /** Least gap between part outlines: the box around each part's pads and silkscreen (mm). */
  bodyGap: number;
  /** Two-pin connectors with a ground pin (BERG-2) only ground pin down. */
  groundPinDown: boolean;
  /** Ground vias under their own part: never, when nothing else fits, or first. */
  groundViasUnder: 'no' | 'allow' | 'prefer';
}

export const DEFAULT_PLACE_PREFS: PlacePrefs = { bodyGap: 0.38, groundPinDown: true, groundViasUnder: 'no' };

/** How hard placing works when the options don't say (the tests lower it: test/setup.ts). */
export const PLACE_EFFORT = { runs: 6, movesPerPart: 3000, rank: true };

/** A quick first pass: two runs, a tenth of the moves, no routing to choose. */
export const QUICK_PLACE: AutoplaceOptions = { runs: 2, movesPerPart: 300, rank: false };

export interface AutoplaceOptions {
  prefs?: PlacePrefs;
  /** Annealing runs (default PLACE_EFFORT.runs: 6). */
  runs?: number;
  /** Moves per run, per part that moves (default PLACE_EFFORT.movesPerPart: 3000). */
  movesPerPart?: number;
  /** Every run from the placement as it is, with small moves: improve without rearranging. */
  polish?: boolean;
  /** Route the results to pick the best (default: when there is more than one run). */
  rank?: boolean;
  seed?: number;
  /** Called as the work goes: what is done, of how much. */
  progress?: (done: number, of: number, what: string) => void;
  /** Placement grid (mm, default 0.3175: an eighth of 0.1 in). */
  grid?: number;
  /** Placement hints, instead of the board's own (board.placement). */
  hints?: O.PlacementHints;
}

export interface AutoplaceResult {
  /** Parts placed. */
  parts: number;
  /** The board outline (mm). */
  width: number;
  height: number;
  /** The chosen placement's cost, and the routed board's measures when ranked. */
  cost?: number;
  routed?: RoutedMeasures;
}

export interface RoutedMeasures {
  length: number; vias: number; unrouted: number; drc: number; viaInPad: number; detour: number;
  /** The connections left unrouted (net, ends). */
  left?: { net: string; from: O.Pt; to: O.Pt }[];
}

/** Where each unit goes: a part or a layout group, its reference point and quarter turns. */
export interface PlacementPlan {
  units: { parts: string[]; group?: string; at: O.Pt; quarters: number }[];
  /** An outline to make (no outline yet). */
  outline?: { width: number; height: number };
  cost: number;
  routed?: RoutedMeasures;
}

// ---------------------------------------------------------------------------
// The cost

const W = {
  length: 1, crossing: 6, throughPart: 5, decoupling: 3, misalignment: 4,
  connectorEdge: 6, plane: 40, groundVia: 15, overlap: 200,
};

interface Pad { name: string; net?: string; x: number; y: number; box: Rect; power: boolean; smd: boolean; unit?: number }
interface Shape { box: Rect; pads: Pad[]; parts: Rect[] }
interface Unit {
  parts: string[];
  group?: string;
  fixed: boolean;
  connector: boolean;
  smd: boolean;
  /** On the bottom side. */
  bottom: boolean;
  /** Turns allowed (0–3). */
  rots: number[];
  /** Geometry about the reference point for 0–3 quarter turns (absolute for a part, relative to now for a group). */
  shapes: Shape[];
}
export interface State { x: number[]; y: number[]; r: number[] }
interface Decouple { cap: number; pad: string; gnd: string; ic: number; icPads: string[]; icGnd: string[] }

export interface Breakdown {
  length: number; crossings: number; throughPart: number; decoupling: number; misalignment: number;
  connectorEdge: number; plane: number; groundVia: number; overlap: number; total: number;
}

const ROTS = [0, 90, 180, 270];
/** Placement hints' weights: pull toward a flow stage's place (per mm), and a short net's weight. */
const FLOW_PULL = 2, SHORT_WEIGHT = 3;
/** Annealing a constructed start: cooler and with a shorter reach, to refine it, not scramble it. */
const REFINE = { t0: 10, reach: 8 };
const empty = (): Rect => ({ minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });

/** The search model: a board's units, their geometry, and the cost of placing them. */
class Model {
  readonly units: Unit[] = [];
  outline: Rect;
  readonly holes: Rect[];
  readonly supply: Set<string>;
  readonly vccNets: string[] = [];
  readonly decouple: Decouple[] = [];
  /** Copper that stays (kept nets, fixed groups) as small boxes, by layer. */
  readonly kept: { box: Rect; layer: string }[] = [];
  readonly keptNets = new Set<string>();
  readonly netWeight = new Map<string, number>();
  readonly start: State = { x: [], y: [], r: [] };
  madeOutline?: { width: number; height: number };

  constructor(readonly project: O.Project, readonly rules: PlacementRules, readonly prefs: PlacePrefs, readonly grid: number) {
    const index = new ProjectIndex(project);
    const board = project.board!;
    this.supply = supplyNets(project, index);

    // Units: layout groups (whole), then the other parts.
    const groups = layoutGroups(project);
    const inGroup = new Map<string, string>();
    for (const [name, g] of groups) for (const f of g.footprints) inGroup.set(f.part, name);
    const infos = new Map(footprintInfos(project, index).map((i) => [i.part, i]));
    const compOf = (part: string) => {
      const p = index.parts.get(part);
      return p && index.components.get(p.component);
    };
    for (const [name, g] of groups) {
      if (!g.footprints.length) continue;
      const ref = g.footprints[0]!.at;
      const members = g.footprints.map((f) => infos.get(f.part)).filter((i): i is NonNullable<typeof i> => !!i);
      const cb = copperBox(g.copper, (v) => Math.max(v.diameter ?? 0, v.drill * 1.6));
      const shapes: Shape[] = [0, 1, 2, 3].map((q) => {
        const T = (x: number, y: number) => turn(x - ref[0], y - ref[1], q);
        const tb = (b: Rect) => turnBox(b, ref, q);
        const pads = members.flatMap((m) => m.pads.map((p) => {
          const t = T(p.at.x, p.at.y);
          return { name: `${m.part}.${p.name}`, ...(p.net ? { net: p.net } : {}), x: t.x, y: t.y, box: tb(p.box), power: !!p.power, smd: m.smd };
        }));
        const parts = members.map((m) => tb(m.box));
        if (cb) parts.push(tb(cb));
        return { box: union(parts), pads, parts };
      });
      const fixed = g.footprints.some((f) => f.locked);
      this.addUnit({ parts: g.footprints.map((f) => f.part), group: name, fixed, connector: false, smd: members.every((m) => m.smd), bottom: false, rots: [0, 1, 2, 3], shapes }, ref, 0);
    }
    for (const f of board.footprints) {
      if (inGroup.has(f.part) || !infos.has(f.part)) continue;
      const comp = compOf(f.part);
      const shapes: Shape[] = [];
      for (const rot of ROTS) {
        const i = footprintInfo(project, f.part, { at: [0, 0], rot }, index)!;
        shapes.push({
          box: i.box, parts: [i.box],
          pads: i.pads.map((p) => ({ name: p.name, ...(p.net ? { net: p.net } : {}), x: p.at.x, y: p.at.y, box: p.box, power: !!p.power, smd: i.smd })),
        });
      }
      const connector = !!comp && isConnector(comp);
      let rots = [0, 1, 2, 3];
      if (prefs.groundPinDown && connector && shapes[0]!.pads.length === 2 && shapes[0]!.pads.some((q) => q.net && isGroundNet(q.net))) {
        rots = rots.filter((r) => {
          const ps = shapes[r]!.pads, g = ps.find((q) => q.net && isGroundNet(q.net))!, o = ps.find((q) => q !== g)!;
          return g.y < o.y - 0.5 && Math.abs(g.x - o.x) < 0.01;
        });
        if (!rots.length) rots = [0, 1, 2, 3];
      }
      const q = Math.round(((((f.rot ?? 0) % 360) + 360) % 360) / 90) % 4;
      this.addUnit({ parts: [f.part], fixed: !!f.locked, connector, smd: infos.get(f.part)!.smd, bottom: f.side === 'bottom', rots, shapes }, f.at, q);
    }

    // The outline (made when there is none).
    const area = boardArea(board);
    if (area) {
      this.outline = area.outline;
      this.holes = area.holes;
    } else {
      let a = 0;
      for (const u of this.units) { const b = u.shapes[0]!.box; a += (b.maxX - b.minX + prefs.bodyGap) * (b.maxY - b.minY + prefs.bodyGap); }
      const G = 1.27;
      const h = Math.max(10, Math.ceil(Math.sqrt(a) / G) * G), w = Math.max(10, Math.ceil((2 * Math.sqrt(a)) / G) * G);
      this.outline = { minX: 0, minY: 0, maxX: w, maxY: h };
      this.holes = [];
      this.madeOutline = { width: w, height: h };
    }

    // Nets: signal nets (not supplies) with two or more pads; supplies that aren't ground.
    const count = new Map<string, number>();
    for (const u of this.units) for (const q of u.shapes[0]!.pads) if (q.net) count.set(q.net, (count.get(q.net) ?? 0) + 1);
    for (const [n, c] of count) if (c >= 2 && this.supply.has(n) && !isGroundNet(n)) this.vccNets.push(n);

    // Kept copper: nets on fixed units only (their traces stay, the rest keep clear), and the
    // copper of fixed groups.
    const fixedNets = new Map<string, boolean>();
    this.units.forEach((u) => { for (const q of u.shapes[0]!.pads) if (q.net) fixedNets.set(q.net, (fixedNets.get(q.net) ?? true) && u.fixed); });
    for (const n of project.nets) {
      const keep = (fixedNets.get(n.name) && !this.supply.has(n.name) && (n.traces?.length ?? 0) > 0) || false;
      if (keep) this.keptNets.add(n.name);
      for (const t of n.traces ?? []) {
        const fixedGroup = t.group && this.units.some((u) => u.group === t.group && u.fixed);
        if (!keep && !fixedGroup) continue;
        const [[x1, y1], [x2, y2]] = t.line, r = t.width / 2;
        const k = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1) / 0.2));
        for (let j = 0; j <= k; j++) {
          const x = x1 + ((x2 - x1) * j) / k, y = y1 + ((y2 - y1) * j) / k;
          this.kept.push({ box: { minX: x - r, minY: y - r, maxX: x + r, maxY: y + r }, layer: t.layer.replace('copper.', '') });
        }
      }
      for (const v of n.vias ?? []) {
        const fixedGroup = v.group && this.units.some((u) => u.group === v.group && u.fixed);
        if (!keep && !fixedGroup) continue;
        this.kept.push({ box: { minX: v.at[0] - 0.4, minY: v.at[1] - 0.4, maxX: v.at[0] + 0.4, maxY: v.at[1] + 0.4 }, layer: 'via' });
      }
    }

    // Oscillator nets (pads all on parts of a block named Oscillator…) weigh double.
    const block = new Map(project.parts.map((p) => [p.name, p.attributes?.BLOCK ?? '']));
    const partsOfNet = new Map<string, Set<string>>();
    for (const u of this.units) for (const q of u.shapes[0]!.pads) {
      if (!q.net) continue;
      const part = u.group ? q.name.split('.')[0]! : u.parts[0]!;
      (partsOfNet.get(q.net) ?? partsOfNet.set(q.net, new Set()).get(q.net)!).add(part);
    }
    for (const [n, ps] of partsOfNet) if ([...ps].every((p) => /^oscillator/i.test(block.get(p) ?? ''))) this.netWeight.set(n, 2);

    // Decoupling: a two-pad C… part with a ground pad and a supply pad, and the nearest IC (four
    // or more pads) with a power pad on that supply.
    const found: (Decouple & { d: number })[] = [];
    this.units.forEach((u, i) => {
      if (u.group || !/^C\d/.test(u.parts[0]!)) return;
      const pads = u.shapes[0]!.pads;
      const g = pads.find((q) => q.net && isGroundNet(q.net)), s = pads.find((q) => q.net && this.vccNets.includes(q.net));
      if (pads.length !== 2 || !g || !s) return;
      let best: (Decouple & { d: number }) | undefined;
      this.units.forEach((ic, j) => {
        if (j === i || ic.group || ic.shapes[0]!.pads.length < 4) return;
        const icPads = ic.shapes[0]!.pads;
        const pw = icPads.filter((q) => q.power && q.net === s.net).map((q) => q.name);
        if (!pw.length) return;
        const gp = icPads.filter((q) => q.power && q.net && isGroundNet(q.net)).map((q) => q.name);
        const c = this.pads(this.start, i).find((q) => q.name === s.name)!;
        const d = Math.min(...this.pads(this.start, j).filter((q) => pw.includes(q.name)).map((q) => Math.hypot(q.x - c.x, q.y - c.y)));
        if (!best || d < best.d) best = { cap: i, pad: s.name, gnd: g.name, ic: j, icPads: pw, icGnd: gp, d };
      });
      if (best) found.push(best);
    });
    this.decouple.push(...found);
  }

  private addUnit(u: Unit, at: O.Pt, q: number): void {
    this.units.push(u);
    this.start.x.push(at[0]);
    this.start.y.push(at[1]);
    this.start.r.push(q);
  }

  pads(s: State, i: number): Pad[] {
    const sh = this.units[i]!.shapes[s.r[i]!]!, dx = s.x[i]!, dy = s.y[i]!;
    return sh.pads.map((q) => ({ ...q, x: q.x + dx, y: q.y + dy, box: shift(q.box, dx, dy), unit: i }));
  }
  private boxes(s: State, i: number): Rect[] {
    return this.units[i]!.shapes[s.r[i]!]!.parts.map((b) => shift(b, s.x[i]!, s.y[i]!));
  }

  /** The cost of a placement; `cheap` leaves out the plane and ground-via checks, reusing `reuse`'s. */
  score(s: State, cheap = false, reuse?: Breakdown): Breakdown {
    const n = this.units.length;
    const allPads = this.units.map((_, i) => this.pads(s, i));
    const partBoxes = this.units.map((_, i) => this.boxes(s, i));
    const boxes = partBoxes.map(union);
    const o = this.outline;

    // Signal airwires: minimum spanning tree over each net's pads.
    const byNet = new Map<string, Pad[]>();
    for (const ps of allPads) for (const q of ps) {
      if (!q.net || this.supply.has(q.net) || this.keptNets.has(q.net)) continue;
      (byNet.get(q.net) ?? byNet.set(q.net, []).get(q.net)!).push(q);
    }
    const wires: Seg[] = [];
    const ends: [number, number][] = [];
    let length = 0;
    for (const [net, ps] of byNet) {
      if (ps.length < 2) continue;
      const nw = this.netWeight.get(net) ?? 1;
      const inTree = ps.map((_, k) => k === 0);
      const dist = ps.map((q) => Math.hypot(q.x - ps[0]!.x, q.y - ps[0]!.y));
      const from = ps.map(() => 0);
      for (let k = 1; k < ps.length; k++) {
        let bi = -1;
        for (let j = 0; j < ps.length; j++) if (!inTree[j] && (bi < 0 || dist[j]! < dist[bi]!)) bi = j;
        inTree[bi] = true;
        length += nw * dist[bi]!;
        const a = ps[from[bi]!]!, b = ps[bi]!;
        wires.push([a.x, a.y, b.x, b.y]);
        ends.push([a.unit!, b.unit!]);
        for (let j = 0; j < ps.length; j++) {
          if (inTree[j]) continue;
          const d = Math.hypot(ps[j]!.x - b.x, ps[j]!.y - b.y);
          if (d < dist[j]!) { dist[j] = d; from[j] = bi; }
        }
      }
    }
    let crossings = 0;
    for (let i = 0; i < wires.length; i++) for (let j = i + 1; j < wires.length; j++) if (crosses(wires[i]!, wires[j]!)) crossings++;
    let throughPart = 0;
    wires.forEach((w, k) => {
      const [a, b] = ends[k]!;
      for (let j = 0; j < n; j++) {
        if (j === a || j === b) continue;
        for (const pb of partBoxes[j]!) if (segBox(w, { minX: pb.minX + 0.15, minY: pb.minY + 0.15, maxX: pb.maxX - 0.15, maxY: pb.maxY - 0.15 })) throughPart++;
      }
    });

    // Decoupling loops.
    let decoupling = 0;
    for (const d of this.decouple) {
      const cp = allPads[d.cap]!, ip = allPads[d.ic]!;
      const sup = cp.find((q) => q.name === d.pad)!, gnd = cp.find((q) => q.name === d.gnd)!;
      let best = Infinity;
      for (const p of ip) {
        if (!d.icPads.includes(p.name)) continue;
        const seg: Seg = [p.x, p.y, sup.x, sup.y];
        const cuts = wires.reduce((c, w) => c + (crosses(seg, w) ? 1 : 0), 0);
        best = Math.min(best, Math.hypot(p.x - sup.x, p.y - sup.y) + 5 * cuts);
      }
      let back = 0;
      if (d.icGnd.length) {
        back = Infinity;
        for (const q of ip) if (d.icGnd.includes(q.name)) back = Math.min(back, Math.hypot(q.x - gnd.x, q.y - gnd.y));
      }
      decoupling += best + Math.hypot(sup.x - gnd.x, sup.y - gnd.y) + back;
    }

    // Misalignment: each unit's smallest x or y offset between one of its points (centre, pads)
    // and a neighbour's within 8 mm, capped at 1 mm.
    let misalignment = 0;
    const centers = boxes.map((b) => ({ x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 }));
    for (let i = 0; i < n; i++) {
      let best = 1;
      const pi = [centers[i]!, ...allPads[i]!];
      for (let j = 0; j < n && best > 0; j++) {
        if (i === j || Math.hypot(centers[i]!.x - centers[j]!.x, centers[i]!.y - centers[j]!.y) > 8) continue;
        for (const p of pi) {
          for (const q of [centers[j]!, ...allPads[j]!]) best = Math.min(best, Math.abs(p.x - q.x), Math.abs(p.y - q.y));
        }
      }
      misalignment += best;
    }

    // Movable connectors on an edge.
    let connectorEdge = 0;
    this.units.forEach((u, i) => {
      if (!u.connector || u.fixed) return;
      const b = boxes[i]!;
      connectorEdge += Math.max(0, Math.min(b.minX - o.minX, b.minY - o.minY, o.maxX - b.maxX, o.maxY - b.maxY) - this.rules.edge);
    });

    // Legality.
    let overlap = 0;
    const outside = (b: Rect, e: number) => Math.max(0, o.minX + e - b.minX) + Math.max(0, o.minY + e - b.minY)
      + Math.max(0, b.maxX - (o.maxX - e)) + Math.max(0, b.maxY - (o.maxY - e));
    const copperGap = this.rules.smdClearance + 0.04;
    for (let i = 0; i < n; i++) {
      const u = this.units[i]!;
      if (!u.fixed) {
        if (!u.rots.includes(s.r[i]!)) overlap += 1;
        // Parts keep the placement rules' edge clearance from the board edge and holes.
        for (const b of partBoxes[i]!) overlap += outside(b, this.rules.edge);
        for (const q of allPads[i]!) {
          overlap += outside(q.box, Math.min(this.rules.edge, 0.4));
          for (const h of this.holes) overlap += penetration(q.box, h, 0.3);
          if (!q.net || !this.keptNets.has(q.net)) for (const k of this.kept) if (!q.smd || k.layer !== 'bottom') overlap += penetration(q.box, k.box, copperGap);
        }
        for (const b of partBoxes[i]!) for (const h of this.holes) overlap += penetration(b, h, this.rules.edge);
      }
      for (let j = i + 1; j < n; j++) {
        if (u.fixed && this.units[j]!.fixed) continue;
        // A top SMD part and a bottom SMD part don't collide.
        if (u.smd && this.units[j]!.smd && u.bottom !== this.units[j]!.bottom) continue;
        for (const a of partBoxes[i]!) for (const b of partBoxes[j]!) overlap += penetration(a, b, this.prefs.bodyGap);
        if (penetration(boxes[i]!, boxes[j]!, 1) > 0) {
          const c = u.smd && this.units[j]!.smd ? this.rules.smdClearance + 0.04 : this.rules.clearance + 0.05;
          for (const p of allPads[i]!) for (const q of allPads[j]!) overlap += penetration(p.box, q.box, c);
        }
      }
    }

    const plane = cheap ? (reuse?.plane ?? 0) : this.vccNets.length ? this.planeIslands(allPads, wires) : 0;
    const groundVia = cheap ? (reuse?.groundVia ?? 0) : this.groundViaRoom(allPads, boxes);
    const total = W.length * length + W.crossing * crossings + W.throughPart * throughPart + W.decoupling * decoupling
      + W.misalignment * misalignment + W.connectorEdge * connectorEdge + W.plane * plane + W.groundVia * groundVia + W.overlap * overlap;
    return { length, crossings, throughPart, decoupling, misalignment, connectorEdge, plane, groundVia, overlap, total };
  }

  // -------------------------------------------------------------------------
  // Incremental scoring: a move changes one unit (two for a swap), so only the terms that
  // involve it are worked out again. Gives the same totals as score() (up to rounding in the
  // order of the sums); tested against it.

  /** Signal nets with their pads in score()'s order (unit, then pad). */
  private netPadIndex?: Map<string, [number, number][]>;
  private netPads(): Map<string, [number, number][]> {
    if (this.netPadIndex) return this.netPadIndex;
    const m = new Map<string, [number, number][]>();
    this.units.forEach((u, i) => {
      // Any turn has the same pads in the same order.
      u.shapes[0]!.pads.forEach((q, k) => {
        if (!q.net || this.supply.has(q.net) || this.keptNets.has(q.net)) return;
        (m.get(q.net) ?? m.set(q.net, []).get(q.net)!).push([i, k]);
      });
    });
    return (this.netPadIndex = m);
  }

  /** A net's airwires (score()'s minimum spanning tree) over the given pads. */
  private netTree(net: string, padsOf: (i: number) => Pad[]): NetTree {
    const ps = this.netPads().get(net)!.map(([i, k]) => padsOf(i)[k]!);
    const t: NetTree = { wires: [], ends: [], len: 0 };
    if (ps.length < 2) return t;
    const nw = this.netWeight.get(net) ?? 1;
    const inTree = ps.map((_, k) => k === 0);
    const dist = ps.map((q) => Math.hypot(q.x - ps[0]!.x, q.y - ps[0]!.y));
    const from = ps.map(() => 0);
    for (let k = 1; k < ps.length; k++) {
      let bi = -1;
      for (let j = 0; j < ps.length; j++) if (!inTree[j] && (bi < 0 || dist[j]! < dist[bi]!)) bi = j;
      inTree[bi] = true;
      t.len += nw * dist[bi]!;
      const a = ps[from[bi]!]!, b = ps[bi]!;
      t.wires.push([a.x, a.y, b.x, b.y]);
      t.ends.push([a.unit!, b.unit!]);
      for (let j = 0; j < ps.length; j++) {
        if (inTree[j]) continue;
        const d = Math.hypot(ps[j]!.x - b.x, ps[j]!.y - b.y);
        if (d < dist[j]!) { dist[j] = d; from[j] = bi; }
      }
    }
    return t;
  }

  /** How many of unit j's part boxes airwire w passes through (score()'s through-part rule). */
  private hits(w: Seg, parts: Rect[]): number {
    let n = 0;
    for (const pb of parts) if (segBox(w, { minX: pb.minX + 0.15, minY: pb.minY + 0.15, maxX: pb.maxX - 0.15, maxY: pb.maxY - 0.15 })) n++;
    return n;
  }

  /** Unit i's own legality cost (turn, edge, holes, kept copper), as in score(). */
  private selfOverlap(i: number, r: number, pads: Pad[], parts: Rect[]): number {
    const u = this.units[i]!;
    if (u.fixed) return 0;
    const o = this.outline;
    const outside = (b: Rect, e: number) => Math.max(0, o.minX + e - b.minX) + Math.max(0, o.minY + e - b.minY)
      + Math.max(0, b.maxX - (o.maxX - e)) + Math.max(0, b.maxY - (o.maxY - e));
    const copperGap = this.rules.smdClearance + 0.04;
    let v = 0;
    if (!u.rots.includes(r)) v += 1;
    for (const b of parts) v += outside(b, this.rules.edge);
    for (const q of pads) {
      v += outside(q.box, Math.min(this.rules.edge, 0.4));
      for (const h of this.holes) v += penetration(q.box, h, 0.3);
      if (!q.net || !this.keptNets.has(q.net)) for (const k of this.kept) if (!q.smd || k.layer !== 'bottom') v += penetration(q.box, k.box, copperGap);
    }
    for (const b of parts) for (const h of this.holes) v += penetration(b, h, this.rules.edge);
    return v;
  }

  /** The overlap cost between units i and j, as in score(). */
  private pairOverlap(i: number, j: number, c: Cache, pads: (k: number) => Pad[], parts: (k: number) => Rect[], box: (k: number) => Rect): number {
    const u = this.units[i]!, w = this.units[j]!;
    if (u.fixed && w.fixed) return 0;
    if (u.smd && w.smd && u.bottom !== w.bottom) return 0;
    let v = 0;
    for (const a of parts(i)) for (const b of parts(j)) v += penetration(a, b, this.prefs.bodyGap);
    if (penetration(box(i), box(j), 1) > 0) {
      const cl = u.smd && w.smd ? this.rules.smdClearance + 0.04 : this.rules.clearance + 0.05;
      for (const p of pads(i)) for (const q of pads(j)) v += penetration(p.box, q.box, cl);
    }
    void c;
    return v;
  }

  /** Unit i's misalignment (score()'s rule) with the given geometry. */
  private misalign(i: number, pads: (k: number) => Pad[], box: (k: number) => Rect): number {
    const n = this.units.length;
    const ctr = (k: number) => { const b = box(k); return { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 }; };
    const ci = ctr(i);
    let best = 1;
    const pi = [ci, ...pads(i)];
    for (let j = 0; j < n && best > 0; j++) {
      if (i === j) continue;
      const cj = ctr(j);
      if (Math.hypot(ci.x - cj.x, ci.y - cj.y) > 8) continue;
      for (const p of pi) for (const q of [cj, ...pads(j)]) best = Math.min(best, Math.abs(p.x - q.x), Math.abs(p.y - q.y));
    }
    return best;
  }

  private connEdge(i: number, b: Rect): number {
    const u = this.units[i]!, o = this.outline;
    if (!u.connector || u.fixed) return 0;
    return Math.max(0, Math.min(b.minX - o.minX, b.minY - o.minY, o.maxX - b.maxX, o.maxY - b.maxY) - this.rules.edge);
  }

  private decouplingOf(pads: (k: number) => Pad[], wires: Seg[]): number {
    let decoupling = 0;
    for (const d of this.decouple) {
      const cp = pads(d.cap), ip = pads(d.ic);
      const sup = cp.find((q) => q.name === d.pad)!, gnd = cp.find((q) => q.name === d.gnd)!;
      let best = Infinity;
      for (const p of ip) {
        if (!d.icPads.includes(p.name)) continue;
        const seg: Seg = [p.x, p.y, sup.x, sup.y];
        let cuts = 0;
        for (const w of wires) if (crosses(seg, w)) cuts++;
        best = Math.min(best, Math.hypot(p.x - sup.x, p.y - sup.y) + 5 * cuts);
      }
      let back = 0;
      if (d.icGnd.length) {
        back = Infinity;
        for (const q of ip) if (d.icGnd.includes(q.name)) back = Math.min(back, Math.hypot(q.x - gnd.x, q.y - gnd.y));
      }
      decoupling += best + Math.hypot(sup.x - gnd.x, sup.y - gnd.y) + back;
    }
    return decoupling;
  }

  private totalOf(b: Omit<Breakdown, 'total'>): Breakdown {
    const total = W.length * b.length + W.crossing * b.crossings + W.throughPart * b.throughPart + W.decoupling * b.decoupling
      + W.misalignment * b.misalignment + W.connectorEdge * b.connectorEdge + W.plane * b.plane + W.groundVia * b.groundVia + W.overlap * b.overlap;
    return { ...b, total };
  }

  /** Everything score() works out for state s, kept for incremental moves. */
  cacheOf(s: State): Cache {
    const n = this.units.length;
    const pads = this.units.map((_, i) => this.pads(s, i));
    const parts = this.units.map((_, i) => this.boxes(s, i));
    const boxes = parts.map(union);
    const trees = new Map<string, NetTree>();
    for (const net of this.netPads().keys()) trees.set(net, this.netTree(net, (i) => pads[i]!));
    const wires: Seg[] = [], ends: [number, number][] = [];
    let length = 0;
    for (const t of trees.values()) { wires.push(...t.wires); ends.push(...t.ends); length += t.len; }
    let crossings = 0;
    for (let i = 0; i < wires.length; i++) for (let j = i + 1; j < wires.length; j++) if (crosses(wires[i]!, wires[j]!)) crossings++;
    let throughPart = 0;
    wires.forEach((w, k) => {
      const [a, b] = ends[k]!;
      for (let j = 0; j < n; j++) if (j !== a && j !== b) throughPart += this.hits(w, parts[j]!);
    });
    const self = new Float64Array(n), pair = new Float64Array(n * n);
    let overlap = 0;
    for (let i = 0; i < n; i++) {
      self[i] = this.selfOverlap(i, s.r[i]!, pads[i]!, parts[i]!);
      overlap += self[i]!;
    }
    const P = (k: number) => pads[k]!, B = (k: number) => parts[k]!, X = (k: number) => boxes[k]!;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const v = this.pairOverlap(i, j, undefined as unknown as Cache, P, B, X);
      pair[i * n + j] = pair[j * n + i] = v;
      overlap += v;
    }
    const misal = new Float64Array(n), edge = new Float64Array(n);
    let misalignment = 0, connectorEdge = 0;
    for (let i = 0; i < n; i++) {
      misal[i] = this.misalign(i, P, X); misalignment += misal[i]!;
      edge[i] = this.connEdge(i, boxes[i]!); connectorEdge += edge[i]!;
    }
    const decoupling = this.decouplingOf(P, wires);
    const plane = this.vccNets.length ? this.planeIslands(pads, wires) : 0;
    const groundVia = this.groundViaRoom(pads, boxes);
    const score = this.totalOf({ length, crossings, throughPart, decoupling, misalignment, connectorEdge, plane, groundVia, overlap });
    return { s: clone(s), pads, parts, boxes, trees, self, pair, misal, edge, score };
  }

  /**
   * The score of state `nxt`, which differs from the cache's state only in units `moved`: the
   * plane and ground-via counts are the cache's (cheap) unless `full`. Returns the change too,
   * for commit().
   */
  moveScore(c: Cache, nxt: State, moved: number[], full: boolean): Move {
    const n = this.units.length;
    const C = new Set(moved);
    const np = new Map<number, Pad[]>(), nb = new Map<number, Rect[]>(), nx = new Map<number, Rect>();
    for (const i of moved) {
      np.set(i, this.pads(nxt, i));
      const b = this.boxes(nxt, i);
      nb.set(i, b);
      nx.set(i, union(b));
    }
    const P = (k: number) => np.get(k) ?? c.pads[k]!, B = (k: number) => nb.get(k) ?? c.parts[k]!, X = (k: number) => nx.get(k) ?? c.boxes[k]!;
    const oB = (k: number) => c.parts[k]!;

    // Airwires of the nets the moved units are on.
    const nets = new Set<string>();
    for (const i of moved) for (const q of this.units[i]!.shapes[0]!.pads) if (q.net && this.netPads().has(q.net)) nets.add(q.net);
    const trees = new Map<string, NetTree>();
    for (const net of nets) trees.set(net, this.netTree(net, P));
    let length = c.score.length;
    for (const net of nets) length += trees.get(net)!.len - c.trees.get(net)!.len;
    const oldW: Seg[] = [], oldE: [number, number][] = [], newW: Seg[] = [], newE: [number, number][] = [];
    const sameW: Seg[] = [], sameE: [number, number][] = [];
    for (const [net, t] of c.trees) {
      if (nets.has(net)) { oldW.push(...t.wires); oldE.push(...t.ends); } else { sameW.push(...t.wires); sameE.push(...t.ends); }
    }
    for (const t of trees.values()) { newW.push(...t.wires); newE.push(...t.ends); }

    // Crossings: pairs that involve a changed airwire.
    const crossCount = (ws: Seg[]) => {
      let k = 0;
      for (let i = 0; i < ws.length; i++) {
        for (let j = i + 1; j < ws.length; j++) if (crosses(ws[i]!, ws[j]!)) k++;
        for (const v of sameW) if (crosses(ws[i]!, v)) k++;
      }
      return k;
    };
    const crossings = c.score.crossings - crossCount(oldW) + crossCount(newW);

    // Through parts: the changed airwires against every unit, the rest against the moved units.
    const rows = (ws: Seg[], es: [number, number][], parts: (k: number) => Rect[]) => {
      let k = 0;
      ws.forEach((w, m) => {
        const [a, b] = es[m]!;
        for (let j = 0; j < n; j++) if (j !== a && j !== b) k += this.hits(w, parts(j));
      });
      return k;
    };
    let throughPart = c.score.throughPart - rows(oldW, oldE, oB) + rows(newW, newE, B);
    sameW.forEach((w, m) => {
      const [a, b] = sameE[m]!;
      for (const j of moved) if (j !== a && j !== b) throughPart += this.hits(w, B(j)) - this.hits(w, oB(j));
    });

    // Overlap: the moved units' own terms and every pair with a moved unit.
    let overlap = c.score.overlap;
    const self = new Map<number, number>();
    for (const i of moved) {
      const v = this.selfOverlap(i, nxt.r[i]!, P(i), B(i));
      self.set(i, v);
      overlap += v - c.self[i]!;
    }
    const pairs: [number, number, number][] = [];
    for (const i of moved) for (let j = 0; j < n; j++) {
      if (j === i || (C.has(j) && j < i)) continue;
      const v = this.pairOverlap(i, j, c, P, B, X);
      pairs.push([i, j, v]);
      overlap += v - c.pair[i * n + j]!;
    }

    // Misalignment: the moved units and their neighbours, old and new.
    const near = new Set<number>(moved);
    for (const i of moved) {
      for (const b of [c.boxes[i]!, X(i)]) {
        const cx = (b.minX + b.maxX) / 2, cy = (b.minY + b.maxY) / 2;
        for (let j = 0; j < n; j++) {
          const o = c.boxes[j]!;
          if (Math.hypot((o.minX + o.maxX) / 2 - cx, (o.minY + o.maxY) / 2 - cy) <= 8) near.add(j);
        }
      }
    }
    let misalignment = c.score.misalignment;
    const misal = new Map<number, number>();
    for (const j of near) {
      const v = this.misalign(j, P, X);
      misal.set(j, v);
      misalignment += v - c.misal[j]!;
    }
    let connectorEdge = c.score.connectorEdge;
    const edge = new Map<number, number>();
    for (const i of moved) {
      const v = this.connEdge(i, X(i));
      edge.set(i, v);
      connectorEdge += v - c.edge[i]!;
    }

    const allW = [...sameW, ...newW];
    const decoupling = this.decouplingOf(P, allW);
    let plane = c.score.plane, groundVia = c.score.groundVia;
    if (full) {
      const pads = this.units.map((_, k) => P(k));
      plane = this.vccNets.length ? this.planeIslands(pads, allW) : 0;
      groundVia = this.groundViaRoom(pads, this.units.map((_, k) => X(k)));
    }
    const score = this.totalOf({ length, crossings, throughPart, decoupling, misalignment, connectorEdge, plane, groundVia, overlap });
    return { moved, nxt, np, nb, nx, trees, self, pairs, misal, edge, score, full, wires: allW };
  }

  /** A cheap move (moveScore without full) with its plane and ground-via counts worked out. */
  completeMove(c: Cache, m: Move): Move {
    if (m.full) return m;
    const pads = this.units.map((_, k) => m.np.get(k) ?? c.pads[k]!);
    const plane = this.vccNets.length ? this.planeIslands(pads, m.wires) : 0;
    const groundVia = this.groundViaRoom(pads, this.units.map((_, k) => m.nx.get(k) ?? c.boxes[k]!));
    const { total: _t, ...rest } = m.score;
    void _t;
    return { ...m, score: this.totalOf({ ...rest, plane, groundVia }), full: true };
  }

  /** Make a move (from moveScore with full) the cache's state. */
  commit(c: Cache, m: Move): void {
    const n = this.units.length;
    c.s = clone(m.nxt);
    for (const i of m.moved) { c.pads[i] = m.np.get(i)!; c.parts[i] = m.nb.get(i)!; c.boxes[i] = m.nx.get(i)!; }
    for (const [net, t] of m.trees) c.trees.set(net, t);
    for (const [i, v] of m.self) c.self[i] = v;
    for (const [i, j, v] of m.pairs) c.pair[i * n + j] = c.pair[j * n + i] = v;
    for (const [i, v] of m.misal) c.misal[i] = v;
    for (const [i, v] of m.edge) c.edge[i] = v;
    c.score = m.score;
  }

  /** VCC SMD pads the top pour can't reach from the first fixed VCC pad, airwires as walls (a 0.25 mm grid flood). */
  private planeIslands(allPads: Pad[][], wires: Seg[]): number {
    // The same flood as ever, without allocation: the fixed walls (holes, kept copper) are
    // worked out once, and the buffers are reused.
    const G = 0.25, o = this.outline;
    const Wd = Math.ceil((o.maxX - o.minX) / G), H = Math.ceil((o.maxY - o.minY) / G);
    const iso = 0.254;
    let pb = this.planeBuf;
    if (!pb || pb.Wd !== Wd || pb.H !== H) {
      const base = new Uint8Array(Wd * H);
      this.planeBuf = pb = { Wd, H, base, wall: new Uint8Array(Wd * H), seen: new Uint8Array(Wd * H), stack: new Int32Array(Wd * H) };
      for (const h of this.holes) this.fillCells(base, Wd, H, h.minX - iso, h.minY - iso, h.maxX + iso, h.maxY + iso);
      for (const k of this.kept) if (k.layer !== 'bottom') this.fillCells(base, Wd, H, k.box.minX - iso, k.box.minY - iso, k.box.maxX + iso, k.box.maxY + iso);
    }
    const { wall, seen, stack } = pb;
    wall.set(pb.base);
    const vcc = this.vccSet ??= new Set(this.vccNets);
    for (const ps of allPads) for (const q of ps) if (!q.net || !vcc.has(q.net)) this.fillCells(wall, Wd, H, q.box.minX - iso, q.box.minY - iso, q.box.maxX + iso, q.box.maxY + iso);
    const half = (0.254 * 3) / 2;
    for (const [x1, y1, x2, y2] of wires) {
      const k = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1) / (G / 2)));
      for (let j = 0; j <= k; j++) {
        const x = x1 + ((x2 - x1) * j) / k, y = y1 + ((y2 - y1) * j) / k;
        this.fillCells(wall, Wd, H, x - half, y - half, x + half, y + half);
      }
    }
    seen.fill(0);
    let sp = 0;
    const cx = (x: number) => Math.floor((x - o.minX) / G), cy = (y: number) => Math.floor((y - o.minY) / G);
    let first: Pad | undefined, firstAny: Pad | undefined;
    allPads.forEach((ps, i) => { for (const q of ps) {
      if (!q.net || !vcc.has(q.net)) continue;
      firstAny ??= q;
      if (!first && this.units[i]!.fixed) first = q;
    } });
    first ??= firstAny;
    if (!first) return 0;
    {
      const x0 = Math.max(0, cx(first.box.minX - G)), y0 = Math.max(0, cy(first.box.minY - G));
      const x1 = Math.min(Wd - 1, cx(first.box.maxX + G)), y1 = Math.min(H - 1, cy(first.box.maxY + G));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const k = y * Wd + x; if (!wall[k] && !seen[k]) { seen[k] = 1; stack[sp++] = k; } }
    }
    while (sp) {
      const k = stack[--sp]!, x = k % Wd, y = (k - x) / Wd;
      if (x + 1 < Wd) { const m = k + 1; if (!wall[m] && !seen[m]) { seen[m] = 1; stack[sp++] = m; } }
      if (x > 0) { const m = k - 1; if (!wall[m] && !seen[m]) { seen[m] = 1; stack[sp++] = m; } }
      if (y + 1 < H) { const m = k + Wd; if (!wall[m] && !seen[m]) { seen[m] = 1; stack[sp++] = m; } }
      if (y > 0) { const m = k - Wd; if (!wall[m] && !seen[m]) { seen[m] = 1; stack[sp++] = m; } }
    }
    let lost = 0;
    for (const ps of allPads) for (const q of ps) {
      if (!q.net || !vcc.has(q.net) || q === first || !q.smd) continue;
      const x0 = Math.max(0, cx(q.box.minX - G)), y0 = Math.max(0, cy(q.box.minY - G));
      const x1 = Math.min(Wd - 1, cx(q.box.maxX + G)), y1 = Math.min(H - 1, cy(q.box.maxY + G));
      let reached = false;
      for (let y = y0; y <= y1 && !reached; y++) for (let x = x0; x <= x1; x++) if (seen[y * Wd + x]) { reached = true; break; }
      if (!reached) lost++;
    }
    return lost;
  }
  private planeBuf?: { Wd: number; H: number; base: Uint8Array; wall: Uint8Array; seen: Uint8Array; stack: Int32Array };
  private vccSet?: Set<string>;
  private fillCells(a: Uint8Array, Wd: number, H: number, minX: number, minY: number, maxX: number, maxY: number): void {
    const G = 0.25, o = this.outline;
    const x0 = Math.max(0, Math.floor((minX - o.minX) / G)), y0 = Math.max(0, Math.floor((minY - o.minY) / G));
    const x1 = Math.min(Wd - 1, Math.floor((maxX - o.minX) / G)), y1 = Math.min(H - 1, Math.floor((maxY - o.minY) / G));
    for (let y = y0; y <= y1; y++) { const r = y * Wd; for (let x = x0; x <= x1; x++) a[r + x] = 1; }
  }

  /** Ground SMD pads with no room for a tidy via: a straight stub off the pad (outward or sideways; inward too if allowed). */
  private groundViaRoom(allPads: Pad[][], boxes: Rect[]): number {
    const viaR = 0.35, gap = 0.3, stub = 0.3, o = this.outline;
    let lacking = 0;
    allPads.forEach((ps, i) => {
      for (const q of ps) {
        if (!q.smd || !q.net || !isGroundNet(q.net)) continue;
        const hw = (q.box.maxX - q.box.minX) / 2, hh = (q.box.maxY - q.box.minY) / 2;
        const b = boxes[i]!, cx = (b.minX + b.maxX) / 2, cy = (b.minY + b.maxY) / 2;
        const free = [[1, 0], [-1, 0], [0, 1], [0, -1]]
          .filter(([dx, dy]) => this.prefs.groundViasUnder !== 'no' || dx! * (q.x - cx) + dy! * (q.y - cy) >= -1e-6)
          .some(([dx, dy]) => {
            const reach = (dx ? hw : hh) + stub + viaR;
            const x = q.x + dx! * reach, y = q.y + dy! * reach;
            const v = { minX: x - viaR, minY: y - viaR, maxX: x + viaR, maxY: y + viaR };
            if (v.minX < o.minX + 0.4 || v.minY < o.minY + 0.4 || v.maxX > o.maxX - 0.4 || v.maxY > o.maxY - 0.4) return false;
            if (this.holes.some((h) => penetration(v, h, 0.3) > 0)) return false;
            if (this.kept.some((k) => penetration(v, k.box, 0.15) > 0)) return false;
            for (let j = 0; j < allPads.length; j++) {
              for (const p of allPads[j]!) if (penetration(v, p.box, gap - 1e-6) > 0) return false;
              if (j !== i && penetration(v, boxes[j]!, 0) > 0) return false;
            }
            return true;
          });
        if (!free) lacking++;
      }
    });
    return lacking;
  }

  anneal(start: State, moves: number, rng: () => number, polish: boolean, tick?: (fraction: number) => void): { state: State; score: Breakdown } {
    const g = this.grid;
    const movable = this.units.map((u, i) => (u.fixed ? -1 : i)).filter((i) => i >= 0);
    const s0 = clone(start);
    this.units.forEach((u, i) => { if (!u.fixed && !u.rots.includes(s0.r[i]!)) s0.r[i] = u.rots[0]!; });
    // Moves are scored incrementally: only what involves the moved units is worked out again.
    const cache = this.cacheOf(s0);
    let curS = cache.score;
    let best = clone(cache.s), bestS = curS;
    if (!movable.length) return { state: best, score: bestS };
    const T0 = polish ? 2 : REFINE.t0, T1 = 0.05;
    const every = Math.max(1, Math.floor(moves / 50));
    for (let it = 0; it < moves; it++) {
      const t = it / moves;
      if (tick && it % every === 0) tick(t);
      const T = T0 * Math.pow(T1 / T0, t);
      const reach = Math.max(g, (polish ? 2.5 : REFINE.reach) * (1 - t));
      const nxt = clone(cache.s);
      const i = movable[Math.floor(rng() * movable.length)]!;
      const moved = [i];
      const m = rng();
      if (m < 0.55) {
        nxt.x[i] = snap(nxt.x[i]! + (rng() * 2 - 1) * reach, g);
        nxt.y[i] = snap(nxt.y[i]! + (rng() * 2 - 1) * reach, g);
      } else if (m < 0.8) {
        const rots = this.units[i]!.rots.filter((r) => r !== nxt.r[i]);
        if (!rots.length) continue;
        nxt.r[i] = rots[Math.floor(rng() * rots.length)]!;
      } else if (m < 0.9) {
        nxt.x[i] = snap(nxt.x[i]! + (rng() < 0.5 ? -g : g), g);
        nxt.y[i] = snap(nxt.y[i]! + (rng() < 0.5 ? -g : g), g);
      } else {
        const j = movable[Math.floor(rng() * movable.length)]!;
        if (j === i) continue;
        [nxt.x[i], nxt.x[j]] = [nxt.x[j]!, nxt.x[i]!];
        [nxt.y[i], nxt.y[j]] = [nxt.y[j]!, nxt.y[i]!];
        moved.push(j);
      }
      // Cheap score first; the plane and ground-via checks only for a move that is taken anyway.
      const u = rng();
      const take = (d: number) => d <= 0 || u < Math.exp(-d / T);
      const cheap = this.moveScore(cache, nxt, moved, false);
      if (!take(cheap.score.total - curS.total)) continue;
      const mv = this.completeMove(cache, cheap);
      const s = mv.score;
      if (!take(s.total - curS.total)) continue;
      this.commit(cache, mv);
      curS = s;
      const legal = s.overlap < 1e-6, bestLegal = bestS.overlap < 1e-6;
      if ((legal && (!bestLegal || s.total < bestS.total)) || (!bestLegal && s.total < bestS.total)) {
        best = clone(cache.s);
        bestS = s;
      }
    }
    return { state: best, score: bestS };
  }
  /**
   * Clear what is still illegal (overlaps, parts off the board) with greedy moves: for each unit
   * in trouble, the nearby spot and turn that cost least, until nothing is illegal or nothing
   * helps. Used when annealing ends short of a legal placement (a light effort, a crowded board).
   */
  repair(start: State, score: Breakdown): { state: State; score: Breakdown } {
    let cur = clone(start), curS = score;
    const g = this.grid;
    const steps = [1, 2, 4, 8, 16].map((k) => k * g);
    for (let pass = 0; pass < 40 && curS.overlap > 1e-6; pass++) {
      let improved = false;
      const trouble = this.inTrouble(cur);
      for (let i = 0; i < this.units.length && curS.overlap > 1e-6; i++) {
        const u = this.units[i]!;
        if (u.fixed || !trouble.has(i)) continue;
        let best: { s: State; b: Breakdown } | undefined;
        for (const r of u.rots) {
          for (const d of steps) {
            for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
              if (!dx && !dy && r === cur.r[i]) continue;
              const nxt = clone(cur);
              nxt.x[i] = snap(cur.x[i]! + dx * d, g);
              nxt.y[i] = snap(cur.y[i]! + dy * d, g);
              nxt.r[i] = r;
              const b = this.score(nxt, true, curS);
              if (b.overlap < curS.overlap - 1e-6 && (!best || b.overlap < best.b.overlap - 1e-6 || (Math.abs(b.overlap - best.b.overlap) <= 1e-6 && b.total < best.b.total))) best = { s: nxt, b };
            }
          }
        }
        if (best) {
          cur = best.s;
          curS = this.score(cur);
          improved = true;
        }
      }
      if (!improved) break;
    }
    return { state: cur, score: curS };
  }

  /** Units whose outline is too near another's, off the board or on a hole. */
  private inTrouble(s: State): Set<number> {
    const out = new Set<number>();
    const boxes = this.units.map((_, i) => this.boxes(s, i));
    const o = this.outline, e = this.rules.edge;
    boxes.forEach((bs, i) => {
      for (const b of bs) {
        if (b.minX < o.minX + e || b.minY < o.minY + e || b.maxX > o.maxX - e || b.maxY > o.maxY - e) out.add(i);
        if (this.holes.some((h) => penetration(b, h, e) > 0)) out.add(i);
      }
      if (!this.units[i]!.rots.includes(s.r[i]!)) out.add(i);
      for (let j = i + 1; j < boxes.length; j++) {
        if (bs.some((a) => boxes[j]!.some((b) => penetration(a, b, this.prefs.bodyGap) > 0))) { out.add(i); out.add(j); }
      }
    });
    return out;
  }

  /** Flow stage of each unit (-1: none) and the number of stages, from hints. */
  flowStage: number[] = [];
  flowStages = 0;

  /** Take placement hints: short nets weigh more; flow stages for construct(). */
  useHints(h: O.PlacementHints): void {
    for (const tok of h.short ?? []) {
      let net: string | undefined = this.project.nets.find((n) => n.name === tok)?.name;
      const pin = /^([^.]+)\.(.+)$/.exec(tok);
      if (!net && pin) {
        net = this.project.nets.find((n) => (n.segments ?? []).some((sg) => (sg.pins ?? []).some((q) => q.part === pin[1] && q.pin === pin[2])))?.name;
      }
      if (net && !this.supply.has(net)) this.netWeight.set(net, Math.max(this.netWeight.get(net) ?? 1, SHORT_WEIGHT));
    }
    const flow = h.flow ?? [];
    this.flowStages = flow.length;
    const attr = new Map(this.project.parts.map((p) => [p.name, p.attributes?.BLOCK ?? ''] as const));
    this.flowStage = this.units.map((u) => {
      const b = attr.get(u.parts[0]!) ?? '';
      let best = -1, len = -1;
      flow.forEach((stage, k) => { for (const name of stage) if ((b === name || b.startsWith(name + '/')) && name.length > len) { best = k; len = name.length; } });
      return best;
    });
  }

  /**
   * A starting placement built from the connections, for annealing to refine: units go one at
   * a time, the most connected first (ICs before their satellites), each to the legal spot and
   * turn nearest what it connects to among the units already down (its decoupling cap right at
   * its supply pin). `rng` shuffles ties and picks among the near-best spots, so seeds differ.
   */
  construct(base: State, rng: () => number): State {
    const s = clone(base), n = this.units.length, o = this.outline, g = this.grid;
    const placed = this.units.map((u) => u.fixed);
    // Signal connections between units: nets shared.
    const netsOf = this.units.map((u) => new Set(u.shapes[0]!.pads.filter((q) => q.net && this.netPads().has(q.net)).map((q) => q.net!)));
    const degree = this.units.map((_, i) => {
      let d = 0;
      for (const net of netsOf[i]!) d += this.netPads().get(net)!.filter(([j]) => j !== i).length;
      return d;
    });
    const capOf = new Map(this.decouple.map((d) => [d.cap, d] as const));
    const size = this.units.map((u) => u.shapes[0]!.pads.length);
    // Order: big, well-connected units first; a decoupling cap right after its IC.
    const order = this.units.map((_, i) => i).filter((i) => !placed[i] && !capOf.has(i))
      .map((i) => ({ i, k: size[i]! * 2 + degree[i]! + rng() * 0.5 })).sort((a, b) => b.k - a.k).map((x) => x.i);
    const seq: number[] = [];
    for (const i of order) {
      seq.push(i);
      for (const d of this.decouple) if (d.ic === i && !placed[d.cap]) seq.push(d.cap);
    }
    for (const d of this.decouple) if (!seq.includes(d.cap) && !placed[d.cap]) seq.push(d.cap);
    const padsOf = (i: number) => this.pads(s, i);
    const partsOf = (i: number) => this.boxes(s, i);
    const boxOf = (i: number) => union(this.boxes(s, i));
    const step = Math.max(g, 0.635);
    // The signal path runs along the board's long side, one way or the other.
    const horiz = o.maxX - o.minX >= o.maxY - o.minY, flip = rng() < 0.5;
    for (const i of seq) {
      const u = this.units[i]!;
      const cands: { x: number; y: number; r: number; c: number }[] = [];
      const dec = capOf.get(i);
      for (const r of u.rots) {
        const sh = u.shapes[r]!;
        // Reference positions that keep the unit on the board.
        const bx = sh.box;
        const x0 = o.minX - bx.minX + this.rules.edge, x1 = o.maxX - bx.maxX - this.rules.edge;
        const y0 = o.minY - bx.minY + this.rules.edge, y1 = o.maxY - bx.maxY - this.rules.edge;
        for (let y = y0; y <= y1 + 1e-9; y += step) for (let x = x0; x <= x1 + 1e-9; x += step) {
          s.x[i] = snap(x, g); s.y[i] = snap(y, g); s.r[i] = r;
          const pi = padsOf(i), bi = partsOf(i), xi = union(bi);
          // Legal against what is down already (and the board's own rules).
          let bad = this.selfOverlap(i, r, pi, bi);
          if (bad > 1e-9) continue;
          for (let j = 0; j < n && bad <= 1e-9; j++) if (j !== i && placed[j]) bad += this.pairOverlap(i, j, undefined as unknown as Cache, (k) => (k === i ? pi : padsOf(k)), (k) => (k === i ? bi : partsOf(k)), (k) => (k === i ? xi : boxOf(k)));
          if (bad > 1e-9) continue;
          // Cost: each net's pad to the nearest placed pad on it.
          let c = 0, linked = false;
          for (const q of pi) {
            if (!q.net || !netsOf[i]!.has(q.net)) continue;
            let best = Infinity;
            for (const [j, k] of this.netPads().get(q.net)!) {
              if (j === i || !placed[j]) continue;
              const p = padsOf(j)[k]!;
              best = Math.min(best, Math.hypot(p.x - q.x, p.y - q.y));
            }
            if (best < Infinity) { c += (this.netWeight.get(q.net) ?? 1) * best; linked = true; }
          }
          if (dec && placed[dec.ic]) {
            const sup = pi.find((q) => q.name === dec.pad)!;
            const ip = padsOf(dec.ic).filter((q) => dec.icPads.includes(q.name));
            c += 3 * Math.min(...ip.map((q) => Math.hypot(q.x - sup.x, q.y - sup.y)));
            linked = true;
          }
          if (u.connector) c += 6 * this.connEdge(i, xi);
          // Its flow stage's place along the board.
          if (this.flowStages && this.flowStage[i]! >= 0) {
            const k = flip ? this.flowStages - 1 - this.flowStage[i]! : this.flowStage[i]!;
            const along = horiz ? (xi.minX + xi.maxX) / 2 : (xi.minY + xi.maxY) / 2;
            const lo = horiz ? o.minX : o.minY, len = horiz ? o.maxX - o.minX : o.maxY - o.minY;
            c += FLOW_PULL * Math.abs(along - (lo + ((k + 0.5) / this.flowStages) * len));
          }
          // Nothing to connect to yet: near the middle, so it has room for what follows.
          if (!linked) c += 0.2 * Math.hypot((xi.minX + xi.maxX) / 2 - (o.minX + o.maxX) / 2, (xi.minY + xi.maxY) / 2 - (o.minY + o.maxY) / 2);
          cands.push({ x: s.x[i]!, y: s.y[i]!, r, c });
        }
      }
      if (!cands.length) {
        // No legal spot: anywhere on the board, for the annealer and repair to sort out.
        s.x[i] = snap(o.minX + 3 + rng() * Math.max(0, o.maxX - o.minX - 6), g);
        s.y[i] = snap(o.minY + 3 + rng() * Math.max(0, o.maxY - o.minY - 6), g);
        s.r[i] = u.rots[0]!;
      } else {
        cands.sort((a, b) => a.c - b.c);
        // One of the near-best (within 15% or 1 mm), at random: different seeds, different layouts.
        const lim = cands[0]!.c * 1.15 + 1;
        const near = cands.filter((q) => q.c <= lim).slice(0, 12);
        const pick = near[Math.floor(rng() * near.length)]!;
        s.x[i] = pick.x; s.y[i] = pick.y; s.r[i] = pick.r;
      }
      placed[i] = true;
    }
    return s;
  }

  /** The state a plan describes (units it doesn't move stay as they are). */
  stateOf(plan: PlacementPlan): State {
    const s = clone(this.start);
    for (const u of plan.units) {
      const i = this.units.findIndex((x) => x.parts[0] === u.parts[0]);
      if (i < 0) continue;
      s.x[i] = u.at[0];
      s.y[i] = u.at[1];
      s.r[i] = u.quarters;
    }
    return s;
  }

  /** The unit with a pad at `p` (within 0.05 mm of its centre). */
  unitAt(s: State, p: O.Pt): number {
    for (let i = 0; i < this.units.length; i++) {
      if (this.pads(s, i).some((q) => Math.hypot(q.x - p[0], q.y - p[1]) < 0.05)) return i;
    }
    return -1;
  }

  /** How many of a unit's pads are on signal nets (not supplies). */
  signalPads(i: number): number {
    return this.units[i]!.shapes[0]!.pads.filter((q) => q.net && !this.supply.has(q.net)).length;
  }

  /**
   * Where unit `i` could go near `p` (within `radius` mm, on a 1.27 mm grid, every turn it may
   * take): the cheapest spots (overlaps count, as everywhere), at most `keep` of them, at least
   * 2.5 mm apart.
   */
  spotsNear(s: State, i: number, p: O.Pt, radius: number, keep: number): { state: State; score: Breakdown }[] {
    const out: { state: State; score: Breakdown }[] = [];
    const G = 1.27, n = Math.ceil(radius / G);
    for (const r of this.units[i]!.rots) {
      for (let dy = -n; dy <= n; dy++) {
        for (let dx = -n; dx <= n; dx++) {
          if (Math.hypot(dx, dy) * G > radius) continue;
          const t = clone(s);
          t.x[i] = snap(p[0] + dx * G, this.grid);
          t.y[i] = snap(p[1] + dy * G, this.grid);
          t.r[i] = r;
          out.push({ state: t, score: this.score(t, true, undefined) });
        }
      }
    }
    out.sort((a, b) => a.score.total - b.score.total);
    const picked: typeof out = [];
    for (const o of out) {
      if (picked.length >= keep) break;
      if (picked.some((q) => Math.hypot(q.state.x[i]! - o.state.x[i]!, q.state.y[i]! - o.state.y[i]!) < 2.5)) continue;
      picked.push(o);
    }
    return picked.map((o) => ({ state: o.state, score: this.score(o.state) }));
  }

  /**
   * Settle the board around unit `i` where it is: a short polishing anneal of everything else
   * (`i` held still), then a repair if anything is still illegal.
   */
  settleAround(s: State, i: number, moves: number, rng: () => number): { state: State; score: Breakdown } {
    const u = this.units[i]!, was = u.fixed;
    u.fixed = true;
    try {
      let r = this.anneal(s, moves, rng, true);
      if (r.score.overlap > 1e-6) r = this.repair(r.state, r.score);
      return r;
    } finally {
      u.fixed = was;
    }
  }

  plan(s: State, cost: number): PlacementPlan {
    return {
      units: this.units.flatMap((u, i) => (u.fixed ? [] : [{
        parts: u.parts, ...(u.group ? { group: u.group } : {}), at: [round(s.x[i]!), round(s.y[i]!)] as O.Pt,
        quarters: u.group ? s.r[i]! : s.r[i]!,
      }])),
      ...(this.madeOutline ? { outline: this.madeOutline } : {}),
      cost,
    };
  }
}

// ---------------------------------------------------------------------------
// Searching, ranking and applying

/**
 * Work out a placement for the board's unlocked parts (no changes to `project`). Pure work: it
 * can run in a worker, and the plan be applied after with applyPlacement.
 */
/** One annealing run's result: where every unit is, and its cost. */
export interface AnnealResult { state: State; score: Breakdown }

/** The model and effort for a project and options; undefined when there is nothing to place. */
function setUp(project: O.Project, rules: PlacementRules, opts: AutoplaceOptions) {
  if (!project.board) return undefined;
  const prefs = opts.prefs ?? DEFAULT_PLACE_PREFS;
  const model = new Model(project, rules, prefs, opts.grid ?? 0.3175);
  const hints = opts.hints ?? project.board.placement;
  if (hints) model.useHints(hints);
  const movable = model.units.filter((u) => !u.fixed);
  if (!movable.length) return undefined;
  const runs = Math.max(1, opts.runs ?? PLACE_EFFORT.runs);
  const moves = Math.max(200, (opts.movesPerPart ?? PLACE_EFFORT.movesPerPart) * movable.length);
  return { model, prefs, runs, moves };
}

/** How many annealing runs placing will make (0: nothing to place). */
export function placementRuns(project: O.Project, rules: PlacementRules = DEFAULT_PLACEMENT_RULES, opts: AutoplaceOptions = {}): number {
  return setUp(project, rules, opts)?.runs ?? 0;
}

/**
 * Annealing run `k` (from 0): from a start built from the connections (from the placement
 * as it is when polishing), each with its own seed, so runs can go in any order or
 * at once (in workers) and give the same results. `tick` hears the fraction done.
 */
export function annealRun(project: O.Project, rules: PlacementRules, opts: AutoplaceOptions, k: number, tick?: (fraction: number) => void): AnnealResult | undefined {
  const u = setUp(project, rules, opts);
  if (!u) return undefined;
  const rng = seeded((opts.seed ?? 1) * 1000003 + k * 7919);
  // Place starts every run from a layout built from the connections (construct()), different
  // for each seed, so placing again gives a new layout; Polish works on the placement as it is.
  const s0 = opts.polish ? u.model.start : u.model.construct(u.model.start, rng);
  let r = u.model.anneal(s0, u.moves, rng, !!opts.polish, tick);
  if (r.score.overlap > 1e-6) r = u.model.repair(r.state, r.score);
  tick?.(1);
  return r;
}

/** The plans worth routing: the legal results, best first (or the best one when none is legal). */
export function candidatePlans(project: O.Project, rules: PlacementRules, opts: AutoplaceOptions, results: AnnealResult[]): PlacementPlan[] {
  const u = setUp(project, rules, opts);
  if (!u || !results.length) return [];
  const legal = results.filter((r) => r.score.overlap < 1e-6).sort((a, b) => a.score.total - b.score.total);
  const pool = legal.length ? legal : [...results].sort((a, b) => a.score.total - b.score.total).slice(0, 1);
  return pool.map((r) => u.model.plan(r.state, r.score.total));
}

/** Whether to route the candidates to choose (more than one run, unless the options say). */
export function rankPlans(opts: AutoplaceOptions, runs: number, candidates: number): boolean {
  return (opts.rank ?? (PLACE_EFFORT.rank && runs > 1)) && candidates > 1;
}

/** Route a copy of the project placed by `plan` and measure the routed board. */
export function measurePlan(project: O.Project, rules: PlacementRules, opts: AutoplaceOptions, plan: PlacementPlan): RoutedMeasures {
  const u = setUp(project, rules, opts);
  return routeMeasure(project, rules, plan, opts.prefs ?? DEFAULT_PLACE_PREFS, u?.model.keptNets ?? keptNetsOf(project));
}

/** The plan whose routed board is best: unrouted, DRC problems and vias on pads first, then length, vias and detours. */
export function pickPlan(plans: PlacementPlan[], measures: RoutedMeasures[]): PlacementPlan | undefined {
  let best: PlacementPlan | undefined;
  let bestQ = Infinity;
  plans.forEach((p, k) => {
    const m = measures[k]!;
    const q = routedQuality(m);
    if (q < bestQ) { bestQ = q; best = { ...p, routed: m }; }
  });
  return best;
}

/** How good a routed board is (lower is better): unrouted, DRC problems and vias on pads first. */
const routedQuality = (m: RoutedMeasures) => 1000 * (m.unrouted + m.drc + m.viaInPad) + m.length + 2 * m.vias + 3 * m.detour;

/**
 * Improve a routed plan that left connections unrouted: for each one (three at most), move the
 * part at its end with fewer signal connections (a connector with one, say) to the cheapest
 * spots near the other end, settle the rest around it (a short polish with it held, then a
 * repair), route each, and keep the best routed board if it is better.
 * Good placement makes routing easy, and a part with few connections has room to move.
 * `tick` hears the fraction done.
 */
export function refinePlacement(project: O.Project, rules: PlacementRules, opts: AutoplaceOptions, plan: PlacementPlan, tick?: (fraction: number) => void): PlacementPlan {
  const u = setUp(project, rules, opts);
  if (!u || !plan.routed?.left?.length) return plan;
  let best = plan;
  const tries = 6;
  const wires = plan.routed.left.slice(0, 3);
  wires.forEach((w, k) => {
    const s = u.model.stateOf(best);
    const a = u.model.unitAt(s, w.from), b = u.model.unitAt(s, w.to);
    const movable = [a, b].filter((i) => i >= 0 && !u.model.units[i]!.fixed);
    if (!movable.length) return;
    // The part with fewer signal pads moves, to near the other end.
    const i = movable.sort((x, y) => u.model.signalPads(x) - u.model.signalPads(y))[0]!;
    const toward = i === a ? w.to : w.from;
    const spots = u.model.spotsNear(s, i, toward, 12, tries);
    spots.forEach((spot, j) => {
      tick?.((k + (j + 1) / Math.max(1, spots.length)) / wires.length);
      const rng = seeded((opts.seed ?? 1) * 1000003 + 104729 * (k * tries + j + 1));
      const r = u.model.settleAround(spot.state, i, Math.max(200, Math.round(u.moves / 4)), rng);
      if (r.score.overlap > 1e-6) return;
      const p = u.model.plan(r.state, r.score.total);
      const m = routeMeasure(project, rules, p, u.prefs, u.model.keptNets);
      if (routedQuality(m) < routedQuality(best.routed!)) best = { ...p, routed: m };
    });
  });
  tick?.(1);
  return best;
}

/**
 * Work out a placement for the board's unlocked parts (no changes to `project`): the annealing
 * runs one after another, then the candidates routed to choose. The app does the same stages
 * across workers (app/place-jobs.ts).
 */
export function computePlacement(project: O.Project, rules: PlacementRules = DEFAULT_PLACEMENT_RULES, opts: AutoplaceOptions = {}): PlacementPlan | undefined {
  const runs = placementRuns(project, rules, opts);
  if (!runs) return undefined;
  const results: AnnealResult[] = [];
  for (let k = 0; k < runs; k++) {
    opts.progress?.(k, runs, `Placing: run ${k + 1} of ${runs}`);
    results.push(annealRun(project, rules, opts, k)!);
  }
  const plans = candidatePlans(project, rules, opts, results);
  if (!rankPlans(opts, runs, plans.length)) return plans[0];
  const measures = plans.map((p, k) => {
    opts.progress?.(runs + k, runs + plans.length, `Placing: routing result ${k + 1} of ${plans.length}`);
    return measurePlan(project, rules, opts, p);
  });
  const best = pickPlan(plans, measures);
  return best?.routed?.left?.length ? refinePlacement(project, rules, opts, best) : best;
}

/** Apply a plan: move the units (labels and group copper with them), take up stale copper, make the outline. */
export function applyPlacement(arr: Arrange, plan: PlacementPlan, keep?: Set<string>): number {
  const project = arr.project, board = project.board!;
  const moved = new Set(plan.units.flatMap((u) => u.parts));
  // Copper of nets that touch a part that moves is taken up (except layout groups' own copper
  // and nets kept as drawn).
  const keepNets = keep ?? keptNetsOf(project);
  for (const n of project.nets) {
    if (keepNets.has(n.name)) continue;
    const touches = board.footprints.some((f) => moved.has(f.part) && padNetsOf(project, f.part, arr.index).has(n.name));
    if (!touches) continue;
    for (const t of [...(n.traces ?? [])]) if (!t.group) arr.tx.run(remove(n.traces!, t));
    for (const v of [...(n.vias ?? [])]) if (!v.group) arr.tx.run(remove(n.vias!, v));
  }
  if (plan.outline) {
    const { width: w, height: h } = plan.outline;
    const corners: O.Pt[] = [[0, 0], [w, 0], [w, h], [0, h]];
    for (const g of board.drawing.filter((x) => 'line' in x && x.layer === 'outline')) arr.tx.run(remove(board.drawing, g));
    corners.forEach((c, i) => arr.tx.run(insert(board.drawing, { line: [c, corners[(i + 1) % 4]!], width: 0, layer: 'outline' } as O.Graphic, i)));
  }
  for (const u of [...plan.units].sort((a, b) => a.parts[0]!.localeCompare(b.parts[0]!))) {
    if (!u.group) {
      arr.moveTo(u.parts[0]!, u.at, ROTS[u.quarters]!);
      continue;
    }
    // A group: turned about its reference footprint, then moved; its copper with it.
    const g = layoutGroups(project).get(u.group);
    if (!g) continue;
    const ref = g.footprints[0]!;
    const targets: Target[] = [
      ...g.footprints.map((f): Target => ({ kind: 'footprint', footprint: f })),
      ...g.copper.map((c): Target => (c.kind === 'trace' ? { kind: 'trace', net: c.net, trace: c.trace } : { kind: 'via', net: c.net, via: c.via })),
    ];
    const from = { x: ref.at[0], y: ref.at[1] };
    if (u.quarters) transformTargets(project, targets, rotationAbout(from, u.quarters), arr.tx, arr.index);
    transformTargets(project, targets, translation(u.at[0] - from.x, u.at[1] - from.y), arr.tx, arr.index);
  }
  return moved.size;
}

/** Place the board's unlocked parts (computePlacement, then applyPlacement). */
export function autoplace(arr: Arrange, opts: AutoplaceOptions = {}): AutoplaceResult {
  const plan = computePlacement(arr.project, arr.rules, opts);
  const area0 = arr.project.board ? boardArea(arr.project.board) : undefined;
  if (!plan) return { parts: 0, width: area0 ? r3(area0.outline.maxX - area0.outline.minX) : 0, height: area0 ? r3(area0.outline.maxY - area0.outline.minY) : 0 };
  const parts = applyPlacement(arr, plan);
  const a = boardArea(arr.project.board!)!;
  return { parts, width: r3(a.outline.maxX - a.outline.minX), height: r3(a.outline.maxY - a.outline.minY), cost: plan.cost, ...(plan.routed ? { routed: plan.routed } : {}) };
}

/** Nets whose pads are all on locked parts, with traces: kept as drawn when placing. */
export function keptNetsOf(project: O.Project): Set<string> {
  const index = new ProjectIndex(project);
  const supply = supplyNets(project, index);
  const locked = new Map<string, boolean>();
  for (const f of project.board?.footprints ?? []) {
    for (const n of padNetsOf(project, f.part, index)) locked.set(n, (locked.get(n) ?? true) && !!f.locked);
  }
  return new Set(project.nets.filter((n) => locked.get(n.name) && !supply.has(n.name) && (n.traces?.length ?? 0) > 0).map((n) => n.name));
}

function padNetsOf(project: O.Project, part: string, index: ProjectIndex): Set<string> {
  const i = footprintInfo(project, part, {}, index);
  return new Set((i?.pads ?? []).map((q) => q.net).filter((x): x is string => !!x));
}

/** Route a copy of the project placed by `plan` and measure it. */
function routeMeasure(project: O.Project, rules: PlacementRules, plan: PlacementPlan, prefs: PlacePrefs, kept: Set<string>): RoutedMeasures {
  const copy = readProject(writeProject(project));
  const tx = new Transaction('rank');
  const arr = new Arrange(copy, tx, { rules });
  applyPlacement(arr, plan, kept);
  const r = autoroute(copy, tx, { groundViasUnder: prefs.groundViasUnder });
  const d = drc(copy);
  let length = 0, vias = 0;
  for (const n of copy.nets) {
    for (const t of n.traces ?? []) length += Math.hypot(t.line[1][0] - t.line[0][0], t.line[1][1] - t.line[0][1]);
    vias += (n.vias ?? []).length;
  }
  const m = routedChecks(copy, kept);
  return {
    length: r3(length), vias,
    unrouted: d.violations.filter((v) => v.kind === 'unrouted').length,
    drc: d.violations.filter((v) => v.kind !== 'unrouted').length,
    viaInPad: m.viaInPad, detour: r3(m.detour),
    ...(r.left.length ? { left: r.left.map((a) => ({ net: a.net, from: a.from, to: a.to })) } : {}),
  };
}

/**
 * On a routed board: vias touching an SMD pad (via-in-pad: solder wicks down it in reflow), and
 * detours: routed length beyond each signal net's pad-to-pad tree, 2 mm free per net.
 */
export function routedChecks(project: O.Project, kept: Set<string> = new Set()): { viaInPad: number; detour: number } {
  const infos = footprintInfos(project);
  const supply = supplyNets(project);
  let viaInPad = 0, detour = 0;
  for (const n of project.nets) {
    for (const v of n.vias ?? []) {
      const r = (v.diameter ?? v.drill * 2) / 2;
      for (const f of infos) {
        if (!f.smd) continue;
        for (const q of f.pads) {
          const dx = Math.max(q.box.minX - v.at[0], 0, v.at[0] - q.box.maxX), dy = Math.max(q.box.minY - v.at[1], 0, v.at[1] - q.box.maxY);
          if (Math.hypot(dx, dy) < r - 1e-6) viaInPad++;
        }
      }
    }
    if (supply.has(n.name) || kept.has(n.name)) continue;
    const pads = infos.flatMap((f) => f.pads.filter((q) => q.net === n.name).map((q) => q.at));
    if (pads.length < 2) continue;
    let routed = 0;
    for (const t of n.traces ?? []) routed += Math.hypot(t.line[1][0] - t.line[0][0], t.line[1][1] - t.line[0][1]);
    const inT = pads.map((_, i) => i === 0), d = pads.map((p) => Math.hypot(p.x - pads[0]!.x, p.y - pads[0]!.y));
    let tree = 0;
    for (let k = 1; k < pads.length; k++) {
      let b = -1;
      for (let j = 0; j < pads.length; j++) if (!inT[j] && (b < 0 || d[j]! < d[b]!)) b = j;
      inT[b] = true;
      tree += d[b]!;
      for (let j = 0; j < pads.length; j++) if (!inT[j]) d[j] = Math.min(d[j]!, Math.hypot(pads[j]!.x - pads[b]!.x, pads[j]!.y - pads[b]!.y));
    }
    detour += Math.max(0, routed - tree - 2);
  }
  return { viaInPad, detour };
}

// ---------------------------------------------------------------------------
// Geometry helpers

type Seg = [number, number, number, number];

interface NetTree { wires: Seg[]; ends: [number, number][]; len: number }
/** A state with its geometry and score terms, for incremental scoring (Model.cacheOf). */
interface Cache {
  s: State;
  pads: Pad[][]; parts: Rect[][]; boxes: Rect[];
  trees: Map<string, NetTree>;
  self: Float64Array; pair: Float64Array; misal: Float64Array; edge: Float64Array;
  score: Breakdown;
}
/** A move's new geometry and terms (Model.moveScore), until committed. */
interface Move {
  moved: number[]; nxt: State;
  np: Map<number, Pad[]>; nb: Map<number, Rect[]>; nx: Map<number, Rect>;
  trees: Map<string, NetTree>;
  self: Map<number, number>; pairs: [number, number, number][];
  misal: Map<number, number>; edge: Map<number, number>;
  score: Breakdown; full: boolean;
  /** Every airwire after the move. */
  wires: Seg[];
}

function turn(x: number, y: number, q: number): { x: number; y: number } {
  let a = x, b = y;
  for (let k = 0; k < q; k++) [a, b] = [-b, a];
  return { x: a, y: b };
}
function turnBox(b: Rect, ref: O.Pt, q: number): Rect {
  const c = [turn(b.minX - ref[0], b.minY - ref[1], q), turn(b.maxX - ref[0], b.maxY - ref[1], q)];
  return { minX: Math.min(c[0]!.x, c[1]!.x), minY: Math.min(c[0]!.y, c[1]!.y), maxX: Math.max(c[0]!.x, c[1]!.x), maxY: Math.max(c[0]!.y, c[1]!.y) };
}
function union(bs: Rect[]): Rect {
  const r = empty();
  for (const b of bs) { r.minX = Math.min(r.minX, b.minX); r.minY = Math.min(r.minY, b.minY); r.maxX = Math.max(r.maxX, b.maxX); r.maxY = Math.max(r.maxY, b.maxY); }
  return r;
}
function shift(b: Rect, dx: number, dy: number): Rect {
  return { minX: b.minX + dx, minY: b.minY + dy, maxX: b.maxX + dx, maxY: b.maxY + dy };
}
/** How far boxes a and b, with c between them, overlap (the smaller of the two overlaps; 0 if apart). */
function penetration(a: Rect, b: Rect, c: number): number {
  const ox = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX) + c;
  const oy = Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY) + c;
  return ox > 0 && oy > 0 ? Math.min(ox, oy) : 0;
}
function crosses(a: Seg, b: Seg): boolean {
  const o = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) => (qx - px) * (ry - py) - (qy - py) * (rx - px);
  const e = 1e-9;
  const d1 = o(a[0], a[1], a[2], a[3], b[0], b[1]), d2 = o(a[0], a[1], a[2], a[3], b[2], b[3]);
  const d3 = o(b[0], b[1], b[2], b[3], a[0], a[1]), d4 = o(b[0], b[1], b[2], b[3], a[2], a[3]);
  return ((d1 > e && d2 < -e) || (d1 < -e && d2 > e)) && ((d3 > e && d4 < -e) || (d3 < -e && d4 > e));
}
/** Does segment w pass through box b (Liang–Barsky)? */
function segBox(w: Seg, b: Rect): boolean {
  if (b.minX >= b.maxX || b.minY >= b.maxY) return false;
  let t0 = 0, t1 = 1;
  const dx = w[2] - w[0], dy = w[3] - w[1];
  for (const [p, q] of [[-dx, w[0] - b.minX], [dx, b.maxX - w[0]], [-dy, w[1] - b.minY], [dy, b.maxY - w[1]]] as const) {
    if (Math.abs(p) < 1e-12) { if (q < 0) return false; continue; }
    const r = q / p;
    if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; } else { if (r < t0) return false; if (r < t1) t1 = r; }
  }
  return t0 < t1;
}
const snap = (v: number, g: number) => Math.round(v / g) * g;
const round = (v: number) => Math.round(v * 1e4) / 1e4;
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const clone = (s: State): State => ({ x: [...s.x], y: [...s.y], r: [...s.r] });

/** A seeded random number generator (mulberry32): the same placement every time. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** For tests: the search model of a board (undefined without a board or parts to move). */
export function placementModel(project: O.Project, rules: PlacementRules = DEFAULT_PLACEMENT_RULES, opts: AutoplaceOptions = {}) {
  return setUp(project, rules, opts)?.model;
}
