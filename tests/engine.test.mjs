import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { makeEngine } from "../app/engine.js";
const { instance } = await WebAssembly.instantiate(
  await readFile(new URL("../app/wasm/samloc.wasm", import.meta.url)),
  {},
);
const engine = makeEngine(instance.exports);
function start(n) {
  let g = engine({
    cmd: "new",
    players: n,
    seed: 42,
    rules: { instant: false, obligation: true },
  });
  for (let p = 0; p < n; p++)
    g = engine({ cmd: "action", state: g, player: p, kind: "bid", bid: false });
  return g;
}
test("real WASM completes 2–5 player games with conserved cards and points", () => {
  for (let n = 2; n <= 5; n++) {
    let g = start(n);
    for (let i = 0; i < 350 && g.phase === "playing"; i++) {
      const p = g.turn,
        cs = engine({ cmd: "bot", state: g, level: 1, seed: i + 1 });
      g = engine({
        cmd: "action",
        state: g,
        player: p,
        kind: cs.length ? "play" : "pass",
        cards: cs,
      });
      assert.equal(new Set([...g.hands.flat(), ...g.history]).size, n * 10);
    }
    assert.equal(g.phase, "finished");
    assert.equal(
      g.scores.reduce((a, b) => a + b),
      0,
    );
  }
});
test("foreign and duplicate cards rejected", () => {
  const g = start(2);
  for (const cards of [[g.hands[1][0]], [g.hands[0][0], g.hands[0][0]]])
    assert.throws(() =>
      engine({ cmd: "action", state: g, player: 0, kind: "play", cards }),
    );
});
test("hard bot ignores actual opponent cards", () => {
  const g = start(5),
    o = structuredClone(g);
  [o.hands[1], o.hands[2]] = [o.hands[2], o.hands[1]];
  assert.deepEqual(
    engine({ cmd: "bot", state: g, level: 2, seed: 49 }),
    engine({ cmd: "bot", state: o, level: 2, seed: 49 }),
  );
});
test("deuce finish and caught Sâm settle correctly", () => {
  let g = start(2);
  g.hands[0] = [48];
  g = engine({ cmd: "action", state: g, player: 0, kind: "play", cards: [48] });
  assert.equal(g.winner, null);
  assert.deepEqual(g.delta, [-15, 15]);
  g = start(2);
  g.sam = 0;
  g.hands = [
    [0, 8],
    [4, 12],
  ];
  g = engine({ cmd: "action", state: g, player: 0, kind: "play", cards: [0] });
  g = engine({ cmd: "action", state: g, player: 1, kind: "play", cards: [4] });
  assert.equal(g.winner, 1);
  assert.deepEqual(g.delta, [-20, 20]);
});
