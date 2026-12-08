// Place from a constructed start, placement hints (flow:, short:) from block descriptions, and
// incremental scoring that matches the full score.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Editor } from '../src/app/editor';
import { placementModel } from '../src/edit/autoplace';
import { parseDescription, resolveDescription, type Source } from '../src/gen/description';
import { generateProject } from '../src/gen/layout';
import { readProject, writeProject } from '../src/model/file';

const samples = join(__dirname, '..', 'samples');
const read = (f: string) => readFileSync(join(samples, f), 'utf8');

/** Generate a project from a block description (the wwvbfind2 sample's library). */
function generate(text: string) {
  const { description, problems: parsed } = parseDescription(text);
  const lib = readProject(read('osprey/wwvbfind2.osprey')).library;
  const sources: Source[] = [{ name: 'wwvbfind2.osprey', library: lib }];
  const r = resolveDescription(description, sources);
  return { project: r.resolved && generateProject(r.resolved), problems: [...parsed, ...r.problems] };
}

const seeded = (seed: number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

describe('placement hints in block descriptions', () => {
  it('reads flow: and short: lines into the board', () => {
    const { project, problems } = generate(read('blocks/wwvbfind2.blocks').replace(/^use .*$/m, ''));
    expect(problems.filter((p) => p.severity === 'error')).toEqual([]);
    expect(project!.board!.placement).toEqual({
      flow: [['Preamp/Input'], ['Preamp/Amp', 'Preamp'], ['Preamp/Buffer'], ['MCU/ADC-bias'], ['MCU'], ['Oscillator'], ['Power']],
      short: ['Q1.G', 'Q3.G', 'SRC1', 'TANK', 'DET', 'ADC', 'CLK'],
    });
    // And they survive saving.
    expect(readProject(writeProject(project!)).board!.placement).toEqual(project!.board!.placement);
  });

  it('warns about blocks, nets and pins that do not exist, and rejects a one-stage flow', () => {
    const base = read('blocks/wwvbfind2.blocks').replace(/^use .*$/m, '').replace(/^flow:.*$/m, '').replace(/^short:.*$/m, '');
    const w = generate(base + '\nflow: Preamp -> Nowhere\nshort: NOSUCH Q1.G\n').problems.filter((p) => p.kind === 'hint').map((p) => p.message);
    expect(w).toEqual(['flow: no block Nowhere', 'short: NOSUCH is neither a net nor a part\'s pin']);
    expect(parseDescription('flow: Preamp\n').problems.map((p) => p.severity)).toEqual(['error']);
  });
});

describe('constructed starts', () => {
  // The generated wwvbfind2 with its hints: stages in order along the board.
  it('puts the flow stages in order along the board', () => {
    const { project } = generate(read('blocks/wwvbfind2.blocks').replace(/^use .*$/m, ''));
    const m = placementModel(project!)!;
    const block = new Map(project!.parts.map((p) => [p.name, p.attributes?.BLOCK ?? '']));
    for (const seed of [1, 2]) {
      const s = m.construct(m.start, seeded(seed));
      const mean = (b: string) => {
        const xs = m.units.flatMap((u, i) => (block.get(u.parts[0]!) === b ? [s.x[i]!] : []));
        return xs.reduce((a, x) => a + x, 0) / xs.length;
      };
      const order = ['Preamp/Input', 'Preamp/Buffer', 'MCU', 'Oscillator'].map(mean);
      const up = order.every((x, k) => k === 0 || x > order[k - 1]!), down = order.every((x, k) => k === 0 || x < order[k - 1]!);
      expect(up || down, `seed ${seed}: ${order.map((x) => x.toFixed(1)).join(' ')}`).toBe(true);
    }
  });

  it('places again with a new seed to a new layout, and the same seed to the same one', () => {
    const at = (seed: number) => {
      const p = readProject(read('osprey/wwvbfind.osprey'));
      new Editor(p, () => {}).autoplace(undefined, { runs: 1, movesPerPart: 100, rank: false, seed });
      return p.board!.footprints.map((f) => `${f.part}@${f.at.join(',')}`).join(' ');
    };
    const a = at(3);
    expect(at(3)).toBe(a);
    expect(at(4)).not.toBe(a);
  }, 60_000);
});

describe('incremental scoring', () => {
  it('gives the same scores as scoring the whole board, move after move', () => {
    for (const f of ['osprey/wwvbfind.osprey', 'osprey/wwvbfind2-hand.osprey']) {
      const m = placementModel(readProject(read(f)))!;
      const c = m.cacheOf(m.start);
      const rng = seeded(11);
      const movable = m.units.map((u, i) => (u.fixed ? -1 : i)).filter((i) => i >= 0);
      for (let it = 0; it < 300; it++) {
        const nxt = { x: [...c.s.x], y: [...c.s.y], r: [...c.s.r] };
        const i = movable[Math.floor(rng() * movable.length)]!;
        const moved = [i];
        const k = rng();
        if (k < 0.6) { nxt.x[i]! += (rng() * 2 - 1) * 3; nxt.y[i]! += (rng() * 2 - 1) * 3; }
        else if (k < 0.85) nxt.r[i] = m.units[i]!.rots[Math.floor(rng() * m.units[i]!.rots.length)]!;
        else {
          const j = movable[Math.floor(rng() * movable.length)]!;
          if (j !== i) {
            [nxt.x[i], nxt.x[j]] = [nxt.x[j]!, nxt.x[i]!];
            [nxt.y[i], nxt.y[j]] = [nxt.y[j]!, nxt.y[i]!];
            moved.push(j);
          }
        }
        const mv = m.moveScore(c, nxt, moved, true);
        const ref = m.score(nxt);
        for (const key of Object.keys(ref) as (keyof typeof ref)[]) expect(mv.score[key], `${f} move ${it}: ${key}`).toBeCloseTo(ref[key], 6);
        if (rng() < 0.5) m.commit(c, mv);
      }
    }
  }, 120_000);
});
