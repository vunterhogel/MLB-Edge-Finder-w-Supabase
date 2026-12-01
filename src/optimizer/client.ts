/* Picks Optimizer: talks to the worker. Only the newest request's answer is used; if a worker can't start, the
   run happens on the page instead. */
import { runEvaluate, runOptimize, type EvaluateRequest, type EvaluateResponse, type OptimizeRequest, type OptimizeResponse } from "./run";

let worker: Worker | null = null;
let failed = false;
let seq = 0;
const waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

function getWorker(): Worker | null {
  if (worker || failed) return worker;
  try {
    worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (ev) => {
      const w = waiting.get(ev.data.id);
      if (!w) return;
      waiting.delete(ev.data.id);
      if (ev.data.ok) w.resolve(ev.data.res); else w.reject(new Error(ev.data.error));
    };
    worker.onerror = () => { failed = true; worker = null; for (const w of waiting.values()) w.reject(new Error("worker-failed")); waiting.clear(); };
  } catch { failed = true; worker = null; }
  return worker;
}
function call<T>(req: OptimizeRequest | EvaluateRequest): Promise<T> {
  const w = getWorker();
  const local = () => Promise.resolve((req.kind === "optimize" ? runOptimize(req) : runEvaluate(req)) as T);
  if (!w) return new Promise((r) => setTimeout(r, 0)).then(local);
  const id = ++seq;
  return new Promise<T>((resolve, reject) => {
    waiting.set(id, { resolve: resolve as (v: unknown) => void, reject });
    w.postMessage({ id, req });
  }).catch((e) => (e.message === "worker-failed" ? local() : Promise.reject(e)));
}
export const optimize = (req: OptimizeRequest) => call<OptimizeResponse>(req);
export const evaluate = (req: EvaluateRequest) => call<EvaluateResponse>(req);
