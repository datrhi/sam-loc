import { test, after } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
const origin = process.env.TEST_ORIGIN || "http://127.0.0.1:8787",
  browser = await chromium.launch({
    ...(process.env.PWA_CHROMIUM
      ? { executablePath: process.env.PWA_CHROMIUM }
      : {}),
    headless: true,
    args: ["--no-sandbox"],
  });
after(() => browser.close());
test(
  "mobile offline play, saved hand and cached offline reload",
  { timeout: 45000 },
  async () => {
    const c = await browser.newContext({
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
      });
    let p = await c.newPage();
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    await p.goto(origin);
    await p.locator("#splash").waitFor({ state: "hidden" });
    await p.locator("#play-bot").click();
    await p.locator("#capacity").selectOption("5");
    await p.locator("#setup-form button[type=submit]").click();
    await p.locator("#bid-no").click();
    assert.equal(await p.locator("#hand .card").count(), 10);
    assert.equal(await p.locator(".seat").count(), 4);
    await p.locator("#hint").click();
    assert((await p.locator("#hand .selected").count()) > 0);
    assert.equal(await p.locator("#hand .card").count(), 10);
    await p.locator("#play").click();
    await p.waitForFunction(
      () => document.querySelectorAll("#hand .card").length < 10,
    );
    await p.locator("#home").click();
    await p.evaluate(async () => { await navigator.serviceWorker.ready; });
    await p.close();
    p = await c.newPage();
    p.on("pageerror", (e) => errors.push(e.message));
    await p.goto(origin);
    await p.waitForFunction(() => !!navigator.serviceWorker.controller, null, {timeout:15000});
    await p.close();
    await c.setOffline(true);
    p = await c.newPage();
    p.on("pageerror", (e) => errors.push(e.message));
    await p.goto(origin);
    await p.locator("#splash").waitFor({state:"hidden"});
    await p.locator("#continue-game").click();
    assert((await p.locator("#hand .card").count()) < 10);
    assert.equal(
      await p.evaluate(
        () => document.documentElement.scrollHeight > innerHeight,
      ),
      false,
    );
    await p.screenshot({ path: "/tmp/sam-mobile.png" });
    assert.deepEqual(errors, []);
    await c.close();
  },
);
function client(v) {
  const ws = new WebSocket(
      origin.replace("http", "ws") + `/api/rooms/${v.code}/socket`,
    ),
    states = [],
    errors = [];
  ws.addEventListener("message", (e) => {
    const d = JSON.parse(e.data);
    if (d.type === "state") states.push(d);
    if (d.type === "error") errors.push(d.error);
  });
  ws.addEventListener("open", () =>
    ws.send(JSON.stringify({ type: "auth", token: v.token })),
  );
  const t = setInterval(() => {
    if (ws.readyState === 1) ws.send(JSON.stringify({ type: "ping" }));
  }, 5000);
  return {
    ws,
    states,
    errors,
    get state() {
      return states.at(-1);
    },
    send(data) {
      ws.send(
        JSON.stringify({
          id: crypto.randomUUID(),
          revision: this.state?.game?.revision,
          ...data,
        }),
      );
    },
    close() {
      clearInterval(t);
      ws.close();
    },
  };
}
async function until(fn, timeout = 10000) {
  const begin = Date.now();
  while (!fn()) {
    if (Date.now() - begin > timeout) throw Error("Condition timed out");
    await new Promise((r) => setTimeout(r, 50));
  }
}
async function post(path, data) {
  const r = await fetch(origin + path, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify(data),
    }),
    v = await r.json();
  assert(r.ok, JSON.stringify(v));
  return v;
}
test(
  "5 clients: private hands, disconnect presence, 20s pass and reconnect",
  { timeout: 65000 },
  async () => {
    const creds = [
      await post("/api/rooms", {
        name: "Hiếu",
        capacity: 5,
        rules: { instant: false, obligation: true },
      }),
    ];
    for (let i = 1; i < 5; i++)
      creds.push(
        await post(`/api/rooms/${creds[0].code}/join`, { name: `Bạn ${i}` }),
      );
    const cs = creds.map(client);
    try {
      await until(() =>
        cs.every((c) => c.state?.players.every((p) => p.connected)),
      );
      for (const c of cs) c.send({ type: "ready" });
      await until(() => cs.every((c) => c.state?.game?.phase === "bidding"));
      for (let i = 0; i < 5; i++) {
        const g = cs[i].state.game;
        assert(g.hands[i].every(Number.isInteger));
        assert(
          g.hands
            .filter((_, p) => p !== i)
            .flat()
            .every((c) => c === null),
        );
        assert(!JSON.stringify(cs[i].state).includes("hash"));
        cs[i].send({ type: "action", kind: "bid", bid: false });
        await until(() => cs.every((c) => c.state.game.bids[i] === false));
      }
      await until(() => cs.every((c) => c.state.game.phase === "playing"));
      cs[0].send({
        type: "action",
        kind: "play",
        cards: [Math.min(...cs[0].state.game.hands[0])],
        style: "smash",
      });
      await until(() => cs.every((c) => c.state.game.turn === 1));
      assert(
        cs.every(
          (c) =>
            c.state.lastPlay?.style === "smash" &&
            c.state.lastPlay.seat === 0 &&
            c.state.lastPlay.revision === c.state.game.revision,
        ),
        "play style is broadcast to every seat",
      );
      const hand = cs[1].state.game.hands[1].slice();
      cs[1].close();
      await until(() => cs[0].state.players[1].connected === false);
      await until(() => cs[0].state.game.turn === 2, 23000);
      assert.equal(cs[0].state.game.passed[1], true);
      cs[1] = client(creds[1]);
      await until(() => cs[1].state && cs[0].state.players[1].connected);
      assert.deepEqual(cs[1].state.game.hands[1], hand);
      assert.equal(cs[1].state.seat, 1);
      cs[0].close();
      await until(() => cs[1].state.players[0].connected === false);
      assert.equal(cs[1].state.players.length, 5);
      assert.equal(cs[1].state.game.phase, "playing");
      cs[0] = client(creds[0]);
      await until(() => cs[0].state?.seat === 0);
      assert.equal(cs[0].state.code, creds[0].code);
      assert(
        cs.every((c) => c.errors.length === 0),
        cs.flatMap((c) => c.errors).join(","),
      );
    } finally {
      cs.forEach((c) => c.close());
    }
  },
);
test(
  "room UI shows and clears disconnected seat status",
  { timeout: 20000 },
  async () => {
    const owner = await post("/api/rooms", { name: "Chủ bàn", capacity: 2 }),
      guest = await post(`/api/rooms/${owner.code}/join`, { name: "Mai" }),
      c = await browser.newContext(),
      p = await c.newPage();
    let peer = client(guest);
    try {
      await p.addInitScript(
        (v) => localStorage.setItem("sam-loc-room", JSON.stringify(v)),
        owner,
      );
      await p.goto(origin);
      await p.locator("#splash").waitFor({ state: "hidden" });
      await p.locator("#resume-room").click();
      await until(() => peer.state?.players.every((x) => x.connected));
      await p
        .locator(".seat strong")
        .getByText("Mai", { exact: true })
        .waitFor();
      peer.close();
      await p
        .locator(".seat.disconnected .presence")
        .getByText("● Mất kết nối", { exact: true })
        .waitFor();
      peer = client(guest);
      await until(() => peer.state?.players.every((x) => x.connected));
      await p.locator(".seat.disconnected").waitFor({ state: "hidden" });
    } finally {
      peer.close();
      await c.close();
    }
  },
);

test(
  "3D first-person table: select, normal play and smash",
  { timeout: 60000 },
  async () => {
    const gl = await chromium.launch({
        ...(process.env.PWA_CHROMIUM
          ? { executablePath: process.env.PWA_CHROMIUM }
          : {}),
        headless: true,
        args: [
          "--no-sandbox",
          "--use-angle=swiftshader",
          "--enable-unsafe-swiftshader",
          "--ignore-gpu-blocklist",
        ],
      }),
      p = await (
        await gl.newContext({ viewport: { width: 390, height: 780 } })
      ).newPage(),
      errors = [];
    try {
      p.on("pageerror", (e) => errors.push(e.message));
      await p.goto(origin);
      await p.locator("#splash").waitFor({ state: "hidden" });
      await p.locator("#play-bot").click();
      await p.locator("#setup-form button[type=submit]").click();
      await p.locator("#toggle-3d").click();
      await p.locator("canvas.scene3d").waitFor();
      await p.locator("#bid-no").click();
      assert.equal(await p.locator("#smash").isVisible(), true);
      const hand = () =>
        p.evaluate(() => document.querySelector("#table-screen").classList.contains("view3d"));
      assert.equal(await hand(), true);
      await p.locator("#hint").click();
      assert.match(await p.locator("#selected-status").textContent(), /Hợp lệ/);
      await p.locator("#smash").click();
      await p.waitForFunction(
        () =>
          document
            .querySelector("#selected-status")
            .textContent.includes("Chạm"),
        null,
        { timeout: 15000 },
      );
      await p.locator("#inspect-btn").click();
      assert((await p.locator("#inspect-cards .card").count()) > 0);
      await p.locator("#inspect").click();
      assert.equal(await p.locator("#inspect").isHidden(), true);
      await p.locator("#toggle-3d").click();
      assert.equal(await hand(), false);
      assert(
        (await p.locator("#hand .card").count()) < 10,
        "state is shared between 2D and 3D views",
      );
      assert.deepEqual(errors, []);
    } finally {
      await gl.close();
    }
  },
);
