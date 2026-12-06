// Placing a board's parts by optimisation: a cost that scores a placement the way a designer
// judges one, searched by simulated annealing, the best few routed to pick the winner.
//
// The cost (lower is better, in mm of signal airwire):
//   length        pad-to-pad minimum spanning tree per signal net (oscillator nets count double)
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
// Search: simulated annealing over position (on a grid) and quarter-turn rotation, with shift,
// nudge, turn and swap moves; one run from the placement as it is and the rest from random
// starts (or, polishing, all from the placement as it is with small moves). The legal results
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

  /** VCC SMD pads the top pour can't reach from the first fixed VCC pad, airwires as walls (a 0.25 mm grid flood). */
  private planeIslands(allPads: Pad[][], wires: Seg[]): number {
    const G = 0.25, o = this.outline;
    const Wd = Math.ceil((o.maxX - o.minX) / G), H = Math.ceil((o.maxY - o.minY) / G);
    const wall = new Uint8Array(Wd * H);
    const cell = (x: number, y: number) => [Math.floor((x - o.minX) / G), Math.floor((y - o.minY) / G)] as const;
    const fill = (b: Rect, grow: number) => {
      const [x0, y0] = cell(b.minX - grow, b.minY - grow), [x1, y1] = cell(b.maxX + grow, b.maxY + grow);
      for (let y = Math.max(0, y0); y <= Math.min(H - 1, y1); y++) for (let x = Math.max(0, x0); x <= Math.min(Wd - 1, x1); x++) wall[y * Wd + x] = 1;
    };
    const iso = 0.254;
    for (const h of this.holes) fill(h, iso);
    for (const k of this.kept) if (k.layer !== 'bottom') fill(k.box, iso);
    const vcc = new Set(this.vccNets);
    for (const ps of allPads) for (const q of ps) if (!q.net || !vcc.has(q.net)) fill(q.box, iso);
    const half = (0.254 * 3) / 2;
    for (const [x1, y1, x2, y2] of wires) {
      const k = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1) / (G / 2)));
      for (let j = 0; j <= k; j++) {
        const x = x1 + ((x2 - x1) * j) / k, y = y1 + ((y2 - y1) * j) / k;
        fill({ minX: x, minY: y, maxX: x, maxY: y }, half);
      }
    }
    const seen = new Uint8Array(Wd * H);
    const stack: number[] = [];
    const around = (q: Pad, f: (k: number) => boolean) => {
      const [x0, y0] = cell(q.box.minX - G, q.box.minY - G), [x1, y1] = cell(q.box.maxX + G, q.box.maxY + G);
      for (let y = Math.max(0, y0); y <= Math.min(H - 1, y1); y++) for (let x = Math.max(0, x0); x <= Math.min(Wd - 1, x1); x++) if (f(y * Wd + x)) return true;
      return false;
    };
    const vccPads: Pad[] = [];
    let first: Pad | undefined;
    allPads.forEach((ps, i) => ps.forEach((q) => {
      if (!q.net || !vcc.has(q.net)) return;
      vccPads.push(q);
      if (!first && this.units[i]!.fixed) first = q;
    }));
    first ??= vccPads[0];
    if (!first) return 0;
    around(first, (k) => { if (!wall[k] && !seen[k]) { seen[k] = 1; stack.push(k); } return false; });
    while (stack.length) {
      const k = stack.pop()!, x = k % Wd, y = (k - x) / Wd;
      for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]] as const) {
        if (nx < 0 || ny < 0 || nx >= Wd || ny >= H) continue;
        const m = ny * Wd + nx;
        if (wall[m] || seen[m]) continue;
        seen[m] = 1;
        stack.push(m);
      }
    }
    return vccPads.filter((q) => q !== first && q.smd && !around(q, (k) => !!seen[k])).length;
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
    let cur = clone(start);
    this.units.forEach((u, i) => { if (!u.fixed && !u.rots.includes(cur.r[i]!)) cur.r[i] = u.rots[0]!; });
    let curS = this.score(cur);
    let best = clone(cur), bestS = curS;
    if (!movable.length) return { state: best, score: bestS };
    const o = this.outline;
    const span = Math.max(o.maxX - o.minX, o.maxY - o.minY);
    const T0 = polish ? 2 : Math.max(5, curS.total * 0.05), T1 = 0.05;
    const every = Math.max(1, Math.floor(moves / 50));
    for (let it = 0; it < moves; it++) {
      const t = it / moves;
      if (tick && it % every === 0) tick(t);
      const T = T0 * Math.pow(T1 / T0, t);
      const reach = Math.max(g, (polish ? 2.5 : span * 0.5) * (1 - t));
      const nxt = clone(cur);
      const i = movable[Math.floor(rng() * movable.length)]!;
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
      }
      // Cheap score first; the plane and ground-via checks only for a move that is taken anyway.
      const u = rng();
      const take = (d: number) => d <= 0 || u < Math.exp(-d / T);
      if (!take(this.score(nxt, true, curS).total - curS.total)) continue;
      const s = this.score(nxt);
      if (!take(s.total - curS.total)) continue;
      cur = nxt;
      curS = s;
      const legal = s.overlap < 1e-6, bestLegal = bestS.overlap < 1e-6;
      if ((legal && (!bestLegal || s.total < bestS.total)) || (!bestLegal && s.total < bestS.total)) {
        best = clone(cur);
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

  scatter(base: State, rng: () => number): State {
    const s = clone(base), o = this.outline, g = this.grid;
    this.units.forEach((u, i) => {
      if (u.fixed) return;
      s.x[i] = snap(o.minX + 3 + rng() * Math.max(0, o.maxX - o.minX - 6), g);
      s.y[i] = snap(o.minY + 3 + rng() * Math.max(0, o.maxY - o.minY - 6), g);
      s.r[i] = u.rots[Math.floor(rng() * u.rots.length)]!;
    });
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
 * Annealing run `k` (from 0): the first from the placement as it is, the rest from random
 * starts (all from it when polishing), each with its own seed, so runs can go in any order or
 * at once (in workers) and give the same results. `tick` hears the fraction done.
 */
export function annealRun(project: O.Project, rules: PlacementRules, opts: AutoplaceOptions, k: number, tick?: (fraction: number) => void): AnnealResult | undefined {
  const u = setUp(project, rules, opts);
  if (!u) return undefined;
  const rng = seeded((opts.seed ?? 1) * 1000003 + k * 7919);
  const s0 = opts.polish || k === 0 ? u.model.start : u.model.scatter(u.model.start, rng);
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
