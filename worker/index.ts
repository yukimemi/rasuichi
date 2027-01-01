import { DurableObject } from "cloudflare:workers";
import type { ClientMessage, ServerMessage } from "../src/game/protocol.ts";
import {
  createRoom,
  drop,
  finishTuning,
  handle,
  join,
  nextAction,
  planTuning,
  type RoomState,
  tick,
  type Update,
  viewFor,
} from "./room.ts";

interface Env {
  ROOMS: DurableObjectNamespace<Room>;
}

/** Rooms nobody has touched for this long give their code back. */
const IDLE_MS = 6 * 60 * 60 * 1000;
/** A paused round is a promise to come back to it. */
const PAUSED_MS = 3 * 24 * 60 * 60 * 1000;

function random(): number {
  return crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);

    if (pathname === "/api/rooms" && request.method === "POST") {
      for (let attempt = 0; attempt < 20; attempt++) {
        const code = String(Math.floor(random() * 10000)).padStart(4, "0");
        if (await env.ROOMS.getByName(code).claim(code)) return Response.json({ code });
      }
      return Response.json({ error: "no free room code" }, { status: 503 });
    }

    const match = /^\/api\/rooms\/(\d{4})\/ws$/.exec(pathname);
    if (match) {
      if (request.headers.get("Upgrade") !== "websocket")
        return new Response("expected a websocket", { status: 426 });
      return env.ROOMS.getByName(match[1]).fetch(request);
    }
    return new Response("not found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;

/**
 * An alarm this close to its action counts as on time. Alarms can land a hair
 * early, and re-arming one for the instant it was already set to is a no-op:
 * it never fires again, and the table waits on a CPU forever.
 */
const ALARM_SLACK_MS = 25;

/**
 * Phones ping every 8 seconds. One that lost its network or went to sleep may
 * never close its socket, so this much silence counts as gone.
 */
const SILENT_MS = 30_000;

/** Kept on each socket, so that it survives hibernation without a storage write. */
interface Seated {
  id: string;
  /** When the phone last pinged. */
  heard: number;
}

const seatedOn = (ws: WebSocket) => ws.deserializeAttachment() as Seated | null;

/** One room. All state is in storage, so hibernating mid-round loses nothing. */
export class Room extends DurableObject<Env> {
  private room: RoomState | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    void ctx.blockConcurrencyWhile(async () => {
      this.room = (await ctx.storage.get<RoomState>("room")) ?? null;
    });
  }

  async claim(code: string): Promise<boolean> {
    if (this.room) return false;
    this.room = createRoom(code, Date.now());
    await this.save();
    return true;
  }

  override fetch(): Response {
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    const now = Date.now();
    let message: ClientMessage;
    try {
      message = JSON.parse(String(raw)) as ClientMessage;
    } catch {
      return send(ws, { t: "denied", reason: "badMessage" });
    }
    if (typeof message !== "object" || message === null)
      return send(ws, { t: "denied", reason: "badMessage" });
    if (message.t === "ping") {
      send(ws, { t: "pong", c: message.c, s: now });
      const seated = seatedOn(ws);
      if (seated) ws.serializeAttachment({ ...seated, heard: now } satisfies Seated);
      if (this.dropSilent(now)) await this.commit({ events: [], applyAt: 0 });
      return;
    }

    const { room } = this;
    if (!room) {
      send(ws, { t: "denied", reason: "noRoom" });
      return ws.close(4004, "no such room");
    }

    if (message.t === "hello") {
      if (typeof message.token !== "string" || message.token.length < 16)
        return send(ws, { t: "denied", reason: "badMessage" });
      const player = join(room, message.token, message.name, message.avatar);
      if (typeof player === "string") {
        send(ws, { t: "denied", reason: player });
        return ws.close(4003, player);
      }
      ws.serializeAttachment({ id: player.id, heard: now } satisfies Seated);
      return this.commit({ events: [], applyAt: 0 });
    }

    const id = seatedOn(ws)?.id;
    if (!id) return send(ws, { t: "denied", reason: "badMessage" });

    if (message.t === "soundcheck") {
      for (const peer of this.ctx.getWebSockets())
        if (peer.deserializeAttachment()) send(peer, { t: "soundcheck", at: now + 700 });
      return;
    }

    if (message.t === "tune") {
      const plan = planTuning(room, id, now);
      if (typeof plan === "string") return send(ws, { t: "denied", reason: plan });
      for (const peer of this.ctx.getWebSockets())
        if (peer.deserializeAttachment()) send(peer, { t: "tune", listener: id, ...plan });
      return this.save();
    }

    if (message.t === "tuned") {
      const results = finishTuning(room, id, message, now);
      if (typeof results === "string") return send(ws, { t: "denied", reason: results });
      const faults: Extract<ServerMessage, { t: "tuned" }>["faults"] = [];
      const missed: string[] = [];
      const namesOnly = message.faults === undefined;
      for (const { id, name } of room.players) {
        const result = results.get(id);
        if (!result) continue;
        if (result.fault) {
          faults.push({ name, fault: result.fault });
          missed.push(name);
        } else if (namesOnly && result.shift === null) {
          missed.push(name);
        }
      }
      for (const peer of this.ctx.getWebSockets()) {
        const result = results.get(seatedOn(peer)?.id ?? "");
        if (result) send(peer, { t: "tuned", ...result, faults, missed });
      }
      return this.save();
    }

    const result = handle(room, id, message, now, random);
    if (typeof result === "string") return send(ws, { t: "denied", reason: result });
    await this.commit(result);
  }

  override async webSocketClose(ws: WebSocket) {
    const id = seatedOn(ws)?.id;
    if (!this.room || !id) return;
    // The same phone may already be back on a newer socket.
    const elsewhere = this.ctx
      .getWebSockets()
      .some((peer) => peer !== ws && seatedOn(peer)?.id === id);
    if (elsewhere) return;
    drop(this.room, id, Date.now());
    await this.commit({ events: [], applyAt: 0 });
  }

  override async webSocketError(ws: WebSocket) {
    await this.webSocketClose(ws);
  }

  /** Hangs up on phones that stopped pinging. True if that left a seat empty. */
  private dropSilent(now: number): boolean {
    const { room } = this;
    if (!room) return false;
    let dropped = false;
    const sockets = this.ctx.getWebSockets();
    for (const ws of sockets) {
      const seated = seatedOn(ws);
      if (!seated || now - seated.heard < SILENT_MS) continue;
      // Its close event may come much later, and must not count as a second drop.
      ws.serializeAttachment(null);
      ws.close(4002, "silent");
      if (sockets.some((peer) => seatedOn(peer)?.id === seated.id)) continue;
      drop(room, seated.id, seated.heard);
      dropped = true;
    }
    return dropped;
  }

  override async alarm() {
    const { room } = this;
    if (!room) return;
    const now = Date.now();
    const dropped = this.dropSilent(now);
    const update = tick(room, now + ALARM_SLACK_MS, random);
    if (update) return this.commit(update);
    if (dropped) return this.commit({ events: [], applyAt: 0 });
    if (nextAction(room) || room.players.some((p) => p.connected)) return this.save();
    this.room = null;
    await this.ctx.storage.deleteAll();
  }

  private async commit(update: Update) {
    const { room } = this;
    if (!room) return;
    const seated = new Set(room.players.map((p) => p.id));
    for (const ws of this.ctx.getWebSockets()) {
      const id = seatedOn(ws)?.id;
      if (!id) continue;
      if (seated.has(id) && !room.players.find((p) => p.id === id)?.leaving)
        send(ws, { t: "state", view: viewFor(room, id), ...update });
      else {
        ws.serializeAttachment(null);
        send(ws, { t: "denied", reason: "removed" });
        ws.close(4001, "removed");
      }
    }
    await this.save();
  }

  /** Persists the room and arms the one alarm for whatever comes next. */
  private async save() {
    const { room } = this;
    if (!room) return;
    await this.ctx.storage.put("room", room);
    await this.ctx.storage.setAlarm(
      nextAction(room)?.at ?? Date.now() + (room.paused ? PAUSED_MS : IDLE_MS),
    );
  }
}

function send(ws: WebSocket, message: ServerMessage) {
  // A socket mid-close throws on send; its close handler does the cleanup.
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
}
