// Test runner: bundles every *.test.ts under tests/ with esbuild (already installed with Vite, so nothing new
// to install) and runs the bundles with Node's built-in test runner.
//   npm test                 every test
//   npm test -- snapshots    only test files whose path contains "snapshots"
import { build } from "esbuild";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));   // decodes spaces in the path ("Edge Finder")
const filter = process.argv[2] || "";
const walk = (d) => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
// .test.mjs files are the shared probability engine's own tests (tests/probability), run against the vendored
// source: "edge-finder-probability" resolves to src/vendor/probability.
const files = walk(join(root, "tests")).filter((f) => /\.test\.m?[jt]s$/.test(f) && f.includes(filter));
if (!files.length) { console.error(`No test files match "${filter}".`); process.exit(1); }

const out = mkdtempSync(join(tmpdir(), "ef-tests-"));
try {
  await build({ entryPoints: files, bundle: true, platform: "node", format: "esm", outdir: out, outbase: root, logLevel: "error", sourcemap: "inline", jsx: "automatic", loader: { ".css": "empty" }, alias: { "edge-finder-probability": join(root, "src/vendor/probability/index.ts") } });
  const bundles = files.map((f) => join(out, relative(root, f)).replace(/\.m?[jt]s$/, ".js"));
  const r = spawnSync(process.execPath, ["--test", ...bundles], { stdio: "inherit" });
  process.exitCode = r.status ?? 1;
} finally {
  rmSync(out, { recursive: true, force: true });
}
