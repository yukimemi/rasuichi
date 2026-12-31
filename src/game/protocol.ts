import type { Card, Color } from "./cards.ts";
import type { GameEvent, PilePlay, Refusal } from "./engine.ts";
import type { Rules } from "./rules.ts";

export const MAX_PLAYERS = 8;
export const NAME_LENGTH = 8;
export const AVATARS = [
  "🦁", "🐯", "🐼", "🦊", "🐸", "🐙", "🦄", "🐲",
  "🐧", "🐰", "🐻", "🦖", "👑", "🥷", "🤖", "👻",
] as const;
export const TURN_LIMITS = [0, 15, 30] as const;
export const BGM_MODES = ["ensemble", "unison", "host"] as const;

export type TurnLimit = (typeof TURN_LIMITS)[number];
export type BgmMode = (typeof BGM_MODES)[number];
/** `pinch` takes over while somebody is down to one card. */
export type Track = "lobby" | "battle" | "pinch" | "result";

export interface Profile {
  name: string;
  avatar: string;
}

export interface PlayerView extends Profile {
  id: string;
  bot: boolean;
  connected: boolean;
  /** The CPU is covering for a disconnected human. */
  auto: boolean;
  /** Sitting out until the next round starts. */
  waiting: boolean;
  points: number;
  /** Points won in the round on the table. */
  earned: number;
  cards: number;
  /** 1-based place this round, null while still playing. */
  place: number | null;
}

export interface TableView {
  hand: Card[];
  turn: string;
  dir: 1 | -1;
  top: Card;
  color: Color;
  recent: PilePlay[];
  penalty: { count: number; kind: "draw2" | "wild4"; challengeable: boolean } | null;
  /** The card you just drew and may still play. */
  drawn: Card | null;
  /** Who is choosing a hand to trade for. */
  swapper: string | null;
  /** Down to one card without saying so: fair game for everyone else. */
  uncalled: string | null;
  /** Everyone the table is waiting for. */
  waitingFor: string[];
  /** Server time the current choice times out. */
  deadline: number | null;
}

export interface RoomView {
  code: string;
  you: string;
  host: string;
  phase: "lobby" | "play" | "result";
  round: number;
  players: PlayerView[];
  rules: Rules;
  turnLimit: TurnLimit;
  bgmMode: BgmMode;
  bgm: { track: Track; startAt: number };
  /** Set while the round is on hold. */
  paused: { by: string } | null;
  /** Your place in the phone orchestra; `size` 0 means you are silent. */
  orchestra: { index: number; size: number };
  table: TableView | null;
}

export type TimedEvent = GameEvent & { at: number };

/** One phone's turn to chirp for the listener. */
export interface TuningSlot {
  id: string;
  at: number;
}

/** Why the listener could not place a phone. */
export type TuningFault = "unheard" | "unsteady";

export type ClientMessage =
  | { t: "hello"; token: string; name: string; avatar: string }
  | { t: "ping"; c: number }
  | { t: "sound"; on: boolean }
  | { t: "settings"; rules?: Partial<Rules>; turnLimit?: TurnLimit; bgmMode?: BgmMode }
  | { t: "addBot" }
  | { t: "remove"; id: string }
  | { t: "start" }
  /** Back to the lobby, abandoning the round if one is running. */
  | { t: "lobby" }
  | { t: "pause" }
  | { t: "resume" }
  /** `color` goes with a wild card, `call` with the second to last. */
  | { t: "play"; cards: Card[]; color?: Color; call?: boolean }
  /** Draws a card, or takes the whole penalty. */
  | { t: "draw" }
  /** Keeps the card just drawn. */
  | { t: "pass" }
  | { t: "swap"; to: string }
  | { t: "call" }
  | { t: "catch" }
  | { t: "challenge" }
  | { t: "soundcheck" }
  /** This phone's microphone is open; have everyone chirp in turn. */
  | { t: "tune" }
  /** What the listener worked out: ms each phone should play earlier. */
  | { t: "tuned"; shifts: Record<string, number>; faults: Record<string, TuningFault> }
  | { t: "leave" };

export type Denial =
  | Refusal
  | "roomFull"
  | "noRoom"
  | "removed"
  | "notHost"
  | "tooFew"
  | "paused"
  | "playing"
  | "tuning"
  | "badMessage";

export type ServerMessage =
  | { t: "pong"; c: number; s: number }
  /** Run each event at its `at`, then show `view` at `applyAt`. */
  | { t: "state"; view: RoomView; events: TimedEvent[]; applyAt: number }
  | { t: "soundcheck"; at: number }
  | { t: "tune"; listener: string; slots: TuningSlot[]; endsAt: number }
  /** `shift` is null when this phone could not be compared; `fault` is set if it was the reason. */
  | {
      t: "tuned";
      shift: number | null;
      fault: TuningFault | null;
      faults: { name: string; fault: TuningFault }[];
      /** Names only, for tabs that still run the previous client after a deploy. */
      missed: string[];
    }
  | { t: "denied"; reason: Denial };

/** Head start that lets every phone hear about an event before it plays. */
export const LEAD_MS = 280;

/** How long each event holds the stage before the next one starts. */
export const EVENT_MS: Record<GameEvent["type"], number> = {
  deal: 1700,
  jumpIn: 700,
  play: 380,
  wild: 750,
  stack: 900,
  draw: 650,
  skip: 700,
  reverse: 750,
  swap: 1100,
  rotate: 1100,
  call: 950,
  caught: 1200,
  challenge: 1500,
  pass: 260,
  finish: 1900,
  over: 900,
};
