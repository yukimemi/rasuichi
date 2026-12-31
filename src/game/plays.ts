import {
  type Card,
  type Color,
  colorOf,
  DRAW_TWO,
  isSymbol,
  isWild,
  valueOf,
  WILD_FOUR,
} from "./cards.ts";
import type { Rules } from "./rules.ts";

/** What a card has to answer to. */
export interface Field {
  rules: Rules;
  top: Card;
  /** The colour in force, which a wild card may have changed. */
  color: Color;
  /** An unpaid draw penalty is waiting for this player. */
  penalty: "draw2" | "wild4" | null;
  /** Just drawn: the only card that may be played now. */
  drawn: Card | null;
  /** Playing out of turn, which takes the very card on top. */
  jumping: boolean;
}

export type Illegal =
  | "single"
  | "mixed"
  | "drawnOnly"
  | "penalty"
  | "noMatch"
  | "symbolFinish"
  | "jumpIn";

/** Same colour and same value; wilds have no twins. */
export const isTwin = (card: Card, top: Card) =>
  !isWild(top) && colorOf(card) === colorOf(top) && valueOf(card) === valueOf(top);

/** Whether `card` can go straight onto the pile. */
export function follows(card: Card, { rules, top, color, penalty }: Field): boolean {
  const value = valueOf(card);
  if (penalty) {
    if (!rules.stack || (value !== DRAW_TWO && value !== WILD_FOUR)) return false;
    return rules.stackMix || value === (penalty === "draw2" ? DRAW_TWO : WILD_FOUR);
  }
  return isWild(card) || colorOf(card) === color || value === valueOf(top);
}

/**
 * Checks a play and returns it in the order it lands. The last card decides the
 * colour; the first has to match, so a matching one is moved up if need be.
 */
export function resolvePlay(cards: readonly Card[], field: Field, handSize: number): Card[] | Illegal {
  const { rules, drawn, jumping, top } = field;
  if (jumping && !cards.every((c) => isTwin(c, top))) return "jumpIn";
  if (cards.length > 1 && !rules.multi) return "single";
  if (cards.some((c) => valueOf(c) !== valueOf(cards[0]))) return "mixed";
  if (drawn !== null && !cards.includes(drawn)) return "drawnOnly";
  const lead = cards.findIndex((c) => follows(c, field));
  if (lead < 0) return field.penalty ? "penalty" : "noMatch";
  if (rules.symbolFinish && cards.length === handSize && isSymbol(cards[0])) return "symbolFinish";
  return [cards[lead], ...cards.filter((_, i) => i !== lead)];
}

/** Cards that can be part of some legal play right now. */
export function usableCards(hand: readonly Card[], field: Field): Set<Card> {
  const { rules, drawn, jumping, top } = field;
  const leads = hand.filter(
    (c) =>
      follows(c, field) &&
      (!jumping || isTwin(c, top)) &&
      (drawn === null || valueOf(c) === valueOf(drawn)) &&
      !(rules.symbolFinish && hand.length === 1 && isSymbol(c)),
  );
  if (jumping) return new Set(leads);
  if (!rules.multi) return new Set(drawn === null ? leads : leads.filter((c) => c === drawn));
  const values = new Set(leads.map(valueOf));
  return new Set(hand.filter((c) => values.has(valueOf(c))));
}
