// A placement worker (edit/autoplace.ts, run by app/place-jobs.ts): does one stage at a time,
// an annealing run, the routing check of one candidate or the refining of the best, so a pool of them can share the work.
// Keeps the last project it read, as every request for one placement sends the same text.

import { annealRun, measurePlan, refinePlacement, type AnnealResult, type AutoplaceOptions, type PlacementPlan, type RoutedMeasures } from '../edit/autoplace';
import { readProject } from '../model/file';
import { DEFAULT_PLACEMENT_RULES } from '../model/placement';
import type * as O from '../model/types';

type Opts = Omit<AutoplaceOptions, 'progress'>;
export type PlaceRequest =
  | { kind: 'anneal'; id: number; text: string; opts: Opts; run: number }
  | { kind: 'measure'; id: number; text: string; opts: Opts; plan: PlacementPlan }
  | { kind: 'refine'; id: number; text: string; opts: Opts; plan: PlacementPlan };
export type PlaceReply =
  | { kind: 'tick'; id: number; fraction: number }
  | { kind: 'annealed'; id: number; result: AnnealResult | undefined }
  | { kind: 'measured'; id: number; measures: RoutedMeasures }
  | { kind: 'refined'; id: number; plan: PlacementPlan }
  | { kind: 'error'; id: number; message: string };

let last: { text: string; project: O.Project } | undefined;
const projectOf = (text: string) => (last?.text === text ? last.project : (last = { text, project: readProject(text) }).project);

self.onmessage = (e: MessageEvent<PlaceRequest>) => {
  const post = (r: PlaceReply) => (self as unknown as { postMessage(m: PlaceReply): void }).postMessage(r);
  const q = e.data;
  try {
    if (q.kind === 'anneal') {
      const result = annealRun(projectOf(q.text), DEFAULT_PLACEMENT_RULES, q.opts, q.run, (fraction) => post({ kind: 'tick', id: q.id, fraction }));
      post({ kind: 'annealed', id: q.id, result });
    } else if (q.kind === 'refine') {
      const plan = refinePlacement(projectOf(q.text), DEFAULT_PLACEMENT_RULES, q.opts, q.plan, (fraction) => post({ kind: 'tick', id: q.id, fraction }));
      post({ kind: 'refined', id: q.id, plan });
    } else {
      post({ kind: 'measured', id: q.id, measures: measurePlan(projectOf(q.text), DEFAULT_PLACEMENT_RULES, q.opts, q.plan) });
    }
  } catch (err) {
    post({ kind: 'error', id: q.id, message: err instanceof Error ? err.message : String(err) });
  }
};
