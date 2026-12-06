// Placing across workers (app/place-jobs.ts): the same plan as placing in one go
// (computePlacement), progress that only goes up and ends at 1, and Cancel. The workers here
// are stand-ins that run each request in this thread, as app/place-worker.ts does in its own.

import { describe, expect, it } from 'vitest';
import { PlaceJob, type PlaceProgress } from '../src/app/place-jobs';
import type { PlaceReply, PlaceRequest } from '../src/app/place-worker';
import { annealRun, computePlacement, measurePlan, refinePlacement } from '../src/edit/autoplace';
import { readProject } from '../src/model/file';
import { DEFAULT_PLACEMENT_RULES } from '../src/model/placement';
import { unroutedSample } from './unrouted';

/** A stand-in worker: answers each request a moment later, in this thread. */
class FakeWorker {
  onmessage: ((e: MessageEvent<PlaceReply>) => void) | null = null;
  onerror: ((e: ErrorEvent) => void) | null = null;
  terminated = false;
  postMessage(q: PlaceRequest): void {
    setTimeout(() => {
      if (this.terminated) return;
      const reply = (r: PlaceReply) => { if (!this.terminated) this.onmessage?.({ data: r } as MessageEvent<PlaceReply>); };
      const p = readProject(q.text);
      if (q.kind === 'anneal') reply({ kind: 'annealed', id: q.id, result: annealRun(p, DEFAULT_PLACEMENT_RULES, q.opts, q.run, (fraction) => reply({ kind: 'tick', id: q.id, fraction })) });
      else if (q.kind === 'refine') reply({ kind: 'refined', id: q.id, plan: refinePlacement(p, DEFAULT_PLACEMENT_RULES, q.opts, q.plan, (fraction) => reply({ kind: 'tick', id: q.id, fraction })) });
      else reply({ kind: 'measured', id: q.id, measures: measurePlan(p, DEFAULT_PLACEMENT_RULES, q.opts, q.plan) });
    }, 0);
  }
  terminate(): void {
    this.terminated = true;
  }
}

const SAMPLE = unroutedSample('wwvbfind');
const OPTS = { runs: 3, movesPerPart: 60, rank: true };

describe('placing across workers', () => {
  it('gives the plan placing in one go gives, whatever the number of workers', { timeout: 120000 }, async () => {
    const one = computePlacement(readProject(SAMPLE), DEFAULT_PLACEMENT_RULES, OPTS);
    for (const size of [1, 3]) {
      const seen: PlaceProgress[] = [];
      const job = new PlaceJob(SAMPLE, OPTS, () => new FakeWorker() as unknown as Worker, (p) => seen.push(p), size);
      const plan = await job.done;
      expect(plan).toEqual(one);
      for (let i = 1; i < seen.length; i++) expect(seen[i]!.fraction).toBeGreaterThanOrEqual(seen[i - 1]!.fraction - 1e-9);
      expect(seen.at(-1)!.fraction).toBeCloseTo(1, 6);
    }
  });

  it('cancels: the workers stop and nothing comes back', async () => {
    const workers: FakeWorker[] = [];
    const job = new PlaceJob(SAMPLE, OPTS, () => { const w = new FakeWorker(); workers.push(w); return w as unknown as Worker; }, () => {}, 2);
    job.cancel();
    await expect(job.done).rejects.toThrow('cancelled');
    expect(workers.length).toBe(2);
    expect(workers.every((w) => w.terminated)).toBe(true);
  });
});
