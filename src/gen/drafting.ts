// The drafting check: a schematic measured against the drafting rules (docs/drafting-rules.md),
// rule by rule. It reports what a drawing breaks, where, and in which block, so the generator
// can be judged by the rules themselves rather than by how close it comes to one hand drawing.
//
// This first version checks the rules that geometry alone decides:
//   1  grid and junctions: points on the grid, T's with dots, no four-way junctions, no pin
//      touching another pin
//   3  supply symbols point the right way: positive up, ground and negative supplies down
//   4  a two-pin part on a supply stands upright
//   7  a supply symbol hangs from a straight vertical wire at least one grid long
//   8  crossings: counted; a wire running through another net's pin or along its wire is an error
//   9  an op-amp's inverting input is above its non-inverting input; ICs and op-amps aren't turned
//   10 text: no text over a wire, a symbol or other text; a part's name and value nearest to it
//   3  a part on a supply has its supply end toward that supply's side
//   5  two-pin connections don't zig-zag; parts in parallel stand side by side with the same ends
//   11 matched pairs (long-tailed pairs, mirrors) are level and face the right way
// Rules that need to know what each part does (2 flow, the rest of 5, 6 room) come later, with
// part roles.

import { apply } from '../geom/transform';
import { ProjectIndex } from '../model/derive';
import { gateTransform } from '../model/geometry';
import { isConnector } from '../model/placement';
import type * as O from '../model/types';
import { textBox } from './layout';
import { blocksOf } from './score';

export interface DraftingIssue {
  /** The rule's number in docs/drafting-rules.md. */
  rule: number;
  kind: string;
  severity: 'error' | 'warning';
  message: string;
  at?: O.Pt;
  sheet: string;
  /** The block of the part (or of the net's parts) it's about. */
  block?: string;
}

const G = 2.54;
const E = 0.01;
type Pt = [number, number];
interface Box { x0: number; y0: number; x1: number; y1: number }
const key = (p: Pt) => `${p[0].toFixed(2)},${p[1].toFixed(2)}`;
const same = (a: Pt, b: Pt) => Math.abs(a[0] - b[0]) < E && Math.abs(a[1] - b[1]) < E;
const onGrid = (v: number) => Math.abs(v - Math.round(v / G) * G) < E;
const fmt = (p: Pt) => `(${(p[0] / G).toFixed(1)}, ${(p[1] / G).toFixed(1)}) grid`;
const r2 = (p: Pt): Pt => [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100];

/** Ground and negative supplies hang down; every other supply points up. */
export const hangsDown = (net: string) => /^(A|D|P|C|S)?GND|^VSS|^VEE|^V-|^-|^0V$|^COM$/i.test(net);

/** Is q strictly inside the wire a–b (not at its ends)? Wires are horizontal or vertical. */
function inside(a: Pt, b: Pt, q: Pt): boolean {
  if (same(a, q) || same(b, q)) return false;
  if (Math.abs(a[0] - b[0]) < E) return Math.abs(q[0] - a[0]) < E && q[1] > Math.min(a[1], b[1]) + E && q[1] < Math.max(a[1], b[1]) - E;
  if (Math.abs(a[1] - b[1]) < E) return Math.abs(q[1] - a[1]) < E && q[0] > Math.min(a[0], b[0]) + E && q[0] < Math.max(a[0], b[0]) - E;
  return false;
}

/** Does the wire a–b pass through the box (shrunk by m)? */
function wireHitsBox(a: Pt, b: Pt, bx: Box, m = 0.15): boolean {
  const x0 = bx.x0 + m, x1 = bx.x1 - m, y0 = bx.y0 + m, y1 = bx.y1 - m;
  if (x0 >= x1 || y0 >= y1) return false;
  const lx = Math.min(a[0], b[0]), hx = Math.max(a[0], b[0]), ly = Math.min(a[1], b[1]), hy = Math.max(a[1], b[1]);
  return hx > x0 && lx < x1 && hy > y0 && ly < y1;
}

const boxesOverlap = (a: Box, b: Box, m = 0.25) => !(a.x1 - m <= b.x0 || b.x1 - m <= a.x0 || a.y1 - m <= b.y0 || b.y1 - m <= a.y0);

function boxDistance(a: Box, b: Box): number {
  const dx = Math.max(0, a.x0 - b.x1, b.x0 - a.x1);
  const dy = Math.max(0, a.y0 - b.y1, b.y0 - a.y1);
  return Math.hypot(dx, dy);
}

interface PlacedGate {
  g: O.GatePlacement;
  part: O.Part;
  symbol: O.Symbol;
  /** World positions of its pins, by name. */
  pins: Map<string, Pt>;
  /** Its drawing (lines and shapes), world. */
  body?: Box;
  /** Its texts as shown: the symbol's placeholders, or its own labels when smashed. */
  texts: { what: string; box: Box }[];
  supply?: { pin: string };
}

function placeGate(index: ProjectIndex, g: O.GatePlacement): PlacedGate | undefined {
  const part = index.parts.get(g.part);
  const comp = part && index.components.get(part.component);
  const symbol = comp && index.symbols.get(comp.gates.find((x) => x.name === g.gate)?.symbol ?? '');
  if (!part || !symbol) return undefined;
  const t = gateTransform(g);
  const w = (x: number, y: number): Pt => { const q = apply(t, x, y); return [q.x, q.y]; };
  const boxOf = (pts: Pt[]): Box => ({
    x0: Math.min(...pts.map((p) => p[0])), y0: Math.min(...pts.map((p) => p[1])),
    x1: Math.max(...pts.map((p) => p[0])), y1: Math.max(...pts.map((p) => p[1])),
  });
  const pins = new Map(symbol.pins.map((p) => [p.name, w(p.at[0], p.at[1])]));
  const body: Pt[] = [];
  const texts: { what: string; box: Box }[] = [];
  const value = index.valueOf(part);
  const shownFor = (attr: string) => attr === 'NAME' ? part.name : attr === 'VALUE' ? value : part.attributes?.[attr];
  const smashed = g.smashed || (g.labels?.length ?? 0) > 0;
  for (const gr of symbol.graphics) {
    if ('line' in gr) body.push(w(...gr.line[0]), w(...gr.line[1]));
    else if ('circle' in gr) body.push(w(gr.circle[0] - gr.radius, gr.circle[1] - gr.radius), w(gr.circle[0] + gr.radius, gr.circle[1] + gr.radius));
    else if ('rect' in gr) body.push(w(...gr.rect[0]), w(...gr.rect[1]));
    else if ('polygon' in gr) for (const v of gr.polygon) body.push(w(v[0], v[1]));
    else if ('text' in gr) {
      const placeholder = gr.text.startsWith('>');
      if (placeholder && smashed) continue;
      const shown = placeholder ? shownFor(gr.text.slice(1).toUpperCase()) : gr.text;
      if (!shown) continue;
      const [lo, hi] = textBox(gr, shown);
      texts.push({ what: placeholder ? gr.text.slice(1).toLowerCase() : 'text', box: boxOf([w(...lo), w(...hi), w(lo[0], hi[1]), w(hi[0], lo[1])]) });
    }
  }
  for (const l of g.labels ?? []) {
    if (l.display === 'none') continue;
    const shown = l.value ?? shownFor(l.attr.toUpperCase());
    if (!shown) continue;
    const [lo, hi] = textBox({ ...l, text: `>${l.attr}` }, l.display === 'both' ? `${l.attr} = ${shown}` : l.display === 'name' ? l.attr : shown);
    texts.push({ what: l.attr.toLowerCase(), box: { x0: lo[0], y0: lo[1], x1: hi[0], y1: hi[1] } });
  }
  const supply = symbol.pins.length === 1 && symbol.pins[0]!.direction === 'supply' ? { pin: symbol.pins[0]!.name } : undefined;
  return { g, part, symbol, pins, body: body.length ? boxOf(body) : undefined, texts, supply };
}

const isOpAmp = (s: O.Symbol) => {
  const names = s.pins.map((p) => p.name.toUpperCase());
  return names.some((n) => /^(-IN|IN-|-|INV|IN_N)$/.test(n)) && names.some((n) => /^(\+IN|IN\+|\+|NONINV|IN_P)$/.test(n));
};

/** Check every sheet of a project against the drafting rules. */
export function checkDrafting(p: O.Project): DraftingIssue[] {
  const index = new ProjectIndex(p);
  const blockOf = blocksOf(p);
  const out: DraftingIssue[] = [];
  for (const sheet of p.schematic?.sheets ?? []) {
    const add = (i: Omit<DraftingIssue, 'sheet'>) => out.push({ ...i, sheet: sheet.id, ...(i.at ? { at: r2(i.at) } : {}) });
    const gates = sheet.gates.map((g) => placeGate(index, g)).filter((x): x is PlacedGate => !!x);
    const gateOf = new Map(gates.map((x) => [`${x.g.part}.${x.g.gate}`, x]));
    const partBlock = (part: string) => blockOf.get(part);

    // Wires and pins by net (segments on this sheet).
    interface W { net: string; a: Pt; b: Pt; seg: number }
    const wires: W[] = [];
    const pinsOn: { net: string; part: string; gate: string; pin: string; at: Pt; seg: number }[] = [];
    const segs: { net: O.Net; seg: O.Segment }[] = [];
    const netOfPin = new Map<string, string>();
    for (const net of p.nets) {
      for (const seg of net.segments ?? []) {
        if (seg.sheet !== sheet.id) continue;
        const si = segs.push({ net, seg }) - 1;
        for (const wi of seg.wires) {
          const [a, b] = wi.line as [Pt, Pt];
          if (!same(a, b)) wires.push({ net: net.name, a, b, seg: si });
        }
        for (const r of seg.pins) {
          const at = gateOf.get(`${r.part}.${r.gate}`)?.pins.get(r.pin);
          netOfPin.set(`${r.part}.${r.gate}.${r.pin}`, net.name);
          if (at) pinsOn.push({ net: net.name, part: r.part, gate: r.gate, pin: r.pin, at, seg: si });
        }
      }
    }
    // A segment's block: the block most of its pins' parts are in.
    const segBlock = (si: number) => {
      const count = new Map<string, number>();
      for (const r of segs[si]!.seg.pins) { const b = partBlock(r.part); if (b) count.set(b, (count.get(b) ?? 0) + 1); }
      return [...count].sort((x, y) => y[1] - x[1])[0]?.[0];
    };
    const supplyNets = new Set<string>();
    for (const x of gates) if (x.supply) { const n = netOfPin.get(`${x.g.part}.${x.g.gate}.${x.supply.pin}`) ?? x.supply.pin; supplyNets.add(n); }

    // Rule 1: the grid.
    const offGrid = new Map<string, { at: Pt; what: string; block?: string }>();
    for (const w of wires) for (const q of [w.a, w.b]) if (!onGrid(q[0]) || !onGrid(q[1])) offGrid.set(key(q), { at: q, what: `a ${w.net} wire end`, block: segBlock(w.seg) });
    for (const q of pinsOn) if (!onGrid(q.at[0]) || !onGrid(q.at[1])) offGrid.set(key(q.at), { at: q.at, what: `pin ${q.part}.${q.pin}`, block: partBlock(q.part) });
    for (const o of offGrid.values()) add({ rule: 1, kind: 'off-grid', severity: 'error', message: `${o.what} is off the grid at ${fmt(o.at)}`, at: o.at, block: o.block });

    // Rule 1: junctions. At each point of a segment, count the ways out (wire ends, wires passing
    // through, pins).
    for (const [si, { net, seg }] of segs.entries()) {
      const ws = wires.filter((w) => w.seg === si);
      const ps = pinsOn.filter((q) => q.seg === si);
      const pts = new Map<string, Pt>();
      for (const w of ws) { pts.set(key(w.a), w.a); pts.set(key(w.b), w.b); }
      const dots = new Set((seg.junctions ?? []).map((j) => key(j as Pt)));
      for (const [k, q] of pts) {
        const dirs = new Set<string>();
        for (const w of ws) {
          if (same(w.a, q)) dirs.add(`${Math.sign(Math.round((w.b[0] - q[0]) * 100))},${Math.sign(Math.round((w.b[1] - q[1]) * 100))}`);
          else if (same(w.b, q)) dirs.add(`${Math.sign(Math.round((w.a[0] - q[0]) * 100))},${Math.sign(Math.round((w.a[1] - q[1]) * 100))}`);
          else if (inside(w.a, w.b, q)) {
            const h = Math.abs(w.a[1] - w.b[1]) < E;
            dirs.add(h ? '1,0' : '0,1').add(h ? '-1,0' : '0,-1');
          }
        }
        const pinsHere = ps.filter((x) => same(x.at, q)).length;
        const ways = dirs.size + pinsHere;
        const block = segBlock(si);
        if (ways >= 4) add({ rule: 1, kind: 'four-way', severity: 'error', message: `${net.name}: ${ways} connections meet at ${fmt(q)}; use T's`, at: q, block });
        else if (ways === 3 && !dots.has(k)) add({ rule: 1, kind: 'no-dot', severity: 'warning', message: `${net.name}: a T at ${fmt(q)} has no junction dot`, at: q, block });
      }
    }

    // Rule 1 (pins touch) and rule 7 (a supply symbol sitting right on a pin).
    const pinAt = new Map<string, { x: PlacedGate; pin: string; at: Pt }[]>();
    for (const x of gates) for (const [pin, at] of x.pins) pinAt.set(key(at), [...(pinAt.get(key(at)) ?? []), { x, pin, at }]);
    for (const list of pinAt.values()) {
      const parts = new Set(list.map((l) => l.x.g.part));
      if (parts.size < 2) continue;
      const sup = list.find((l) => l.x.supply);
      const other = list.find((l) => !l.x.supply) ?? list[1]!;
      const block = partBlock(other.x.g.part);
      if (sup && sup !== other) add({ rule: 7, kind: 'supply-on-pin', severity: 'warning', message: `${sup.x.part.name} sits right on ${other.x.g.part}.${other.pin}; hang it from a wire at least one grid long`, at: other.at, block });
      else add({ rule: 1, kind: 'pins-touch', severity: 'error', message: `${list.map((l) => `${l.x.g.part}.${l.pin}`).join(' and ')} touch with no wire between`, at: list[0]!.at, block });
    }

    // Rule 8: crossings, and wires that would read as connected to another net.
    let crossings = 0;
    for (let i = 0; i < wires.length; i++) {
      for (let j = i + 1; j < wires.length; j++) {
        const u = wires[i]!, v = wires[j]!;
        if (u.net === v.net) continue;
        const uh = Math.abs(u.a[1] - u.b[1]) < E, vh = Math.abs(v.a[1] - v.b[1]) < E;
        if (uh !== vh) {
          const [h, vv] = uh ? [u, v] : [v, u];
          const q: Pt = [vv.a[0], h.a[1]];
          if (inside(h.a, h.b, q) && inside(vv.a, vv.b, q)) {
            crossings++;
            add({ rule: 8, kind: 'crossing', severity: 'warning', message: `${u.net} crosses ${v.net} at ${fmt(q)}`, at: q, block: segBlock(u.seg) ?? segBlock(v.seg) });
          } else if ((inside(h.a, h.b, vv.a) || inside(h.a, h.b, vv.b))) {
            const at = inside(h.a, h.b, vv.a) ? vv.a : vv.b;
            add({ rule: 8, kind: 'end-on-wire', severity: 'error', message: `a ${vv.net} wire ends on a ${h.net} wire at ${fmt(at)}: it reads as connected`, at, block: segBlock(vv.seg) });
          } else if (inside(vv.a, vv.b, h.a) || inside(vv.a, vv.b, h.b)) {
            const at = inside(vv.a, vv.b, h.a) ? h.a : h.b;
            add({ rule: 8, kind: 'end-on-wire', severity: 'error', message: `a ${h.net} wire ends on a ${vv.net} wire at ${fmt(at)}: it reads as connected`, at, block: segBlock(h.seg) });
          }
        } else {
          const lineSame = uh ? Math.abs(u.a[1] - v.a[1]) < E : Math.abs(u.a[0] - v.a[0]) < E;
          if (!lineSame) continue;
          const ax = uh ? 0 : 1;
          const lo = Math.max(Math.min(u.a[ax], u.b[ax]), Math.min(v.a[ax], v.b[ax]));
          const hi = Math.min(Math.max(u.a[ax], u.b[ax]), Math.max(v.a[ax], v.b[ax]));
          if (hi - lo > E) {
            const at: Pt = uh ? [lo, u.a[1]] : [u.a[0], lo];
            add({ rule: 8, kind: 'overlap', severity: 'error', message: `${u.net} and ${v.net} wires run along each other at ${fmt(at)}`, at, block: segBlock(u.seg) });
          }
        }
      }
    }
    for (const w of wires) {
      for (const list of pinAt.values()) {
        for (const q of list) {
          if (!inside(w.a, w.b, q.at)) continue;
          const pn = netOfPin.get(`${q.x.g.part}.${q.x.g.gate}.${q.pin}`);
          if (pn === w.net) continue;
          add({ rule: 8, kind: 'through-pin', severity: 'error', message: `a ${w.net} wire runs through ${q.x.g.part}.${q.pin}${pn ? ` (${pn})` : ''}`, at: q.at, block: partBlock(q.x.g.part) ?? segBlock(w.seg) });
        }
      }
    }

    // Rules 3 and 7: supply symbols.
    for (const x of gates) {
      if (!x.supply || !x.body) continue;
      const at = x.pins.get(x.supply.pin)!;
      const net = netOfPin.get(`${x.g.part}.${x.g.gate}.${x.supply.pin}`) ?? x.supply.pin;
      const cx = (x.body.x0 + x.body.x1) / 2 - at[0], cy = (x.body.y0 + x.body.y1) / 2 - at[1];
      const seg = pinsOn.find((q) => q.part === x.g.part && q.gate === x.g.gate)?.seg;
      const block = seg !== undefined ? segBlock(seg) : undefined;
      const down = hangsDown(net);
      if (Math.abs(cx) > Math.abs(cy)) add({ rule: 3, kind: 'supply-sideways', severity: 'warning', message: `${net} symbol ${x.part.name} lies on its side`, at, block });
      else if (down && cy > 0) add({ rule: 3, kind: 'supply-direction', severity: 'error', message: `${net} symbol ${x.part.name} points up; ground and negative supplies point down`, at, block });
      else if (!down && cy < 0) add({ rule: 3, kind: 'supply-direction', severity: 'error', message: `${net} symbol ${x.part.name} points down; positive supplies point up`, at, block });
      const stubs = wires.filter((w) => w.net === net && (same(w.a, at) || same(w.b, at)));
      if (!stubs.length) continue;
      const s = stubs[0]!;
      const vertical = Math.abs(s.a[0] - s.b[0]) < E;
      const len = Math.abs(s.a[0] - s.b[0]) + Math.abs(s.a[1] - s.b[1]);
      if (stubs.length > 1 || !vertical) add({ rule: 7, kind: 'supply-stub', severity: 'warning', message: `${net} symbol ${x.part.name} doesn't hang from one vertical wire`, at, block });
      else if (len < G - E) add({ rule: 7, kind: 'supply-stub', severity: 'warning', message: `${net} symbol ${x.part.name} hangs from a wire shorter than one grid`, at, block });
    }

    // Rule 4: a two-pin part on a supply stands upright.
    for (const x of gates) {
      if (x.supply || x.pins.size !== 2) continue;
      const comp = index.components.get(x.part.component);
      if ((comp?.gates.length ?? 0) !== 1) continue;
      const [pa, a] = [...x.pins][0]!;
      const [pb, b] = [...x.pins][1]!;
      const na = netOfPin.get(`${x.g.part}.${x.g.gate}.${pa}`), nb = netOfPin.get(`${x.g.part}.${x.g.gate}.${pb}`);
      const onSupply = (na && supplyNets.has(na)) || (nb && supplyNets.has(nb));
      if (!onSupply) continue;
      if (Math.abs(a[0] - b[0]) > Math.abs(a[1] - b[1])) {
        const n = na && supplyNets.has(na) ? na : nb;
        add({ rule: 4, kind: 'shunt-lying', severity: 'warning', message: `${x.g.part} goes to ${n} but lies down; a part on a supply stands upright`, at: a, block: partBlock(x.g.part) });
      }
    }

    // Rule 9: op-amps and ICs.
    for (const x of gates) {
      if (x.supply) continue;
      const opamp = isOpAmp(x.symbol);
      if (opamp) {
        const names = [...x.pins.keys()];
        const minus = names.find((n) => /^(-IN|IN-|-|INV|IN_N)$/i.test(n))!;
        const plus = names.find((n) => /^(\+IN|IN\+|\+|NONINV|IN_P)$/i.test(n))!;
        if (x.pins.get(minus)![1] < x.pins.get(plus)![1] - E) add({ rule: 9, kind: 'opamp-inputs', severity: 'error', message: `${x.g.part}: the inverting input is below the non-inverting input`, at: x.g.at as Pt, block: partBlock(x.g.part) });
      }
      const signalPins = x.symbol.pins.filter((q) => q.direction !== 'power' && q.direction !== 'supply').length;
      if ((opamp || signalPins >= 5) && ((x.g.rot ?? 0) % 360 !== 0)) {
        add({ rule: 9, kind: 'device-turned', severity: 'warning', message: `${x.g.part} is turned ${x.g.rot}°; ${opamp ? 'op-amps' : 'ICs'} keep their symbol's orientation`, at: x.g.at as Pt, block: partBlock(x.g.part) });
      }
    }

    // Rule 10: text.
    const labelBoxes: { net: string; box: Box; block?: string }[] = [];
    for (const [si, { net, seg }] of segs.entries()) {
      for (const l of seg.labels ?? []) {
        const [lo, hi] = textBox({ ...l, text: net.name }, net.name);
        labelBoxes.push({ net: net.name, box: { x0: lo[0], y0: lo[1], x1: hi[0], y1: hi[1] }, block: segBlock(si) });
      }
    }
    const texts = gates.flatMap((x) => x.texts.map((t) => ({ x, ...t })));
    for (const t of texts) {
      const block = partBlock(t.x.g.part);
      const who = `${t.x.g.part}'s ${t.what}`;
      const hit = wires.find((w) => wireHitsBox(w.a, w.b, t.box));
      if (hit) add({ rule: 10, kind: 'text-on-wire', severity: 'warning', message: `${who} is over a ${hit.net} wire`, at: [t.box.x0, t.box.y0], block });
      for (const o of gates) {
        if (o === t.x || o.g.part === t.x.g.part || !o.body) continue;
        if (boxesOverlap(t.box, o.body)) add({ rule: 10, kind: 'text-on-symbol', severity: 'warning', message: `${who} is over ${o.g.part}`, at: [t.box.x0, t.box.y0], block });
      }
      // Nearest to its own part (supply symbols' names are their own; skip them).
      if (!t.x.supply && t.x.body && (t.what === 'name' || t.what === 'value')) {
        const own = boxDistance(t.box, t.x.body);
        const nearer = gates.find((o) => o.g.part !== t.x.g.part && !o.supply && o.body && boxDistance(t.box, o.body) + 0.5 < own);
        if (nearer) add({ rule: 10, kind: 'text-astray', severity: 'warning', message: `${who} is nearer to ${nearer.g.part} than to ${t.x.g.part}`, at: [t.box.x0, t.box.y0], block });
      }
    }
    const allText = [...texts.map((t) => ({ who: `${t.x.g.part}'s ${t.what}`, part: t.x.g.part, box: t.box, block: partBlock(t.x.g.part) })),
      ...labelBoxes.map((l) => ({ who: `label ${l.net}`, part: `label ${l.net}`, box: l.box, block: l.block }))];
    for (let i = 0; i < allText.length; i++) {
      for (let j = i + 1; j < allText.length; j++) {
        const a = allText[i]!, b = allText[j]!;
        if (a.part === b.part || !boxesOverlap(a.box, b.box)) continue;
        add({ rule: 10, kind: 'text-on-text', severity: 'warning', message: `${a.who} overlaps ${b.who}`, at: [a.box.x0, a.box.y0], block: a.block ?? b.block });
      }
    }
    for (const l of labelBoxes) {
      for (const o of gates) if (o.body && boxesOverlap(l.box, o.body)) add({ rule: 10, kind: 'text-on-symbol', severity: 'warning', message: `label ${l.net} is over ${o.g.part}`, at: [l.box.x0, l.box.y0], block: l.block });
    }

    // Rule 5: a two-pin connection that zig-zags (two bends or more) where lining the parts up
    // would make it straight.
    for (const [si, { net, seg }] of segs.entries()) {
      if (seg.pins.length !== 2 || (seg.labels?.length ?? 0) || supplyNets.has(net.name)) continue;
      const ws = wires.filter((w) => w.seg === si);
      const ends = new Map<string, Pt[]>();
      for (const w of ws) for (const [e, o] of [[w.a, w.b], [w.b, w.a]] as [Pt, Pt][]) ends.set(key(e), [...(ends.get(key(e)) ?? []), [o[0] - e[0], o[1] - e[1]]]);
      const pinKeys = new Set(pinsOn.filter((q) => q.seg === si).map((q) => key(q.at)));
      let bends = 0;
      for (const [k, d] of ends) if (d.length === 2 && !pinKeys.has(k) && Math.abs(d[0]![0] * d[1]![0] + d[0]![1] * d[1]![1]) < E) bends++;
      if (bends >= 2) {
        const [a, b] = seg.pins;
        add({ rule: 5, kind: 'jog', severity: 'warning', message: `${a!.part}.${a!.pin} to ${b!.part}.${b!.pin} takes ${bends} bends; line the parts up`, at: pinsOn.find((q) => q.seg === si)?.at, block: segBlock(si) });
      }
    }

    // Two-pin parts (one gate, two pins), with the net on each pin.
    const twoPin = gates.filter((x) => {
      const c = index.components.get(x.part.component);
      return !x.supply && x.pins.size === 2 && (c?.gates.length ?? 0) === 1 && !isConnector(c!);
    }).map((x) => {
      const ps = [...x.pins].map(([pin, at]) => ({ pin, at, net: netOfPin.get(`${x.g.part}.${x.g.gate}.${pin}`) }));
      return { x, ps, vertical: Math.abs(ps[0]!.at[0] - ps[1]!.at[0]) < Math.abs(ps[0]!.at[1] - ps[1]!.at[1]) };
    });

    // Rule 3: a part standing on a supply has that end toward the supply's side.
    for (const t of twoPin) {
      if (!t.vertical) continue;
      const [lo, hi] = t.ps[0]!.at[1] < t.ps[1]!.at[1] ? [t.ps[0]!, t.ps[1]!] : [t.ps[1]!, t.ps[0]!];
      const bad = (hi.net && supplyNets.has(hi.net) && hangsDown(hi.net) && !(lo.net && supplyNets.has(lo.net) && hangsDown(lo.net)))
        || (lo.net && supplyNets.has(lo.net) && !hangsDown(lo.net) && !(hi.net && supplyNets.has(hi.net) && !hangsDown(hi.net)));
      if (bad) add({ rule: 3, kind: 'upside-down', severity: 'warning', message: `${t.x.g.part} has its ${hi.net && supplyNets.has(hi.net) ? hi.net : lo.net} end on the wrong side: positive supplies above, ground below`, at: lo.at, block: partBlock(t.x.g.part) });
    }

    // Rule 5: parts in parallel stand side by side with the same ends.
    const pairKey = (t: (typeof twoPin)[number]) => t.ps.map((q) => q.net ?? '?').sort().join('\u0000');
    const byNets = new Map<string, (typeof twoPin)[number][]>();
    for (const t of twoPin) {
      if (!t.ps.every((q) => q.net) || t.ps.every((q) => supplyNets.has(q.net!))) continue;
      const k = `${partBlock(t.x.g.part) ?? ''}\u0001${pairKey(t)}`;
      byNets.set(k, [...(byNets.get(k) ?? []), t]);
    }
    for (const list of byNets.values()) {
      for (let i = 0; i + 1 < list.length; i++) {
        const a = list[i]!, b = list[i + 1]!;
        const ax = a.vertical ? 1 : 0;
        const endOf = (t: typeof a, net: string) => t.ps.find((q) => q.net === net)!.at[ax];
        const nets = a.ps.map((q) => q.net!);
        // (Parts of different lengths can't share both ends: their supply ends level is enough.)
        const level = (n: string) => Math.abs(endOf(a, n) - endOf(b, n)) < E;
        const aligned = a.vertical === b.vertical && (nets.every(level) || nets.some((n) => supplyNets.has(n) && level(n)));
        if (!aligned) add({ rule: 5, kind: 'parallel-unaligned', severity: 'warning', message: `${a.x.g.part} and ${b.x.g.part} are in parallel but don't stand side by side with the same ends`, at: a.ps[0]!.at, block: partBlock(a.x.g.part) });
      }
    }

    // Rule 11: matched pairs. Transistors (B C E, or G D S) of the same component with joined
    // emitters (a long-tailed pair: emitters face each other) or joined bases (a mirror: bases
    // face each other), level with each other.
    const transistors = gates.flatMap((x) => {
      const names = new Set(x.pins.keys());
      const map = names.has('B') && names.has('C') && names.has('E') ? { b: 'B', c: 'C', e: 'E' }
        : names.has('G') && names.has('D') && names.has('S') && names.size === 3 ? { b: 'G', c: 'D', e: 'S' } : undefined;
      if (!map) return [];
      const net = (pin: string) => netOfPin.get(`${x.g.part}.${x.g.gate}.${pin}`);
      return [{ x, b: x.pins.get(map.b)!, e: x.pins.get(map.e)!, c: x.pins.get(map.c)!, nb: net(map.b), ne: net(map.e), nc: net(map.c) }];
    });
    const seen = new Set<string>();
    for (const a of transistors) {
      for (const b of transistors) {
        if (a === b || a.x.part.component !== b.x.part.component || seen.has(`${b.x.g.part}.${b.x.g.gate}`) || partBlock(a.x.g.part) !== partBlock(b.x.g.part)) continue;
        const ltp = a.ne && a.ne === b.ne && !supplyNets.has(a.ne) && a.nb !== b.nb && a.nc !== b.nc;
        const mirror = a.nb && a.nb === b.nb && !supplyNets.has(a.nb) && a.ne === b.ne && a.nc !== b.nc;
        if (!ltp && !mirror) continue;
        seen.add(`${a.x.g.part}.${a.x.g.gate}`);
        const what = ltp ? 'long-tailed pair' : 'mirror';
        const name = `${a.x.g.part}${a.x.g.gate.length > 1 || a.x.g.part === b.x.g.part ? a.x.g.gate : ''} and ${b.x.g.part}${b.x.g.gate.length > 1 || a.x.g.part === b.x.g.part ? b.x.g.gate : ''}`;
        const block = partBlock(a.x.g.part);
        if (Math.abs(a.b[1] - b.b[1]) > E) { add({ rule: 11, kind: 'pair-not-level', severity: 'warning', message: `${name} (a ${what}) aren't level with each other`, at: a.b, block }); continue; }
        const inward = (p: Pt, q: Pt, l: Pt, r: Pt) => Math.abs(p[0] - q[0]) < Math.abs(l[0] - r[0]) - E;
        if (ltp && !inward(a.e, b.e, a.b, b.b)) add({ rule: 11, kind: 'pair-facing', severity: 'warning', message: `${name}: in a long-tailed pair the emitters face each other`, at: a.e, block });
        if (mirror && !inward(a.b, b.b, a.e, b.e)) add({ rule: 11, kind: 'pair-facing', severity: 'warning', message: `${name}: in a mirror the bases face each other`, at: a.b, block });
      }
    }

    // Rule 5: parts in a block that go to the same supply share a row: their supply ends level
    // (the bias resistor level with the collector load, the bypass capacitor with the emitter
    // resistor).
    const rows = new Map<string, { part: string; y: number; at: Pt }[]>();
    for (const t of twoPin) {
      if (!t.vertical) continue;
      for (const q of t.ps) {
        if (!q.net || !supplyNets.has(q.net)) continue;
        const other = t.ps.find((o) => o !== q)!;
        if (other.net && supplyNets.has(other.net)) continue;
        const k = `${partBlock(t.x.g.part) ?? ''}\u0001${q.net}`;
        rows.set(k, [...(rows.get(k) ?? []), { part: t.x.g.part, y: q.at[1], at: q.at }]);
      }
    }
    for (const [k, list] of rows) {
      const ys = [...new Set(list.map((l) => l.y.toFixed(2)))];
      if (ys.length < 2) continue;
      const [block, net] = k.split('\u0001');
      const level = new Map<string, string[]>();
      for (const l of list) level.set(l.y.toFixed(2), [...(level.get(l.y.toFixed(2)) ?? []), l.part]);
      const groups = [...level.values()].map((g) => g.join(' ')).join(' | ');
      add({ rule: 5, kind: 'rail-rows', severity: 'warning', message: `the parts on ${net} stand at ${ys.length} different heights (${groups}); line their ${net} ends up`, at: list[0]!.at, block: block || undefined });
    }

    // Rule 7: within a group, parts on one supply share its symbol. Counted per block.
    const symbols = new Map<string, number>();
    for (const x of gates) {
      if (!x.supply) continue;
      const net = netOfPin.get(`${x.g.part}.${x.g.gate}.${x.supply.pin}`) ?? x.supply.pin;
      const si = pinsOn.find((q) => q.part === x.g.part && q.gate === x.g.gate)?.seg;
      const block = si !== undefined ? segBlock(si) : undefined;
      if (!block) continue;
      symbols.set(`${block}\u0001${net}`, (symbols.get(`${block}\u0001${net}`) ?? 0) + 1);
    }
    for (const [k, n] of symbols) {
      if (n < 2) continue;
      const [block, net] = k.split('\u0001');
      add({ rule: 7, kind: 'supply-symbols', severity: 'warning', message: `${block} uses ${n} ${net} symbols; join its ${net} parts on a rail with one`, block });
    }
    void crossings;
  }
  return out;
}

/** Counts by rule and kind, and by block: a short report. */
export function draftingReport(issues: DraftingIssue[]): string {
  const byKind = new Map<string, number>();
  for (const i of issues) byKind.set(`${i.rule} ${i.kind}`, (byKind.get(`${i.rule} ${i.kind}`) ?? 0) + 1);
  const byBlock = new Map<string, { e: number; w: number }>();
  for (const i of issues) {
    const b = byBlock.get(i.block ?? '(none)') ?? { e: 0, w: 0 };
    if (i.severity === 'error') b.e++; else b.w++;
    byBlock.set(i.block ?? '(none)', b);
  }
  const lines = ['rule  kind               count'];
  for (const [k, n] of [...byKind].sort((a, b) => Number(a[0].split(' ')[0]) - Number(b[0].split(' ')[0]) || a[0].localeCompare(b[0]))) {
    const [rule, kind] = k.split(' ');
    lines.push(`${rule!.padEnd(4)}  ${kind!.padEnd(17)}  ${n}`);
  }
  lines.push('', 'block                errors  warnings');
  for (const [b, c] of [...byBlock].sort((a, b) => a[0].localeCompare(b[0]))) lines.push(`${b.padEnd(20)} ${String(c.e).padStart(6)}  ${String(c.w).padStart(8)}`);
  const e = issues.filter((i) => i.severity === 'error').length;
  lines.push('', `${e} errors, ${issues.length - e} warnings`);
  return lines.join('\n');
}
