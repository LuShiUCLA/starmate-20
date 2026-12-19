# Open Checks (NOT RUN)

This file tracks every gate check that is currently `NOT RUN` because the project's `Default Gemini Key` is on the free tier (20 requests/day limit on `gemini-4-hydrogen`, returning HTTP `429 RESOURCE_EXHAUSTED`).

All other checks—including every deterministic check and every live `VERIFIER_MODEL` (`gemini-decision-1`) check (`VERIFY-01`, `LIVE-07`, `PLAN-06`)—run and pass.

Once the paid Gemini API key is active, run the exact commands and `#/selfcheck` actions below to close every open check.

| Check ID | Stage | Why NOT RUN | Exact way to run it later |
| --- | --- | --- | --- |
| `CHAT-01` | Stage 3 | `CHAT_MODEL` (`gemini-4-hydrogen`) returned HTTP 429 daily quota limit | 1) Run `npm test` (executes all 24 stored `route === "chat"` golden tests in `tests/stage3.test.ts`), **or** 2) Open `#/selfcheck` in the browser and click **Run conversation checks** (rows `g-01` through `g-24`). |
| `CHAT-02` | Stage 3 | `CHAT_MODEL` (`gemini-4-hydrogen`) returned HTTP 429 daily quota limit | Computed from the same 24 live `route === "chat"` runs: run `npm test` (verifies `Unsourced items shown to the user: 0`) or click **Run conversation checks** on `#/selfcheck` and confirm the top counter `Unsourced items shown to the user` stays `0`. |
| `CHAT-06` | Stage 3 | `CHAT_MODEL` (`gemini-4-hydrogen`) returned HTTP 429 daily quota limit | Verified automatically by the 24 live `route === "chat"` runs in `npm test` (`tests/stage3.test.ts`) and **Run conversation checks** on `#/selfcheck` (checks reply locale and Traditional vs. Simplified Chinese script on every `zh-Hant` and `zh-Hans` test). |
| `TRANS-01` | Stage 3 | `CHAT_MODEL` (`gemini-4-hydrogen`) returned HTTP 429 daily quota limit | 1) Run `npm test` (executes `checkTrans01` inside `runAllBuildChecks` and writes `.selfcheck-build-results.json`), **or** 2) Open `#/selfcheck` and click **Run build checks** (check row `TRANS-01`). |
| `LIVE-01` | Stage 4 | `CHAT_MODEL` (`gemini-4-hydrogen`) returned HTTP 429 daily quota limit | 1) Run `npm test` (executes all 3 stored `route === "live"` golden tests `live-01`, `live-02`, `live-03` in `tests/stage4.test.ts`), **or** 2) Open `#/selfcheck` and click **Run conversation checks** (rows `live-01`, `live-02`, `live-03`). |
| `LIVE-02` | Stage 4 | `CHAT_MODEL` (`gemini-4-hydrogen`) returned HTTP 429 daily quota limit | Computed from the same 3 live `route === "live"` runs in `npm test` (`tests/stage4.test.ts`) and **Run conversation checks** on `#/selfcheck`: confirm `Unsourced items shown to the user` stays `0` across all live items. |
| `LIVE-06` | Stage 4 | `CHAT_MODEL` (`gemini-4-hydrogen`) returned HTTP 429 daily quota limit | 1) Run `npm test` (executes `checkLive06` inside `runAllBuildChecks` against the Spanish/Chinese test page and writes `.selfcheck-build-results.json`), **or** 2) Open `#/selfcheck` and click **Run build checks** (check row `LIVE-06`). |
| `WEB-01` | Stage 4 | `CHAT_MODEL` (`gemini-4-hydrogen`) returned HTTP 429 daily quota limit | 1) Run `npm test` (executes both stored `route === "search"` golden tests `search-01` and `search-02` in `tests/stage4.test.ts`), **or** 2) Open `#/selfcheck` and click **Run conversation checks** (rows `search-01`, `search-02`). |
| `PLAN-07` | Stage 5 | `CHAT_MODEL` (`gemini-4-hydrogen`) returned HTTP 429 daily quota limit | 1) Run `npm test` (executes all 5 stored `route === "plan"` golden tests `plan-01` through `plan-05` in `tests/stage5.test.ts`), **or** 2) Open `#/selfcheck` and click **Run conversation checks** (rows `plan-01` through `plan-05`). |
| `PLAN-08` | Stage 5 | `CHAT_MODEL` (`gemini-4-hydrogen`) returned HTTP 429 daily quota limit | Computed from the same 5 live `route === "plan"` runs in `npm test` (`tests/stage5.test.ts`) and **Run conversation checks** on `#/selfcheck`: confirm `Unsourced items shown to the user` stays `0` across all 5 plans. |
| `NEARBY-01` | Stage 7 | `CHAT_MODEL` (`gemini-4-hydrogen`) returned HTTP 429 daily quota limit | 1) Run `npm test` (executes `checkNearby01` inside `runAllBuildChecks` for a KB category via `handleNearbyRequest` and writes `.selfcheck-build-results.json`), **or** 2) Open `#/selfcheck` and click **Run build checks** (check row `NEARBY-01`). |

## One-command rerun after paid key is active

```bash
npx vitest run --no-file-parallelism
```

Then open `#/selfcheck` in the browser and click:
1. **Run build checks** (updates `TRANS-01`, `LIVE-06`, and `NEARBY-01` alongside all 86 build checks).
2. **Run conversation checks** (runs all 34 stored tests: 24 `chat`, 3 `live`, 2 `search`, and 5 `plan`, and updates the top `Passed`, `Failed`, `Not run`, and `Unsourced items shown to the user` counters).
