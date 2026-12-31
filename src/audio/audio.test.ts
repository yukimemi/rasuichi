import { describe, expect, it } from "vitest";
import { ServerClock } from "../net/clock.ts";
import { partsFor } from "./parts.ts";
import { PARTS, SONGS } from "./songs.ts";

describe("phone orchestra", () => {
  it("leaves no instrument silent for any number of phones", () => {
    for (let size = 1; size <= 8; size++) {
      const heard = Array.from({ length: size }, (_, i) => partsFor("ensemble", i, size));
      expect(new Set(heard.flat())).toEqual(new Set(PARTS));
      for (const parts of heard) expect(parts.length).toBeGreaterThan(0);
    }
    expect(partsFor("ensemble", -1, 0)).toEqual([]);
  });

  it("has every part filling the whole loop", () => {
    for (const song of Object.values(SONGS))
      for (const part of PARTS) expect(song.parts[part]).toHaveLength(song.steps);
  });
});

describe("server clock", () => {
  it("trusts the fastest round trip over laggy ones", () => {
    const clock = new ServerClock();
    // True offset 5000; the slow samples have lopsided delay.
    clock.record(0, 5180, 200);
    clock.record(300, 5305, 310);
    clock.record(400, 5410, 600);
    expect(clock.toLocal(6000)).toBe(1000);
  });
});
