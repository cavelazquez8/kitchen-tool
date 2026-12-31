import { canonicalIngredientName, KNOWN } from '../recipes/identity';
import {
  addIncoming,
  amountText,
  findFood,
  foodKey,
  groupFoods,
  incomingItem,
  isGone,
  isSoon,
  levelPatch,
  parseItems,
  setPurchases,
  shortAmount,
  soonestDate,
  soonText,
  type Food,
} from './foods';
import { addToList } from './shopping';
import {
  LOCATION_LABELS,
  type InventoryState,
  type StockChange,
  type StorageLocation,
} from './types';
import { applyUsage, type FoodUse } from './usage';

/**
 * Everyday sentences that code can carry out by itself: at once, without the AI, and shown
 * before they are sent. Anything that isn't clearly one of these is left for the AI.
 */
export type Said =
  | { kind: 'got'; items: Item[]; location?: StorageLocation }
  | { kind: 'need'; items: Item[] }
  | { kind: 'level'; level: 'low' | 'out'; foods: string[] }
  | { kind: 'used'; uses: FoodUse[] }
  | { kind: 'move'; foods: string[]; location: StorageLocation }
  | { kind: 'look'; what: Look }
  | { kind: 'timer'; minutes: number; label: string }
  | { kind: 'step'; by: 1 | -1 }
  | { kind: 'done' }
  | { kind: 'undo' }
  | { kind: 'recipe' }
  /** A bare list of food: asked about, bought, or wanted? Only the person knows. */
  | { kind: 'either'; items: Item[] }
  /** Clearly news about the kitchen, in words only the AI can take apart. */
  | { kind: 'news' };

type Item = { name: string; quantity: number | null; unit: string };
type Look = { foods: string[] } | { place: StorageLocation | 'all' } | 'soon' | 'list';

const PLACE = '(?:the |my )?(fridge|refrigerator|freezer|pantry|cupboard)';
const ME = "(?:(?:i|we)(?:'ve| have)? )?(?:just |also )?";
const NOT_FOOD =
  /\b(?:i|you|we|he|she|it|they|this|that|these|those|which|who|what|how|why|when|for|to|from|make|making|cook|cooking|recipes?|but|because|should|could|would|can|please|ideas?|help|something|anything|everything|nothing|dinner|lunch|breakfast|snacks?|food|stuff|things?|hungry|now|today|tomorrow|tonight|yesterday|timer|questions?|home|back|rid|sick|ready|tired|bored|done|time|fun|day|break|hand|advice|problem|guests?|people|friends|company|kids|allerg(?:y|ies)|minutes?|hours?|degrees)\b/i;
/** “Don’t buy milk” and “no milk” are not milk. “No sugar added jam” is still a jam. */
const NEGATED =
  /\b(?:not|never|none|without|cannot|(?:do|did|does|wo|is|are|was|were|has|have|ca|could|would|should)n'?t)\b|\bno\b(?![ -](?:sugar|salt|pulp|fat|bake|boil|cook|knead|added)\b)/i;
/** “And” inside a name is part of it. */
const ONE_FOOD =
  /\b(mac(?:aroni)?|half|salt|peanut butter|pork|beans|rice|oil|sweet|cookies|ham|fish|bread|cream|chips) (?:and|&) (cheese|half|pepper|vinegar|jelly|jam|beans|rice|sour|cream|chips|butter|onions?|dip|salsa)\b/gi;
const NUMBERS: Record<string, string> = {
  a: '1',
  an: '1',
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  ten: '10',
  twelve: '12',
};

function tidy(text: string): string {
  return text
    .replace(/[’`]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.!]+$/, '');
}

/** “Half a gallon” and “two onions” in the digits the ingredient parser reads. */
function inDigits(text: string): string {
  return text
    .replace(/^(?:some|the|my|our|any|more|another|all (?:of )?(?:the|my))\s+/i, '')
    .replace(/^(?:half (?:a|an|of (?:a|the))|a half)\s+/i, '1/2 ')
    .replace(/^(?:a )?(?:couple|pair)(?: of)?\s+/i, '2 ')
    .replace(/^(?:a|one) dozen\s+/i, '12 ')
    .replace(/^(\w+) dozen\s+/i, (all, count: string) => {
      const number = Number(NUMBERS[count.toLowerCase()] ?? count);
      return number ? `${number * 12} ` : all;
    })
    .replace(/^([a-z]+)\s+/i, (all, word: string) => {
      const number = NUMBERS[word.toLowerCase()];
      return number ? `${number} ` : all;
    });
}

/** “Milk eggs bread”, the way a voice keyboard writes it: three or more well-known foods in a row. */
function runTogether(piece: string): string[] {
  const words = piece.split(' ');
  const foods: string[] = [];
  for (let at = 0; at < words.length;) {
    let size = Math.min(4, words.length - at);
    while (size && !KNOWN.has(canonicalIngredientName(words.slice(at, at + size).join(' '))))
      size -= 1;
    if (!size) return [piece];
    foods.push(words.slice(at, at + size).join(' '));
    at += size;
  }
  return foods.length >= 3 ? foods : [piece];
}

/** Null unless every piece reads like the name of a food. */
function foodList(text: string): Item[] | null {
  const kept: string[] = [];
  const held = text.replace(ONE_FOOD, (name) => `\u0000${kept.push(name) - 1}\u0000`);
  const pieces = held
    .split(/\n|;|,(?!\d)|\s+(?:and|&|plus)\s+/i)
    .map((piece) => piece.trim())
    .map((piece) =>
      inDigits(
        // eslint-disable-next-line no-control-regex -- stands in for a name held whole
        piece.replace(/^(?:and|&|plus)\s+/i, '').replace(/\u0000(\d+)\u0000/g, (_, at) => kept[at]),
      ).trim(),
    )
    .filter(Boolean);
  if (!pieces.length || pieces.length > 40) return null;
  const items = pieces.flatMap(runTogether).flatMap((piece) => parseItems(piece));
  return items.length &&
    items.every(
      ({ name }) => name.split(' ').length <= 5 && !NOT_FOOD.test(name) && !NEGATED.test(name),
    )
    ? items
    : null;
}

function location(word: string): StorageLocation {
  const place = word.toLowerCase();
  return place === 'freezer' ? 'freezer' : /pantry|cupboard/.test(place) ? 'pantry' : 'fridge';
}

function here(food: Food | undefined): food is Food {
  return !!food && !food.purchases.every(isGone);
}

/** A food by its name, else the only food whose name contains the words. */
function lookUp(state: InventoryState, name: string): Food | undefined {
  const exact = findFood(state, name);
  if (exact) return exact;
  const words = canonicalIngredientName(name).split(' ');
  const like = groupFoods(state).filter((food) =>
    words.every((word) => ` ${food.name} ${food.key} `.toLowerCase().includes(` ${word}`)),
  );
  return like.length === 1 ? like[0] : undefined;
}

/** Known by name, or by what it is: “sourdough bread” is a bread. */
function familiar(state: InventoryState, name: string): boolean {
  const key = canonicalIngredientName(name);
  return KNOWN.has(key) || KNOWN.has(key.split(' ').at(-1)!) || !!lookUp(state, name);
}

/** The kitchen's own names, or null when one of them isn't here: then it wasn't a command. */
function foodsHere(state: InventoryState, text: string): { foods: Food[]; items: Item[] } | null {
  const items = foodList(text);
  if (!items) return null;
  const foods = items.map((item) => lookUp(state, item.name));
  return foods.every(here) ? { foods, items } : null;
}

const RECIPE =
  /^(?!the |this |that |my ).*\brecipes?\b|^(?:make|cook) (?:me|us) |^(?:give|suggest|find)\b.*\b(?:dinner|lunch|breakfast|meals?)\b|^(?:dinner|lunch|breakfast|supper|a snack)\b(?! (?:was|is|went|were))|^what(?:'s| is) for |^what (?:can|could|should|do) (?:i|we) (?:make|cook|eat|have for)\b|^(?:something|anything) (?:quick|easy|light|warm|spicy|healthy|sweet)\b|^i'?m hungry$|^surprise me$/i;
const ABOUT_RECIPES = /^(?:how|why|is|are|does|do|when|which)\b/i;
const NEWS =
  /\b(?:bought|grabbed|picked up|brought home|stocked up|finished|used up|ate|drank|threw (?:out|away)|tossed|went bad|ran out|running low|out of|used|made .+ with|need more|froze|thawed)\b/i;
const WANTS_ANSWER =
  /\?|\b(?:what|how|why) (?:is|are|do|does|did|can|should)\b|^(?:how|why|what|when|where|which|who|is|are|can|could|should|do|does|did|will|would|if)\b/i;

function minutesIn(text: string): number | null {
  const match = text.match(
    /(\d+(?:\.\d+)?)\s*-?\s*(h|hrs?|hours?|m|mins?|minutes?|s|secs?|seconds?)?\b/i,
  );
  if (!match) return null;
  const amount = Number(match[1]);
  const unit = (match[2] ?? 'm').toLowerCase()[0];
  const minutes = unit === 'h' ? amount * 60 : unit === 's' ? amount / 60 : amount;
  return minutes > 0 && minutes <= 24 * 60 ? minutes : null;
}

function timer(text: string): Said | null {
  const match =
    text.match(/^(?:set |start )?(?:a |an )?(?:timer|alarm)(?: for| of)? (.+)$/i) ??
    text.match(/^(?:set |start )?(?:a |an )?(\d.*?)[ -]timer(.*)$/i);
  if (!match) return null;
  const said = `${match[1]} ${match[2] ?? ''}`.trim();
  const minutes = minutesIn(said);
  if (minutes === null) return null;
  const label = said.match(/\b(?:for|on) (?:the |my )?([a-z][a-z ]{1,30})$/i)?.[1];
  return { kind: 'timer', minutes, label: label ? sentence(label) : 'Timer' };
}

function sentence(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function look(state: InventoryState, text: string): Said | null {
  if (
    /^what(?:'s| is| should (?:i|we)) (?:about to expire|expiring|going bad|going off|old|use (?:up|soon|first)).*$/i.test(
      text,
    ) ||
    /^(?:use soon|expiring)$/i.test(text)
  )
    return { kind: 'look', what: 'soon' };
  if (
    /^(?:what do (?:i|we) need(?: to (?:buy|get))?|what's on (?:my|the) (?:shopping )?list|(?:my |the )?(?:shopping|grocery) list)$/i.test(
      text,
    )
  )
    return { kind: 'look', what: 'list' };
  const place = text.match(new RegExp(`^what(?:'s| is| do (?:i|we) have) in ${PLACE}$`, 'i'));
  if (place) return { kind: 'look', what: { place: location(place[1]) } };
  if (/^what(?: food)? do (?:i|we) have$/i.test(text))
    return { kind: 'look', what: { place: 'all' } };
  const asked =
    text.match(
      /^(?:do (?:i|we) (?:still )?have|have (?:i|we) got|got any) (?:any |some |enough )?(.+?)(?: left)?$/i,
    ) ??
    text.match(
      /^how (?:much|many) (.+?)(?: (?:do (?:i|we) have|(?:is|are) (?:there|left)|left))+$/i,
    );
  const vague = text.match(/^(?:any|(?:is|are) there(?: any| some| enough)?) (.+?)(?: left)?$/i);
  const items = foodList((asked ?? vague)?.[1] ?? '');
  // “Is there a trick?” isn't about food, so a loose question needs a name that is known.
  if (!items || (vague && !items.every(({ name }) => familiar(state, name)))) return null;
  return { kind: 'look', what: { foods: items.map((item) => item.name) } };
}

/**
 * What a message would do. While cooking, what was used belongs to the conversation and is
 * counted once, at the end. The same goes for a recipe that was written but never started:
 * `waiting` says there is one.
 */
export function understand(
  message: string,
  state: InventoryState,
  { waiting = false }: { waiting?: boolean } = {},
): Said | null {
  const raw = tidy(message);
  if (!raw || raw.length > 600) return null;
  const asks = raw.endsWith('?');
  const text = raw.replace(/\?+$/, '').trim();
  const cooking = !!state.cooking;

  if (/^undo(?: that| it)?$/i.test(text)) return { kind: 'undo' };
  const setTimer = timer(text);
  if (setTimer) return setTimer;
  if (cooking) {
    if (/^(?:next|next step|ok next|what's next)$/i.test(text)) return { kind: 'step', by: 1 };
    if (/^(?:back|go back|back a step|previous|last step)$/i.test(text))
      return { kind: 'step', by: -1 };
    if (
      /^(?:(?:i'm |we're |all )?done(?: cooking)?|finished cooking|it's done|that's it)$/i.test(
        text,
      )
    )
      return asks ? null : { kind: 'done' };
  }
  if (/^(?:i'm |we're |i |we )?(?:all )?(?:done|finished) cooking$/i.test(text) && !asks)
    return { kind: 'done' };
  const answer = look(state, text);
  if (answer) return answer;

  const listed =
    text.match(/^(?:add|put) (.+?) (?:to|on) (?:the|my|our) (?:shopping |grocery )?list$/i) ??
    text.match(
      /^(?:remember to |remind me to |don't forget to |(?:i|we) (?:need|have) to )?(?:buy|pick up|get) (.+)$/i,
    );
  if (listed && !asks) {
    const items = foodList(listed[1]);
    if (items) return { kind: 'need', items };
  }
  if (cooking || asks)
    return !cooking && RECIPE.test(text) && !ABOUT_RECIPES.test(text) ? { kind: 'recipe' } : null;

  const need = text.match(/^(?:(?:i|we) )?(?:also )?need (?:more |some )?(.+)$/i);
  const needed = need && foodList(need[1]);
  if (needed) return { kind: 'need', items: needed };

  const moved =
    text.match(new RegExp(`^${ME}(?:moved?|put) (.+?) (?:in|into|to) ${PLACE}$`, 'i')) ??
    text.match(new RegExp(`^${ME}(?:froze|freeze) (.+)()$`, 'i'));
  if (moved) {
    const place = moved[2] ? location(moved[2]) : 'freezer';
    const found = foodsHere(state, moved[1]);
    // Putting away what isn't recorded yet is a purchase.
    if (found) return { kind: 'move', foods: found.foods.map((food) => food.key), location: place };
    const items = foodList(moved[1]);
    if (items) return { kind: 'got', items, location: place };
  }

  const low =
    text.match(
      /^(?:(?:i'm|we're|i am|we are) )?(?:running |getting )?(?:low on|almost out of|nearly out of) (.+)$/i,
    ) ?? text.match(/^(.+?) (?:is|are) (?:running |getting )?(?:low|almost (?:gone|out|empty))$/i);
  const lowOn = low && foodsHere(state, low[1]);
  if (lowOn) return { kind: 'level', level: 'low', foods: lowOn.foods.map((food) => food.key) };

  const out =
    text.match(/^(?:(?:i'm|we're|i am|we are) )?(?:all |completely )?out of (.+)$/i) ??
    text.match(
      new RegExp(
        `^${ME}(?:ran out of|finished(?: off)?|used up|(?:used|ate|drank|finished)(?: up)? (?:all (?:of )?|(?:the|my|our) (?:last|rest)(?: of)? )|threw (?:out|away)|tossed|no more) ?(.+)$`,
        'i',
      ),
    ) ??
    text.match(
      /^(?:(?:i|we)(?:'ve| have)?(?: got)? |there(?:'s| is| are) )?no (?:more )?(.+?)(?: left| anymore)?$/i,
    ) ??
    text.match(/^(?:i|we) (?:don't|dont) have (?:any (?:more )?)?(.+?)(?: left| anymore)?$/i) ??
    text.match(/^(.+?) (?:is|are|went) (?:all )?(?:gone|finished|empty|out|bad)$/i);
  if (out) {
    const found = foodsHere(state, out[1]);
    // “Finished 2 eggs” is an amount; “finished the eggs” is all of them.
    if (found) {
      return found.items.some((item) => item.quantity !== null)
        ? taken(found, waiting)
        : { kind: 'level', level: 'out', foods: found.foods.map((food) => food.key) };
    }
  }

  const used = text.match(new RegExp(`^${ME}(?:used|ate|drank|had|cooked with|took) (.+)$`, 'i'));
  const usedUp = used && foodsHere(state, used[1]);
  if (usedUp) return taken(usedUp, waiting);

  const got = text.match(
    new RegExp(
      `^${ME}(?:got|bought|grabbed|picked up|added|add|have|restocked(?: on)?|stocked up on|put away) (.+?)(?: (?:in|into|to) ${PLACE})?$`,
      'i',
    ),
  );
  const bought = got && foodList(got[1]);
  // “I got a new job” and “we got married” are conversation. “Got a baguette” is not.
  if (
    bought &&
    /^(?:i|we)\b.*? (?:got|have|added) /i.test(text) &&
    !bought.some(({ name }) => familiar(state, name))
  )
    return { kind: 'news' };
  if (bought)
    return {
      kind: 'got',
      items: bought,
      ...(got[2] ? { location: location(got[2]) } : {}),
    };

  if (RECIPE.test(text) && !ABOUT_RECIPES.test(text)) return { kind: 'recipe' };

  if (NEWS.test(text)) return WANTS_ANSWER.test(text) || waiting ? null : { kind: 'news' };
  const bare = foodList(text);
  return bare?.every(({ name }) => familiar(state, name)) ? { kind: 'either', items: bare } : null;
}

function taken({ foods, items }: { foods: Food[]; items: Item[] }, waiting: boolean): Said | null {
  // A recipe is still waiting to be counted: these words belong with it, once.
  if (waiting) return null;
  return {
    kind: 'used',
    uses: items.map(({ quantity, unit }, at) => ({
      food: foods[at].key,
      amount: quantity,
      unit,
    })),
  };
}

export interface Outcome {
  state: InventoryState;
  /**
   * One line per change: a sign, the food, then details, separated by “ · ”. The same lines
   * are shown while typing, kept in the conversation, and read by an older version.
   */
  lines: string[];
  /** Opened rather than measured, so it is worth asking how much is left. */
  opened: StockChange[];
  /** Worth offering for the shopping list. Nothing goes on it by itself. */
  offer: string[];
}

function line(sign: '+' | '−' | '~' | '→' | '·', name: string, ...details: (string | false)[]) {
  return [`${sign} ${name}`, ...details.filter(Boolean)].join(' · ');
}

const place = (at: StorageLocation) => LOCATION_LABELS[at].toLowerCase();

function placesOf(food: Food): string {
  const places = food.purchases.filter((item) => !isGone(item)).map(({ batch }) => batch.location);
  return [...new Set(places)].map(place).join(', ');
}

/** Several changes as one, for one receipt and one Undo. */
export function carryOutAll(state: InventoryState, all: readonly Said[]): Outcome {
  return all.reduce<Outcome>(
    (sum, said) => {
      const next = carryOut(sum.state, said);
      return {
        state: next.state,
        lines: [...sum.lines, ...next.lines],
        opened: [...sum.opened, ...next.opened],
        offer: [...sum.offer, ...next.offer],
      };
    },
    { state, lines: [], opened: [], offer: [] },
  );
}

/** Work out a change without saving it, so it can be shown before it happens. */
export function carryOut(state: InventoryState, said: Said): Outcome {
  const outcome: Outcome = { state, lines: [], opened: [], offer: [] };
  const list = (food: string) =>
    state.shoppingList?.some((row) => foodKey(state, row.name) === foodKey(state, food)) ?? false;
  switch (said.kind) {
    case 'got': {
      const items = said.items.map((item) => {
        const key = foodKey(state, item.name);
        const wanted = (state.shoppingList ?? [])
          .filter((row) => foodKey(state, row.name) === key)
          .map((row) => row.id);
        return {
          ...incomingItem(state, item),
          ...(said.location ? { location: said.location } : {}),
          ...(wanted.length ? { shoppingIds: wanted } : {}),
        };
      });
      outcome.state = addIncoming(state, items);
      outcome.lines = items.map((item) =>
        line(
          '+',
          item.name,
          item.quantity !== '' && shortAmount(Number(item.quantity), item.unit),
          place(item.location),
          !!item.shoppingIds && 'off your list',
        ),
      );
      break;
    }
    case 'need':
      outcome.state = addToList(state, said.items);
      outcome.lines = said.items.map((item) =>
        line(
          '+',
          item.name,
          item.quantity !== null && shortAmount(item.quantity, item.unit),
          'shopping list',
        ),
      );
      break;
    case 'level':
      for (const key of said.foods) {
        const food = findFood(outcome.state, key);
        if (!food) continue;
        const purchases = food.purchases.filter((item) => !isGone(item));
        outcome.state = setPurchases(outcome.state, purchases, (batch, product) =>
          levelPatch(said.level, batch, product),
        );
        outcome.lines.push(
          said.level === 'out' ? line('−', food.name, 'used up') : line('~', food.name, 'low'),
        );
        if (!list(food.name)) outcome.offer.push(food.name);
      }
      break;
    case 'used': {
      const { state: next, changes, notes } = applyUsage(state, said.uses);
      outcome.state = next;
      for (const change of changes)
        if (change.opened) {
          outcome.opened.push(change);
          outcome.lines.push(line('~', change.name, 'opened'));
        } else
          outcome.lines.push(
            line(
              '−',
              change.name,
              change.amount !== null &&
                `${change.about ? 'about ' : ''}${shortAmount(change.amount, change.unit)}`,
              change.left ? `${shortAmount(change.left, change.unit)} left` : 'none left',
            ),
          );
      outcome.lines.push(...notes);
      // Salt and oil aren't measured, and saying so beats seeming not to listen.
      for (const { food } of said.uses) {
        const found = findFood(state, food);
        if (
          found &&
          !changes.some(({ batchId }) => found.purchases.some((p) => p.batch.id === batchId))
        )
          outcome.lines.push(line('·', found.name, amountText(found.purchases).toLowerCase()));
      }
      outcome.offer = changes
        .filter((change) => change.left === 0 && !list(change.name))
        .map((change) => change.name);
      break;
    }
    case 'move':
      for (const key of said.foods) {
        const food = findFood(outcome.state, key);
        if (!food) continue;
        const purchases = food.purchases.filter((item) => !isGone(item));
        outcome.state = setPurchases(outcome.state, purchases, () => ({ location: said.location }));
        outcome.lines.push(line('→', food.name, place(said.location)));
      }
      break;
    case 'look':
      Object.assign(outcome, lookAt(state, said.what));
      break;
    case 'either':
      Object.assign(outcome, lookAt(state, { foods: said.items.map((item) => item.name) }));
      outcome.offer = [];
      break;
  }
  return outcome;
}

const LONGEST_LOOK = 30;

function lookAt(state: InventoryState, what: Look): Pick<Outcome, 'lines' | 'offer'> {
  const foods = groupFoods(state).filter(here);
  const offer: string[] = [];
  let lines: string[];
  if (what === 'soon') {
    lines = foods
      .map((food) => ({ food, use: soonestDate(food.purchases) }))
      .filter(({ use }) => isSoon(use))
      .sort((a, b) => a.use!.date.localeCompare(b.use!.date))
      .map(({ food, use }) => line('·', food.name, soonText(use!).toLowerCase()));
    if (!lines.length) lines = ['Nothing needs using up.'];
  } else if (what === 'list') {
    lines = (state.shoppingList ?? [])
      .filter((row) => !row.checked)
      .map((row) =>
        line('·', row.name, row.quantity !== null && shortAmount(row.quantity, row.unit)),
      );
    if (!lines.length) lines = ['Your shopping list is empty.'];
  } else if ('place' in what) {
    lines = foods.flatMap((food) => {
      const kept = food.purchases.filter(
        (item) => !isGone(item) && (what.place === 'all' || item.batch.location === what.place),
      );
      return kept.length ? [line('·', food.name, amountText(kept).toLowerCase())] : [];
    });
    if (!lines.length)
      lines = [what.place === 'all' ? 'Your kitchen is empty.' : `Your ${what.place} is empty.`];
  } else
    lines = what.foods.map((name) => {
      const food = lookUp(state, name);
      if (here(food))
        return line('·', food.name, amountText(food.purchases).toLowerCase(), placesOf(food));
      if (!state.shoppingList?.some((row) => foodKey(state, row.name) === foodKey(state, name)))
        offer.push(sentence(name));
      return line('·', sentence(name), 'none');
    });
  return {
    lines:
      lines.length > LONGEST_LOOK
        ? [...lines.slice(0, LONGEST_LOOK), `and ${lines.length - LONGEST_LOOK} more in Kitchen`]
        : lines,
    offer,
  };
}

/** Takes back one change, leaving alone whatever was edited since. */
export function undoOf(before: InventoryState, after: InventoryState) {
  const old = new Map(before.batches.map((batch) => [batch.id, batch]));
  const added = new Set(after.batches.filter(({ id }) => !old.has(id)).map(({ id }) => id));
  const changed = new Map(
    after.batches
      .filter((batch) => old.has(batch.id) && !same(old.get(batch.id), batch))
      .map((batch) => [batch.id, old.get(batch.id)!]),
  );
  const rows = before.shoppingList ?? [];
  const listChanged = !same(rows, after.shoppingList ?? []);
  const newRows = new Set(
    (after.shoppingList ?? [])
      .filter((row) => !rows.some((other) => other.id === row.id))
      .map((row) => row.id),
  );
  const oldRows = rows.filter(
    (row) =>
      !same(
        row,
        after.shoppingList?.find((other) => other.id === row.id),
      ),
  );
  return (state: InventoryState): InventoryState => {
    const next = {
      ...state,
      batches: state.batches
        .filter((batch) => !added.has(batch.id))
        .map((batch) => changed.get(batch.id) ?? batch),
    };
    if (!listChanged) return next;
    const kept = (state.shoppingList ?? []).filter((row) => !newRows.has(row.id));
    next.shoppingList = [
      ...kept.map((row) => oldRows.find((other) => other.id === row.id) ?? row),
      ...oldRows.filter((row) => !kept.some((other) => other.id === row.id)),
    ];
    return next;
  };
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
