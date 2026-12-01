/* Picks Optimizer worker: runs the search and the engine off the page thread (a 12-pick card enumerates 4,096
   outcomes per candidate and can take a second or two). */
import { runEvaluate, runOptimize, type EvaluateRequest, type OptimizeRequest } from "./run";

self.onmessage = (ev: MessageEvent<{ id: number; req: OptimizeRequest | EvaluateRequest }>) => {
  const { id, req } = ev.data;
  try {
    const res = req.kind === "optimize" ? runOptimize(req) : runEvaluate(req);
    (self as unknown as Worker).postMessage({ id, ok: true, res });
  } catch (e) {
    (self as unknown as Worker).postMessage({ id, ok: false, error: String((e as Error).message || e) });
  }
};
