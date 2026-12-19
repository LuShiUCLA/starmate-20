# StarMate (星伴) — Release Notes

> **Release status: Gate 9 is NOT MET.** Eleven `CHAT_MODEL` (`gemini-4-hydrogen`) checks remain `NOT RUN` because the project's `Default Gemini Key` is on the free tier (20 requests/day limit, returning HTTP `429 RESOURCE_EXHAUSTED`). This build is **not ready for release** until a paid Gemini API key with credit is active and all eleven open checks pass. See [Steps remaining once the key has credit](#steps-remaining-once-the-key-has-credit) and `docs/OPEN_CHECKS.md`.

---

## 1. What StarMate does

StarMate (星伴) is a calm, bilingual/multilingual web application (`en`, `es`, `zh-Hant`, `zh-Hans`) for caregivers, transition-age young people with autism (ages 12–26), and professionals in Greater New York (the five New York City boroughs, Nassau, Suffolk, and Westchester counties).

- **Ask (`#/chat`)**: Grounded Q&A backed exclusively by the verified local knowledge base (`data/starmate_knowledge_base.json`, version `2026.12.15-1`). Every factual block is checked by code and by the independent verifier model (`gemini-decision-1`); every resource contact comes directly from the file. Includes a zero-network, client-side crisis screen across all four languages.
- **Official live page check**: On-demand reading of KB-listed pages marked `readable: true`, extracting only items verified against exact verbatim page quotes and dates/times.
- **Google Search & Google Maps (`Near me`)**: Separate, clearly labelled unverified lanes (`not checked`) that never feed into checked answers, plans, or verified map pins.
- **Plan (`#/plan`)**: Builds structured transition plans across `Training`, `Recreation`, and `Career` (plus `Foundation` steps when needed) for `4_weeks`, `12_months`, or `to_age_26`, with a deterministic code-built fallback plan (`PLAN-09`) whenever the model is unavailable.
- **Calendar (`#/calendar`)**: Agenda and Month views for verified official events, scheduled plan steps, resource reminders, and manual items, with RFC 5545 `.ics` export (`America/New_York`), Google Calendar links, printable month view, and live re-checking of saved official events.
- **Places (`#/places`)**: Filterable directory and interactive Leaflet/OpenStreetMap map of all 167 KB resources (124 mapped locations), browser-only `Near me` distance sorting, and Google Maps nearby search.
- **Professional view & Printable handouts**: One-click switch between Caregiver view and Professional view (with source URLs on cards and one-page printable handouts for chat replies, plans, and places that exclude all web/Maps prose).
- **About (`#/about`) & Self-check (`#/selfcheck`)**: Plain-language privacy details, auto-web-search toggle, study-use session record JSON export (`PRIV-04`), one-click local data clearing (`PRIV-03`), live KB/model version display, and an interactive self-check page.

---

## 2. Check totals (Stage 9 Final Audit)

- **Instant checks (`#/selfcheck` Part 1)**: `24 PASS`, `0 FAIL`, `0 NOT RUN` in each of the four locales (`en`, `es`, `zh-Hant`, `zh-Hans` — `96/96` locale-check runs passed).
- **Build checks (`#/selfcheck` Part 2, `.selfcheck-build-results.json`)**: `86` total — `83 PASS`, `0 FAIL`, `3 NOT RUN` (`TRANS-01`, `LIVE-06`, `NEARBY-01`, all blocked by HTTP `429` on `CHAT_MODEL`).
- **Conversation checks (`#/selfcheck` Part 3, 34 stored tests covering 8 live check IDs)**: `0 PASS`, `0 FAIL`, `34 NOT RUN` (`CHAT-01`, `CHAT-02`, `CHAT-06`, `LIVE-01`, `LIVE-02`, `WEB-01`, `PLAN-07`, `PLAN-08` — all blocked by HTTP `429` on `CHAT_MODEL`). Any conversation check that meets a `429` stays `NOT RUN` and is never scored as `PASS`.
- **Unsourced items shown to the user**: `0`.
- **Source hygiene (`SRC-01`)**: `PASS` — scanned `88` project files outside `data/` and `docs/`; `0` violations.
- **Automated Vitest suite (`npx vitest run --no-file-parallelism`)**: `9` test files, `136/136` tests passed (`stage1`: 21, `stage2`: 32, `stage3`: 9, `stage4`: 13, `stage5`: 14, `stage6`: 18, `stage7`: 11, `stage8`: 12, `stage9`: 6).
- **Knowledge base integrity**: `data/starmate_knowledge_base.json` is `395032` bytes, version `2026.12.15-1`, SHA-256 `9e7f445debe627ce8a90c9fca1ae1c6ba846cb8e1032cfdfee19db1aaa7b93ae`.

---

## 3. Dependencies (from `package.json`)

### Runtime dependencies

| Package | Version | Purpose |
| --- | --- | --- |
| `@google/genai` | `^3.9.0` | Server-side Gemini Interactions API & Decisions API client |
| `@tailwindcss/vite` | `^4.3.3` | Tailwind CSS v4 Vite integration |
| `@types/leaflet` | `^1.9.23` | TypeScript definitions for Leaflet |
| `@vitejs/plugin-react` | `^6.1.1` | React JSX/TSX transform for Vite |
| `dotenv` | `^17.2.3` | Loads server environment variables (`.env`) |
| `express` | `^4.21.2` | HTTP server & `/api/*` routes |
| `leaflet` | `^1.9.4` | Interactive map rendering with OpenStreetMap tiles |
| `node-html-parser` | `^9.0.22` | Server-side HTML text extraction for live official pages |
| `react` | `^19.0.1` | UI library |
| `react-dom` | `^19.0.1` | DOM & static markup rendering |
| `vite` | `^8.3.0` | Build tool & dev middleware |
| `vitest` | `^5.1.2` | Unit & integration test runner |
| `zod` | `^4.6.7` | Strict runtime schema validation for KB, API payloads, and storage |

### Dev dependencies

| Package | Version | Purpose |
| --- | --- | --- |
| `@types/express` | `^4.17.21` | TypeScript definitions for Express |
| `@types/node` | `^22.14.0` | TypeScript definitions for Node.js |
| `@types/react` | `^19.3.0` | TypeScript definitions for React |
| `@types/react-dom` | `^19.3.0` | TypeScript definitions for React DOM |
| `esbuild` | `^0.25.0` | Fast JS/TS bundler used by tooling |
| `tailwindcss` | `^4.3.3` | Utility CSS framework |
| `tsx` | `^4.21.0` | Runs `server.ts` directly in TypeScript |
| `typescript` | `^7.0.2` | Static type checking (`npm run lint`) |

*(Unused packages `lucide-react`, `motion`, and `autoprefixer` were removed during Stage 9 cleanup.)*

---

## 4. How to replace the knowledge base file and rerun Self-check

1. Replace `data/starmate_knowledge_base.json` with the new verified JSON file.
2. Compute its SHA-256 hash and check its `meta.version`:
   ```bash
   sha256sum data/starmate_knowledge_base.json
   ```
3. Update `EXPECTED_KB` in `server/config.ts`:
   ```ts
   export const EXPECTED_KB = {
     version: '<new meta.version>',
     sha256: '<new 64-character sha256>',
   } as const;
   ```
4. Restart the server (`npm run dev` or production `npm run build && npm start`). Note that cached machine translations in the browser are keyed by the KB SHA-256 and automatically invalidate when the hash changes.
5. Run the test suite sequentially:
   ```bash
   npx vitest run --no-file-parallelism
   ```
6. Open `#/selfcheck` in the browser:
   - Confirm all 24 Instant checks (`KB-01`..`KB-07`, `KB-09`, `I18N-01`..`03`, `A11Y-01`, `LOCK-*`, `CRISIS-*`) are `PASS` in all four locales.
   - Click **Run build checks** to refresh `.selfcheck-build-results.json` and confirm `KB-08`, `KB-10`, `SRC-01`, `RENDER-01`, and all build checks pass.
   - Click **Run conversation checks** to run every stored golden test in `selfcheck.golden` and confirm `Unsourced items shown to the user: 0`.

---

## 5. How to switch models

Both model names live in one file, `server/config.ts`:

```ts
export const CHAT_MODEL = 'gemini-4-hydrogen';
export const VERIFIER_MODEL = 'gemini-decision-1';
```

- Change `CHAT_MODEL` to switch the model used for `/api/chat`, `/api/translate`, `/api/live`, `/api/search`, `/api/nearby`, and `/api/plan`.
- Change `VERIFIER_MODEL` to switch the independent verifier model called via `ai.decisions.create` in `server/verifier.ts`.
- After changing either value, restart the server, verify the updated model names on `#/about` (from `/api/health`), and rerun `npx vitest run --no-file-parallelism` plus `#/selfcheck`.

---

## 6. What is sent to Google and when

All Gemini calls happen on the server (`server/gemini.ts`, `server/verifier.ts`) with `store: false`, using `process.env.GEMINI_API_KEY`. Nothing is sent to Google on initial page load, while browsing `#/places`, `#/calendar`, `#/about`, or `#/selfcheck` Instant checks, or when a message triggers the client-side crisis screen.

| Feature / Route | When it runs | What is sent to Google |
| --- | --- | --- |
| **Ask (`POST /api/chat`)** | Only when the user sends a non-crisis message | User role, locale, coarse area, age band, in-school flag, recent plain-text turns (up to 8), new message, and the contact-free KB index. Verifier (`gemini-decision-1`) receives each draft block + its cited KB source text. |
| **Card translation (`POST /api/translate`)** | Only when viewing a card in `es`, `zh-Hant`, or `zh-Hans` not already cached in `localStorage` | Masked KB prose (all phones, emails, addresses, and URLs replaced with placeholders before sending) to `CHAT_MODEL`, then verified against the English original by `VERIFIER_MODEL`. |
| **Live official page (`POST /api/live`)** | Only when the user triggers a live check on a KB resource with `readable: true` pages | Extracted plain text of the fetched official KB page (capped at 60,000 chars), today's NY date, locale, and user question to `CHAT_MODEL`; each extracted item + exact quote verified by `VERIFIER_MODEL`. |
| **Web search (`POST /api/search`)** | Automatically on `no_source` / `web_search` replies only if **Auto web search** is enabled in `#/about`, or when the user clicks **Search the web** | User question, optional coarse area label, and locale to `CHAT_MODEL` with the `google_search` tool (stateless; never cached on server or saved in `localStorage`). |
| **Google Maps nearby (`POST /api/nearby`)** | Only when the user clicks a `Near me` / Google Maps category or custom search (and `NEARBY_ENABLED = true`) | Category/query string, locale, and either the KB area center coordinates OR the browser's GPS coordinates (only if the user explicitly confirms the notice and grants browser geolocation) to `CHAT_MODEL` with the `google_maps` tool (stateless). |
| **Plan (`POST /api/plan`)** | Only when the user clicks **Build my plan** | Selected pillars, horizon, optional short interests text, profile fields, and contact-free KB index to `CHAT_MODEL`; draft intro and step notes verified against cited KB entries by `VERIFIER_MODEL`. |

*Note on map tiles*: Viewing the interactive map on `#/places` requests standard OpenStreetMap tiles (`https://tile.openstreetmap.org/{z}/{x}/{y}.png`) from the user's browser; browser-only **Near me** sorting of KB pins sends **zero** network requests.

---

## 7. Cost drivers

1. **Model tokens (`CHAT_MODEL`)**: Largest driver. `/api/chat` and `/api/plan` send the full contact-free KB index (~119,692 chars) in `system_instruction`; `/api/live` sends up to 60,000 chars of fetched page text; `/api/translate` sends only masked fields of requested cards (cached client-side per KB SHA-256). At most 1 automatic regeneration occurs on contract violations.
2. **Google Search grounding queries (`POST /api/search`)**: Billed per grounded search call (`google_search` tool); rate-limited to 6 requests per 5 minutes per IP and controllable via the `#/about` toggle (`autoWebSearch`).
3. **Google Maps grounding queries (`POST /api/nearby`)**: Billed per grounded Maps call (`google_maps` tool); user-triggered only, rate-limited to 6 requests per 5 minutes per IP, and toggleable server-side via `NEARBY_ENABLED` in `server/config.ts`.
4. **Verifier calls (`VERIFIER_MODEL`, `gemini-decision-1`)**: One Decisions API call per fact-bearing chat block, plan intro/note, live-extracted item, or translated field.

---

## 8. Known limits

1. Browser-only storage (no accounts, no cloud sync).
2. Verified catalog covers Greater New York (the five New York City boroughs, Nassau, Suffolk, and Westchester) only.
3. Official page checking works only on pages marked readable in the knowledge base.
4. Web search and Google Maps answers are not checked against the verified file and are labelled as such.
5. Google Maps answers are in English; Spanish and Chinese views show a notice.
6. `Near me` runs only when the user clicks it and asks for location only if the user chooses to share it.
7. External calendars do not sync back.
8. Calendar links in Google Calendar may be skipped if a long description exceeds browser address limits, in which case the downloaded calendar file has everything.
9. Machine translations of knowledge base entries are marked as drafts with the English original one click away.

---

## 9. Steps remaining once the key has credit

Because eleven `CHAT_MODEL` checks are still `NOT RUN` (HTTP `429`), **Gate 9 is not yet met**. Once the paid Gemini API key with credit is active:

1. Run the full Vitest suite sequentially (this runs live `CHAT_MODEL` checks and refreshes `.selfcheck-build-results.json`):
   ```bash
   npx vitest run --no-file-parallelism
   ```
2. Open `#/selfcheck` in the browser and click **Run build checks** — confirm `TRANS-01`, `LIVE-06`, and `NEARBY-01` change from `NOT RUN` to `PASS` (`86/86` build checks passing, `0` failed, `0` not run).
3. On `#/selfcheck`, click **Run conversation checks** — confirm all 34 stored tests (`24 chat`, `3 live`, `2 search`, `5 plan`) complete with `PASS`, closing `CHAT-01`, `CHAT-02`, `CHAT-06`, `LIVE-01`, `LIVE-02`, `WEB-01`, `PLAN-07`, and `PLAN-08`, with `Unsourced items shown to the user: 0`.
4. Re-check `docs/OPEN_CHECKS.md` (empty open list) and confirm all eleven Definition of Done items (Section L of `docs/STANDING_BRIEF.md`) are `PASS`.

---

## 10. Cleanup & build verification (`public/assets/aistudio`)

- **Deleted from project**: `rm -rf public/assets/aistudio` (and empty parent `public/assets`) completed cleanly; `ls -la public/` confirms `public/` is empty.
- **Excluded from production bundle (`dist/`)**: `vite.config.ts` removes `dist/assets/aistudio` in `closeBundle` even if chat attachments are ever restored under `public/assets/aistudio`.
- **Production build proof (`npm run build`)**:
  - `find dist -iname '*aistudio*' | wc -l` -> `0`
  - `dist/assets/` contains only `index-CLtxqtMb.css`, `index-CmihAv7H.js`, and `leaflet-src-Bnfj2Igj.js`.
- **Server HTTP 404 proof (`server.ts` middleware before Vite/static)**:
  - `GET /assets/aistudio/09_stage_9_de564ab0.txt` -> `HTTP 404`
  - `GET /assets/aistudio/` -> `HTTP 404`
