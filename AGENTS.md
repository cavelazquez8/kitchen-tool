# Kitchen Wrapper

User friendliness is the product's primary acceptance criterion: the kitchen should take no
thought. Build a black-and-white console, part terminal and part modern app, with fluid
motion, clear actions, readable inventory, touch targets of at least 44 px, text contrast of
at least 4.5, and useful empty/error states. Amber means "look at this" and red means danger;
there is no other color. Primary mobile browser:
Microsoft Edge on the user's foldable Android phone; support narrow split-screen,
cover-sized, unfolded, and desktop viewports without claiming native posture support.

## Product constraints

- Minimal by default. Prefer removing a feature to adding a setting for it.
- Start with empty inventory. Test/demo fixtures must never seed a real account.
- The chat is home, and one line runs the kitchen. The tabs are Chat (Cook while cooking), Kitchen, Shop, Recipes, and a gear for Settings. Every screen has its own address (`src/app/router.ts`), so Back and reload always work.
- "Got milk", "out of butter", "used 3 eggs" are understood by code (`src/domain/say.ts`), with or without the AI. The line shows exactly what will change before it is sent, and the answer offers Undo for as long as the page is open. When it isn't clear, ask or pass it to the AI: never guess a change. "Just ask" always sends the words to the AI instead.
- What was carried out this way is marked `direct`: never sent to the AI, never counted as used again. Looser news goes to the AI only to be sorted into the same few changes (`src/ai/news.ts`), which code then checks and carries out.
- A closed phone shows one view. From 640 px wide there are two, chat beside the kitchen, meeting on the fold. While cooking, the step takes the kitchen's side. Half open on a counter, the step stands above the fold and the chat lies below. Fold support comes from standard browser features and only ever adds to a layout that works without them.
- The message box is always visible, however short the window. Motion explains where things went, and `prefers-reduced-motion` turns all of it off. No dialogs, except to confirm what cannot be undone; everything else offers Undo.
- Kitchen groups Fridge, Freezer, and Pantry, with food to use soon first. Purchases of the same food share a row; products are never merged.
- Purchases retain separate quantities, purchase dates, and entered expiration dates.
- Unknown quantity is `null`, distinct from zero. Dates are date-only strings.
- Staples, and seasonings, oils and condiments (`src/domain/stock.ts`), count as stocked until marked low or out. No automatic shopping.
- A package, jar or bottle is Full, Some, Low or Out (`level`, missing means full). Whole ones are counted. Using part of one opens it, never invents a fraction, and the receipt asks how much is left.
- "Use soon" may be a guess from the kind of food, place and purchase date. Always say it is a guess, never store it as a date, never call food safe because of it, and let an entered date win.
- "Still have these?" asks about old undated food, three at a time, with Undo and Later. Yes is saved as `checkedOn`.
- A stand-in ("yellow onion" from onions) must be on the list in `src/recipes/identity.ts`, and the recipe shows which food is used. Barcode sizes under 150 g or mL are usually one serving, so they count as a package.
- Typing on the Add page, scanning, and photos all lead to one list there, saved with one button. Bought shopping rows are put away directly with Undo, or through that list with "Check amounts". Unfinished lists survive leaving the page. Never ask what a food "is": match it when clear, otherwise keep its own name, which can be changed later on the food's page.
- The only AI is the user's own computer, reached through `gate/mise_gate.py`. No cloud AI, API keys, or hosted backend. The gate admits one Tailscale account and one site; keep it that narrow, and never log message content.
- While something is being cooked, the chat is the cooking session. Done cooking asks the AI only what was used; code matches foods, converts, and limits the change, saved as one receipt with Undo. With nothing said, a started recipe's amounts are used without the AI. Unclear, or a recipe never started, means nothing changes and the person is asked. Never count the same words twice: `countedThrough` marks the last message dealt with, and a chat without it is never counted.
- Photos stay in memory and are never saved. Read-aloud uses only voices on the device. Do not use the browser's speech recognition: it may send audio to a company.
- Never send a system prompt or hidden instructions. The user can read exactly what was sent. The kitchen is included or not, by one visible choice that persists.
- Anything that must be right is done by code, not the model: unit conversion, stock limits, and checking recipes against stock. Volume to weight uses the small table in `src/domain/approximate.ts` and always says "about".
- This repository is public: no computer names, Tailscale addresses, or accounts in it.
- An answer survives switching tabs, never overwrites inventory edits made meanwhile, and a failed question returns to the message box without replacing newer typing. Never present a cut-off answer as complete.
- Copying the inventory exists in exactly one place: Settings.
- Recipes come from the AI, the personal collection, and the bundled Wikibooks cookbook. Preserve attribution, license, source links, and original ingredient measures in details and backups. Never invent yields or quantities. Ingestion rejects incomplete records rather than dropping ingredients.
- Recipes has one search box and no filters: what can be made now comes first. Ranking the cookbook runs in the background (`rankGently`), so it never holds up the screen.
- Recipe quantities scale from the recorded original yield. Keep instruction text unchanged, reject invalid servings visibly, and keep unknown amounts as separate review flags.
- Meal plans, nutrition targets, and body scans from earlier versions have no screens. Keep validating them and carrying them through storage and backups; never silently delete them. A missing original file must not block a backup.
- Data is browser-only. Never imply sync, and never replace a kitchen without confirmation.
- Keep unfinished edits and scan sessions through responsive layout changes.

## Engineering

React, strict TypeScript, Vite, ZXing scanner, and one stylesheet. Few dependencies on
purpose. Pure inventory operations live in `src/domain`, everything the AI is asked in
`src/ai`, persistence in `src/lib`, screens in `src/components`. Saved data may only gain
optional fields, so an older version can still open it. Validate external persisted data.

Use small commits describing complete changes. Preserve the npm lockfile; use `npm ci`
after the first installation. Before reporting completion, run checks appropriate to
the changes and state any untested behavior honestly.

Parallel browser-test processes must use separate Playwright output directories so
one process cannot delete another process's active traces.

## Commands

- `npm run dev`: local interface.
- `npm run check`: lint, TypeScript, unit tests, gate tests, production build.
- `npm run test:e2e`: browser workflows in the built app at narrow, unfolded, and desktop sizes.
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
before switching and restore afterwards.
