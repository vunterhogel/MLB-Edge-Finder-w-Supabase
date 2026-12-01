// Runs a TypeScript tool (e.g. tools/replay/nba-season.ts) against the app's own source: bundles it with esbuild
// (installed with Vite, nothing new to install) and runs it with Node. Arguments after the file pass through.
//   node tools/run-ts.mjs tools/replay/nba-season.ts --season 2027
import { build } from "esbuild";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const [entry, ...args] = process.argv.slice(2);
if (!entry) { console.error("usage: node tools/run-ts.mjs <file.ts> [args]"); process.exit(1); }
const out = mkdtempSync(join(tmpdir(), "ef-tool-"));
try {
  const file = join(out, "tool.mjs");
  await build({ entryPoints: [resolve(entry)], bundle: true, platform: "node", format: "esm", outfile: file, logLevel: "error", jsx: "automatic", loader: { ".css": "empty" },
    banner: { js: "import { createRequire as __cr } from 'module'; const require = __cr(import.meta.url);" } });
  const r = spawnSync(process.execPath, ["--max-old-space-size=4096", file, ...args], { stdio: "inherit" });
  process.exitCode = r.status ?? 1;
} finally {
  rmSync(out, { recursive: true, force: true });
}
