import wasm from "../app/wasm/samloc.wasm";
import { makeEngine } from "../app/engine.js";
const engine = makeEngine(new WebAssembly.Instance(wasm, {}).exports),
  TURN = 20_000,
  STALE = 35_000;
const token = () => crypto.randomUUID() + crypto.randomUUID(),
  nameOf = (v) =>
    String(v || "Bạn chơi")
      .trim()
      .slice(0, 24) || "Bạn chơi";
const digest = async (value) =>
  Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
    ),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");
const json = (v, status = 200) =>
  Response.json(v, { status, headers: { "Cache-Control": "no-store" } });
export class SamLocRoom {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.data = null;
    this.queue = Promise.resolve();
    ctx.blockConcurrencyWhile(async () => {
      this.data = (await ctx.storage.get("room")) || null;
    });
  }
  serial(fn) {
    const p = this.queue.then(fn);
    this.queue = p.catch(() => {});
    return p;
  }
  sockets() {
    return this.ctx.getWebSockets().filter((s) => s.readyState === 1);
  }
  connected(i) {
    return this.sockets().some((s) => {
      const a = s.deserializeAttachment();
      return a?.seat === i && a.lastSeen > Date.now() - STALE;
    });
  }
  async schedule() {
    const times = this.sockets().map((s) => {
      const a = s.deserializeAttachment();
      return a.seat === null ? a.authDeadline : a.lastSeen + STALE;
    });
    if (this.data?.deadline) times.push(this.data.deadline);
    if (times.length)
      await this.ctx.storage.setAlarm(
        Math.max(Date.now() + 100, Math.min(...times)),
      );
    else await this.ctx.storage.deleteAlarm();
  }
  async save() {
    await this.ctx.storage.put("room", this.data);
    await this.schedule();
  }
  publicFor(seat) {
    const d = this.data;
    return {
      type: "state",
      code: d.code,
      capacity: d.capacity,
      seat,
      players: d.players.map((p, i) => ({
        name: p.name,
        ready: p.ready,
        connected: this.connected(i),
      })),
      rules: d.rules,
      game: d.game
        ? {
            ...d.game,
            hands: d.game.hands.map((h, i) =>
              i === seat || d.game.phase === "finished"
                ? h
                : Array(h.length).fill(null),
            ),
          }
        : null,
      lastPlay: d.lastPlay ?? null,
      deadline: d.deadline,
      serverNow: Date.now(),
      round: d.round,
    };
  }
  broadcast() {
    for (const s of this.sockets()) {
      const p = s.deserializeAttachment()?.seat;
      if (Number.isInteger(p))
        try {
          s.send(JSON.stringify(this.publicFor(p)));
        } catch {}
    }
  }
  async fetch(request) {
    return this.serial(async () => {
      const u = new URL(request.url);
      if (u.pathname === "/create") {
        if (this.data) return json({ error: "Mã đã tồn tại" }, 409);
        const v = await request.json(),
          capacity = Number(v.capacity || 4);
        if (!Number.isInteger(capacity) || capacity < 2 || capacity > 5)
          return json({ error: "Cần 2–5 ghế" }, 400);
        const secret = token();
        this.data = {
          code: v.code,
          capacity,
          rules: {
            instant: !!v.rules?.instant,
            obligation: v.rules?.obligation !== false,
          },
          players: [
            { name: nameOf(v.name), hash: await digest(secret), ready: false },
          ],
          game: null,
          deadline: null,
          round: 0,
          seen: {},
        };
        await this.save();
        return json({ code: v.code, token: secret, seat: 0 });
      }
      if (!this.data) return json({ error: "Không tìm thấy phòng" }, 404);
      if (u.pathname === "/join" && request.method === "POST") {
        const text = await request.text();
        if (text.length > 4096) return json({ error: "Yêu cầu quá lớn" }, 413);
        const v = JSON.parse(text);
        if (
          this.data.players.length >= this.data.capacity ||
          (this.data.game && this.data.game.phase !== "finished")
        )
          return json({ error: "Phòng đã đủ người hoặc đang chơi" }, 409);
        const secret = token(),
          seat = this.data.players.length;
        this.data.players.push({
          name: nameOf(v.name),
          hash: await digest(secret),
          ready: false,
        });
        await this.save();
        this.broadcast();
        return json({ code: this.data.code, token: secret, seat });
      }
      if (
        u.pathname === "/socket" &&
        request.headers.get("Upgrade")?.toLowerCase() === "websocket"
      ) {
        if (this.sockets().length >= 12)
          return json({ error: "Quá nhiều kết nối" }, 429);
        const pair = new WebSocketPair();
        this.ctx.acceptWebSocket(pair[1]);
        pair[1].serializeAttachment({
          seat: null,
          authDeadline: Date.now() + 10_000,
        });
        await this.schedule();
        return new Response(null, { status: 101, webSocket: pair[0] });
      }
      return json({ error: "Không hợp lệ" }, 400);
    });
  }
  async webSocketMessage(socket, message) {
    return this.serial(async () => {
      try {
        if (typeof message !== "string" || message.length > 4096)
          throw Error("Tin nhắn không hợp lệ");
        const v = JSON.parse(message),
          a = socket.deserializeAttachment();
        if (a.seat === null) {
          if (v.type !== "auth" || Date.now() > a.authDeadline) {
            socket.close(1008, "Authentication required");
            return;
          }
          const hash = await digest(String(v.token)),
            seat = this.data.players.findIndex((p) => p.hash === hash);
          if (seat < 0) {
            socket.close(1008, "Invalid session");
            return;
          }
          for (const old of this.sockets())
            if (old !== socket && old.deserializeAttachment()?.seat === seat) {
              old.serializeAttachment({ seat: null, authDeadline: 0 });
              old.close(4001, "Ghế đã mở ở thiết bị khác");
            }
          socket.serializeAttachment({ seat, lastSeen: Date.now() });
          await this.tick();
          await this.schedule();
          this.broadcast();
          return;
        }
        socket.serializeAttachment({ ...a, lastSeen: Date.now() });
        if (v.type === "ping") {
          socket.send(JSON.stringify({ type: "pong", serverNow: Date.now() }));
          await this.schedule();
          return;
        }
        if (typeof v.id !== "string" || v.id.length > 80)
          throw Error("Thiếu mã thao tác");
        const key = `${a.seat}:${v.id}`;
        if (this.data.seen[key]) {
          socket.send(JSON.stringify(this.publicFor(a.seat)));
          return;
        }
        await this.tick();
        const d = this.data,
          p = a.seat;
        if (v.type === "ready") {
          if (d.game && d.game.phase !== "finished")
            throw Error("Ván đang diễn ra");
          d.players[p].ready = !d.players[p].ready;
          if (
            d.players.length >= 2 &&
            d.players.every((x, i) => x.ready && this.connected(i))
          ) {
            const random = crypto.getRandomValues(new Uint32Array(2));
            d.game = engine({
              cmd: "new",
              players: d.players.length,
              seed: (random[0] & 0x1fffff) * 4294967296 + random[1],
              scores: d.game?.scores,
              first: d.game?.winner ?? d.round % d.players.length,
              rules: d.rules,
            });
            d.round++;
            d.deadline = d.game.phase === "finished" ? null : Date.now() + TURN;
            d.players.forEach((x) => (x.ready = false));
          }
        } else if (v.type === "action") {
          if (!d.game) throw Error("Chưa bắt đầu ván");
          if (v.revision !== d.game.revision)
            throw Error("Bàn đã thay đổi, hãy chọn lại bài");
          const before = d.game;
          d.game = engine({
            cmd: "action",
            state: before,
            player: p,
            kind: v.kind,
            cards: v.cards,
            bid: v.bid,
          });
          // Kiểu đánh chỉ là hiệu ứng hiển thị; luật và điểm không đổi.
          if (v.kind === "play")
            d.lastPlay = {
              revision: d.game.revision,
              seat: p,
              style: v.style === "smash" ? "smash" : "normal",
            };
          if (d.game.phase === "finished") d.deadline = null;
          else if (before.phase !== d.game.phase || v.kind !== "bid")
            d.deadline = Date.now() + TURN;
        } else throw Error("Thao tác không hợp lệ");
        d.seen[key] = true;
        const keys = Object.keys(d.seen);
        for (const k of keys.slice(0, Math.max(0, keys.length - 100)))
          delete d.seen[k];
        await this.save();
        this.broadcast();
      } catch (e) {
        try {
          socket.send(JSON.stringify({ type: "error", error: e.message }));
          const p = socket.deserializeAttachment()?.seat;
          if (Number.isInteger(p))
            socket.send(JSON.stringify(this.publicFor(p)));
        } catch {}
      }
    });
  }
  async tick() {
    const d = this.data;
    if (!d?.deadline || d.deadline > Date.now()) return;
    const g = d.game;
    if (g.phase === "bidding") {
      for (let i = 0; i < g.bids.length; i++)
        if (d.game.bids[i] === null)
          d.game = engine({
            cmd: "action",
            state: d.game,
            player: i,
            kind: "bid",
            bid: false,
          });
    } else if (g.phase === "playing")
      d.game = engine({
        cmd: "action",
        state: g,
        player: g.turn,
        kind: "timeout",
      });
    d.deadline = d.game.phase === "finished" ? null : Date.now() + TURN;
    await this.save();
    this.broadcast();
  }
  async alarm() {
    return this.serial(async () => {
      let changed = false;
      for (const s of this.sockets()) {
        const a = s.deserializeAttachment();
        if (
          a.seat === null
            ? Date.now() >= a.authDeadline
            : Date.now() - a.lastSeen >= STALE
        ) {
          s.serializeAttachment({ seat: null, authDeadline: 0 });
          s.close(4000, "Heartbeat timeout");
          changed = true;
        }
      }
      await this.tick();
      if (changed) this.broadcast();
      await this.schedule();
    });
  }
  async webSocketClose(socket) {
    return this.serial(async () => {
      socket.serializeAttachment({ seat: null, authDeadline: 0 });
      try {
        socket.close();
      } catch {}
      this.broadcast();
      await this.schedule();
    });
  }
  async webSocketError(socket) {
    return this.webSocketClose(socket);
  }
}
