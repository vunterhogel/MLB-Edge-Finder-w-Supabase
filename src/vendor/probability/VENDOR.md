# edge-finder-probability (vendored)

ChatGPT's shared probability, joint-scenario and portfolio engine, **v1.4.0** (milestones 1-4), copied here
unchanged from `edge-finder-optimizer-revision/src` on 2026-12-01. Zero runtime dependencies.

- **Do not edit these files in place.** A new engine version replaces the whole folder. Edge Finder code
  lives in `src/optimizer/` and only imports from `index.ts`.
- **Fingerprint:** `cd src/vendor/probability && sha256sum *.ts | sha256sum` starts with `ba1d9c0b6433cc69`
  (the `.ts` files only; this note and `tsconfig.json` are ours).
- **Strict typecheck (the package's own settings):** `npx tsc -p src/vendor/probability/tsconfig.json`.
- **Its own tests** run in `npm test`: `tests/probability/*.test.mjs` are the package's tests (all but the
  prototype tests), with `edge-finder-probability` resolved to this folder by `tools/run-tests.mjs`.

What Edge Finder uses: identities (`identifySelection`, `identifyQuote`), the source policy
(`selectProbabilitySource`, `DEFAULT_POLICY`), `generateCombinations`, `settleWager`, `analyzeCard` (all-legs-play
population, exact or exact EV plus seeded sampled risk) and `planCardQuoteRefresh`.
