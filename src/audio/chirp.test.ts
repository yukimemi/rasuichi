import { describe, expect, it } from "vitest";
import { chirp, findChirp, shiftsFrom } from "./chirp.ts";

const RATE = 48000;

/** A second of living-room noise with chirps mixed in at given ms. */
function record(chirps: [ms: number, gain: number][], noise = 0.05) {
  let seed = 7;
  const out = Float32Array.from({ length: RATE }, () => {
    seed = (seed * 48271) % 2147483647;
    return (seed / 2147483647 - 0.5) * 2 * noise;
  });
  const wave = chirp(RATE);
  for (const [ms, gain] of chirps) {
    const at = Math.round((ms * RATE) / 1000);
    wave.forEach((v, i) => (out[at + i] += v * gain));
  }
  return out;
}

const find = (heard: Float32Array) => {
  const at = findChirp(heard, chirp(RATE), RATE);
  return at === null ? null : (at / RATE) * 1000;
};

describe("finding a chirp", () => {
  it("lands within half a millisecond, even quieter than the noise", () => {
    expect(Math.abs(find(record([[412, 0.5]]))! - 412)).toBeLessThan(0.5);
    expect(Math.abs(find(record([[412, 0.04]]))! - 412)).toBeLessThan(0.5);
  });

  it("takes the direct sound over a louder echo", () => {
    expect(Math.abs(find(record([[300, 0.4], [308, 0.5]]))! - 300)).toBeLessThan(0.5);
  });

  it("does not invent one", () => {
    expect(find(record([]))).toBeNull();
    expect(find(new Float32Array(RATE))).toBeNull();
  });
});

describe("shifts", () => {
  it("brings everyone to the middle and ignores the microphone's lag", () => {
    const at = (lag: number) =>
      new Map([["a", [lag, lag]], ["b", [lag + 90, lag + 90]], ["c", [lag + 30, lag + 30]]]);
    expect(shiftsFrom(at(0))).toEqual({ shifts: { a: -30, b: 60, c: 0 }, faults: {} });
    expect(shiftsFrom(at(150))).toEqual({ shifts: { a: -30, b: 60, c: 0 }, faults: {} });
  });

  it("skips phones it missed or heard inconsistently, and says which", () => {
    const delays = new Map([["a", [0, 0]], ["b", [40, 40]], ["c", [10, null]], ["d", [5, 200]]]);
    expect(shiftsFrom(delays)).toEqual({
      shifts: { a: -20, b: 20 },
      faults: { c: "unheard", d: "unsteady" },
    });
  });

  it("does not blame a phone it heard when there is nothing to compare it with", () => {
    const delays = new Map([["a", [3, 3, 3]], ["b", [null, null, null]]]);
    expect(shiftsFrom(delays)).toEqual({ shifts: {}, faults: { b: "unheard" } });
  });

  it("survives one bad round out of three", () => {
    const delays = new Map([["a", [0, 700, 2]], ["b", [-250, 41, 41]], ["c", [21, null, 21]]]);
    expect(shiftsFrom(delays)).toEqual({ shifts: { a: -20, b: 20, c: 0 }, faults: {} });
  });
});
