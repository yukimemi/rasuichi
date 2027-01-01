import { describe, expect, it } from "vitest";
import type { ClientMessage } from "../src/game/protocol.ts";
import { DEFAULT_RULES } from "../src/game/rules.ts";
import {
  drop,
  finishTuning,
  handle,
  join,
  nextAction,
  planTuning,
  type RoomState,
  tick,
  viewFor,
} from "./room.ts";

const rng = Math.random;

const createRoom = (code: string, now: number): RoomState => ({
  code,
  nextId: 1,
  host: null,
  players: [],
  rules: DEFAULT_RULES,
  turnLimit: 0,
  bgmMode: "ensemble",
  bgm: { track: "lobby", startAt: now },
  round: 0,
  game: null,
  order: null,
  busyUntil: 0,
  openedAt: 0,
  thinkMs: 0,
  paused: null,
  tuning: null,
});

function seat(room: RoomState, name: string): string {
  const player = join(room, `token-of-${name}-000000`, name, "🦁");
  if (typeof player === "string") throw new Error(player);
  return player.id;
}

function must(room: RoomState, id: string, message: ClientMessage, now = 0) {
  const update = handle(room, id, message, now, rng);
  if (typeof update === "string") throw new Error(update);
  return update;
}

/** Runs CPUs and timeouts until the game wants a connected human, or ends. */
function settle(room: RoomState) {
  let now = room.busyUntil;
  for (let i = 0; i < 3000; i++) {
    const action = nextAction(room);
    if (!action) break;
    now = Math.max(now, action.at);
    tick(room, now, rng);
  }
  return now;
}

describe("room", () => {
  it("never shows a player anyone else's cards", () => {
    const room = createRoom("1234", 0);
    const a = seat(room, "a");
    const b = seat(room, "b");
    must(room, a, { t: "start" });
    const seen = JSON.stringify(viewFor(room, a));
    expect(viewFor(room, a).table?.hand).toHaveLength(7);
    expect(viewFor(room, a).table?.hand).not.toEqual(viewFor(room, b).table?.hand);
    expect(seen).not.toContain("token-of");
    expect(seen).not.toContain(JSON.stringify(viewFor(room, b).table?.hand));
  });

  it("keeps a drawn card and a bluffed +4 secret", () => {
    const room = createRoom("1234", 0);
    const a = seat(room, "a");
    const b = seat(room, "b");
    must(room, a, { t: "settings", rules: { challenge: true } });
    must(room, a, { t: "start" });
    const game = room.game!;
    game.turn = 0;
    game.drawn = game.seats[0].hand[0];
    expect(viewFor(room, a).table?.drawn).toBe(game.drawn);
    expect(viewFor(room, b).table?.drawn).toBeNull();
    game.drawn = null;
    game.seats[0].hand[0] = 104;
    must(room, a, { t: "play", cards: [104], color: 2 });
    expect(viewFor(room, b).table?.penalty).toEqual({ count: 4, kind: "wild4", challengeable: true });
    expect(JSON.stringify(viewFor(room, b))).not.toContain("bluff");
  });

  it("gives people time to catch a forgotten call, without a fresh turn", () => {
    const room = createRoom("1234", 0);
    const a = seat(room, "a");
    const b = seat(room, "b");
    must(room, a, { t: "addBot" });
    must(room, a, { t: "start" });
    const game = room.game!;
    game.turn = 2;
    const usual = nextAction(room)!.at;
    game.uncalled = 0;
    expect(nextAction(room)!.at).toBeGreaterThan(usual + 2000);
    const caught = must(room, b, { t: "catch" }, usual);
    expect(caught.events.map((e) => e.type)).toEqual(["caught", "draw"]);
    expect(game.seats[0].hand).toHaveLength(9);
    expect(game.turn).toBe(2);
    expect(handle(room, b, { t: "catch" }, usual, rng)).toBe("tooLate");
  });

  it("leaves the player to act only the time they had when somebody calls", () => {
    const room = createRoom("1234", 0);
    const a = seat(room, "a");
    const b = seat(room, "b");
    must(room, a, { t: "start" });
    room.turnLimit = 20;
    const game = room.game!;
    game.turn = 1;
    game.uncalled = 0;
    const now = nextAction(room)!.at - 100;
    must(room, a, { t: "call" }, now);
    expect(nextAction(room)!.at).toBe(room.busyUntil + 100);
    // Before the turn has even opened, the whole of it is still to come.
    game.uncalled = 0;
    room.openedAt = room.busyUntil;
    must(room, b, { t: "catch" }, room.busyUntil - 500);
    expect(nextAction(room)!.at).toBe(room.busyUntil + 20_000);
  });

  it("lets only the host change rules, and keeps bad values out", () => {
    const room = createRoom("1234", 0);
    const a = seat(room, "a");
    const b = seat(room, "b");
    expect(handle(room, b, { t: "settings", rules: { stack: false } }, 0, rng)).toBe("notHost");
    must(room, a, { t: "settings", rules: { stack: false, multi: 9 as never } });
    expect(room.rules.stack).toBe(false);
    expect(room.rules.multi).toBe(true);
  });

  it("passes the host's buttons on while the host is away", () => {
    const room = createRoom("1234", 0);
    const a = seat(room, "a");
    const b = seat(room, "b");
    drop(room, a, 0);
    expect(viewFor(room, b).host).toBe(b);
    seat(room, "a");
    expect(viewFor(room, b).host).toBe(a);
  });

  it("puts events on the clock in order, never on top of each other", () => {
    const room = createRoom("1234", 0);
    const a = seat(room, "a");
    must(room, a, { t: "addBot" });
    must(room, a, { t: "addBot" });
    const deal = must(room, a, { t: "start" }, 1000);
    let last = deal.events.at(-1)!.at;
    expect(last).toBeGreaterThan(1000);
    const player = room.players.find((p) => p.id === a)!;
    player.auto = true;
    for (let now = 1000; room.game?.phase !== "over"; now += 50) {
      for (const event of tick(room, now, rng)?.events ?? []) {
        expect(event.at).toBeGreaterThan(last);
        last = event.at;
      }
    }
  });

  it("covers for someone who drops, and hands the seat back on return", () => {
    const room = createRoom("1234", 0);
    const a = seat(room, "a");
    const b = seat(room, "b");
    must(room, a, { t: "start" });
    room.game!.turn = room.game!.seats.findIndex((s) => s.id === b);
    drop(room, b, room.busyUntil);
    const due = nextAction(room)!;
    expect(tick(room, due.at - 1, rng)).toBeNull();
    expect(tick(room, due.at, rng)).not.toBeNull();
    expect(viewFor(room, a).players.find((p) => p.id === b)?.auto).toBe(true);
    seat(room, "b");
    expect(viewFor(room, a).players.find((p) => p.id === b)?.auto).toBe(false);
  });

  it("does not take over a dropped player's turn during a call's show", () => {
    const room = createRoom("1234", 0);
    const a = seat(room, "a");
    const b = seat(room, "b");
    must(room, a, { t: "start" });
    const game = room.game!;
    game.turn = game.seats.findIndex((s) => s.id === b);
    drop(room, b, room.openedAt + 5000);
    const due = nextAction(room)!.at;
    game.uncalled = game.seats.findIndex((s) => s.id === a);
    must(room, a, { t: "call" }, due - 100);
    expect(nextAction(room)!.at).toBe(room.busyUntil);
    expect(tick(room, room.busyUntil - 1, rng)).toBeNull();
  });

  it("does not time out an overdue player during a call's show", () => {
    const room = createRoom("1234", 0);
    const a = seat(room, "a");
    const b = seat(room, "b");
    must(room, a, { t: "start" });
    room.turnLimit = 15;
    const game = room.game!;
    game.turn = game.seats.findIndex((s) => s.id === b);
    drop(room, b, room.openedAt + 5000);
    game.uncalled = game.seats.findIndex((s) => s.id === a);
    must(room, a, { t: "call" }, room.openedAt + 15_500);
    expect(nextAction(room)!.at).toBe(room.busyUntil);
    expect(tick(room, room.busyUntil - 1, rng)).toBeNull();
  });

  it("stands still while every phone is gone", () => {
    const room = createRoom("1234", 0);
    const a = seat(room, "a");
    must(room, a, { t: "addBot" });
    must(room, a, { t: "start" });
    drop(room, a, 0);
    expect(nextAction(room)).toBeNull();
  });

  it("finishes the round for a leaver, then clears the seat", () => {
    const room = createRoom("1234", 0);
    const a = seat(room, "a");
    const b = seat(room, "b");
    const late = () => viewFor(room, a).players.find((p) => p.name === "late");
    must(room, a, { t: "addBot" });
    must(room, a, { t: "start" });
    must(room, b, { t: "leave" });
    seat(room, "late");
    expect(late()?.waiting).toBe(true);
    room.players.find((p) => p.id === a)!.auto = true;
    const now = settle(room);
    expect(viewFor(room, a).phase).toBe("result");
    expect(room.players.some((p) => p.id === b)).toBe(false);
    must(room, a, { t: "start" }, now);
    expect(late()?.waiting).toBe(false);
    expect(viewFor(room, a).phase).toBe("play");
  });

  it("holds the clock while paused and picks up where it stopped", () => {
    const room = createRoom("1234", 0);
    const a = seat(room, "a");
    const b = seat(room, "b");
    must(room, a, { t: "settings", turnLimit: 15 });
    must(room, a, { t: "start" });
    const due = nextAction(room)!.at;
    must(room, b, { t: "pause" }, 5000);
    expect(nextAction(room)).toBeNull();
    expect(viewFor(room, a).paused).toEqual({ by: b });
    expect(viewFor(room, a).table?.deadline).toBeNull();
    expect(handle(room, a, { t: "pass" }, 6000, rng)).toBe("paused");
    // Everybody closes the app overnight and comes back.
    drop(room, a, 7000);
    drop(room, b, 7000);
    seat(room, "a");
    must(room, a, { t: "resume" }, 90_005_000);
    expect(viewFor(room, a).paused).toBeNull();
    expect(nextAction(room)!.at).toBeGreaterThanOrEqual(90_005_000 + 10_000);
    expect(nextAction(room)!.at).toBeLessThanOrEqual(due + 90_000_000);
  });

  it("lets only the host abandon a round, which then never counted", () => {
    const room = createRoom("1234", 0);
    const a = seat(room, "a");
    const b = seat(room, "b");
    must(room, a, { t: "start" });
    must(room, b, { t: "pause" });
    expect(handle(room, b, { t: "lobby" }, 0, rng)).toBe("notHost");
    must(room, a, { t: "lobby" });
    expect(viewFor(room, a)).toMatchObject({ phase: "lobby", paused: null, round: 0 });
    expect(room.players.map((p) => p.points)).toEqual([0, 0]);
    must(room, a, { t: "start" });
    expect(viewFor(room, a)).toMatchObject({ phase: "play", round: 1 });
  });

  it("tunes phones one at a time, and never over a live round", () => {
    const room = createRoom("1234", 0);
    const a = seat(room, "a");
    expect(planTuning(room, a, 0)).toBe("tooFew");
    const b = seat(room, "b");
    must(room, a, { t: "addBot" });
    const plan = planTuning(room, a, 0);
    if (typeof plan === "string") throw new Error(plan);
    expect(plan.slots.map((s) => s.id)).toEqual([a, b, a, b, a, b]);
    // One run at a time, and only its listener has a say in the outcome.
    expect(planTuning(room, b, 1)).toBe("tuning");
    expect(handle(room, a, { t: "start" }, 1, rng)).toBe("tuning");
    expect(finishTuning(room, b, { shifts: { [a]: 99 } }, plan.endsAt)).toBe("badMessage");
    const report = { shifts: { [a]: 5, [b]: "x", p9: 1 }, faults: { [a]: "x", [b]: "unheard" } };
    expect(finishTuning(room, a, report, plan.endsAt)).toEqual(
      new Map([[a, { shift: 5, fault: null }], [b, { shift: null, fault: "unheard" }]]),
    );
    expect(finishTuning(room, a, {}, plan.endsAt)).toBe("badMessage");
    must(room, a, { t: "start" });
    expect(planTuning(room, a, 0)).toBe("playing");
    must(room, a, { t: "pause" });
    expect(planTuning(room, a, 0)).not.toBe("playing");
  });

  it("pays the winner, who also opens the next round", () => {
    const room = createRoom("1234", 0);
    const a = seat(room, "a");
    for (let i = 0; i < 3; i++) must(room, a, { t: "addBot" });
    must(room, a, { t: "start" });
    room.players[0].auto = true;
    const now = settle(room);
    const [winner, ...rest] = room.players.toSorted((p, q) => q.points - p.points);
    expect(winner.points).toBeGreaterThan(0);
    expect(rest.map((p) => p.points)).toEqual([0, 0, 0]);
    expect(viewFor(room, a).players.find((p) => p.id === winner.id)?.place).toBe(1);
    must(room, a, { t: "start" }, now);
    expect(viewFor(room, a)).toMatchObject({ phase: "play", round: 2, table: { turn: winner.id } });
  });
});
