# Mise — Kitchen companion

Kitchen inventory, recipes, a shopping list, and a chat with an AI that runs on your own
computer. Built for Microsoft Edge on a folding phone; it also works on a laptop.

[Open Mise](https://cavelazquez8.github.io/kitchen-tool/). The website is public. Your
kitchen is not: it stays in your browser.

## What it does

- **Inventory**: foods by Fridge, Freezer, and Pantry. Add by typing or by scanning
  barcodes. Each purchase keeps its own amount and dates, and an unknown amount stays
  unknown until you fill it in.
- **Recipes**: your own recipes, pasted recipes, a built-in Wikibooks cookbook, and an
  optional TheMealDB search. Each shows what you have and what you are short. Finishing a
  recipe reviews what was used before changing the inventory.
- **Shop**: plan recipes and get one list with what you already have subtracted.
- **Chat**: talk to your own AI, with your kitchen included or not. There are no hidden
  instructions; **See what was sent** shows the exact text of your last message.
- **Tools**: the equipment you own.

Chat needs [a short setup](docs/local-ai-setup.md). Everything else works without it.

## Your data

Everything is saved in **this browser only**. Another device, browser, or website address
has its own kitchen, and clearing site data erases it. Settings → **Download backup** saves
everything, and **Restore backup** replaces the current kitchen after you confirm. Backups
from older versions still work. **Copy inventory** in Settings copies a plain-text list.

Amounts are never guessed: Mise does not invent package weights or convert between weight
and volume. Unclear food names ask you to confirm what they are.

Wikibooks recipes are adapted under CC BY-SA 4.0, with contributors, source revisions, and
the license kept in recipe details and backups. See [the cookbook](docs/wikibooks-library.md)
and [the food name list](docs/food-catalog.md).

## Run and check

Use Node 24, npm 11, and Python 3.

```sh
npm ci
npm run dev
npm run check
npx playwright install chromium
npm run test:e2e
```

Browser tests cover phone, unfolded, and desktop widths. They cannot prove how a real phone
handles the camera, folding, the keyboard, or Tailscale, so check those by hand.

`npm run recipes:update` refreshes the built-in cookbook; review its report before
committing. The Firebase adapter is unused code kept for a possible future sync feature.

Each push to `main` publishes the site through GitHub Pages after the checks pass.
