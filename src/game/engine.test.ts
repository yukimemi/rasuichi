import { describe, expect, it } from "vitest";
import { actForSeat } from "./bot.ts";
import {
  type Card,
  type Color,
  DECK_SIZE,
  DRAW_TWO,
  handPoints,
  makeCard,
  makeWild,
  REVERSE,
  SKIP,
  valueOf,
} from "./cards.ts";
import {
  callLast,
  canJumpIn,
  catchOut,
  challenge,
  drawCards,
  fieldOf,
  finalOrder,
  type Game,
  type GameEvent,
  pass,
  playCards,
  type Refusal,
  startRound,
  swapHands,
  topOf,
  waitingSeats,
} from "./engine.ts";
import { resolvePlay, usableCards } from "./plays.ts";
import { DEFAULT_RULES, type RuleFlag, type Rules } from "./rules.ts";

const RED: Color = 0;
const GREEN: Color = 2;
const BLUE: Color = 3;
const OFF = Object.fromEntries(Object.keys(DEFAULT_RULES).map((k) => [k, false])) as unknown as Rules;

function seeded(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}
const rng = seeded(7);

/** A table with exactly these hands, red 5 on the pile, seat 0 to move. */
function table(hands: Card[][], rules: Partial<Rules> = {}, top = makeCard(RED, 5)): Game {
  const ids = hands.map((_, i) => `p${i}`);
  const { game } = startRound(ids, { ...OFF, ...rules }, "p0", rng);
  const used = new Set([top, ...hands.flat()]);
  game.seats.forEach((seat, i) => (seat.hand = [...hands[i]]));
  game.discard = [top];
  game.color = RED;
  game.deck = Array.from({ length: DECK_SIZE }, (_, i) => i).filter((c) => !used.has(c));
  return game;
}

function ok(result: GameEvent[] | Refusal): GameEvent[] {
  if (typeof result === "string") throw new Error(result);
  return result;
}
const types = (events: GameEvent[]) => events.map((e) => e.type);
const play = (game: Game, seat: number, cards: Card[], options = {}) =>
  playCards(game, seat, cards, options, rng);

const junk = [makeCard(BLUE, 1), makeCard(BLUE, 2), makeCard(BLUE, 3)];

describe("cards", () => {
  it("has two of every value per colour, but one zero", () => {
    const counts = new Map<number, number>();
    for (let c = 0; c < DECK_SIZE; c++) counts.set(valueOf(c), (counts.get(valueOf(c)) ?? 0) + 1);
    expect(counts.get(0)).toBe(4);
    for (let v = 1; v <= DRAW_TWO; v++) expect(counts.get(v)).toBe(8);
    expect(valueOf(makeCard(GREEN, SKIP, 1))).toBe(SKIP);
    expect([counts.get(13), counts.get(14)]).toEqual([4, 4]);
  });
});

describe("playing", () => {
  it("accepts a matching colour, a matching value or a wild, and nothing else", () => {
    const hand = [makeCard(RED, 9), makeCard(BLUE, 5), makeWild(false), makeCard(BLUE, 7)];
    for (const card of hand.slice(0, 3))
      expect(play(table([hand, junk]), 0, [card], { color: GREEN })).toBeInstanceOf(Array);
    expect(play(table([hand, junk]), 0, [hand[3]])).toBe("noMatch");
    expect(play(table([hand, junk]), 1, [junk[0]])).toBe("notYourTurn");
    expect(play(table([hand, junk]), 0, [makeCard(RED, 1)])).toBe("badCards");
    expect(play(table([hand, junk]), 0, [hand[0], hand[0]])).toBe("badCards");
  });

  it("needs a colour with a wild, and then holds everyone to it", () => {
    const game = table([[makeWild(false), ...junk], [makeCard(RED, 9), makeCard(GREEN, 9), ...junk.slice(1)]]);
    expect(play(game, 0, [makeWild(false)])).toBe("badCards");
    ok(play(game, 0, [makeWild(false)], { color: GREEN }));
    expect(play(game, 1, [makeCard(RED, 9)])).toBe("noMatch");
    ok(play(game, 1, [makeCard(GREEN, 9)]));
  });

  it("lands a set on the card tapped last, leading with one that matches", () => {
    const set = [makeCard(BLUE, 8), makeCard(RED, 8), makeCard(GREEN, 8)];
    const game = table([[...set, ...junk], junk], { multi: true });
    ok(play(game, 0, set));
    expect(game.discard.slice(-3)).toEqual([set[1], set[0], set[2]]);
    expect(game.color).toBe(GREEN);
    expect(play(table([[...set, ...junk], junk]), 0, set)).toBe("single");
    expect(play(table([[...set, ...junk], junk], { multi: true }), 0, [set[1], junk[0]])).toBe("mixed");
  });

  it("skips as many people as there are skips, but never the player", () => {
    const skips = [makeCard(RED, SKIP), makeCard(BLUE, SKIP)];
    const four = table([[...skips, ...junk], junk, junk, junk], { multi: true });
    ok(play(four, 0, skips));
    expect(four.turn).toBe(3);
    const two = table([[...skips, ...junk], junk], { multi: true });
    ok(play(two, 0, skips));
    expect(two.turn).toBe(0);
  });

  it("reverses with three, and plays again with two", () => {
    const card = makeCard(RED, REVERSE);
    const three = table([[card, ...junk], junk, junk]);
    ok(play(three, 0, [card]));
    expect([three.dir, three.turn]).toEqual([-1, 2]);
    const two = table([[card, ...junk], junk]);
    ok(play(two, 0, [card]));
    expect(two.turn).toBe(0);
  });
});

describe("drawing", () => {
  it("lets only the drawn card be played, or kept", () => {
    const setup = () => {
      const game = table([[makeCard(RED, 1), ...junk], junk], { playDrawn: true });
      game.deck.push(makeCard(RED, 8));
      return game;
    };
    const game = setup();
    expect(pass(game, 0)).toBe("mustDraw");
    ok(drawCards(game, 0, rng));
    expect(game.turn).toBe(0);
    expect(drawCards(game, 0, rng)).toBe("alreadyDrew");
    expect(play(game, 0, [makeCard(RED, 1)])).toBe("drawnOnly");
    ok(play(game, 0, [makeCard(RED, 8)]));
    const kept = setup();
    ok(drawCards(kept, 0, rng));
    ok(pass(kept, 0));
    expect([kept.turn, kept.drawn]).toEqual([1, null]);
  });

  it("ends the turn when the drawn card is no use", () => {
    const game = table([junk, junk], { playDrawn: true });
    game.deck.push(makeCard(BLUE, 8));
    ok(drawCards(game, 0, rng));
    expect(game.turn).toBe(1);
  });

  it("keeps drawing until something fits when told to", () => {
    const game = table([junk, junk], { drawUntil: true });
    game.deck.push(makeCard(RED, 8), makeCard(BLUE, 8), makeCard(GREEN, 8));
    expect(ok(drawCards(game, 0, rng))[0]).toMatchObject({ count: 3 });
    expect(game.drawn).toBe(makeCard(RED, 8));
  });

  it("reshuffles the pile, and survives a table with no cards left", () => {
    const game = table([junk, junk], { drawUntil: true });
    game.deck = [];
    game.discard = [makeCard(GREEN, 9), makeCard(RED, 5)];
    expect(ok(drawCards(game, 0, rng))).toEqual([{ type: "draw", by: "p0", count: 1, why: "turn" }]);
    expect(topOf(game)).toBe(makeCard(RED, 5));
    expect(ok(drawCards(game, 1, rng))).toEqual([{ type: "pass", by: "p1" }]);
    expect(game.turn).toBe(0);
  });
});

describe("draw penalties", () => {
  const two = [makeCard(RED, DRAW_TWO), makeCard(BLUE, DRAW_TWO), makeCard(GREEN, DRAW_TWO)];

  it("hits at once without stacking", () => {
    const game = table([[two[0], ...junk], [two[1], ...junk], junk]);
    expect(types(ok(play(game, 0, [two[0]])))).toEqual(["play", "draw"]);
    expect(game.seats[1].hand).toHaveLength(6);
    expect(game.turn).toBe(2);
  });

  it("grows as it is passed along, and lands on whoever cannot answer", () => {
    const game = table([[two[0], ...junk], [two[1], two[2], ...junk], [makeWild(true), ...junk]], {
      stack: true,
      multi: true,
    });
    ok(play(game, 0, [two[0]]));
    expect(play(game, 1, [junk[0]])).toBe("penalty");
    expect(ok(play(game, 1, [two[1], two[2]]))).toContainEqual({ type: "stack", by: "p1", total: 6 });
    expect(play(game, 2, [makeWild(true)], { color: RED })).toBe("penalty");
    expect(ok(drawCards(game, 2, rng))).toEqual([{ type: "draw", by: "p2", count: 6, why: "penalty" }]);
    expect([game.turn, game.penalty]).toEqual([0, null]);
  });

  it("mixes +2 and +4 only when allowed", () => {
    const game = table([[two[0], ...junk], [makeWild(true), ...junk]], { stack: true, stackMix: true });
    ok(play(game, 0, [two[0]]));
    ok(play(game, 1, [makeWild(true)], { color: BLUE }));
    expect(game.penalty?.count).toBe(6);
  });

  it("settles a challenge either way", () => {
    const four = makeWild(true);
    const bluffed = table([[four, makeCard(RED, 1), ...junk], junk, junk], { challenge: true });
    ok(play(bluffed, 0, [four], { color: BLUE }));
    expect(ok(challenge(bluffed, 1, rng))[0]).toMatchObject({ success: true });
    expect(bluffed.seats[0].hand).toHaveLength(8);
    // The challenger still has a turn to take.
    expect(bluffed.turn).toBe(1);
    ok(play(bluffed, 1, [junk[0]]));

    const honest = table([[four, ...junk], junk, junk], { challenge: true });
    ok(play(honest, 0, [four], { color: BLUE }));
    expect(ok(challenge(honest, 1, rng))[0]).toMatchObject({ success: false });
    expect(honest.seats[1].hand).toHaveLength(9);
    expect(honest.turn).toBe(2);
  });
});

describe("the last card", () => {
  const hand = [makeCard(RED, 1), makeCard(BLUE, 9)];

  it("fines whoever forgets, until the next move", () => {
    const game = table([hand, junk, junk], { call: true });
    ok(play(game, 0, [hand[0]]));
    expect(catchOut(game, 0, rng)).toBe("tooLate");
    expect(types(ok(catchOut(game, 2, rng)))).toEqual(["caught", "draw"]);
    expect(game.seats[0].hand).toHaveLength(3);
    expect(catchOut(game, 1, rng)).toBe("tooLate");

    const late = table([hand, junk, junk], { call: true });
    ok(play(late, 0, [hand[0]]));
    ok(drawCards(late, 1, rng));
    expect(catchOut(late, 2, rng)).toBe("tooLate");
  });

  it("is safe once called, with the card or after it", () => {
    const with_ = table([hand, junk], { call: true });
    expect(types(ok(play(with_, 0, [hand[0]], { call: true })))).toContain("call");
    expect(catchOut(with_, 1, rng)).toBe("tooLate");
    const after = table([hand, junk], { call: true });
    ok(play(after, 0, [hand[0]]));
    ok(callLast(after, 0));
    expect(catchOut(after, 1, rng)).toBe("tooLate");
  });

  it("wins the round and everything left in the other hands", () => {
    const others = [makeCard(BLUE, 9), makeCard(RED, SKIP), makeWild(false)];
    const game = table([[hand[0]], others, [makeCard(BLUE, 1)]]);
    expect(ok(play(game, 0, [hand[0]])).at(-2)).toMatchObject({ type: "finish", points: 9 + 20 + 50 + 1 });
    expect(game.phase).toBe("over");
    expect(waitingSeats(game)).toEqual([]);
    expect(finalOrder(game)).toEqual(["p0", "p2", "p1"]);
  });

  it("makes the next player draw before the count", () => {
    const game = table([[makeCard(RED, DRAW_TWO)], [makeCard(BLUE, 1)]], { stack: true });
    expect(types(ok(play(game, 0, [makeCard(RED, DRAW_TWO)])))).toEqual(["play", "draw", "finish", "over"]);
    expect(game.seats[1].hand).toHaveLength(3);
  });

  it("bites the last player standing too when playing on", () => {
    const game = table([[makeCard(RED, DRAW_TWO)], [makeCard(BLUE, 1)]], { playOn: true, stack: true });
    const events = ok(play(game, 0, [makeCard(RED, DRAW_TWO)]));
    expect(types(events)).toEqual(["play", "draw", "finish", "over"]);
    expect(game.seats[1].hand).toHaveLength(3);
    expect(game.earned[0]).toBe(handPoints(game.seats[1].hand));
  });

  it("does not stop a CPU from playing all but one of its symbols", () => {
    const skips = [makeCard(RED, SKIP), makeCard(BLUE, SKIP)];
    const game = table([skips, junk, junk], { symbolFinish: true, multi: true });
    expect(types(actForSeat(game, 0, () => 0))).toContain("play");
    expect(game.seats[0].hand).toHaveLength(1);
  });

  it("must be a number under the symbol rule", () => {
    const game = table([[makeCard(RED, SKIP)], junk], { symbolFinish: true });
    expect(play(game, 0, [makeCard(RED, SKIP)])).toBe("symbolFinish");
  });

  it("plays on for the other places, penalty and all", () => {
    const game = table([[makeCard(RED, DRAW_TWO)], junk, [makeCard(BLUE, 4)]], { playOn: true, stack: true });
    ok(play(game, 0, [makeCard(RED, DRAW_TWO)]));
    expect([game.phase, game.turn]).toEqual(["play", 1]);
    ok(drawCards(game, 1, rng));
    expect(game.turn).toBe(2);
    game.color = BLUE;
    ok(play(game, 2, [makeCard(BLUE, 4)]));
    expect(game.phase).toBe("over");
    expect(finalOrder(game)).toEqual(["p0", "p2", "p1"]);
  });
});

describe("wild house rules", () => {
  it("lets an identical card jump the queue, and play goes on from there", () => {
    const twin = makeCard(RED, 5, 1);
    const game = table([junk, junk, [twin, ...junk], junk], { jumpIn: true });
    expect(canJumpIn(game, 2, [makeCard(BLUE, 5)])).toBe(false);
    expect(types(ok(play(game, 2, [twin])))).toEqual(["jumpIn", "play"]);
    expect(game.turn).toBe(3);
    expect(play(table([junk, [twin, ...junk]]), 1, [twin])).toBe("notYourTurn");
  });

  it("offers only the identical card out of turn", () => {
    const twin = makeCard(RED, 5, 1);
    const others = [makeCard(BLUE, 5), makeCard(RED, 8), makeWild(false)];
    const field = { ...fieldOf(table([junk], { jumpIn: true, multi: true })), jumping: true };
    const hand = [twin, ...others];
    expect([...usableCards(hand, field)]).toEqual([twin]);
    expect(resolvePlay([twin], field, 4)).toEqual([twin]);
    for (const card of others) expect(resolvePlay([card], field, 4)).toBe("jumpIn");
    expect(resolvePlay([twin, others[0]], field, 4)).toBe("jumpIn");
  });

  it("trades hands on a 7", () => {
    const seven = makeCard(RED, 7);
    const game = table([[seven, makeCard(BLUE, 9)], junk, junk.slice(1)], { sevenZero: true, call: true });
    ok(play(game, 0, [seven]));
    expect([game.swapper, game.uncalled]).toEqual([0, null]);
    expect(play(game, 1, [junk[0]])).toBe("notYourTurn");
    expect(swapHands(game, 0, 0)).toBe("badCards");
    ok(swapHands(game, 0, 2));
    expect(game.seats.map((s) => s.hand.length)).toEqual([2, 3, 1]);
    expect(game.turn).toBe(1);
  });

  it("passes every hand along on a 0, the way play runs", () => {
    const zero = makeCard(RED, 0);
    const game = table([[zero, makeCard(BLUE, 9)], junk, junk.slice(1)], { sevenZero: true });
    ok(play(game, 0, [zero]));
    expect(game.seats.map((s) => s.hand.length)).toEqual([2, 1, 3]);
  });
});

describe("whole rounds", () => {
  it("end, and never lose or copy a card, under every mix of rules", () => {
    const flags = Object.keys(DEFAULT_RULES) as RuleFlag[];
    for (let seed = 0; seed < 600; seed++) {
      const random = seeded(seed * 7919 + 1);
      const rules = { ...OFF };
      for (const flag of flags) rules[flag] = random() < 0.5;
      const ids = Array.from({ length: 2 + (seed % 7) }, (_, i) => `p${i}`);
      const { game } = startRound(ids, rules, null, random);
      let moves = 0;
      while (game.phase === "play") {
        if (++moves > 6000) throw new Error(`seed ${seed} never ends`);
        actForSeat(game, waitingSeats(game)[0], random);
        const all = [...game.deck, ...game.discard, ...game.seats.flatMap((s) => s.hand)];
        if (all.length !== DECK_SIZE || new Set(all).size !== DECK_SIZE)
          throw new Error(`seed ${seed} lost a card`);
      }
      expect(new Set(finalOrder(game))).toEqual(new Set(ids));
    }
  });
});
