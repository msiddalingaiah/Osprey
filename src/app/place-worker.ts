// Placement in a worker (edit/autoplace.ts computePlacement), so the app stays responsive while
// the annealing runs and the results are routed. Gets the project as text and the options;
// posts progress, then the plan (or an error). The app applies the plan as one undo step.

import { computePlacement, type AutoplaceOptions, type PlacementPlan } from '../edit/autoplace';
import { readProject } from '../model/file';

export interface PlaceRequest { text: string; opts: Omit<AutoplaceOptions, 'progress'> }
export type PlaceReply =
  | { kind: 'progress'; done: number; of: number; what: string }
  | { kind: 'done'; plan: PlacementPlan | undefined }
  | { kind: 'error'; message: string };

self.onmessage = (e: MessageEvent<PlaceRequest>) => {
  const post = (r: PlaceReply) => (self as unknown as { postMessage(m: PlaceReply): void }).postMessage(r);
  try {
    const project = readProject(e.data.text);
    const plan = computePlacement(project, undefined, {
      ...e.data.opts,
      progress: (done, of, what) => post({ kind: 'progress', done, of, what }),
    });
    post({ kind: 'done', plan });
  } catch (err) {
    post({ kind: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};
