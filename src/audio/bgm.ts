import type { RoomView } from "../game/protocol.ts";
import type { ServerClock } from "../net/clock.ts";
import { type Audio, contextTimeAt, getAudio } from "./engine.ts";
import { partsFor } from "./parts.ts";
import { type Part, type Song, SONGS, type Voice } from "./songs.ts";
import { hiss, midiToHz, tone } from "./synth.ts";

/** Far enough ahead to cover Bluetooth latency and a sluggish timer. */
const HORIZON_MS = 700;
const TICK_MS = 120;

/**
 * Plays whichever song the room is on. Every note is placed from the server
 * clock alone, so phones agree without ever talking to each other.
 */
export class Bgm {
  private readonly clock: ServerClock;
  private timer = 0;
  private cue: RoomView["bgm"] | null = null;
  private bus: GainNode | null = null;
  private nextStep = 0;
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
    if (this.cue?.startAt !== view.bgm.startAt || this.cue.track !== view.bgm.track) {
      const audio = getAudio();
      if (audio) this.release(contextTimeAt(audio, this.clock.toLocal(view.bgm.startAt)));
      this.cue = view.bgm;
    }
    if (!this.timer) this.timer = window.setInterval(() => this.tick(), TICK_MS);
  }

  stop() {
    clearInterval(this.timer);
    this.timer = 0;
    const audio = getAudio();
    if (audio) this.release(audio.ctx.currentTime);
    this.cue = null;
  }

  hushUntil(at: number) {
    this.quietUntil = at;
  }

  /** Briefly makes room for a big moment. */
  duck(at: number, seconds: number) {
    const gain = this.bus?.gain;
    if (!gain) return;
    gain.setTargetAtTime(0.25, at, 0.03);
    gain.setTargetAtTime(1, at + seconds, 0.25);
  }

  /** Lets the current song ring until `at`, then drops it. */
  private release(at: number) {
    const { bus } = this;
    this.bus = null;
    if (!bus) return;
    const from = Math.max(at, bus.context.currentTime);
    bus.gain.cancelScheduledValues(from);
    bus.gain.setTargetAtTime(0, from, 0.04);
    setTimeout(() => bus.disconnect(), (from - bus.context.currentTime + 0.5) * 1000);
  }

  private tick() {
    const audio = getAudio();
    const { cue } = this;
    if (!audio || !cue || this.paused || this.clock.now() < this.quietUntil) {
      // Silent: rejoin on the beat rather than replaying what was missed.
      this.bus?.disconnect();
      this.bus = null;
      return;
    }
    const song = SONGS[cue.track];
    const now = this.clock.now();
    const earliest = Math.max(0, Math.ceil((now + 60 - cue.startAt) / song.stepMs));
    if (!this.bus) {
      this.bus = new GainNode(audio.ctx);
      this.bus.connect(audio.bgm);
      this.nextStep = earliest;
    }
    this.nextStep = Math.max(this.nextStep, earliest);
    for (;;) {
      const due = cue.startAt + this.nextStep * song.stepMs;
      if (due > now + HORIZON_MS) break;
      const at = contextTimeAt(audio, this.clock.toLocal(due));
      if (at > audio.ctx.currentTime)
        for (const part of this.parts)
          for (const voice of song.parts[part][this.nextStep % song.steps])
            perform(audio, this.bus, song, part, voice, at);
      this.nextStep++;
    }
  }
}

function perform(audio: Audio, out: AudioNode, song: Song, part: Part, voice: Voice, at: number) {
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
      tone(audio, out, { type: "sawtooth", from, at, length: length * 1.1, gain: 0.05, attack: 0.01, cutoff: 1900 });
      break;
    case "bass":
      // Phone speakers roll off below 300 Hz, so the upper octave carries it.
      tone(audio, out, { type: "sawtooth", from, at, length: length * 0.95, gain: 0.26, cutoff: song.heavy ? 1500 : 800 });
      tone(audio, out, { type: "square", from: from * 2, at, length: length * 0.7, gain: 0.07, cutoff: 1400 });
      break;
    case "arp":
      tone(audio, out, { type: "square", from, at, length: length * 0.9, gain: 0.045, cutoff: 3600 });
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
