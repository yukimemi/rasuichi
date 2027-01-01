import { actForSeat } from "../src/game/bot.ts";
import { type Card, DECK_SIZE, sortHand } from "../src/game/cards.ts";
import {
  activeSeats,
  callLast,
  catchOut,
  challenge,
  drawCards,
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
} from "../src/game/engine.ts";
import {
  AVATARS,
  BGM_MODES,
  type BgmMode,
  type ClientMessage,
  type Denial,
  EVENT_MS,
  LEAD_MS,
  MAX_PLAYERS,
  NAME_LENGTH,
  type PlayerView,
  type RoomView,
  type TableView,
  type TimedEvent,
  type Track,
  type TuningFault,
  type TuningSlot,
  TURN_LIMITS,
  type TurnLimit,
} from "../src/game/protocol.ts";
import { DEFAULT_RULES, mergeRules, type Rules } from "../src/game/rules.ts";

/** How long after a phone was last heard from the CPU steps in for it. */
const DROPPED_MS = 60_000;
/** Extra time a CPU leaves people to call, or to catch someone who did not. */
const CATCH_MS = 2200;
/** Room for one late chirp before the next phone's. */
const TUNING_SLOT_MS = 1300;
/** Two rounds have to agree; the third is for whatever drowned one out. */
const TUNING_ROUNDS = 3;
/** How long the listener may take to work out the result. */
const TUNING_GRACE_MS = 10_000;
const BOT_NAMES = ["タロウ", "ハナコ", "ゴン", "モモ", "キング", "ミケ", "ハチ"];

interface Player {
  id: string;
  /** Null for bots. Never leaves the server. */
  token: string | null;
  name: string;
  avatar: string;
  connected: boolean;
  droppedAt: number;
  auto: boolean;
  /** Left mid-round; the seat goes away when the round ends. */
  leaving: boolean;
  sound: boolean;
  points: number;
}

/** Plain JSON, stored whole after every change. */
export interface RoomState {
  code: string;
  nextId: number;
  host: string | null;
  players: Player[];
  rules: Rules;
  turnLimit: TurnLimit;
  bgmMode: BgmMode;
  bgm: { track: Track; startAt: number };
  round: number;
  game: Game | null;
  /** Last finished round, best first. */
  order: string[] | null;
  /** When the last scheduled event finishes on every phone. */
  busyUntil: number;
  /** When the current choice opened, and how long a CPU mulls it over. */
  openedAt: number;
  thinkMs: number;
  paused: { by: string; at: number } | null;
  /** The tuning run in progress; only its listener may report a result. */
  tuning: { listener: string; phones: string[]; endsAt: number } | null;
}

export interface Update {
  events: TimedEvent[];
  applyAt: number;
}

export const createRoom = (code: string, now: number): RoomState => ({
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

const seatOf = (room: RoomState, id: string) =>
  room.game?.seats.findIndex((s) => s.id === id) ?? -1;

const isRunning = (room: RoomState) =>
  room.game !== null && room.game.phase !== "over";

/** Whoever can press the host's buttons right now. */
const actingHost = (room: RoomState) =>
  room.players.find((p) => p.id === room.host && p.connected) ??
  room.players.find((p) => p.connected);

/** Puts events on the shared clock, one after another. */
function schedule(room: RoomState, events: readonly GameEvent[], now: number): Update {
  let at = Math.max(now + LEAD_MS, room.busyUntil);
  const timed = events.map((event) => {
    const entry = { ...event, at };
    at += EVENT_MS[event.type];
    return entry;
  });
  room.busyUntil = at;
  // A lone event and the state it leads to land together; a chain holds the
  // new state back until its last beat.
  return { events: timed, applyAt: timed.at(-1)?.at ?? now };
}

function setTrack(room: RoomState, track: Track, startAt: number) {
  if (room.bgm.track !== track) room.bgm = { track, startAt };
}

export function join(
  room: RoomState,
  token: string,
  name: unknown,
  avatar: unknown,
): Player | Denial {
  const cleanName =
    (typeof name === "string" ? [...name.trim()].slice(0, NAME_LENGTH).join("") : "") || "ななし";
  const cleanAvatar = AVATARS.find((a) => a === avatar) ?? AVATARS[0];
  let player = room.players.find((p) => p.token === token);
  if (!player) {
    if (room.players.length >= MAX_PLAYERS) return "roomFull";
    player = {
      id: `p${room.nextId++}`,
      token,
      name: cleanName,
      avatar: cleanAvatar,
      connected: true,
      droppedAt: 0,
      auto: false,
      leaving: false,
      sound: true,
      points: 0,
    };
    room.players.push(player);
    room.host ??= player.id;
  }
  Object.assign(player, {
    name: cleanName,
    avatar: cleanAvatar,
    connected: true,
    auto: false,
    leaving: false,
  });
  return player;
}

export function drop(room: RoomState, id: string, now: number) {
  const player = room.players.find((p) => p.id === id);
  if (player) Object.assign(player, { connected: false, droppedAt: now });
}

function removePlayer(room: RoomState, id: string) {
  const player = room.players.find((p) => p.id === id);
  if (!player) return;
  if (isRunning(room) && seatOf(room, id) >= 0) {
    // The seat has to stay until the round ends, so the CPU plays it out.
    Object.assign(player, { leaving: true, connected: false, auto: true, token: null });
  } else {
    room.players = room.players.filter((p) => p !== player);
  }
  if (room.host === id)
    room.host = room.players.find((p) => p.token !== null && !p.leaving)?.id ?? null;
}

function addBot(room: RoomState): Denial | null {
  if (room.players.length >= MAX_PLAYERS) return "roomFull";
  const used = new Set(room.players.map((p) => p.name));
  const usedAvatars = new Set(room.players.map((p) => p.avatar));
  room.players.push({
    id: `p${room.nextId++}`,
    token: null,
    name: BOT_NAMES.find((n) => !used.has(n)) ?? "CPU",
    avatar: AVATARS.findLast((a) => !usedAvatars.has(a)) ?? "🤖",
    connected: false,
    droppedAt: 0,
    auto: false,
    leaving: false,
    sound: false,
    points: 0,
  });
  return null;
}

function start(room: RoomState, now: number, rng: () => number): Update | Denial {
  if (room.players.length < 2) return "tooFew";
  const ids = room.players.map((p) => p.id);
  const { game, events } = startRound(ids, room.rules, room.order?.[0] ?? null, rng);
  room.game = game;
  room.round++;
  const update = schedule(room, events, now);
  // The table has to be there for the cards to land on.
  update.applyAt = update.events[0].at;
  setTrack(room, "battle", update.applyAt);
  open(room, rng);
  return update;
}

/** Marks the start of a fresh choice for whoever moves next. */
function open(room: RoomState, rng: () => number) {
  room.openedAt = room.busyUntil;
  room.thinkMs = 650 + rng() * 900;
}

function advance(
  room: RoomState,
  game: Game,
  events: readonly GameEvent[],
  now: number,
  rng: () => number,
): Update {
  const update = schedule(room, events, now);
  const pinch = activeSeats(game).some((s) => game.seats[s].hand.length === 1);
  setTrack(room, pinch ? "pinch" : "battle", update.applyAt);
  if (game.phase === "over") {
    game.seats.forEach(({ id }, seat) => {
      const player = room.players.find((p) => p.id === id);
      if (player) player.points += game.earned[seat];
    });
    room.order = finalOrder(game);
    // Let the last fanfare breathe before the standings take over.
    update.applyAt = room.busyUntil;
    setTrack(room, "result", update.applyAt);
    room.players = room.players.filter((p) => !p.leaving);
  }
  open(room, rng);
  return update;
}

const isCards = (value: unknown): value is Card[] =>
  Array.isArray(value) && value.length <= DECK_SIZE && value.every(Number.isInteger);

/** One move at the table, from whoever sits at `seat`. */
function move(
  game: Game,
  seat: number,
  message: ClientMessage,
  rng: () => number,
): GameEvent[] | Refusal | "badMessage" {
  switch (message.t) {
    case "play":
      if (!isCards(message.cards)) return "badCards";
      return playCards(
        game,
        seat,
        message.cards,
        { color: message.color, call: message.call === true },
        rng,
      );
    case "draw":
      return drawCards(game, seat, rng);
    case "pass":
      return pass(game, seat);
    case "swap":
      return swapHands(game, seat, game.seats.findIndex((s) => s.id === message.to));
    case "call":
      return callLast(game, seat);
    case "catch":
      return catchOut(game, seat, rng);
    case "challenge":
      return challenge(game, seat, rng);
    default:
      return "badMessage";
  }
}

const QUIET: Update = { events: [], applyAt: 0 };

/** Applies one message from a seated player. */
export function handle(
  room: RoomState,
  id: string,
  message: ClientMessage,
  now: number,
  rng: () => number,
): Update | Denial {
  const isHost = actingHost(room)?.id === id;
  const { game } = room;
  const seat = seatOf(room, id);
  // Card sounds would drown out the phones still waiting to be measured.
  if ((message.t === "start" || message.t === "resume") && room.tuning && now < room.tuning.endsAt)
    return "tuning";

  switch (message.t) {
    case "sound": {
      const player = room.players.find((p) => p.id === id);
      if (player) player.sound = message.on === true;
      return QUIET;
    }
    case "settings":
      if (!isHost) return "notHost";
      // The round being played keeps the rules it was dealt with.
      room.rules = mergeRules(room.rules, message.rules);
      room.turnLimit = TURN_LIMITS.find((v) => v === message.turnLimit) ?? room.turnLimit;
      room.bgmMode = BGM_MODES.find((v) => v === message.bgmMode) ?? room.bgmMode;
      return QUIET;
    case "addBot":
      if (!isHost) return "notHost";
      return addBot(room) ?? QUIET;
    case "remove":
      if (!isHost) return "notHost";
      removePlayer(room, String(message.id));
      return QUIET;
    case "leave":
      removePlayer(room, id);
      return QUIET;
    case "start":
      if (!isHost) return "notHost";
      return isRunning(room) ? QUIET : start(room, now, rng);
    case "lobby":
      if (!isHost) return "notHost";
      if (isRunning(room)) {
        // An abandoned round never happened: no points, same opener.
        room.round--;
        room.players = room.players.filter((p) => !p.leaving);
      }
      room.paused = null;
      room.game = null;
      setTrack(room, "lobby", Math.max(now + LEAD_MS, room.busyUntil));
      return QUIET;
    case "pause":
      if (isRunning(room)) room.paused ??= { by: id, at: now };
      return QUIET;
    case "resume":
      if (room.paused) {
        // Nobody's clock ran while the table was on hold.
        room.openedAt += now - room.paused.at;
        for (const player of room.players) if (!player.connected) player.droppedAt = now;
        room.paused = null;
      }
      return QUIET;
    default: {
      if (room.paused) return "paused";
      if (!game || seat < 0) return "notYourTurn";
      const { openedAt, thinkMs } = room;
      const events = move(game, seat, message, rng);
      if (typeof events === "string") return events;
      const update = advance(room, game, events, now, rng);
      // Calling or catching is no move: the player to act keeps the time they
      // had left, and only the show itself is free.
      if (message.t === "call" || message.t === "catch")
        Object.assign(room, { openedAt: openedAt + room.busyUntil - Math.max(now, openedAt), thinkMs });
      return update;
    }
  }
}

export interface NextAction {
  seat: number;
  at: number;
  /** Due because the player dropped off, not because they are slow. */
  dropped: boolean;
}

/** The next moment the server has to move for somebody, and for which seat. */
export function nextAction(room: RoomState): NextAction | null {
  const { game } = room;
  // With every phone gone there is nobody to play for.
  if (!game || room.paused || !room.players.some((p) => p.connected)) return null;
  let soonest: NextAction | null = null;
  for (const seat of waitingSeats(game)) {
    const player = room.players.find((p) => p.id === game.seats[seat].id);
    if (!player) continue;
    let at = Infinity;
    let dropped = false;
    const cpuAt = room.openedAt + room.thinkMs + (game.uncalled === null ? 0 : CATCH_MS);
    if (player.token === null || player.auto) at = cpuAt;
    else {
      if (room.turnLimit) at = room.openedAt + room.turnLimit * 1000;
      if (!player.connected) {
        // The wait runs from the disconnection, not from each new turn.
        const limit = Math.max(cpuAt, player.droppedAt + DROPPED_MS);
        if (limit < at) at = limit;
        dropped = true;
      }
    }
    // Nobody's turn is settled while a call or catch is still being shown.
    at = Math.max(at, room.busyUntil);
    if (at < (soonest?.at ?? Infinity)) soonest = { seat, at, dropped };
  }
  return soonest;
}

/** Moves for a bot, a timed-out player or a dropped one, if anyone is due. */
export function tick(room: RoomState, now: number, rng: () => number): Update | null {
  const action = nextAction(room);
  const { game } = room;
  if (!game || !action || action.at > now) return null;
  if (action.dropped) {
    const player = room.players.find((p) => p.id === game.seats[action.seat].id);
    if (player) player.auto = true;
  }
  return advance(room, game, actForSeat(game, action.seat, rng), now, rng);
}

/** Has every connected phone chirp alone, in rounds, while `listener` records. */
export function planTuning(
  room: RoomState,
  listener: string,
  now: number,
): { slots: TuningSlot[]; endsAt: number } | Denial {
  if (isRunning(room) && !room.paused) return "playing";
  if (room.tuning && now < room.tuning.endsAt + TUNING_GRACE_MS) return "tuning";
  const phones = room.players.filter((p) => p.connected).map((p) => p.id);
  if (phones.length < 2) return "tooFew";
  const start = now + 1200;
  const slots = Array.from({ length: phones.length * TUNING_ROUNDS }, (_, i) => ({
    id: phones[i % phones.length],
    at: start + i * TUNING_SLOT_MS,
  }));
  const endsAt = start + slots.length * TUNING_SLOT_MS;
  room.tuning = { listener, phones, endsAt };
  return { slots, endsAt };
}

/** Closes the run. Only a phone with a `fault` is to blame for a missing `shift`. */
export function finishTuning(
  room: RoomState,
  id: string,
  { shifts, faults }: { shifts?: unknown; faults?: unknown },
  now: number,
): Map<string, { shift: number | null; fault: TuningFault | null }> | Denial {
  const { tuning } = room;
  if (tuning?.listener !== id || now > tuning.endsAt + TUNING_GRACE_MS) return "badMessage";
  room.tuning = null;
  const reported = new Map<string, unknown>(Object.entries(shifts ?? {}));
  const blamed = new Map<string, unknown>(Object.entries(faults ?? {}));
  return new Map(
    tuning.phones.map((phone) => {
      const shift = reported.get(phone);
      const fault = blamed.get(phone);
      return [
        phone,
        {
          shift: typeof shift === "number" && Number.isFinite(shift) ? shift : null,
          fault: fault === "unheard" || fault === "unsteady" ? fault : null,
        },
      ];
    }),
  );
}

/** What one player is allowed to see. */
export function viewFor(room: RoomState, id: string): RoomView {
  const { game, order } = room;
  const over = game?.phase === "over";
  const places = over ? order : null;
  const players = room.players.map((p): PlayerView => {
    const seat = seatOf(room, p.id);
    const finished = game?.finished.indexOf(seat) ?? -1;
    const place = places ? places.indexOf(p.id) : finished;
    return {
      id: p.id,
      name: p.name,
      avatar: p.avatar,
      bot: p.token === null && !p.leaving,
      connected: p.connected,
      auto: p.auto,
      waiting: game !== null && !over && seat < 0,
      points: p.points,
      earned: game?.earned[seat] ?? 0,
      cards: game?.seats[seat]?.hand.length ?? 0,
      place: seat >= 0 && place >= 0 ? place + 1 : null,
    };
  });

  const host = actingHost(room)?.id ?? id;
  const orchestra =
    room.bgmMode === "host"
      ? [host]
      : room.players.filter((p) => p.connected && p.sound).map((p) => p.id);
  const index = orchestra.indexOf(id);

  return {
    code: room.code,
    you: id,
    host,
    phase: !game ? "lobby" : over ? "result" : "play",
    round: room.round,
    players,
    rules: isRunning(room) ? game!.rules : room.rules,
    turnLimit: room.turnLimit,
    bgmMode: room.bgmMode,
    bgm: room.bgm,
    paused: room.paused ? { by: room.paused.by } : null,
    orchestra: { index, size: index < 0 ? 0 : orchestra.length },
    table: game && tableFor(room, game, id),
  };
}

function tableFor(room: RoomState, game: Game, id: string): TableView {
  const seat = seatOf(room, id);
  const { penalty, swapper, uncalled } = game;
  const idAt = (s: number | null) => (s === null ? null : game.seats[s].id);
  return {
    hand: sortHand(game.seats[seat]?.hand ?? []),
    turn: game.seats[game.turn].id,
    dir: game.dir,
    top: topOf(game),
    color: game.color,
    recent: game.recent,
    penalty: penalty && {
      count: penalty.count,
      kind: penalty.kind,
      // Whether it really was a bluff must not leave the server.
      challengeable: penalty.bluff !== null,
    },
    drawn: seat === game.turn ? game.drawn : null,
    swapper: idAt(swapper),
    uncalled: idAt(uncalled),
    waitingFor: waitingSeats(game).map((s) => game.seats[s].id),
    deadline:
      room.turnLimit && game.phase !== "over" && !room.paused
        ? room.openedAt + room.turnLimit * 1000
        : null,
  };
}
