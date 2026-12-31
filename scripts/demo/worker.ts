// The production worker with its dice loaded. Only `record.ts` runs this.
import { env } from "cloudflare:workers";
import { seeded } from "./seeded.ts";

const next = seeded(Number((env as { DEMO_SEED?: string }).DEMO_SEED));
Object.defineProperty(crypto, "getRandomValues", {
  value: (array: Uint32Array) => array.fill(0).map(next),
});

export { default, Room } from "../../worker/index.ts";
