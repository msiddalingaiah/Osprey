// The drafting check (src/gen/drafting.ts): what it finds on hand drawings, on deliberately
// broken ones, and on generated sheets, whose counts are ceilings to lower as the generator
// learns the rules (docs/drafting-rules.md).

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkDrafting, type DraftingIssue } from '../src/gen/drafting';
import { parseDescription, resolveDescription } from '../src/gen/description';
import { generateProject } from '../src/gen/layout';
import { readLibrary, readProject } from '../src/model/file';
import type * as O from '../src/model/types';

const ROOT = join(__dirname, '..');
const read = (...p: string[]) => readFileSync(join(ROOT, ...p), 'utf8');
const load = (...p: string[]) => readProject(read(...p));
const count = (issues: DraftingIssue[], f: (i: DraftingIssue) => boolean) => issues.filter(f).length;
const kinds = (issues: DraftingIssue[]) => new Set(issues.map((i) => i.kind));

describe('drafting check', { timeout: 60000 }, () => {
  it('finds no errors in the hand-drawn subcircuits', () => {
    const issues = checkDrafting(load('samples', 'schematics', 'subcircuits-hand.osprey'));
    expect(count(issues, (i) => i.severity === 'error')).toBe(0);
  });

  it("finds wwvbfind2's one four-way junction, at the oscillator's inverter output", () => {
    const issues = checkDrafting(load('samples', 'osprey', 'wwvbfind2.osprey'));
    const errors = issues.filter((i) => i.severity === 'error');
    expect(errors.map((i) => [i.rule, i.kind, i.block])).toEqual([[1, 'four-way', 'Oscillator']]);
  });

  it('finds an op-amp turned upside down, and a ground symbol pointing up', () => {
    const p = load('samples', 'schematics', 'subcircuits-hand.osprey');
    const sheet = p.schematic!.sheets[0]!;
    const opampComponents = new Set(p.library.components.filter((c) => c.gates.some((g) => g.symbol.endsWith('/OPAMP1'))).map((c) => c.id));
    const opamp = p.parts.find((x) => opampComponents.has(x.component))!;
    const opampGate = p.library.components.find((c) => c.id === opamp.component)!.gates.find((g) => g.symbol.endsWith('/OPAMP1'))!.name;
    for (const g of sheet.gates) if (g.part === opamp.name && g.gate === opampGate) g.rot = ((g.rot ?? 0) + 180) % 360;
    const ground = sheet.gates.find((g) => p.parts.find((x) => x.name === g.part)?.component.endsWith('/GND'))!;
    ground.rot = ((ground.rot ?? 0) + 180) % 360;
    const issues = checkDrafting(p);
    expect(issues.some((i) => i.kind === 'opamp-inputs' && i.message.startsWith(opamp.name))).toBe(true);
    expect(issues.some((i) => i.kind === 'device-turned' && i.message.startsWith(opamp.name))).toBe(true);
    expect(issues.some((i) => i.kind === 'supply-direction' && i.message.includes(ground.part))).toBe(true);
  });

  it('finds a wire of one net run along a wire of another', () => {
    const p = load('samples', 'osprey', 'wwvbfind2.osprey');
    const [a, b] = p.nets.filter((n) => n.segments?.some((s) => s.wires.length)).slice(0, 2) as [O.Net, O.Net];
    const w = a.segments!.find((s) => s.wires.length)!.wires[0]!;
    b.segments!.find((s) => s.wires.length)!.wires.push({ ...w, line: [[...w.line[0]], [...w.line[1]]] });
    expect(kinds(checkDrafting(p)).has('overlap')).toBe(true);
  });

  // Ceilings a little above what the generator draws today: lower them as it improves.
  const sources = [
    { name: 'wwvbfind2.osprey', library: load('samples', 'osprey', 'wwvbfind2.osprey').library },
    { name: 'madhu.ospreylib', library: readLibrary(read('samples', 'osprey', 'madhu.ospreylib')).library },
  ];
  const generate = (text: string) => generateProject(resolveDescription(parseDescription(text).description, sources).resolved!);

  it('checks the generated wwvbfind2', () => {
    const issues = checkDrafting(generate(read('samples', 'blocks', 'wwvbfind2.blocks')));
    // Today: in the MCU block, VCC and CLK wires end on the GND wire past the UPDI header.
    expect(count(issues, (i) => i.severity === 'error')).toBeLessThanOrEqual(2);
    expect(count(issues, (i) => i.rule === 5)).toBeLessThanOrEqual(3);
    expect(count(issues, (i) => i.rule === 7)).toBeLessThanOrEqual(10);
  });

  // Single-transistor stages are drawn from the stage template (BlockPlacement.placeStage): the
  // bias resistors level with the loads, a bypass capacitor's ground end with the emitter
  // resistor's, a tank's output from its far side.
  it('draws single-transistor stages from the template, with nothing out of line', () => {
    const issues = checkDrafting(generate(read('samples', 'schematics', 'subcircuits.blocks')));
    for (const block of ['CE-amp', 'LC-tank']) {
      expect(issues.filter((i) => i.block === block && (i.rule === 5 || i.severity === 'error')).map((i) => i.message)).toEqual([]);
    }
  });

  it('checks the generated subcircuits', () => {
    const issues = checkDrafting(generate(read('samples', 'schematics', 'subcircuits.blocks')));
    expect(count(issues, (i) => i.severity === 'error')).toBeLessThanOrEqual(1);
    expect(count(issues, (i) => i.rule === 5)).toBeLessThanOrEqual(33);
    expect(count(issues, (i) => i.rule === 7)).toBeLessThanOrEqual(31);
    // (Diff-pair's routing moves a crossing or so with where the band puts it on the sheet.)
    expect(count(issues, (i) => i.rule === 8)).toBeLessThanOrEqual(47);
    expect(count(issues, (i) => i.rule === 10)).toBeLessThanOrEqual(50);
    expect(count(issues, (i) => i.rule === 11)).toBeLessThanOrEqual(3);
  });
});
