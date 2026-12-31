import type { BgmMode } from "../game/protocol.ts";
import { PARTS, type Part } from "./songs.ts";

/** Splits the band across the phones; every part sounds somewhere. */
export function partsFor(mode: BgmMode, index: number, size: number): readonly Part[] {
  if (size === 0) return [];
  if (mode !== "ensemble") return PARTS;
  return PARTS.filter((_, i) => i % size === index % PARTS.length);
}
