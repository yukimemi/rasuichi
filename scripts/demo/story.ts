// What the README GIF shows. The recorder itself knows nothing about the game.
import { type Card, isWild } from "../../src/game/cards.ts";
import type { Game, GameEvent } from "../../src/game/engine.ts";
import type { ClientMessage, TimedEvent } from "../../src/game/protocol.ts";
import type { Phone } from "./record.ts";
import type { Take } from "./rehearse.ts";

export const PHONES = [
  { name: "パパ", avatar: "🦁" },
  { name: "ママ", avatar: "🐰" },
] as const;
export const CPUS = 2;
export const BACKDROP = "radial-gradient(120% 90% at 50% 0%, #1b2f6b, #0b0a1c)";

/** The message a player would send to cause the first of these events. */
export function toMessage([first, ...rest]: readonly GameEvent[], game: Game): ClientMessage {
  switch (first.type) {
    case "play": {
      const wild = rest.find((e) => e.type === "wild");
      return {
        t: "play",
        cards: first.cards,
        color: wild?.color,
        call: rest.some((e) => e.type === "call"),
      };
    }
    case "draw":
      return { t: "draw" };
    case "pass":
      return { t: game.drawn === null ? "draw" : "pass" };
    case "call":
      return { t: "call" };
    case "caught":
      return { t: "catch" };
    default:
      throw new Error(`no message for ${first.type}`);
  }
}

/** The first pile-up that lands on somebody, and them drawing it. */
function pileUp(events: readonly TimedEvent[]) {
  const stack = events.findIndex((e) => e.type === "stack" && e.total >= 6);
  const drawn = events.find((e, i) => i > stack && e.type === "draw" && e.why === "penalty");
  return stack >= 0 && drawn?.type === "draw" ? drawn : null;
}

/** The winner's call. */
const lastCall = (events: readonly TimedEvent[], by: string) =>
  events.findLast((e) => e.type === "call" && e.by === by);

const winnerOf = (events: readonly TimedEvent[]) => events.find((e) => e.type === "finish")!;

/** Lower is better; null when the round is not worth filming. */
export function rate({ events, ids, order }: Take): number | null {
  const drawn = pileUp(events);
  if (!drawn || order[0] !== ids[0] || !lastCall(events, ids[0])) return null;
  return (drawn.at - events[0].at) * 2 + events[events.length - 1].at;
}

/** The parts to keep, in server time. */
export function scenes(events: readonly TimedEvent[]): [from: number, to: number][] {
  const drawn = pileUp(events)!;
  const winner = winnerOf(events);
  const call = lastCall(events, winner.by)!;
  const over = events[events.length - 1];
  return [
    [events[0].at - 2200, drawn.at + 1800],
    [call.at - 1500, call.at + 1100],
    [winner.at - 1800, over.at + 4200],
  ];
}

/** Does with taps what `message` says. */
export async function act(phone: Phone, message: ClientMessage, hand: readonly Card[]) {
  switch (message.t) {
    case "draw":
    case "pass":
      return phone.tap(".mine .btn-pass");
    case "call":
      return phone.tap(".shout");
    case "catch":
      return phone.tap(".shout-catch");
    case "play": {
      const { cards, color, call } = message;
      for (const card of cards) await phone.tap(".hand-card", hand.indexOf(card));
      if (call) await phone.tap(".mine .arm");
      await phone.tap(".mine .btn-go");
      // The last card goes out without asking for a colour.
      if (isWild(cards[0]) && cards.length < hand.length)
        await phone.tap(`.mine .colors [data-color="${color}"]`);
      return;
    }
    default:
      throw new Error(`cannot act out ${message.t}`);
  }
}
