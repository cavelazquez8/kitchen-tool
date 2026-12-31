import { sentenceCase } from '../domain/foods';
import { askAi, LocalAiError } from './localAi';
import { UNITS } from './recipe';

/** How food is sold. A unit missing here would be swapped for a wrong one. */
export const SOLD_BY = [
  ...UNITS.filter((unit) => !['tsp', 'tbsp', 'clove', 'slice', 'pinch', 'handful'].includes(unit)),
  'pint',
  'bag',
  'box',
  'bunch',
];

const REQUEST = [
  'List the food in this photo so I can add it to my kitchen. It may be groceries, a shelf, or a receipt.',
  'Use plain names, such as “Cheddar cheese” instead of a receipt’s abbreviation.',
  'Give the amount I bought, or null if you can’t tell. Leave out anything that isn’t food.',
].join(' ');

/** Suggestions only: nothing reaches the kitchen until the list has been looked over. */
export async function readGroceries(address: string, photo: string, signal: AbortSignal) {
  const answer = await askAi(
    address,
    [
      {
        role: 'user',
        content: [
          { type: 'text', text: REQUEST },
          { type: 'image_url', image_url: { url: photo } },
        ],
      },
    ],
    {
      signal,
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['foods'],
        properties: {
          foods: {
            type: 'array',
            maxItems: 60,
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['name', 'amount', 'unit'],
              properties: {
                name: { type: 'string', minLength: 1, maxLength: 80 },
                amount: { type: ['number', 'null'], minimum: 0 },
                unit: { enum: SOLD_BY },
              },
            },
          },
        },
      },
    },
  );
  try {
    const { foods } = JSON.parse(answer) as {
      foods: { name: string; amount: number | null; unit: string }[];
    };
    return {
      text: `${REQUEST}\n\n(1 photo)`,
      found: foods.map(({ name, amount, unit }) => ({
        name: sentenceCase(name.trim()),
        quantity: amount || null,
        unit: amount ? unit : 'each',
      })),
    };
  } catch {
    throw new LocalAiError('That photo couldn’t be read. Try again.');
  }
}
