import { Bgm } from "../audio/bgm.ts";
import { playChirp, playEffect, playMyTurn, playSoundcheck } from "../audio/effects.ts";
import { contextTimeAt, getAudio, holdAudio, unlockAudio } from "../audio/engine.ts";
import { Mic } from "../audio/mic.ts";
import { type Banner, celebrate, stageEvent } from "../fx/director.ts";
import { type Card, colorOf } from "../game/cards.ts";
import type { GameEvent, PilePlay } from "../game/engine.ts";
import type { ClientMessage, Denial, RoomView, ServerMessage, TimedEvent } from "../game/protocol.ts";
import { AUDIO_OFFSET_LIMIT, getPrefs, setPrefs } from "../prefs.ts";
import { ServerClock } from "./clock.ts";

export interface Thrown extends PilePlay {
  key: number;
}

export interface Snapshot {
  status: "connecting" | "online" | "closed";
  /** Why the room is gone for good, once `closed`. */
  reason: Denial | null;
  view: RoomView | null;
  pile: Thrown[];
  /** Events are still playing out; `view` is about to change. */
  busy: boolean;
  banner: Banner | null;
  notice: { key: number; reason: Denial } | null;
  /** Cards somebody just handed you. */
  gifts: readonly Card[];
  /** Progress of matching the phones by ear; `live` while still listening. */
  tuning: { key: number; text: string; live: boolean } | null;
}

interface Cue {
  at: number;
  run: () => void;
}

/** Reasons that end the connection instead of refusing one move. */
const FATAL: readonly Denial[] = ["noRoom", "roomFull", "removed"];
/** A socket this quiet after a ping is dead, whatever its state claims. */
const PONG_MS = 4000;
/** A sound this late would land on top of the next one. */
const TOO_LATE_MS = 150;
/** From the first beep of a sound check to the end of the last. */
const SOUNDCHECK_MS = 2000;
/** Older plays are buried anyway. */
const PILE_DEPTH = 5;

let nextKey = 1;

/** One seat at one room: the socket, the shared clock and the cue sheet. */
export class RoomClient {
  readonly code: string;
  readonly clock = new ServerClock();
  private readonly bgm = new Bgm(this.clock);
  private readonly listeners = new Set<() => void>();
  private ws: WebSocket | null = null;
  private retries = 0;
  private retryTimer = 0;
  private pingTimer = 0;
  private pongTimer = 0;
  private cues: Cue[] = [];
  private cueTimer = 0;
  private bannerTimer = 0;
  private tuningTimer = 0;
  private measureTimer = 0;
  private mic: Mic | null = null;
  /** This phone's microphone was the one listening in the last tuning run. */
  private listened = false;
  /** Whether this tab can carry a part, as last told to the server. */
  private sounding = false;
  private snapshot: Snapshot = {
    status: "connecting",
    reason: null,
    view: null,
    pile: [],
    busy: false,
    banner: null,
    notice: null,
    gifts: [],
    tuning: null,
  };

  constructor(code: string) {
    this.code = code;
  }

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getSnapshot = () => this.snapshot;

  open() {
    document.addEventListener("visibilitychange", this.wake);
    this.set({ status: "connecting", reason: null });
    this.connect();
  }

  close() {
    document.removeEventListener("visibilitychange", this.wake);
    this.hangUp();
    this.set({ status: "closed" });
  }

  send(message: ClientMessage) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(message));
  }

  /** Tells the server whether this tab can carry a part of the music. */
  setSound(on: boolean) {
    this.sounding = on;
    this.send({ t: "sound", on });
  }

  /** Opens this phone's microphone, then has everyone chirp in turn. */
  async tune() {
    const { view, tuning } = this.snapshot;
    if (!view || this.mic || tuning?.live) return;
    // Settle the obvious refusals before asking for a microphone.
    if (view.players.filter((p) => p.connected).length < 2)
      return this.announce("2台以上のスマホが部屋にいるときに使えます");
    if (view.phase === "play" && !view.paused)
      return this.announce("勝負を中断してから試してください");
    const audio = getAudio();
    if (!audio) {
      unlockAudio();
      return this.announce("音の準備をしています。もう一度押してください");
    }
    this.announce("マイクの使用を許可してください", 60_000);
    const asked = this.snapshot.tuning;
    let mic: Mic;
    try {
      mic = await Mic.open(audio);
    } catch {
      if (this.snapshot.tuning === asked) this.announce("マイクを使えませんでした");
      return;
    }
    // Answered too late: the wait timed out, or somebody else got there first.
    if (this.snapshot.tuning !== asked) return mic.close();
    this.mic = mic;
    if (this.ws?.readyState !== WebSocket.OPEN) {
      this.closeMic();
      return this.announce("通信が切れています。もう一度試してください");
    }
    this.announce("準備中…", 6000);
    this.send({ t: "tune" });
  }

  /** With `liveMs`, stays up until replaced, or gives up after that long. */
  private announce(text: string, liveMs?: number) {
    clearTimeout(this.tuningTimer);
    this.set({ tuning: { key: nextKey++, text, live: liveMs !== undefined } });
    if (liveMs !== undefined)
      this.tuningTimer = window.setTimeout(() => {
        this.closeMic();
        this.set({ tuning: null });
      }, liveMs);
  }

  private closeMic() {
    clearTimeout(this.measureTimer);
    this.mic?.close();
    this.mic = null;
  }

  private startTuning({ listener, slots, endsAt }: Extract<ServerMessage, { t: "tune" }>) {
    const you = this.snapshot.view?.you;
    const left = endsAt - this.clock.now();
    // Somebody else got to listen; an open microphone would skew our own chirp.
    this.listened = listener === you;
    if (!this.listened) this.closeMic();
    this.bgm.hushUntil(endsAt);
    this.announce("🎤 音を合わせています。静かに…", left + 6000);
    const audio = getAudio();
    if (audio) {
      // Replacing the context would drop these chirps.
      holdAudio(this.clock.toLocal(endsAt));
      for (const { id, at } of slots)
        if (id === you) playChirp(audio, contextTimeAt(audio, this.clock.toLocal(at)));
    }
    const { mic } = this;
    if (!mic) return;
    this.measureTimer = window.setTimeout(async () => {
      const report = await mic.measure(slots, (at) => this.clock.toLocal(at));
      if (this.mic !== mic) return;
      this.closeMic();
      this.send({ t: "tuned", ...report });
    }, left);
  }

  private finishTuning({ shift, fault, faults }: Extract<ServerMessage, { t: "tuned" }>) {
    const details = faults.length && (this.listened || fault === null)
      ? `（${faults.map(({ name, fault }) =>
        `${name}：${fault === "unheard" ? "聞き取り不足" : "タイミングが不安定"}`,
      ).join("、")}）`
      : "";
    if (shift === null) {
      const guidance = fault === "unsteady"
        ? "このスマホの音は聞こえましたが、タイミングが安定しません。もう一度試してください"
        : fault === "unheard"
          ? this.listened
            ? "このスマホは自分の音を聞き取れませんでした。別のスマホで「自動で合わせる」を押してみてください"
            : "このスマホの音を聞き取れませんでした。音量を上げて近づけてください"
          : "安定して聞き取れたスマホが2台に満たず、合わせられませんでした。音量を上げて近づけるか、もう一度試してください";
      return this.announce(guidance + details);
    }
    const wanted = getPrefs().audioOffset + Math.round(shift);
    const audioOffset = Math.max(-AUDIO_OFFSET_LIMIT, Math.min(AUDIO_OFFSET_LIMIT, wanted));
    setPrefs({ audioOffset });
    this.announce(
      wanted !== audioOffset
        ? "遅れが大きすぎて合わせきれません。Bluetooth を切ってみてください" + details
        : details
          ? `合わせました${details}`
          : "みんなの音を合わせました!",
    );
  }

  private set(patch: Partial<Snapshot>) {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of this.listeners) listener();
  }

  private connect() {
    clearTimeout(this.retryTimer);
    const scheme = location.protocol === "https:" ? "wss" : "ws";
    const ws = new WebSocket(`${scheme}://${location.host}/api/rooms/${this.code}/ws`);
    this.ws = ws;
    ws.onopen = () => {
      this.retries = 0;
      const { token, name, avatar } = getPrefs();
      this.clock.reset();
      // A quick burst settles the clock before the first card is played.
      for (let i = 0; i < 8; i++) setTimeout(() => this.ping(ws), i * 90);
      this.send({ t: "hello", token, name, avatar });
      clearInterval(this.pingTimer);
      this.pingTimer = window.setInterval(() => this.ping(ws), 8000);
    };
    ws.onmessage = ({ data }) => {
      if (this.ws === ws) this.receive(JSON.parse(String(data)) as ServerMessage);
    };
    ws.onclose = () => this.lost(ws);
  }

  private lost(ws: WebSocket) {
    if (this.ws !== ws) return;
    this.ws = null;
    clearInterval(this.pingTimer);
    clearTimeout(this.pongTimer);
    this.set({ status: "connecting" });
    this.retryTimer = window.setTimeout(
      () => this.connect(),
      Math.min(5000, 300 * 2 ** this.retries++),
    );
  }

  private ping(ws: WebSocket) {
    if (ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ t: "ping", c: performance.now() } satisfies ClientMessage));
    clearTimeout(this.pongTimer);
    this.pongTimer = window.setTimeout(() => {
      this.lost(ws);
      ws.close();
    }, PONG_MS);
  }

  /** Phones drop sockets while locked; come back the moment they wake. */
  private wake = () => {
    if (document.hidden || this.snapshot.status === "closed") return;
    if (this.ws?.readyState === WebSocket.OPEN) this.ping(this.ws);
    else if (!this.ws) this.connect();
  };

  private hangUp() {
    const { ws } = this;
    this.ws = null;
    ws?.close();
    this.bgm.stop();
    this.cues = [];
    clearTimeout(this.cueTimer);
    clearTimeout(this.bannerTimer);
    clearTimeout(this.tuningTimer);
    this.closeMic();
    this.set({ tuning: null });
    clearTimeout(this.retryTimer);
    clearInterval(this.pingTimer);
    clearTimeout(this.pongTimer);
  }

  private receive(message: ServerMessage) {
    switch (message.t) {
      case "pong":
        clearTimeout(this.pongTimer);
        this.clock.record(message.c, message.s, performance.now());
        break;
      case "state":
        this.enqueue(message.view, message.events, message.applyAt);
        break;
      case "soundcheck": {
        const audio = getAudio();
        if (audio) {
          const at = this.clock.toLocal(message.at);
          holdAudio(at + SOUNDCHECK_MS);
          playSoundcheck(audio, contextTimeAt(audio, at));
        }
        break;
      }
      case "tune":
        this.startTuning(message);
        break;
      case "tuned":
        this.finishTuning(message);
        break;
      case "denied":
        if (this.mic) {
          this.closeMic();
          clearTimeout(this.tuningTimer);
          this.set({ tuning: null });
        }
        if (FATAL.includes(message.reason)) {
          this.hangUp();
          this.set({ status: "closed", reason: message.reason });
        } else this.set({ notice: { key: nextKey++, reason: message.reason } });
        break;
    }
  }

  private enqueue(view: RoomView, events: TimedEvent[], applyAt: number) {
    // Another tab of this browser is the same player; when it goes to sleep it
    // drops the part for this one too, so a tab still sounding claims it back.
    // Checked here, not on the staged view, so it happens before the music runs out.
    if (this.sounding && view.bgmMode !== "host" && view.orchestra.size === 0)
      this.send({ t: "sound", on: true });
    // Music follows the clock, not the cue sheet: it already knows its start.
    this.bgm.update(view);
    if (!this.snapshot.view) {
      this.apply(view);
      this.set({ status: "online", pile: pileOf(view) });
      if (!events.length) return;
    } else if (this.snapshot.status !== "online") {
      // Whatever was missed while offline is history; start from the truth.
      this.cues = [];
      this.set({ status: "online", pile: pileOf(view) });
    }

    const audio = getAudio();
    const now = this.clock.now();
    for (const event of events) {
      if (audio && event.at > now - TOO_LATE_MS) {
        const at = contextTimeAt(audio, this.clock.toLocal(event.at));
        const { index, size } = view.orchestra;
        playEffect(audio, event, Math.max(at, audio.ctx.currentTime), { index, size });
        if (event.type === "call") this.bgm.duck(at, 0.7);
        if (event.type === "caught" || event.type === "challenge") this.bgm.duck(at, 1);
      }
    }
    // A quiet update must not overtake events that are still playing out.
    const floor = this.cues.at(-1)?.at ?? 0;
    const cues = events.map((event): Cue => ({ at: event.at, run: () => this.perform(event, view) }));
    cues.push({ at: Math.max(applyAt, floor), run: () => this.apply(view) });
    this.cues.push(...cues);
    this.cues.sort((a, b) => a.at - b.at);
    this.runCues();
  }

  private runCues = () => {
    clearTimeout(this.cueTimer);
    const now = this.clock.now();
    while (this.cues.length && this.cues[0].at <= now + 4) this.cues.shift()?.run();
    const busy = this.cues.length > 0;
    if (busy !== this.snapshot.busy) this.set({ busy });
    if (busy) this.cueTimer = window.setTimeout(this.runCues, this.cues[0].at - now);
  };

  private perform(event: GameEvent, next: RoomView) {
    const banner = stageEvent(event, next);
    if (banner) {
      clearTimeout(this.bannerTimer);
      this.bannerTimer = window.setTimeout(() => this.set({ banner: null }), banner.ms);
      this.set({ banner });
    }
    const { pile, view } = this.snapshot;
    if (event.type === "play") {
      const { by, cards } = event;
      this.set({
        pile: [...pile, { key: nextKey++, by, cards }].slice(-PILE_DEPTH),
        view: view && withoutCards(view, by, cards),
        gifts: [],
      });
    } else if (event.type === "wild" && view?.table) {
      this.set({ view: { ...view, table: { ...view.table, color: event.color } } });
    } else if (event.type === "deal") {
      this.set({ pile: [{ key: nextKey++, by: null, cards: [event.first] }] });
    }
  }

  private apply(view: RoomView) {
    const before = this.snapshot.view;
    const held = before?.table?.hand;
    const hand = view.table?.hand ?? [];
    // Only additions count: after a trade the whole hand is new.
    const grew = before?.round === view.round && !!held?.length && held.every((c) => hand.includes(c));
    const gifts = grew ? hand.filter((c) => !held.includes(c)) : [];
    this.set({ view, ...(gifts.length ? { gifts } : {}) });

    const mustAct = view.table?.waitingFor.includes(view.you) ?? false;
    const wasActing = before?.table?.waitingFor.includes(view.you) ?? false;
    // A skip or a reverse can hand the turn straight back.
    const again = before?.table?.top !== view.table?.top && view.table?.swapper === null;
    if (mustAct && (!wasActing || again)) {
      const audio = getAudio();
      if (audio) playMyTurn(audio);
      navigator.vibrate?.(35);
    }
    if (view.phase === "result" && before && before.phase !== "result") celebrate();
  }
}

const pileOf = (view: RoomView): Thrown[] =>
  view.table?.recent.map((play) => ({ key: nextKey++, ...play })) ?? [];

/** The old view with a play already moved from the player's hand to the pile. */
function withoutCards(view: RoomView, by: string, cards: readonly Card[]): RoomView {
  const { table } = view;
  return {
    ...view,
    players: view.players.map((p) => (p.id === by ? { ...p, cards: p.cards - cards.length } : p)),
    table: table && {
      ...table,
      color: colorOf(cards[cards.length - 1]) ?? table.color,
      hand: by === view.you ? table.hand.filter((c) => !cards.includes(c)) : table.hand,
    },
  };
}
