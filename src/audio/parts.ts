import type { BgmMode } from "../game/protocol.ts";
import { PARTS, type Part } from "./songs.ts";

/** Splits the band across the phones; every part sounds somewhere. */
export function partsFor(mode: BgmMode, index: number, size: number): readonly Part[] {
  if (size === 0) return [];
  if (mode !== "ensemble") return PARTS;
  return PARTS.filter((_, i) => i % size === index % PARTS.length);
}

/**
 * Chords and arpeggios are mixed to sit behind the band. A phone with nothing
 * else to play would seem to have lost its music, so it plays them up.
 */
export const boostFor = (parts: readonly Part[]) =>
  parts.every((part) => part === "chords" || part === "arp") ? 3.5 : 1;
