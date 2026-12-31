import { getPrefs, onPrefs } from "../prefs.ts";
import { PaceCheck } from "./pace.ts";

export interface Audio {
  ctx: AudioContext;
  se: GainNode;
  bgm: GainNode;
  /** Send here for a long hall tail. */
  hall: AudioNode;
  noise: AudioBuffer;
}

let audio: Audio | null = null;
/** Smoothed `contextTime - performance.now() / 1000` at the speaker. */
let skew: number | null = null;
/** The microphone is open, which needs a different iOS audio session. */
let capturing = false;
const stateListeners = new Set<() => void>();
const pace = new PaceCheck();
const PACE_CHECK_MS = 500;
/** Rebuilding interrupts the music, so a phone it does not help gets longer breaks. */
let rebuildPause = 15_000;
let rebuildAfter = 0;
/** Sounds already queued on the context that a rebuild would throw away. */
let heldUntil = 0;
/** A replacement that has not started yet; the slow context plays on meanwhile. */
let spare: Audio | null = null;

const announceState = () => {
  for (const listener of stateListeners) listener();
};

function build(latencyHint: AudioContextLatencyCategory): Audio {
  const ctx = new AudioContext({ latencyHint });
  ctx.onstatechange = () => {
    if (spare?.ctx === ctx) return promote();
    pace.reset();
    announceState();
  };

  const limiter = new DynamicsCompressorNode(ctx, {
    threshold: -10,
    knee: 6,
    ratio: 12,
    attack: 0.003,
    release: 0.18,
  });
  limiter.connect(ctx.destination);

  const noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const samples = noise.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;

  const tail = ctx.createBuffer(2, Math.floor(ctx.sampleRate * 1.8), ctx.sampleRate);
  for (let channel = 0; channel < 2; channel++) {
    const data = tail.getChannelData(channel);
    for (let i = 0; i < data.length; i++)
      data[i] = (Math.random() * 2 - 1) * (1 - i / data.length) ** 3;
  }

  const se = new GainNode(ctx);
  const bgm = new GainNode(ctx);
  const hall = new ConvolverNode(ctx, { buffer: tail });
  se.connect(limiter);
  bgm.connect(limiter);
  hall.connect(new GainNode(ctx, { gain: 0.5 })).connect(se);
  return { ctx, se, bgm, hall, noise };
}

function applyVolumes() {
  if (!audio) return;
  const { bgmVolume, seVolume } = getPrefs();
  audio.bgm.gain.value = bgmVolume * 0.55;
  audio.se.gain.value = seVolume;
}
onPrefs(applyVolumes);

/** Only a new context recovers from a changed sample rate. */
function rebuildWhenOff() {
  const running = getAudio();
  // The recording is timed against the context it was opened on.
  if (!running || capturing) return pace.reset();
  const now = performance.now();
  if (spare || !pace.isOff(running.ctx.currentTime, now / 1000)) return;
  if (now < rebuildAfter || now < heldUntil) return;
  rebuildAfter = now + rebuildPause;
  rebuildPause *= 2;
  pace.reset();
  // Larger buffers, in case the phone was merely too busy for small ones.
  // The slow context keeps playing until this one runs: a phone out of
  // contexts, or one that wants a tap first, would otherwise fall silent.
  spare = build("balanced");
  void spare.ctx.resume();
  promote();
}

/** Swaps in the replacement once it can actually make a sound. */
function promote() {
  const next = spare;
  if (!next || next.ctx.state !== "running") return;
  spare = null;
  // Sounds and a recording on the old context would be lost; a later check retries.
  if (capturing || performance.now() < heldUntil) {
    next.ctx.onstatechange = null;
    void next.ctx.close();
    return;
  }
  if (audio) {
    audio.ctx.onstatechange = null;
    void audio.ctx.close();
  }
  audio = next;
  skew = null;
  pace.reset();
  applyVolumes();
  announceState();
}

/** Must run inside a tap at least once; browsers keep audio locked until then. */
export function unlockAudio() {
  // iOS otherwise treats Web Audio as a ringtone and the mute switch kills it.
  if (navigator.audioSession)
    navigator.audioSession.type = capturing ? "play-and-record" : "playback";
  if (!audio) {
    audio = build("interactive");
    applyVolumes();
    setInterval(rebuildWhenOff, PACE_CHECK_MS);
  }
  if (audio.ctx.state !== "running") {
    skew = null;
    void audio.ctx.resume();
  }
  // Without a tap iOS may refuse to start the replacement.
  if (spare && !capturing) void spare.ctx.resume();
}

/** Keeps the current context until `localTime` (`performance.now()` ms), for sounds already scheduled on it. */
export function holdAudio(localTime: number) {
  heldUntil = Math.max(heldUntil, localTime);
}

export function setCapturing(on: boolean) {
  capturing = on;
  // Opening the microphone can reroute the speaker, and its latency with it.
  skew = null;
  unlockAudio();
}

/** Null until the device can actually make a sound. */
export const getAudio = () => (audio?.ctx.state === "running" ? audio : null);

/** Whether sound is getting out right now; it stops while the page is hidden. */
export const canSound = () => getAudio() !== null;

export function onAudioState(listener: () => void) {
  stateListeners.add(listener);
  return () => {
    stateListeners.delete(listener);
  };
}

/**
 * The context time that reaches the listener's ears at `localTime`
 * (`performance.now()` ms), speaker latency included.
 */
export function contextTimeAt({ ctx }: Audio, localTime: number): number {
  const stamp = ctx.getOutputTimestamp?.();
  let measured: number;
  if (stamp?.contextTime && stamp.performanceTime) {
    measured = stamp.contextTime - stamp.performanceTime / 1000;
  } else {
    measured =
      ctx.currentTime - (ctx.outputLatency || ctx.baseLatency || 0) - performance.now() / 1000;
  }
  // Single readings jitter by a buffer or so; a real jump means the output
  // route changed or the context was suspended.
  skew = skew === null || Math.abs(measured - skew) > 0.08 ? measured : skew + (measured - skew) * 0.05;
  return localTime / 1000 + skew - getPrefs().audioOffset / 1000;
}

document.addEventListener("pointerdown", () => audio && unlockAudio(), { passive: true });
document.addEventListener("visibilitychange", () => {
  if (!audio) return;
  if (document.hidden) {
    void audio.ctx.suspend();
    void spare?.ctx.suspend();
  } else unlockAudio();
});
