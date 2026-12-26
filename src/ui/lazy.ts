/* React.lazy with one recovery: after a new deploy, a page left open may ask for a chunk file that no longer exists.
   Then it reloads once to pick up the new version instead of showing an error (2026-12-26). */
import React from "react";

const KEY = "ef_lazy_reload_v1";
export function lazyPage<T extends React.ComponentType<any>>(load: () => Promise<{ default: T }>) {
  return React.lazy(() => load().then((m) => { try { sessionStorage.removeItem(KEY); } catch { /* ignore */ } return m; }, (err) => {
    let tried = false;
    try { tried = sessionStorage.getItem(KEY) === "1"; sessionStorage.setItem(KEY, "1"); } catch { /* ignore */ }
    if (!tried) { location.reload(); return new Promise<{ default: T }>(() => {}); }
    throw err;
  }));
}
