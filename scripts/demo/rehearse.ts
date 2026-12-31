// Plays whole rounds against the real rules, without a server or a browser, to
// find a deal worth filming. `record.ts` then replays it move by move.
import type { Card } from "../../src/game/cards.ts";
import { actForSeat } from "../../src/game/bot.ts";
import { finalOrder, waitingSeats } from "../../src/game/engine.ts";
import type { ClientMessage, TimedEvent } from "../../src/game/protocol.ts";
import {
  createRoom,
  handle,
  join,
  nextAction,
  tick,
  type Update,
  viewFor,
} from "../../worker/room.ts";
import { seeded } from "./seeded.ts";
import { CPUS, PHONES, toMessage } from "./story.ts";

export interface Step {
  /** Index into `PHONES`. */
  phone: number;
  /** The hand it is played from, to notice a replay going astray. */
  hand: Card[];
  message: ClientMessage;
}

export interface Take {
  seed: number;
  steps: Step[];
  events: TimedEvent[];
  /** Player ids in `PHONES` order. */
  ids: string[];
  /** Best first. */
  order: string[];
}

/** Roughly how long a filmed turn takes once the table is free. */
const TURN_MS = 1300;

export function rehearse(seed: number): Take {
  const dice = seeded(seed);
  const rng = () => dice() / 2 ** 32;
  const whim = seeded(~seed);
  // The worker spends its first number on the room code.
  rng();

  const room = createRoom("0000", 0);
  const ids = PHONES.map(({ name, avatar }, i) => {
    const player = join(room, `phone-${i}`, name, avatar);
    if (typeof player === "string") throw new Error(player);
    return player.id;
  });
  const events: TimedEvent[] = [];
  const commit = (update: Update | string | null) => {
    if (update === null || typeof update === "string") throw new Error(`rehearsal stopped: ${update}`);
    events.push(...update.events);
  };
  for (let i = 0; i < CPUS; i++) commit(handle(room, ids[0], { t: "addBot" }, 0, rng));
  commit(handle(room, ids[0], { t: "start" }, 0, rng));

  const steps: Step[] = [];
  const game = room.game!;
  while (game.phase !== "over") {
    const [seat] = waitingSeats(game);
    const { id } = game.seats[seat];
    const phone = ids.indexOf(id);
    if (phone < 0) {
      commit(tick(room, nextAction(room)!.at, rng));
      continue;
    }
    // The people play like the CPU would, on a copy that leaves the dice alone.
    const message = toMessage(actForSeat(structuredClone(game), seat, () => whim() / 2 ** 32), game);
    steps.push({ phone, hand: viewFor(room, id).table!.hand, message });
    commit(handle(room, id, message, room.busyUntil + TURN_MS, rng));
  }
  return { seed, steps, events, ids, order: finalOrder(game) };
}
