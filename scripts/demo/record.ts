// Records the README GIF: two phones at one table, playing a real round.
//
//   pnpm demo                 writes assets/demo.gif
//   pnpm demo --out x.gif     writes somewhere else
//
// Needs ffmpeg on PATH and a browser (`pnpm exec playwright-core install
// chromium`, or CHROME_PATH). gifsicle shrinks the result when it is around.
//
// Everything on screen is the built app talking to the real worker. Only the
// dice are loaded, so that every take reaches its highlight: `rehearse.ts`
// looks for a deal worth filming and this replays it with real taps.
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { parseArgs } from "node:util";
import { chromium, type FrameLocator, type Page } from "playwright-core";
import type { Card } from "../../src/game/cards.ts";
import type { ServerMessage, TimedEvent } from "../../src/game/protocol.ts";
import { rehearse, type Take } from "./rehearse.ts";
import { act, BACKDROP, CPUS, PHONES, rate, scenes } from "./story.ts";

const ROOT = resolve(import.meta.dirname, "../..");
const SEEDS = 6000;
const PHONE = { width: 360, height: 640 };
const GAP = 24;
const VIEWPORT = { width: PHONE.width * 2 + GAP * 3, height: PHONE.height + GAP * 2 };
/** GIF delays count in 10 ms, and the concat list in 40. */
const FRAME_MS = 80;

type State = Extract<ServerMessage, { t: "state" }>;

/** One of the two screens on the page. */
export class Phone {
  private latest: State | null = null;
  private fresh = false;
  private readonly page: Page;
  private readonly index: number;
  private readonly app: FrameLocator;

  constructor(page: Page, index: number) {
    this.page = page;
    this.index = index;
    this.app = page.frameLocator(`iframe >> nth=${index}`);
  }

  find(selector: string, nth = 0) {
    return this.app.locator(selector).nth(nth);
  }

  /** Taps the way a thumb would, leaving a ring the viewer can follow. */
  async tap(selector: string, nth = 0) {
    const target = this.find(selector, nth);
    // Cards overlap; their top left corner is always in the open.
    const position = selector === ".hand-card" ? { x: 12, y: 14 } : undefined;
    await target.waitFor({ timeout: 10_000 });
    for (let i = 0; !(await target.isEnabled()); i++) {
      if (i === 200) throw new Error(`${selector} never became tappable`);
      await wait(50);
    }
    const box = (await target.boundingBox())!;
    const x = box.x + (position?.x ?? box.width / 2);
    const y = box.y + (position?.y ?? box.height / 2);
    await this.page.evaluate(`ring(${x}, ${y})`);
    // Some buttons never sit still, which an unforced click would wait for.
    await target.click({ position, force: true });
    await wait(160);
  }

  async enter(url: string, submit: string) {
    await this.page.evaluate(`document.querySelectorAll("iframe")[${this.index}].src = "${url}"`);
    const { name, avatar } = PHONES[this.index];
    await this.find(".field input").fill(name);
    await this.find(`[role="radio"]:text-is("${avatar}")`).click();
    await this.find(submit).click();
    await this.find(".room-code").waitFor();
  }

  hear(state: State) {
    this.latest = state;
    this.fresh = true;
  }

  /** Resolves once it is this phone's move, with exactly the rehearsed hand. */
  async turn(hand: readonly Card[]) {
    const deadline = Date.now() + 60_000;
    for (;;) {
      const { latest } = this;
      const table = latest?.view.table;
      if (this.fresh && table?.waitingFor.includes(latest!.view.you) && String(table.hand) === String(hand)) {
        this.fresh = false;
        // The table is still busy showing what led here.
        await wait(Math.max(0, latest!.applyAt - Date.now()) + 650);
        return;
      }
      if (Date.now() > deadline)
        throw new Error(`the round left the script: expected [${hand}], saw [${table?.hand}]`);
      await wait(20);
    }
  }
}

function findTake(): Take {
  let best: Take | null = null;
  let bestRating = Infinity;
  for (let seed = 1; seed <= SEEDS; seed++) {
    const take = rehearse(seed);
    const rating = rate(take) ?? Infinity;
    if (rating < bestRating) [best, bestRating] = [take, rating];
  }
  if (!best) throw new Error(`none of ${SEEDS} deals is worth filming; loosen rate() in story.ts`);
  return best;
}

function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const server = createServer().once("error", fail);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => (address && typeof address === "object" ? done(address.port) : fail(new Error("no port"))));
    });
  });
}

async function serve(seed: number, port: number, storage: string, own: (child: ChildProcess) => void) {
  const child = spawn(
    process.execPath,
    [
      join(ROOT, "node_modules/wrangler/bin/wrangler.js"),
      "dev",
      "scripts/demo/worker.ts",
      ...["--config", "wrangler.jsonc", "--port", String(port), "--ip", "127.0.0.1"],
      ...["--var", `DEMO_SEED:${seed}`, "--persist-to", storage],
    ],
    { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, CI: "1" } },
  );
  own(child);
  let output = "";
  child.stdout.on("data", (chunk) => (output += chunk));
  child.stderr.on("data", (chunk) => (output += chunk));
  for (let i = 0; i < 300; i++) {
    if (exited(child)) break;
    const up = await fetch(`http://127.0.0.1:${port}/`).then((r) => r.ok, () => false);
    if (up) return;
    await wait(200);
  }
  throw new Error(`wrangler dev did not come up:\n${output}`);
}

/** A child killed by a signal keeps `exitCode` null and sets `signalCode` instead. */
function exited(child: ChildProcess) {
  return child.exitCode !== null || child.signalCode !== null;
}

function stop(child: ChildProcess) {
  if (exited(child)) return Promise.resolve();
  const closed = new Promise((done) => child.once("close", done));
  // wrangler leaves workerd behind on Windows unless the whole tree goes.
  if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"]);
  else child.kill();
  return closed;
}

const STAGE = `<!doctype html>
<style>
  body { margin: 0; height: 100vh; overflow: hidden; background: ${BACKDROP}; }
  main { display: flex; gap: ${GAP}px; padding: ${GAP}px; }
  iframe { width: ${PHONE.width}px; height: ${PHONE.height}px; border: 0; border-radius: 28px; box-shadow: 0 0 0 4px #000, 0 0 0 6px #ffffff40; }
  i { position: fixed; width: 44px; height: 44px; margin: -22px; border-radius: 50%; background: #ffffff66; box-shadow: 0 0 0 2px #fff; pointer-events: none; animation: ring .45s ease-out forwards; }
  @keyframes ring { from { transform: scale(.4) } to { transform: scale(1.1); opacity: 0 } }
</style>
<main><iframe></iframe><iframe></iframe></main>
<script>
  function ring(x, y) {
    const dot = document.createElement("i");
    dot.style.left = x + "px";
    dot.style.top = y + "px";
    dot.onanimationend = () => dot.remove();
    document.body.append(dot);
  }
</script>`;

interface Frame {
  at: number;
  file: string;
}

async function film(page: Page, dir: string): Promise<() => Promise<Frame[]>> {
  const cdp = await page.context().newCDPSession(page);
  const frames: Frame[] = [];
  const writes: Promise<void>[] = [];
  let failure: unknown = null;
  cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
    const file = join(dir, `${String(frames.length).padStart(6, "0")}.png`);
    frames.push({ at: (metadata.timestamp ?? Date.now() / 1000) * 1000, file });
    writes.push(writeFile(file, Buffer.from(data, "base64")).catch((error) => void (failure ??= error)));
    cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
  });
  await cdp.send("Page.startScreencast", { format: "png", maxWidth: VIEWPORT.width, maxHeight: VIEWPORT.height });
  return async () => {
    await cdp.send("Page.stopScreencast");
    await Promise.all(writes);
    if (failure) throw failure;
    return frames;
  };
}

/** What was on screen every `FRAME_MS` of each scene, as an ffmpeg concat list. */
function cut(frames: readonly Frame[], parts: readonly [number, number][]): string {
  const shots: { file: string; ticks: number }[] = [];
  let clock = -Infinity;
  for (const [from, to] of parts)
    // Scenes close together run into one another.
    for (clock = Math.max(from, clock); clock < to; clock += FRAME_MS) {
      const { file } = frames.findLast((f) => f.at <= clock) ?? frames[0];
      const previous = shots.at(-1);
      if (previous?.file === file) previous.ticks++;
      else shots.push({ file, ticks: 1 });
    }
  const lines = shots.map(({ file, ticks }) => `file '${file.replaceAll("\\", "/")}'\nduration ${(ticks * FRAME_MS) / 1000}`);
  // The concat demuxer ignores the last duration unless a file follows it.
  return [...lines, lines.at(-1)!.split("\n")[0]].join("\n");
}

function run(command: string, args: string[]) {
  const { status, stderr, error } = spawnSync(command, args, { encoding: "utf8" });
  if (error) throw error;
  if (status !== 0) throw new Error(`${command} failed:\n${stderr}`);
}

function encode(list: string, palette: string, gif: string) {
  const input = ["-y", "-f", "concat", "-safe", "0", "-i", list];
  run("ffmpeg", [...input, "-vf", "palettegen=max_colors=160:stats_mode=full", "-frames:v", "1", "-update", "1", palette]);
  run("ffmpeg", [
    ...[...input, "-i", palette],
    ...["-lavfi", "[0:v][1:v]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle"],
    ...["-fps_mode", "passthrough", "-loop", "0", gif],
  ]);
  if (!spawnSync("gifsicle", ["--version"]).error)
    run("gifsicle", ["--batch", "-O3", "--lossy=60", gif]);
}

async function main() {
  const { values } = parseArgs({ options: { out: { type: "string", default: "assets/demo.gif" } } });
  const out = resolve(values.out);
  if (!existsSync(join(ROOT, "dist/index.html"))) throw new Error("run `pnpm build` first");

  const take = findTake();
  console.log(`seed ${take.seed}: ${take.steps.length} taps in ${Math.round(take.events.at(-1)!.at / 1000)}s`);

  const work = await mkdtemp(join(tmpdir(), "demo-"));
  const children: ChildProcess[] = [];
  try {
    const port = await freePort();
    await serve(take.seed, port, join(work, "storage"), (child) => children.push(child));

    // Chrome tries a blank Windows password on a fresh profile, which can lock
    // the account. Telling it the answer up front keeps it from asking.
    const profile = join(work, "profile");
    await mkdir(profile);
    await writeFile(
      join(profile, "Local State"),
      JSON.stringify({
        password_manager: { os_password_blank: false, os_password_last_changed: "9223372036854775807" },
      }),
    );
    const context = await chromium.launchPersistentContext(profile, {
      executablePath: process.env.CHROME_PATH,
      viewport: VIEWPORT,
      locale: "ja-JP",
      serviceWorkers: "block",
    });
    try {
      const page = context.pages()[0] ?? (await context.newPage());
      const errors: string[] = [];
      page.on("crash", () => errors.push("the page crashed"));
      page.on("pageerror", (error) => errors.push(error.message));
      const phones = PHONES.map((_, i) => new Phone(page, i));
      const events: TimedEvent[] = [];
      // Two host names, so that each phone gets storage of its own.
      const hosts = ["localhost", "127.0.0.1"].map((name) => `${name}:${port}`);
      page.on("websocket", (socket) => {
        const index = hosts.indexOf(new URL(socket.url()).host);
        socket.on("framereceived", ({ payload }) => {
          const message = JSON.parse(String(payload)) as ServerMessage;
          if (message.t !== "state") return;
          if (index === 0) events.push(...message.events);
          phones[index].hear(message);
        });
      });

      await page.setContent(STAGE);
      await phones[0].enter(`http://${hosts[0]}/`, ".home > .btn-go");
      const code = await phones[0].find(".room-code").innerText();
      await phones[1].enter(`http://${hosts[1]}/r/${code}`, ".join .btn");
      for (let i = 0; i < CPUS; i++) {
        await phones[0].find(".members .add button").click();
        await phones[0].find(".members .tag-cpu", i).waitFor();
      }
      for (const frame of page.frames()) await frame.evaluate("document.fonts.ready.then(() => null)");
      await wait(500);

      const dir = join(work, "frames");
      await mkdir(dir);
      const wrap = await film(page, dir);
      await wait(2500);
      await phones[0].tap(".dock .btn-go");
      for (const { phone, hand, message } of take.steps) {
        await phones[phone].turn(hand);
        await act(phones[phone], message, hand);
      }
      const deadline = Date.now() + 60_000;
      while (events.at(-1)?.type !== "over") {
        if (errors.length) throw new Error(`the page threw: ${errors.join("; ")}`);
        const down = children.find(exited);
        if (down)
          throw new Error(`wrangler dev exited (${down.exitCode ?? down.signalCode}) before the round was over`);
        if (Date.now() > deadline) throw new Error("the round never ended: no `over` within 60s of the last tap");
        await wait(50);
      }
      const parts = scenes(events);
      await wait(Math.max(0, parts.at(-1)![1] - Date.now()) + 200);
      const frames = await wrap();
      if (errors.length) throw new Error(`the page threw: ${errors.join("; ")}`);

      const list = join(work, "frames.txt");
      await writeFile(list, cut(frames, parts));
      await mkdir(resolve(out, ".."), { recursive: true });
      encode(list, join(work, "palette.png"), out);
      console.log(`${frames.length} frames filmed, ${out}: ${((await stat(out)).size / 2 ** 20).toFixed(1)} MB`);
    } finally {
      await context.close();
    }
  } finally {
    await Promise.all(children.map(stop));
    await rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

if (import.meta.main) await main();
