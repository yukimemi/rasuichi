import type { RoomView } from "../game/protocol.ts";
import type { ServerClock } from "../net/clock.ts";
import { type Audio, contextTimeAt, getAudio } from "./engine.ts";
import { boostFor, partsFor } from "./parts.ts";
import { stepsDue } from "./schedule.ts";
import { type Part, type Song, SONGS, type Voice } from "./songs.ts";
import { hiss, midiToHz, tone } from "./synth.ts";

const TICK_MS = 120;
/** How far the new song's start may wobble before the old one's fade is moved. */
const END_SLOP_S = 0.02;

/** One song on its way out of the speaker. */
interface Deck {
  cue: RoomView["bgm"];
  bus: GainNode | null;
  /** The first step not yet placed, or null when joining in. */
  next: number | null;
  /** The context time its bus is set to fade out at, if any. */
  endsAt: number | null;
}

/**
 * Plays whichever song the room is on. Every note is placed from the server
 * clock alone, so phones agree without ever talking to each other.
 */
export class Bgm {
  private readonly clock: ServerClock;
  private timer = 0;
  private deck: Deck | null = null;
  /** The song before, which plays on until the new one starts. */
  private outgoing: Deck | null = null;
  private parts: readonly Part[] = [];
  private paused = false;
  /** Server time until which the band stays silent. */
  private quietUntil = 0;

  constructor(clock: ServerClock) {
    this.clock = clock;
  }

  update(view: RoomView) {
    this.paused = view.paused !== null;
    this.parts = partsFor(view.bgmMode, view.orchestra.index, view.orchestra.size);
    const { deck } = this;
    if (deck?.cue.startAt !== view.bgm.startAt || deck.cue.track !== view.bgm.track) {
      if (deck && deck.cue.startAt <= this.clock.now()) {
        fade(this.outgoing);
        this.outgoing = deck;
      } else fade(deck);
      this.deck = { cue: view.bgm, bus: null, next: null, endsAt: null };
    }
    if (!this.timer) this.timer = window.setInterval(() => this.tick(), TICK_MS);
  }

  stop() {
    clearInterval(this.timer);
    this.timer = 0;
    fade(this.outgoing);
    fade(this.deck);
    this.outgoing = this.deck = null;
  }

  hushUntil(at: number) {
    this.quietUntil = at;
  }

  /** Briefly makes room for a big moment. */
  duck(at: number, seconds: number) {
    for (const deck of [this.outgoing, this.deck]) {
      deck?.bus?.gain.setTargetAtTime(0.25, at, 0.03);
      deck?.bus?.gain.setTargetAtTime(1, at + seconds, 0.25);
    }
  }

  private tick() {
    const audio = getAudio();
    const { deck, outgoing } = this;
    if (!deck) return;
    const now = this.clock.now();
    if (!audio || this.paused || now < this.quietUntil) {
      // Silent: rejoin on the beat rather than replaying what was missed.
      silence(outgoing);
      silence(deck);
      return;
    }
    for (const playing of [outgoing, deck])
      // The audio context was replaced under it.
      if (playing?.bus && playing.bus.context !== audio.ctx) silence(playing);
    if (outgoing) {
      // Held until the new song is actually sounding, so a clock corrected
      // backwards moves the handover instead of leaving a gap.
      const end = contextTimeAt(audio, this.clock.toLocal(deck.cue.startAt));
      if (audio.ctx.currentTime >= end) {
        fade(outgoing);
        this.outgoing = null;
      } else {
        this.play(audio, outgoing, end);
        endAt(outgoing, end);
      }
    }
    this.play(audio, deck);
  }

  /** Places the notes that are due, up to the context time `end`. */
  private play(audio: Audio, deck: Deck, end = Infinity) {
    const song = SONGS[deck.cue.track];
    const stepSeconds = song.stepMs / 1000;
    // Measured at the speaker, so a slow one gets its notes that much earlier.
    const start = contextTimeAt(audio, this.clock.toLocal(deck.cue.startAt));
    const { first, last, restart } = stepsDue(deck.next, audio.ctx.currentTime - start, stepSeconds);
    if (restart) fade(deck);
    if (!deck.bus) {
      deck.bus = new GainNode(audio.ctx);
      deck.bus.connect(audio.bgm);
    }
    const boost = boostFor(this.parts);
    let step = first;
    for (; step <= last; step++) {
      const at = start + step * stepSeconds;
      if (at >= end) break;
      for (const part of this.parts)
        for (const voice of song.parts[part][step % song.steps])
          perform(audio, deck.bus, song, part, voice, at, boost);
    }
    // Short of `last` when the song is ending, should its end be put off.
    deck.next = step;
  }
}

/** Cuts a deck off; it can pick up again wherever the song is by then. */
function silence(deck: Deck | null) {
  if (!deck) return;
  deck.bus?.disconnect();
  deck.bus = deck.next = deck.endsAt = null;
}

/** Sets a playing deck to fade out at `at`, moving a fade set for another time. */
function endAt(deck: Deck, at: number) {
  const { bus, endsAt } = deck;
  if (!bus || (endsAt !== null && Math.abs(endsAt - at) < END_SLOP_S)) return;
  // Dropping a fade already under way brings the song back up.
  if (endsAt !== null) bus.gain.cancelScheduledValues(Math.min(endsAt, at));
  bus.gain.setTargetAtTime(0, at, 0.04);
  deck.endsAt = at;
}

/** Fades a deck out now and drops it. */
function fade(deck: Deck | null) {
  const bus = deck?.bus;
  if (!deck || !bus) return;
  deck.bus = deck.next = deck.endsAt = null;
  const from = bus.context.currentTime;
  bus.gain.cancelScheduledValues(from);
  bus.gain.setTargetAtTime(0, from, 0.04);
  setTimeout(() => bus.disconnect(), 500);
}

function perform(
  audio: Audio,
  out: AudioNode,
  song: Song,
  part: Part,
  voice: Voice,
  at: number,
  boost: number,
) {
  if ("drum" in voice) return drum(audio, out, voice.drum, at);
  const from = midiToHz(voice.midi);
  const length = (voice.steps * song.stepMs) / 1000;
  switch (part) {
    case "lead":
      for (const detune of [-7, 7])
        tone(audio, out, {
          type: song.heavy ? "sawtooth" : "square",
          from,
          at,
          length: length * 1.05,
          gain: song.heavy ? 0.13 : 0.1,
          attack: 0.012,
          cutoff: song.heavy ? 4200 : 3000,
          detune,
        });
      break;
    case "chords":
      tone(audio, out, { type: "sawtooth", from, at, length: length * 1.1, gain: 0.05 * boost, attack: 0.01, cutoff: 1900 });
      break;
    case "bass":
      // Phone speakers roll off below 300 Hz, so the upper octave carries it.
      tone(audio, out, { type: "sawtooth", from, at, length: length * 0.95, gain: 0.26, cutoff: song.heavy ? 1500 : 800 });
      tone(audio, out, { type: "square", from: from * 2, at, length: length * 0.7, gain: 0.07, cutoff: 1400 });
      break;
    case "arp":
      tone(audio, out, { type: "square", from, at, length: length * 0.9, gain: 0.045 * boost, cutoff: 3600 });
      break;
    case "drums":
      break;
  }
}

function drum(audio: Audio, out: AudioNode, kind: Extract<Voice, { drum: string }>["drum"], at: number) {
  switch (kind) {
    case "kick":
      tone(audio, out, { from: 170, to: 45, at, length: 0.2, gain: 0.7 });
      hiss(audio, out, { at, length: 0.02, gain: 0.25, filter: "highpass", from: 1800 });
      break;
    case "snare":
      hiss(audio, out, { at, length: 0.16, gain: 0.34, filter: "highpass", from: 1400 });
      tone(audio, out, { type: "triangle", from: 230, to: 150, at, length: 0.1, gain: 0.3 });
      break;
    case "hat":
      hiss(audio, out, { at, length: 0.04, gain: 0.11, filter: "highpass", from: 8000 });
      break;
    case "open":
      hiss(audio, out, { at, length: 0.13, gain: 0.1, filter: "highpass", from: 7000 });
      break;
    case "crash":
      hiss(audio, out, { at, length: 1.1, gain: 0.2, filter: "highpass", from: 4500 });
      break;
    case "taiko":
      tone(audio, out, { from: 120, to: 60, at, length: 0.35, gain: 0.6 });
      hiss(audio, out, { at, length: 0.05, gain: 0.3, filter: "bandpass", from: 500 });
      break;
  }
}
