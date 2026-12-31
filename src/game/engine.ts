import {
  type Card,
  type Color,
  COLORS,
  colorOf,
  DECK_SIZE,
  DRAW_TWO,
  handPoints,
  isSymbol,
  isWild,
  REVERSE,
  shuffled,
  SKIP,
  valueOf,
  WILD_FOUR,
} from "./cards.ts";
import { type Field, follows, type Illegal, resolvePlay } from "./plays.ts";
import type { Rules } from "./rules.ts";

export const HAND_SIZE = 7;
/** Cards for a forgotten call, and the extra for a wrong challenge. */
const FINE = 2;
/** Enough plays to redraw the pile for a phone that joins late. */
const RECENT = 4;

export interface Seat {
  id: string;
  hand: Card[];
}

export interface PilePlay {
  by: string | null;
  cards: Card[];
}

export interface Penalty {
  count: number;
  kind: "draw2" | "wild4";
  /** Seat that played the last draw card. */
  by: number;
  /** Whether that +4 was a bluff; null when it cannot be challenged. Secret. */
  bluff: boolean | null;
}

/** Plain JSON. Seats are referred to by index, players by id. */
export interface Game {
  rules: Rules;
  phase: "play" | "over";
  seats: Seat[];
  turn: number;
  dir: 1 | -1;
  deck: Card[];
  /** The top of the pile is last. */
  discard: Card[];
  color: Color;
  recent: PilePlay[];
  penalty: Penalty | null;
  /** The card the current player just drew and may still play. */
  drawn: Card | null;
  /** Seat choosing whom to trade hands with. */
  swapper: number | null;
  /** Seat down to one card that has not said so. */
  uncalled: number | null;
  /** Seats that went out, best first. */
  finished: number[];
  /** Points won this round, by seat. */
  earned: number[];
}

export type GameEvent =
  | { type: "deal"; first: Card }
  | { type: "jumpIn"; by: string }
  | { type: "play"; by: string; cards: Card[] }
  | { type: "wild"; by: string; color: Color; four: boolean }
  | { type: "stack"; by: string; total: number }
  /** What was drawn is nobody else's business. */
  | { type: "draw"; by: string; count: number; why: "turn" | "penalty" | "fine" }
  | { type: "skip"; who: string }
  | { type: "reverse"; by: string; dir: 1 | -1 }
  | { type: "swap"; by: string; to: string }
  | { type: "rotate"; by: string }
  | { type: "call"; by: string }
  | { type: "caught"; by: string; target: string }
  | { type: "challenge"; by: string; target: string; success: boolean }
  | { type: "pass"; by: string }
  | { type: "finish"; by: string; place: number; points: number }
  | { type: "over" };

export type Refusal =
  | Illegal
  | "notYourTurn"
  | "badCards"
  | "alreadyDrew"
  | "mustDraw"
  | "tooLate";

export interface PlayOptions {
  /** Required with a wild card. */
  color?: Color;
  /** Said "last one" while playing. */
  call?: boolean;
}

export function startRound(
  ids: readonly string[],
  rules: Rules,
  /** Who opens; anyone when null. */
  first: string | null,
  rng: () => number,
): { game: Game; events: GameEvent[] } {
  const deck = shuffled(Array.from({ length: DECK_SIZE }, (_, i) => i), rng);
  const seats = ids.map((id) => ({ id, hand: deck.splice(-HAND_SIZE) }));
  // Opening on a plain number spares the first player a turn they never had.
  const opening = deck.findLastIndex((c) => !isSymbol(c));
  const [top] = deck.splice(opening, 1);
  const starter = ids.findIndex((id) => id === first);
  const game: Game = {
    rules,
    phase: "play",
    seats,
    turn: starter >= 0 ? starter : Math.floor(rng() * ids.length),
    dir: 1,
    deck,
    discard: [top],
    color: colorOf(top)!,
    recent: [{ by: null, cards: [top] }],
    penalty: null,
    drawn: null,
    swapper: null,
    uncalled: null,
    finished: [],
    earned: ids.map(() => 0),
  };
  return { game, events: [{ type: "deal", first: top }] };
}

export const topOf = (game: Game) => game.discard[game.discard.length - 1];

export const fieldOf = (game: Game): Field => ({
  rules: game.rules,
  top: topOf(game),
  color: game.color,
  penalty: game.penalty?.kind ?? null,
  drawn: game.drawn,
});

const isIn = (game: Game, seat: number) => !game.finished.includes(seat);

export const activeSeats = (game: Game) =>
  game.seats.map((_, seat) => seat).filter((seat) => isIn(game, seat));

export function nextSeat(game: Game, from: number): number {
  const n = game.seats.length;
  let seat = from;
  do seat = (seat + game.dir + n) % n;
  while (!isIn(game, seat));
  return seat;
}

/** The seats the game is waiting for. */
export const waitingSeats = (game: Game): number[] =>
  game.phase === "over" ? [] : [game.swapper ?? game.turn];

/** Best first; whoever is still holding cards ranks by how little they hold. */
export const finalOrder = (game: Game): string[] =>
  [
    ...game.finished,
    ...activeSeats(game).sort(
      (a, b) => handPoints(game.seats[a].hand) - handPoints(game.seats[b].hand),
    ),
  ].map((seat) => game.seats[seat].id);

/** Same colour, same value as the top card, with nothing else going on. */
export function canJumpIn(game: Game, seat: number, cards: readonly Card[]): boolean {
  const top = topOf(game);
  return (
    game.rules.jumpIn &&
    isIn(game, seat) &&
    game.penalty === null &&
    !isWild(top) &&
    cards.every((c) => colorOf(c) === colorOf(top) && valueOf(c) === valueOf(top))
  );
}

/** Moves up to `count` cards into a hand; the table can run dry. */
function take(game: Game, seat: number, count: number, rng: () => number): number {
  const { hand } = game.seats[seat];
  for (let i = 0; i < count; i++) {
    if (!game.deck.length) {
      const top = game.discard.pop()!;
      game.deck = shuffled(game.discard, rng);
      game.discard = [top];
    }
    const card = game.deck.pop();
    if (card === undefined) return i;
    hand.push(card);
  }
  return count;
}

/** The current penalty lands on `seat`, which also loses its turn. */
function suffer(game: Game, seat: number, rng: () => number): GameEvent {
  const { count } = game.penalty!;
  game.penalty = null;
  game.turn = nextSeat(game, seat);
  return {
    type: "draw",
    by: game.seats[seat].id,
    count: take(game, seat, count, rng),
    why: "penalty",
  };
}

const canAct = (game: Game, seat: number) =>
  game.phase === "play" && game.swapper === null && game.turn === seat;

export function playCards(
  game: Game,
  seat: number,
  cards: readonly Card[],
  { color, call }: PlayOptions,
  rng: () => number,
): GameEvent[] | Refusal {
  if (game.phase !== "play" || game.swapper !== null) return "notYourTurn";
  const player = game.seats[seat];
  if (
    !cards.length ||
    new Set(cards).size !== cards.length ||
    !cards.every((c) => player.hand.includes(c))
  )
    return "badCards";
  const jumping = seat !== game.turn;
  if (jumping && !canJumpIn(game, seat, cards)) return "notYourTurn";
  const field = fieldOf(game);
  if (jumping) field.drawn = null;
  const play = resolvePlay(cards, field, player.hand.length);
  if (typeof play === "string") return play;

  const value = valueOf(play[0]);
  const last = play[play.length - 1];
  const out = play.length === player.hand.length;
  let nextColor = colorOf(last);
  if (nextColor === null) {
    if (color !== undefined && COLORS.includes(color)) nextColor = color;
    else if (out) nextColor = game.color;
    else return "badCards";
  }

  const events: GameEvent[] = [];
  const by = player.id;
  const { rules } = game;
  player.hand = player.hand.filter((c) => !play.includes(c));
  const bluff = player.hand.some((c) => colorOf(c) === game.color);
  game.discard.push(...play);
  game.recent = [...game.recent, { by, cards: play }].slice(-RECENT);
  game.color = nextColor;
  game.drawn = null;
  game.uncalled = null;
  game.turn = seat;
  if (jumping) events.push({ type: "jumpIn", by });
  events.push({ type: "play", by, cards: play });
  if (isWild(last)) events.push({ type: "wild", by, color: nextColor, four: value === WILD_FOUR });

  // A hand about to change owners is not anybody's last card yet.
  const trading = rules.sevenZero && (value === 7 || value === 0);
  if (player.hand.length === 1 && !trading) {
    if (call || !rules.call) events.push({ type: "call", by });
    else game.uncalled = seat;
  }

  const drawing = value === DRAW_TWO || value === WILD_FOUR;
  if (drawing) {
    const stacked = game.penalty !== null;
    const total = (game.penalty?.count ?? 0) + play.length * (value === DRAW_TWO ? 2 : 4);
    game.penalty = {
      count: total,
      kind: value === DRAW_TWO ? "draw2" : "wild4",
      by: seat,
      bluff: rules.challenge && value === WILD_FOUR && !stacked && !out ? bluff : null,
    };
    if (stacked || play.length > 1) events.push({ type: "stack", by, total });
  }

  if (out) {
    // The last card still bites before the hands are counted.
    if (drawing && !rules.playOn) events.push(suffer(game, nextSeat(game, seat), rng));
    game.finished.push(seat);
    const left = activeSeats(game);
    const points = left.reduce((sum, s) => sum + handPoints(game.seats[s].hand), 0);
    game.earned[seat] = points;
    events.push({ type: "finish", by, place: game.finished.length, points });
    if (!rules.playOn || left.length < 2) {
      game.phase = "over";
      game.penalty = null;
      events.push({ type: "over" });
      return events;
    }
  }

  switch (value) {
    case SKIP: {
      const others = activeSeats(game).filter((s) => s !== seat);
      let at = seat;
      for (let i = 0; i < Math.min(play.length, others.length); i++) {
        at = nextSeat(game, at);
        events.push({ type: "skip", who: game.seats[at].id });
      }
      game.turn = nextSeat(game, at);
      break;
    }
    case REVERSE: {
      if (play.length % 2) game.dir = game.dir === 1 ? -1 : 1;
      events.push({ type: "reverse", by, dir: game.dir });
      // With two at the table the turn bounces straight back.
      if (out || activeSeats(game).length > 2) game.turn = nextSeat(game, seat);
      break;
    }
    case DRAW_TWO:
    case WILD_FOUR: {
      const target = nextSeat(game, seat);
      game.turn = target;
      // Only stop to ask when there is something to decide.
      if (!rules.stack && game.penalty!.bluff === null) events.push(suffer(game, target, rng));
      break;
    }
    case 7:
      if (rules.sevenZero && !out) {
        const others = activeSeats(game).filter((s) => s !== seat);
        game.swapper = seat;
        if (others.length === 1) events.push(...(swapHands(game, seat, others[0]) as GameEvent[]));
      } else game.turn = nextSeat(game, seat);
      break;
    case 0:
      if (rules.sevenZero && !out) {
        const order = activeSeats(game);
        const hands = order.map((s) => game.seats[s].hand);
        order.forEach((s, i) => {
          game.seats[s].hand = hands[(i - game.dir + order.length) % order.length];
        });
        events.push({ type: "rotate", by });
      }
      game.turn = nextSeat(game, seat);
      break;
    default:
      game.turn = nextSeat(game, seat);
  }
  return events;
}

export function swapHands(game: Game, seat: number, to: number): GameEvent[] | Refusal {
  if (game.swapper !== seat) return "notYourTurn";
  if (to === seat || !game.seats[to] || !isIn(game, to)) return "badCards";
  const mine = game.seats[seat];
  const theirs = game.seats[to];
  [mine.hand, theirs.hand] = [theirs.hand, mine.hand];
  game.swapper = null;
  game.turn = nextSeat(game, seat);
  return [{ type: "swap", by: mine.id, to: theirs.id }];
}

/** Takes the penalty if there is one, otherwise draws for the turn. */
export function drawCards(game: Game, seat: number, rng: () => number): GameEvent[] | Refusal {
  if (!canAct(game, seat)) return "notYourTurn";
  if (game.drawn !== null) return "alreadyDrew";
  game.uncalled = null;
  if (game.penalty) return [suffer(game, seat, rng)];

  const { rules } = game;
  const { id, hand } = game.seats[seat];
  const field = fieldOf(game);
  let count = 0;
  let playable = false;
  do {
    if (!take(game, seat, 1, rng)) break;
    count++;
    playable = follows(hand[hand.length - 1], field);
  } while (rules.drawUntil && !playable);
  if (playable && (rules.playDrawn || rules.drawUntil)) game.drawn = hand[hand.length - 1];
  else game.turn = nextSeat(game, seat);
  return [count ? { type: "draw", by: id, count, why: "turn" } : { type: "pass", by: id }];
}

/** Keeps the card just drawn. */
export function pass(game: Game, seat: number): GameEvent[] | Refusal {
  if (!canAct(game, seat)) return "notYourTurn";
  if (game.drawn === null) return "mustDraw";
  game.drawn = null;
  game.turn = nextSeat(game, seat);
  return [{ type: "pass", by: game.seats[seat].id }];
}

export function callLast(game: Game, seat: number): GameEvent[] | Refusal {
  if (game.phase !== "play" || game.uncalled !== seat) return "tooLate";
  game.uncalled = null;
  return [{ type: "call", by: game.seats[seat].id }];
}

/** Points out that somebody forgot to call. */
export function catchOut(game: Game, seat: number, rng: () => number): GameEvent[] | Refusal {
  const target = game.uncalled;
  if (game.phase !== "play" || target === null || target === seat || !game.seats[seat]) return "tooLate";
  game.uncalled = null;
  const { id } = game.seats[target];
  return [
    { type: "caught", by: game.seats[seat].id, target: id },
    { type: "draw", by: id, count: take(game, target, FINE, rng), why: "fine" },
  ];
}

/** Claims the +4 was a bluff. The loser of the argument draws. */
export function challenge(game: Game, seat: number, rng: () => number): GameEvent[] | Refusal {
  if (!canAct(game, seat)) return "notYourTurn";
  const { penalty } = game;
  if (!penalty || penalty.bluff === null) return "tooLate";
  game.uncalled = null;
  const { by: accused, bluff, count } = penalty;
  const events: GameEvent[] = [
    { type: "challenge", by: game.seats[seat].id, target: game.seats[accused].id, success: bluff },
  ];
  if (bluff) {
    // The turn stays here: the challenger now plays as if nothing was owed.
    events.push(suffer(game, accused, rng));
    game.turn = seat;
  } else {
    penalty.count = count + FINE;
    events.push(suffer(game, seat, rng));
  }
  return events;
}
