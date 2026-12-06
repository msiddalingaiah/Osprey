// Placing in the app: the stages of edit/autoplace.ts shared out across a pool of workers
// (app/place-worker.ts), one per core but one, so the annealing runs go at once. Then the
// candidates' routing checks the same way, and the best plan is picked (and refined in one
// worker if it leaves connections unrouted). Reports progress as a
// fraction (the runs are most of the work) and can be cancelled (the workers are stopped;
// nothing is applied).

import {
  candidatePlans, pickPlan, placementRuns, rankPlans,
  type AnnealResult, type AutoplaceOptions, type PlacementPlan, type RoutedMeasures,
} from '../edit/autoplace';
import { readProject } from '../model/file';
import { DEFAULT_PLACEMENT_RULES } from '../model/placement';
import type { PlaceReply, PlaceRequest } from './place-worker';

type Opts = Omit<AutoplaceOptions, 'progress'>;

/** Of the whole job, the shares the annealing runs and the routing checks take (refining the rest). */
const ANNEAL_SHARE = 0.8, MEASURE_SHARE = 0.1;

export interface PlaceProgress {
  /** 0–1. */
  fraction: number;
  /** What is going on, for a person. */
  what: string;
}

export class PlaceJob {
  private workers: Worker[] = [];
  private cancelled = false;
  private reject?: (e: Error) => void;
  readonly done: Promise<PlacementPlan | undefined>;

  /**
   * Start placing the project `text`. `makeWorker` makes a worker (the app's Vite worker URL);
   * `size` is how many to use (default: one per core but one, at least two, at most the runs).
   */
  constructor(private readonly text: string, opts: Opts, makeWorker: () => Worker, onProgress: (p: PlaceProgress) => void, size?: number) {
    const project = readProject(text);
    const rules = DEFAULT_PLACEMENT_RULES;
    const runs = placementRuns(project, rules, opts);
    const cores = typeof navigator !== 'undefined' && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 2;
    // One worker per core but one (the page's), and two on a two-core machine: the page is idle
    // while they work.
    const n = Math.max(1, Math.min(runs || 1, size ?? Math.max(2, cores - 1)));
    this.done = new Promise((resolve, reject) => {
      this.reject = reject;
      if (!runs) return resolve(undefined);
      for (let i = 0; i < n; i++) this.workers.push(makeWorker());
      // Runs: each worker takes the next run when it finishes one.
      const results: (AnnealResult | undefined)[] = new Array(runs);
      const runDone = new Array<number>(runs).fill(0);
      let next = 0;
      let id = 0;
      const report = (what: string, measured = 0, refined = 0) => {
        const ann = runDone.reduce((a, b) => a + b, 0) / runs;
        onProgress({ fraction: Math.min(1, ANNEAL_SHARE * ann + MEASURE_SHARE * measured + (1 - ANNEAL_SHARE - MEASURE_SHARE) * refined), what });
      };
      // Refining the best plan, when it leaves connections unrouted, in one worker.
      const refine = (best: PlacementPlan | undefined) => {
        if (!best?.routed?.left?.length) {
          report('Placing: done', 1, 1);
          this.stop();
          return resolve(best);
        }
        const w = this.workers[0]!;
        const what = 'Placing: moving parts to route what is left';
        w.onmessage = (e: MessageEvent<PlaceReply>) => {
          const r = e.data;
          if (this.cancelled) return;
          if (r.kind === 'error') return fail(r.message);
          if (r.kind === 'tick') return report(what, 1, r.fraction);
          if (r.kind !== 'refined') return;
          report('Placing: done', 1, 1);
          this.stop();
          resolve(r.plan);
        };
        report(what, 1, 0);
        w.postMessage({ kind: 'refine', id: ++id, text: this.text, opts, plan: best } satisfies PlaceRequest);
      };
      const fail = (message: string) => {
        this.stop();
        reject(new Error(message));
      };
      const annealing = () => `Placing: ${runDone.filter((d) => d >= 1).length} of ${runs} runs done (${n} at once)`;
      const afterRuns = () => {
        const plans = candidatePlans(project, rules, opts, results.filter((r): r is AnnealResult => !!r));
        if (!rankPlans(opts, runs, plans.length)) {
          this.stop();
          return resolve(plans[0]);
        }
        // Routing checks, shared out the same way.
        const measures: RoutedMeasures[] = new Array(plans.length);
        let given = 0, got = 0;
        const give = (w: Worker) => {
          if (given >= plans.length) return;
          const k = given++;
          const req: PlaceRequest = { kind: 'measure', id: ++id, text: this.text, opts, plan: plans[k]! };
          w.onmessage = (e: MessageEvent<PlaceReply>) => {
            const r = e.data;
            if (this.cancelled) return;
            if (r.kind === 'error') return fail(r.message);
            if (r.kind !== 'measured') return;
            measures[k] = r.measures;
            got++;
            report(`Placing: routing the results to choose, ${got} of ${plans.length}`, got / plans.length);
            if (got === plans.length) return refine(pickPlan(plans, measures));
            give(w);
          };
          w.postMessage(req);
        };
        report(`Placing: routing the results to choose, 0 of ${plans.length}`, 0);
        for (const w of this.workers) give(w);
      };
      const take = (w: Worker) => {
        if (next >= runs) return;
        const k = next++;
        const req: PlaceRequest = { kind: 'anneal', id: ++id, text: this.text, opts, run: k };
        w.onmessage = (e: MessageEvent<PlaceReply>) => {
          const r = e.data;
          if (this.cancelled) return;
          if (r.kind === 'error') return fail(r.message);
          if (r.kind === 'tick') {
            runDone[k] = r.fraction;
            return report(annealing());
          }
          if (r.kind !== 'annealed') return;
          runDone[k] = 1;
          results[k] = r.result;
          report(annealing());
          if (runDone.every((d) => d >= 1)) return afterRuns();
          take(w);
        };
        w.onerror = (e) => fail(e.message || 'the placement worker failed');
        w.postMessage(req);
      };
      report(annealing());
      for (const w of this.workers) take(w);
    });
  }

  /** Stop: the workers end, and `done` rejects with "cancelled". */
  cancel(): void {
    if (this.cancelled) return;
    this.stop();
    this.reject?.(new Error('cancelled'));
  }

  private stop(): void {
    this.cancelled = true;
    for (const w of this.workers) w.terminate();
    this.workers = [];
  }
}
