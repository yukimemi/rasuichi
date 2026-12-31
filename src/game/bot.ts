import {
  type Card,
  type Color,
  COLORS,
  colorOf,
  isSymbol,
  isWild,
  pointsOf,
  valueOf,
} from "./cards.ts";
import {
  activeSeats,
  callLast,
  catchOut,
  challenge,
  drawCards,
  fieldOf,
  type Game,
  type GameEvent,
  nextSeat,
  pass,
  playCards,
  type Refusal,
  swapHands,
} from "./engine.ts";
import { follows, resolvePlay } from "./plays.ts";

const countColor = (hand: readonly Card[], color: Color) =>
  hand.filter((c) => colorOf(c) === color).length;

const favourite = (hand: readonly Card[]): Color =>
  COLORS.reduce((best, c) => (countColor(hand, c) > countColor(hand, best) ? c : best));

function chooseCards(game: Game, seat: number): Card[] | null {
  const { hand } = game.seats[seat];
  const field = fieldOf(game);
  const threatened = game.seats[nextSeat(game, seat)].hand.length <= 2;
  let best: Card[] | null = null;
  let bestScore = -Infinity;
  for (const lead of hand) {
    if (!follows(lead, field)) continue;
    // Wilds are worth more one at a time.
    const rest =
      game.rules.multi && !isWild(lead)
        ? hand.filter((c) => c !== lead && valueOf(c) === valueOf(lead))
        : [];
    const left = hand.filter((c) => c !== lead && !rest.includes(c));
    // The last card down sets the colour, so finish on one we hold plenty of.
    rest.sort((a, b) => countColor(left, colorOf(a)!) - countColor(left, colorOf(b)!));
    // Symbols may not end the round, so keep one back.
    if (game.rules.symbolFinish && isSymbol(lead) && !left.length) rest.pop();
    const play = resolvePlay([lead, ...rest], field, hand.length);
    if (typeof play === "string") continue;
    const color = colorOf(play[play.length - 1]) ?? favourite(left);
    const score =
      play.length * 12 +
      countColor(left, color) * 2 +
      (isWild(lead) ? -25 : pointsOf(lead) * 0.4) +
      (threatened && isSymbol(lead) ? 45 : 0) +
      (play.length === hand.length ? 1000 : 0);
    if (score > bestScore) {
      best = play;
      bestScore = score;
    }
  }
  return best;
}

function decide(game: Game, seat: number, rng: () => number): GameEvent[] | Refusal {
  const { hand } = game.seats[seat];
  if (game.swapper === seat) {
    const others = activeSeats(game).filter((s) => s !== seat);
    const lightest = others.reduce((a, b) =>
      game.seats[b].hand.length < game.seats[a].hand.length ? b : a,
    );
    return swapHands(game, seat, lightest);
  }
  const cards = chooseCards(game, seat);
  if (game.penalty && game.penalty.bluff !== null && !cards && rng() < 0.3)
    return challenge(game, seat, rng);
  if (cards) {
    const left = hand.filter((c) => !cards.includes(c));
    // Everybody forgets sometimes, and it is fun to catch a machine at it.
    return playCards(game, seat, cards, { color: favourite(left), call: rng() < 0.8 }, rng);
  }
  return game.drawn === null ? drawCards(game, seat, rng) : pass(game, seat);
}

/** Plays one step for `seat`, which must be a seat the game is waiting for. */
export function actForSeat(game: Game, seat: number, rng: () => number): GameEvent[] {
  const events: GameEvent[] = [];
  if (game.uncalled !== null) {
    const noticed = game.uncalled === seat ? callLast(game, seat) : rng() < 0.6 && catchOut(game, seat, rng);
    if (Array.isArray(noticed)) events.push(...noticed);
  }
  const move = decide(game, seat, rng);
  if (typeof move === "string") throw new Error(`bot made an illegal move: ${move}`);
  return [...events, ...move];
}
