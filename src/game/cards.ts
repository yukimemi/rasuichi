/**
 * 0..99 are the coloured cards, 25 per colour: one 0, then two of each value
 * from 1 up to draw-two. 100..103 change the colour, 104..107 also draw four.
 */
export type Card = number;
export type Color = 0 | 1 | 2 | 3;

export const COLORS: readonly Color[] = [0, 1, 2, 3];
export const COLOR_NAMES = ["赤", "黄", "緑", "青"] as const;
/** Every colour has a shape too, so nobody has to tell red from green. */
export const COLOR_MARKS = ["♥", "★", "♣", "◆"] as const;

/** Values 0..9 are the numbers themselves. */
export const SKIP = 10;
export const REVERSE = 11;
export const DRAW_TWO = 12;
export const WILD = 13;
export const WILD_FOUR = 14;

export const DECK_SIZE = 108;
const PER_COLOR = 25;
const FIRST_WILD = PER_COLOR * 4;
const FIRST_WILD_FOUR = FIRST_WILD + 4;

/** `copy` picks between the two identical cards; there is only one 0. */
export const makeCard = (color: Color, value: number, copy: 0 | 1 = 0): Card =>
  color * PER_COLOR + (value === 0 ? 0 : value + copy * DRAW_TWO);
export const makeWild = (four: boolean, copy = 0): Card =>
  (four ? FIRST_WILD_FOUR : FIRST_WILD) + copy;

export const isWild = (card: Card) => card >= FIRST_WILD;

/** Null for the wild cards. */
export const colorOf = (card: Card): Color | null =>
  isWild(card) ? null : (Math.floor(card / PER_COLOR) as Color);

export function valueOf(card: Card): number {
  if (card >= FIRST_WILD_FOUR) return WILD_FOUR;
  if (isWild(card)) return WILD;
  const slot = card % PER_COLOR;
  return slot === 0 ? 0 : ((slot - 1) % DRAW_TWO) + 1;
}

/** Anything that is not a plain number. */
export const isSymbol = (card: Card) => valueOf(card) > 9;

export const pointsOf = (card: Card) =>
  isWild(card) ? 50 : isSymbol(card) ? 20 : valueOf(card);

export const handPoints = (hand: readonly Card[]) =>
  hand.reduce((sum, card) => sum + pointsOf(card), 0);

const VALUE_NAMES: Record<number, string> = {
  [SKIP]: "スキップ",
  [REVERSE]: "リバース",
  [DRAW_TWO]: "ドロー2",
  [WILD]: "色がえ",
  [WILD_FOUR]: "色がえドロー4",
};

/** How a screen reader says it. */
export function cardName(card: Card): string {
  const value = valueOf(card);
  const color = colorOf(card);
  const name = VALUE_NAMES[value] ?? String(value);
  return color === null ? name : `${COLOR_NAMES[color]}の${name}`;
}

/** Ids already run colour by colour, wilds last. */
export const sortHand = (hand: readonly Card[]): Card[] =>
  [...hand].sort(
    (a, b) =>
      (colorOf(a) ?? 4) - (colorOf(b) ?? 4) || valueOf(a) - valueOf(b) || a - b,
  );

export function shuffled(cards: readonly Card[], rng: () => number): Card[] {
  const deck = [...cards];
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}
