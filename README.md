# Mise

One line runs the kitchen. Tell Mise "got milk and eggs" or "out of butter" and it keeps
track; ask what's for dinner and it writes a recipe with an AI that runs on your own computer.
Built for Microsoft Edge on a folding phone; it also works on a laptop.

[Open Mise](https://cavelazquez8.github.io/kitchen-tool/). The website is public. Your
kitchen is not: it stays in your browser.

## What it does

- **Chat** is home. It opens with what needs you, if anything. Say what happened and see what
  will change before you send it. Everyday words work without the AI:

  | Say                                 | What happens                           |
  | ----------------------------------- | -------------------------------------- |
  | `got 2 lb chicken and a dozen eggs` | Puts them away                         |
  | `used 3 eggs`, `out of butter`      | Takes them off, and offers to buy more |
  | `need milk`                         | Goes on your shopping list             |
  | `do I have rice?`                   | Answers from your kitchen              |
  | `timer 10 min`, `next`, `done`      | Runs the recipe with full hands        |
  | `undo`                              | Takes back the last change             |

  Type `/` for everything else: scan, photograph a receipt, write a recipe.

- **Cooking**: ask for a recipe and Mise checks it against your kitchen before you see it. Cook
  it one large step at a time, with timers, and ask questions or send photos as you go.
  **Done cooking** works out what you used, updates your kitchen, and shows you the changes.
  If your AI is off, enter what you used yourself.
- **Kitchen**: your food, with what to use soon at the top. Swipe left when something is used
  up, or right to put it on your list. Each purchase keeps its own amount and date.
- **Shop**: a list you type, or built from recipes with what you have already subtracted.
  Tick things off, then put them all away with one tap.
- **Recipes**: your own, plus a built-in Wikibooks cookbook sorted by what you can make now.
- **Settings**: your AI, kitchen tools, backups, and a plain-text copy of your inventory.

On a folding phone, closed is one view and open is two: the chat on one side of the fold, your
kitchen on the other. While you cook, the step fills that side. Half open on the counter, the
step stands up facing you and the chat lies flat. That last one needs a browser that reports
the fold; without it you get the normal layout.

The AI needs [a short setup](docs/local-ai-setup.md). Photos, recipe writing, and updates from
what you said need it; everything else works without it. There are no hidden instructions:
**See what was sent** shows the exact text.

## Your data

Everything is saved in **this browser only**. Another device, browser, or website address has
its own kitchen, and clearing site data erases it. Settings → **Download backup** saves
everything, and **Restore backup** replaces the current kitchen after you confirm. Backups
from older versions still work. Photos go to your AI and are not saved.

Mise converts units itself instead of trusting the AI. When a recipe uses cups and you bought
pounds, it uses a typical weight and says "about". An unknown amount stays unknown.

Scanning sends only the barcode to Open Food Facts, for the product name.

Wikibooks recipes are adapted under CC BY-SA 4.0, with contributors, source revisions, and the
license kept in recipe details and backups. See [the cookbook](docs/wikibooks-library.md).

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

`npm run recipes:update` refreshes the built-in cookbook; review its report before committing.

Each push to `main` publishes the site through GitHub Pages after the checks pass.
