import type { TuningSlot } from "../game/protocol.ts";
import { chirp, findChirp, shiftsFrom } from "./chirp.ts";
import { type Audio, setCapturing } from "./engine.ts";

/** A phone may be this early or late, microphone lag included. */
const EARLY_MS = 300;
const LATE_MS = 800;

const TAP = `registerProcessor("tap", class extends AudioWorkletProcessor {
  process([input]) {
    if (input[0]) this.port.postMessage([currentFrame, input[0].slice()]);
    return true;
  }
});`;

/** Each audio context needs the module once. */
const taps = new WeakMap<AudioContext, Promise<void>>();

function loadTap(ctx: AudioContext) {
  let ready = taps.get(ctx);
  if (!ready) {
    const url = URL.createObjectURL(new Blob([TAP], { type: "text/javascript" }));
    ready = ctx.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url));
    taps.set(ctx, ready);
    // A failed load must not spoil the next try.
    ready.catch(() => taps.delete(ctx));
  }
  return ready;
}

/** An open microphone, recording against the audio context's own clock. */
export class Mic {
  private readonly audio: Audio;
  private readonly stream: MediaStream;
  private readonly nodes: AudioNode[];
  private readonly chunks: [frame: number, samples: Float32Array][] = [];
  /** `ctx.currentTime - performance.now() / 1000`; any constant error cancels. */
  private readonly skew: number;

  private constructor(audio: Audio, stream: MediaStream) {
    const { ctx } = audio;
    this.audio = audio;
    this.stream = stream;
    const source = new MediaStreamAudioSourceNode(ctx, { mediaStream: stream });
    const tap = new AudioWorkletNode(ctx, "tap");
    tap.port.onmessage = ({ data }: MessageEvent<[number, Float32Array]>) => this.chunks.push(data);
    // Its output is silence, but only nodes that lead somewhere are run.
    source.connect(tap).connect(ctx.destination);
    this.nodes = [source, tap];
    this.skew = ctx.currentTime - performance.now() / 1000;
  }

  static async open(audio: Audio): Promise<Mic> {
    setCapturing(true);
    let stream: MediaStream | null = null;
    try {
      // Voice processing would erase the very sounds we are listening for.
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
      await audio.ctx.resume();
      await loadTap(audio.ctx);
      return new Mic(audio, stream);
    } catch (error) {
      for (const track of stream?.getTracks() ?? []) track.stop();
      setCapturing(false);
      throw error;
    }
  }

  close() {
    for (const node of this.nodes) node.disconnect();
    for (const track of this.stream.getTracks()) track.stop();
    setCapturing(false);
  }

  /** Finds every slot's chirp in the recording. `toLocal` maps server time. */
  async measure(slots: readonly TuningSlot[], toLocal: (at: number) => number) {
    const { sampleRate } = this.audio.ctx;
    const wave = chirp(sampleRate);
    const delays = new Map<string, (number | null)[]>();
    for (const { id, at } of slots) {
      const from = Math.round(((toLocal(at) - EARLY_MS) / 1000 + this.skew) * sampleRate);
      const heard = this.cut(from, Math.round(((EARLY_MS + LATE_MS) / 1000) * sampleRate));
      const found = findChirp(heard, wave, sampleRate);
      const rounds = delays.get(id) ?? [];
      rounds.push(found === null ? null : (found / sampleRate) * 1000 - EARLY_MS);
      delays.set(id, rounds);
      // Let the screen breathe between searches.
      await new Promise((resolve) => setTimeout(resolve));
    }
    return shiftsFrom(delays);
  }

  private cut(from: number, length: number) {
    const out = new Float32Array(length);
    for (const [frame, samples] of this.chunks) {
      const at = frame - from;
      if (at >= 0 && at + samples.length <= length) out.set(samples, at);
    }
    return out;
  }
}
