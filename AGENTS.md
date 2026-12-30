# Kitchen Wrapper

User friendliness is the product's primary acceptance criterion. Build a restrained,
professional dark interface with clear actions, readable inventory, generous touch
targets, accessible dialogs, and useful empty/error states. Primary mobile browser:
Microsoft Edge on the user's foldable Android phone; support narrow split-screen,
cover-sized, unfolded, and desktop viewports without claiming native posture support.

## Product constraints

- Minimal by default. Prefer removing a feature to adding a setting for it.
- Start with empty inventory. Test/demo fixtures must never seed a real account.
- Home inventory groups Fridge, Freezer, and Pantry; tools are separate.
- Purchases retain separate quantities, purchase dates, and entered expiration dates.
- Unknown quantity is `null`, distinct from zero. Dates are date-only strings.
- Staples remain stocked until manually marked low/empty. No automatic shopping.
- Barcode scans default to automatic next-item capture with repeated-frame suppression. Quick review commits each purchase immediately, with destination and optional expiration visible. Bulk mode can remember one destination; optional automatic saves apply only to clear new products. Repeat items, unknown products, and uncertain identities require confirmation. Original package quantities remain separate from a batch's remaining stock.
- The only AI is the user's own computer, reached through `gate/mise_gate.py`. No cloud AI, API keys, or hosted backend. The gate admits one Tailscale account and one site; keep it that narrow, and never log message content.
- Never send a system prompt or hidden instructions. The user can read exactly what was sent. The kitchen is included or not, by one visible choice that persists.
- Anything that must be right is done by code, not the model: unit conversion, stock limits, and checking recipes against stock.
- This repository is public: no computer names, Tailscale addresses, or accounts in it.
- An answer survives switching tabs, never overwrites inventory edits made meanwhile, and a failed question returns to the message box without replacing newer typing. Never present a cut-off answer as complete.
- Copying the inventory exists in exactly one place: Settings.
- Recipes come from the personal collection, the bundled Wikibooks cookbook, and an optional explicit TheMealDB search. Preserve attribution, license, source links, and original ingredient measures in details and backups. Never invent yields or quantities. Ingestion rejects incomplete records rather than dropping ingredients.
- Keep Recipes focused: one heading, search, Sort by menu (Name, Most matches), and a Filters drawer with removable chips. Local filtering is live; online search is an explicit action, and stale responses are discarded. Counts describe loaded records.
- Recipe quantities scale from the recorded original yield. Keep instruction text unchanged, reject invalid servings visibly, and keep unknown amounts as separate review flags.
- Nutrition targets, body scans, and saved AI cards from earlier versions have no screens. Keep validating them and carrying them through storage and backups; never silently delete them. A missing original file must not block a backup.
- Data is browser-only. Never imply sync, and never replace a kitchen without confirmation.
- Keep unfinished edits and scan sessions through responsive layout changes.

## Engineering

React, strict TypeScript, Vite, Tailwind, Firebase optional persistence, ZXing scanner.
Pure inventory operations live in `src/domain`; persistence in `src/lib`; scanner
integration is isolated from views. Firestore transaction reducers must be pure:
generate IDs and dates before starting an update. Validate external persisted data.
Keep Firebase service-account credentials out of source and client environment values.
Do not enable paid billing or provision cloud resources without explicit authorization.

Use small commits describing complete changes. Preserve the npm lockfile; use `npm ci`
after the first installation. Before reporting completion, run checks appropriate to
the changes and state any untested behavior honestly.

Parallel browser-test processes must use separate Playwright output directories so
one process cannot delete another process's active traces.

## Commands

- `npm run dev`: local interface.
- `npm run check`: lint, TypeScript, unit tests, gate tests, production build.
- `npm run test:e2e`: browser workflows at narrow, unfolded, and desktop sizes.
- `npm run test:rules`: ownership/concurrency tests with the Firestore emulator.
- `npm run emulators`: local auth and Firestore; use demo project only.
- `npm run format`: format edited source; do not claim this is a test.

`delivery.yml` runs checks and browser tests on pushes and pull requests. `pages.yml`
runs `npm run check` and publishes `dist` to GitHub Pages on pushes to `main`, built
with `BASE_PATH` from the Pages configuration. Avoid forced reloads, unnecessary service
workers, and destructive data migrations.

The hosted copy is GitHub Pages at `https://cavelazquez8.github.io/kitchen-tool/`.
Pages sites are publicly reachable; never describe the hosted site as private. Kitchen
data stays in each browser. Files in `public/`
must be referenced through `publicUrl()` or relative paths so the app works under the
project path. Changing the site origin separates browser data: tell the user to back up
before switching and restore afterwards. Firebase deployment is a separate optional
delivery path; do not claim it is configured until its account settings exist.
