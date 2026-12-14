import { loadEngine } from "./engine.js";
import { Online } from "./online.js";
import { createPWA, consumeUpdateTransaction } from "./pwa.js";
import { setupWebClipInstall } from "./webclip.js";
const $ = (id) => document.getElementById(id),
  engine = await loadEngine(),
  SAVE = "sam-loc-offline";
let game = null,
  mode = "offline",
  names = [],
  selected = new Set(),
  legal = [],
  level = 1,
  session = null,
  view = null,
  busy = false,
  locked = false,
  worker = null,
  aiSeq = 0,
  connection = "connected",
  resultKey = "",
  setupMode = "offline",
  reversed = false,
  tableActive = false,
  scene3d = null,
  loading3d = false,
  want3d = false,
  showFps = false,
  lastTurn = null,
  boardKey = "",
  bubbles = {},
  seen = null,
  hintIndex = -1;
try {
  want3d = localStorage.getItem("sam-loc-3d") === "1";
  showFps = localStorage.getItem("sam-loc-fps") === "1";
} catch {}
const rankLabel = (n) =>
  n === 15 ? "2" : { 11: "J", 12: "Q", 13: "K", 14: "A" }[n] || String(n);
function comboName(cs) {
  const v = cs.map((c) => Math.floor(c / 4) + 3).sort((a, b) => a - b),
    n = v.length,
    hi = v[n - 1];
  if (!n) return "";
  if (n <= 4 && v[0] === hi)
    return `${["Lẻ", "Đôi", "Sám", "Tứ quý"][n - 1]} ${rankLabel(hi)}`;
  if (n >= 3 && hi < 15 && v.every((r, i) => !i || r === v[i - 1] + 1))
    return `Sảnh ${rankLabel(v[0])}→${rankLabel(hi)}`;
  return "";
}
const seed = () => crypto.getRandomValues(new Uint32Array(1))[0];
let saved = null;
try {
  saved = JSON.parse(localStorage.getItem(SAVE));
} catch {}
function toast(text) {
  $("toast").textContent = text;
  $("toast").hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => ($("toast").hidden = true), 4500);
}
function persist() {
  if (mode === "offline" && game) {
    try {
      localStorage.setItem(SAVE, JSON.stringify({ game, names, level }));
      saved = { game, names, level };
      $("continue-game").hidden = false;
    } catch {
      throw Error("Chưa lưu được ván bài. Bộ nhớ có thể đã đầy.");
    }
  }
}
function stopAI() {
  worker?.terminate();
  worker = null;
  busy = false;
  aiSeq++;
}
function home() {
  tableActive = false;
  stopAI();
  if (mode === "offline")
    try {
      persist();
    } catch (e) {
      toast(e.message);
    }
  $("table-screen").hidden = true;
  $("home-screen").hidden = false;
  $("resume-room").hidden = !localStorage.getItem("sam-loc-room");
  $("continue-game").hidden = !saved;
}
function card(c, tap = false) {
  const n = Math.floor(c / 4) + 3,
    suit = c % 4,
    r = n === 15 ? "2" : { 11: "J", 12: "Q", 13: "K", 14: "A" }[n] || String(n),
    s = ["♣", "♠", "♥", "♦"][suit],
    el = document.createElement(tap ? "button" : "span");
  el.className = `card ${suit >= 2 ? "red" : ""} ${selected.has(c) && tap ? "selected" : ""}`;
  el.dataset.card = c;
  el.dataset.rank = r;
  el.setAttribute("aria-label", `${r} ${["tép", "bích", "cơ", "rô"][suit]}`);
  el.innerHTML = `<span class="corner">${r}<small>${s}</small></span><span class="pip">${n === 11 ? "♝" : n === 12 ? "♛" : n === 13 ? "♚" : s}</span><span class="corner bottom">${r}<small>${s}</small></span>`;
  if (tap) {
    el.setAttribute("aria-pressed", selected.has(c));
    // Chuột/chạm được xử lý bằng pointer (vuốt chọn nhiều lá); click ở đây chỉ cho bàn phím.
    el.onclick = (e) => {
      if (e.detail === 0) toggleCard(c);
    };
  }
  return el;
}
function toggleCard(c) {
  if (locked) return;
  selected.has(c) ? selected.delete(c) : selected.add(c);
  hintIndex = -1;
  renderHand();
}
// Vuốt ngang qua bài để chọn/bỏ chọn nhiều lá liền nhau.
let swipe = null;
const cardAt = (x, y) => {
  const el = document.elementFromPoint(x, y)?.closest("#hand .card");
  return el ? Number(el.dataset.card) : null;
};
$("hand").addEventListener("pointerdown", (e) => {
  if (e.button > 0) return;
  const c = cardAt(e.clientX, e.clientY);
  if (c === null) return;
  e.preventDefault();
  swipe = new Set([c]);
  $("hand").setPointerCapture?.(e.pointerId);
  toggleCard(c);
});
$("hand").addEventListener("pointermove", (e) => {
  if (!swipe) return;
  const c = cardAt(e.clientX, e.clientY);
  if (c !== null && !swipe.has(c)) {
    swipe.add(c);
    toggleCard(c);
  }
});
for (const t of ["pointerup", "pointercancel"])
  $("hand").addEventListener(t, () => (swipe = null));
const seat = () => (mode === "online" ? (view?.seat ?? 0) : 0),
  hand = () => game?.hands[seat()]?.filter((c) => c !== null) ?? [],
  players = () =>
    mode === "online"
      ? (view?.players ?? [])
      : names.map((name) => ({ name, connected: true }));
const message = () =>
  (game?.message || "Sẵn sàng để bắt đầu").replace(
    /Ghế (\d+)/g,
    (_, n) => players()[Number(n) - 1]?.name || `Ghế ${n}`,
  );
const isTurn = () =>
  game?.phase === "playing" &&
  game.turn === seat() &&
  (mode !== "online" || connection === "connected") &&
  !locked;
function seatStatus(p) {
  return !p.connected
    ? "● Mất kết nối"
    : game?.phase === "bidding"
      ? game.bids[p.index] === null
        ? "Đang chọn…"
        : game.bids[p.index]
          ? "Báo Sâm!"
          : "Chơi thường"
      : game?.phase === "playing"
        ? game.hands[p.index].length === 1
          ? "BÁO MỘT"
          : `${game.hands[p.index].length} lá${game.passed[p.index] ? " · Bỏ lượt" : ""}`
        : p.ready
          ? "✓ Sẵn sàng"
          : "Đang chờ";
}
async function set3d(on) {
  want3d = on;
  try {
    localStorage.setItem("sam-loc-3d", on ? "1" : "0");
  } catch {}
  if (on && !scene3d) {
    try {
      const m = await import("./table3d.js");
      if (!m.webglAvailable()) throw Error("no webgl");
      scene3d = await m.createTable3D($("table"), {
        onInspect: () => openInspect(),
        onToggle: (c) => {
          if (locked) return;
          selected.has(c) ? selected.delete(c) : selected.add(c);
          renderHand();
        },
      });
    } catch (e) {
      console.error(e);
      want3d = false;
      toast("Thiết bị chưa hỗ trợ chế độ 3D.");
    }
  }
  const active = want3d && !!scene3d;
  $("table-screen").classList.toggle("view3d", active);
  $("toggle-3d").setAttribute("aria-pressed", active);
  $("smash").hidden = !active;
  if (!active) $("inspect").hidden = true;
  $("toggle-fps").hidden = !active;
  if (!active) setFps(false);
  else if (showFps) setFps(true);
  active ? scene3d.start() : scene3d?.stop();
  if (active) {
    scene3d.resize();
    sync3d();
  }
}
function openInspect() {
  if (!game?.board.length) return;
  $("inspect-title").textContent =
    $("turn-status").textContent.split("·").pop().trim() || "Bài vừa đánh";
  $("inspect-cards").replaceChildren(...game.board.map((c) => card(c)));
  $("inspect").hidden = false;
}
$("inspect").onclick = () => ($("inspect").hidden = true);
$("inspect-btn").onclick = openInspect;
function setFps(on) {
  showFps = on;
  try {
    localStorage.setItem("sam-loc-fps", on ? "1" : "0");
  } catch {}
  $("toggle-fps").setAttribute("aria-pressed", on);
  $("fps-readout").hidden = !on;
  scene3d?.onStats(
    on
      ? (s) => {
          $("fps-readout").textContent =
            `${s.fps} FPS · tệ nhất ${s.worst}ms\nảnh ×${s.ratio} · bóng ${s.shadows ? "bật" : "tắt"}\n${s.calls} draw · ${(s.tris / 1000).toFixed(1)}k tam giác`;
        }
      : null,
  );
}
function sync3d(cs) {
  if (!scene3d || !want3d || !game) return;
  $("inspect-btn").hidden = !game.board.length;
  if (!$("inspect").hidden) game.board.length ? openInspect() : ($("inspect").hidden = true);
  const me = seat(),
    n = game.hands.length,
    ps = players(),
    order = [];
  for (let k = 1; k < n; k++) order.push((me + k) % n);
  scene3d.update({
    meSeat: me,
    myTurn: game.phase === "playing" && game.turn === me,
    mover: lastTurn,
    revision: game.revision,
    lastPlay: mode === "online" ? (view?.lastPlay ?? null) : null,
    cards: cs || hand().slice().sort((a, b) => (reversed ? b - a : a - b)),
    selected: new Set(selected),
    board: game.board,
    opponents: order.map((i) => ({
      seat: i,
      name: ps[i]?.name || `Ghế ${i + 1}`,
      count: game.hands[i].filter((c) => c !== null).length,
      score: game.scores[i],
      status: seatStatus({ ...ps[i], index: i }),
      active: game.phase === "playing" && game.turn === i,
      off: ps[i] && !ps[i].connected,
    })),
  });
}
function renderHand() {
  const cs = hand()
    .slice()
    .sort((a, b) => (reversed ? b - a : a - b));
  for (const c of [...selected]) if (!cs.includes(c)) selected.delete(c);
  $("hand").replaceChildren(...cs.map((c) => card(c, true)));
  const chosen = [...selected].sort((a, b) => a - b),
    valid = legal.some(
      (m) =>
        m.length === chosen.length &&
        m
          .slice()
          .sort((a, b) => a - b)
          .every((c, i) => c === chosen[i]),
    );
  const turn = isTurn(),
    stuck = turn && !!game.board.length && !legal.length,
    name = comboName(chosen);
  $("play").disabled = !turn || !valid;
  $("smash").disabled = $("play").disabled;
  $("pass").disabled = !turn || !game.board.length;
  $("pass").classList.toggle("suggest", stuck);
  $("clear").disabled = !selected.size;
  $("hint").hidden = mode === "online";
  $("hint").disabled = !turn || busy;
  $("my-turn").hidden = !turn;
  $("table-screen").classList.toggle("my-turn", turn);
  $("selected-status").classList.toggle("ok", valid);
  $("selected-status").textContent = chosen.length
    ? valid
      ? `${name} · Hợp lệ`
      : name && game?.board.length
        ? `${name} · Không chặn được`
        : `${chosen.length} lá · Chưa hợp lệ`
    : stuck
      ? "Không có bài chặn"
      : "Chạm bài để chọn";
  sync3d(cs);
}
function render() {
  if (!tableActive || (!view && mode === "online")) return;
  $("home-screen").hidden = true;
  $("table-screen").hidden = false;
  const ps = players(),
    me = seat();
  $("mode-label").textContent =
    mode === "online" ? `PHÒNG ${view.code}` : `ĐẤU MÁY · ${ps.length} NGƯỜI`;
  $("connection").textContent =
    mode === "online"
      ? connection === "connected"
        ? "Đã kết nối"
        : connection === "connecting"
          ? "Đang kết nối…"
          : "Mất kết nối · Đang thử lại…"
      : "";
  $("connection").className = connection === "connected" ? "" : "offline";
  noteActions(me);
  $("opponents").replaceChildren();
  ps.map((p, i) => ({ ...p, index: i }))
    .filter((p) => p.index !== me)
    .forEach((p, j) => {
      const el = document.createElement("div");
      el.className = `seat ${game?.phase === "playing" && game.turn === p.index ? "active" : ""} ${!p.connected ? "disconnected" : ""} ${game?.phase === "playing" && game.hands[p.index].length === 1 ? "last-card" : ""}`;
      el.dataset.position = j;
      const avatar = document.createElement("span");
      avatar.className = "avatar";
      avatar.textContent = p.name.slice(0, 1).toUpperCase();
      const title = document.createElement("strong");
      title.textContent = p.name;
      const status = document.createElement("small");
      status.className = "presence";
      // 2D: số lá đã có trên huy hiệu ở avatar, dòng trạng thái chỉ ghi tình huống.
      status.textContent =
        game?.phase === "playing" && p.connected
          ? game.hands[p.index].length === 1
            ? "BÁO MỘT"
            : game.passed[p.index]
              ? "Bỏ lượt"
              : game.turn === p.index
                ? "Đang đánh…"
                : `${game.hands[p.index].length} lá`
          : seatStatus(p);
      const score = document.createElement("span");
      score.className = "seat-score";
      score.textContent = `${game?.scores[p.index] ?? 0} điểm`;
      if (game?.phase === "playing") {
        const count = document.createElement("i");
        count.className = "count";
        count.textContent = game.hands[p.index].length;
        count.setAttribute("aria-hidden", "true");
        avatar.append(count);
      }
      el.append(avatar, title, status, score);
      const b = bubbles[p.index];
      if (b && performance.now() - b.at < 1800) {
        const bubble = document.createElement("span");
        bubble.className = `bubble ${b.kind}`;
        bubble.textContent = b.text;
        // tiếp tục hiệu ứng thay vì chạy lại khi ghế được vẽ lại
        bubble.style.animationDelay = `${-(performance.now() - b.at)}ms`;
        el.append(bubble);
      }
      $("opponents").append(el);
    });
  $("table").dataset.players = ps.length;
  $("room-label").textContent =
    mode === "online" ? `SÂM LỐC · ${view.code}` : "SÂM LỐC";
  const board = game?.board || [],
    key = board.join(",");
  // Chỉ vẽ lại khi bài trên bàn đổi, để hiệu ứng không chạy lại mỗi khi có người bỏ lượt.
  if (key !== boardKey || $("board").childElementCount !== board.length) {
    $("board").replaceChildren(...board.map((c) => card(c)));
    $("board").classList.remove("fresh");
    if (key) {
      void $("board").offsetWidth;
      $("board").classList.add("fresh");
    }
  }
  boardKey = key;
  $("board-owner").textContent = board.length
    ? `${game.lead === me ? "Bạn" : ps[game.lead]?.name || `Ghế ${game.lead + 1}`} · ${comboName(board)}`
    : "";
  $("turn-status").textContent = !game
    ? "Mời bạn bè vào bàn"
    : game.phase === "playing"
      ? `${game.turn === me ? "Đến lượt bạn" : `Lượt ${ps[game.turn]?.name}`} · ${message()}`
      : game.phase === "bidding"
        ? "Báo Sâm hay chơi thường?"
        : message();
  $("lobby").hidden =
    mode === "offline" || (!!game && game.phase !== "finished");
  $("lobby-note").textContent =
    mode === "online"
      ? `${ps.length}/${view.capacity} người · ${ps.filter((p) => p.ready).length} sẵn sàng`
      : "";
  $("ready").textContent = view?.players[me]?.ready
    ? "Hủy sẵn sàng"
    : "Sẵn sàng";
  $("ready").disabled = mode === "online" && connection !== "connected";
  $("bid-controls").hidden =
    game?.phase !== "bidding" || game?.bids[me] !== null;
  $("bid-note").textContent = game
    ? `Về hết không bị chặn: +20 mỗi người · Bị chặn: −${20 * (ps.length - 1)}`
    : "";
  $("bid-yes").disabled = mode === "online" && connection !== "connected";
  $("bid-no").disabled = $("bid-yes").disabled;
  $("show-result").hidden = game?.phase !== "finished";
  $("my-name").textContent = ps[me]?.name || "Bạn";
  $("my-score").textContent = `${game?.scores[me] ?? 0} điểm`;
  const nextLegal = game
    ? engine({ cmd: "legal", cards: hand(), board: game.board })
    : [];
  if (JSON.stringify(nextLegal) !== JSON.stringify(legal)) hintIndex = -1;
  legal = nextLegal;
  renderHand();
  if (game?.phase === "finished") {
    const key = `${mode}:${mode === "online" ? view.round : session}:${game.revision}`;
    if (resultKey !== key) {
      resultKey = key;
      showResult();
    }
  }
  lastTurn = game?.turn ?? null;
  if (want3d && !scene3d && !loading3d) {
    loading3d = true;
    set3d(true).finally(() => (loading3d = false));
  }
  scheduleAI();
}
// Ghi lại ai vừa bỏ lượt / vừa đánh để hiện bong bóng cạnh ghế.
function noteActions(me) {
  if (!game || game.phase !== "playing") {
    seen = null;
    return;
  }
  const prev = seen,
    at = performance.now();
  seen = { revision: game.revision, passed: [...game.passed], board: game.board.join(",") };
  if (!prev || prev.revision === game.revision) return;
  game.passed.forEach((p, i) => {
    if (p && !prev.passed[i] && i !== me) bubbles[i] = { text: "Bỏ lượt", kind: "pass", at };
  });
  if (game.board.length && seen.board !== prev.board && game.lead !== me)
    bubbles[game.lead] = { text: comboName(game.board), kind: "play", at };
}
function showResult() {
  const ps = players();
  $("result-title").textContent =
    game.winner === null ? "Thối 2!" : `${ps[game.winner]?.name} thắng!`;
  $("result-detail").textContent = message();
  const me = seat();
  $("result-scores").replaceChildren(
    ...ps
      .map((p, i) => ({ p, i }))
      .sort((a, b) => game.delta[b.i] - game.delta[a.i])
      .map(({ p, i }) => {
        const row = document.createElement("div");
        row.className = `result-row${i === game.winner ? " winner" : ""}${i === me ? " me" : ""}`;
        const n = document.createElement("strong");
        n.textContent = `${i === game.winner ? "♛ " : ""}${p.name}${i === me && p.name !== "Bạn" ? " (bạn)" : ""}`;
        const score = document.createElement("span"),
          d = document.createElement("b");
        d.className = game.delta[i] > 0 ? "up" : game.delta[i] < 0 ? "down" : "";
        d.textContent = `${game.delta[i] > 0 ? "+" : ""}${game.delta[i]}`;
        score.append(d, ` · Tổng ${game.scores[i]}`);
        row.append(n, score);
        return row;
      }),
  );
  const detail = document.createElement("p");
  detail.className = "note";
  detail.textContent = game.details
    .map((s) => s.replace(/Ghế (\d+)/g, (_, n) => ps[Number(n) - 1]?.name))
    .join(" · ");
  $("result-scores").append(detail);
  if (!$("result-dialog").open) $("result-dialog").showModal();
}
function updateState(next) {
  tableActive = true;
  game = next;
  selected.clear();
  if (mode === "offline" && game.phase === "bidding") {
    for (let i = 1; i < game.hands.length; i++)
      if (game.bids[i] === null)
        game = engine({
          cmd: "action",
          state: game,
          player: i,
          kind: "bid",
          bid: false,
        });
  }
  try {
    persist();
  } catch (e) {
    toast(e.message);
  }
  render();
}
function act(kind, cards = [], bid = false, style = "normal") {
  if (locked) return;
  if (mode === "online") {
    online.send({ type: "action", kind, cards, bid, style });
    return;
  }
  try {
    stopAI();
    updateState(
      engine({ cmd: "action", state: game, player: 0, kind, cards, bid }),
    );
  } catch (e) {
    toast(e.message);
    scheduleAI();
  }
}
function scheduleAI() {
  if (
    mode !== "offline" ||
    $("table-screen").hidden ||
    document.hidden ||
    !game ||
    busy ||
    locked ||
    game.phase !== "playing" ||
    game.turn === 0
  )
    return;
  busy = true;
  const revision = game.revision,
    id = ++aiSeq;
  worker = new Worker(new URL("./ai-worker.js", import.meta.url), {
    type: "module",
  });
  const started = performance.now();
  worker.onmessage = (e) => {
    if (e.data.id !== id || game.revision !== revision || mode !== "offline")
      return;
    setTimeout(
      () => {
        if (id !== aiSeq || $("table-screen").hidden) return;
        worker?.terminate();
        worker = null;
        busy = false;
        if (e.data.error) {
          toast(e.data.error);
          return;
        }
        try {
          const cs = e.data.cards;
          updateState(
            engine({
              cmd: "action",
              state: game,
              player: game.turn,
              kind: cs.length ? "play" : "pass",
              cards: cs,
            }),
          );
        } catch (err) {
          toast(err.message);
        }
      },
      Math.max(0, 500 - (performance.now() - started)),
    );
  };
  worker.onerror = () => {
    stopAI();
    toast("Máy chưa tính được. Về trang chính rồi Chơi tiếp để thử lại.");
  };
  worker.postMessage({
    id,
    request: { cmd: "bot", state: game, level, seed: seed() },
  });
}
const online = new Online(
  (v) => {
    if (mode !== "online") return;
    const changed =
      game?.revision !== v.game?.revision || game?.phase !== v.game?.phase;
    view = v;
    game = v.game;
    names = v.players.map((p) => p.name);
    if (changed) selected.clear();
    render();
  },
  toast,
  (state) => {
    connection = state;
    if (mode === "online" && view) render();
  },
);
function setup(isOnline = false) {
  setupMode = isOnline ? "online" : "offline";
  $("setup-title").textContent = isOnline
    ? "Tạo bàn Sâm Lốc"
    : "Thử tài với máy";
  $("bot-settings").hidden = isOnline;
  $("setup-error").textContent = "";
  $("setup-dialog").showModal();
}
$("setup-form").onsubmit = async (e) => {
  e.preventDefault();
  const name = $("nickname").value.trim() || "Bạn",
    capacity = Number($("capacity").value),
    rules = {
      instant: $("instant").checked,
      obligation: $("obligation").checked,
    };
  try {
    localStorage.setItem("sam-loc-nickname", name);
    if (setupMode === "online") {
      tableActive = true;
      stopAI();
      mode = "online";
      view = null;
      await online.enter("create", { name, capacity, rules });
      $("resume-room").hidden = false;
    } else {
      online.disconnect();
      mode = "offline";
      names = [name, ...["Minh", "An", "Linh", "Phong"].slice(0, capacity - 1)];
      level = Number($("difficulty").value);
      session = crypto.randomUUID();
      stopAI();
      updateState(
        engine({ cmd: "new", players: capacity, seed: seed(), rules }),
      );
    }
    $("setup-dialog").close();
    $("online-dialog").close();
  } catch (err) {
    $("setup-error").textContent = err.message;
  }
};
$("play-bot").onclick = () => setup();
$("play-online").onclick = () => {
  $("online-error").textContent = "";
  $("online-dialog").showModal();
};
$("create-room").onclick = () => setup(true);
$("join-form").onsubmit = async (e) => {
  e.preventDefault();
  try {
    tableActive = true;
    stopAI();
    mode = "online";
    view = null;
    await online.enter("join", {
      code: $("join-code").value.trim().toUpperCase(),
      name: $("join-name").value,
    });
    $("online-dialog").close();
    $("resume-room").hidden = false;
  } catch (err) {
    $("online-error").textContent = err.message;
  }
};
$("resume-room").onclick = () => {
  tableActive = true;
  mode = "online";
  stopAI();
  if (!online.resume()) toast("Chưa có phòng đã lưu");
};
$("continue-game").onclick = () => {
  if (!saved) return;
  online.disconnect();
  mode = "offline";
  names = saved.names;
  level = saved.level;
  session = crypto.randomUUID();
  updateState(saved.game);
};
$("home").onclick = home;
$("ready").onclick = () => online.send({ type: "ready" });
$("copy-room").onclick = async () => {
  try {
    await navigator.clipboard.writeText(
      `${location.origin}/?room=${view.code}`,
    );
    toast("Đã chép link mời bạn");
  } catch {
    toast(`Mã phòng: ${view.code}`);
  }
};
$("bid-yes").onclick = () => act("bid", [], true);
$("bid-no").onclick = () => act("bid", [], false);
$("play").onclick = () => {
  scene3d?.setStyle("normal");
  act("play", [...selected], false, "normal");
};
$("smash").onclick = () => {
  scene3d?.setStyle("smash");
  act("play", [...selected], false, "smash");
};
$("toggle-fps").onclick = () => setFps(!showFps);
$("toggle-3d").onclick = () => set3d(!$("table-screen").classList.contains("view3d"));
$("pass").onclick = () => act("pass");
$("clear").onclick = () => {
  selected.clear();
  hintIndex = -1;
  renderHand();
};
document.addEventListener("keydown", (e) => {
  if (
    $("table-screen").hidden ||
    e.ctrlKey ||
    e.metaKey ||
    e.altKey ||
    document.querySelector("dialog[open]") ||
    /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)
  )
    return;
  const button = {
    Enter: "play",
    p: "pass",
    h: "hint",
    s: "sort",
    Escape: "clear",
  }[e.key.length === 1 ? e.key.toLowerCase() : e.key];
  if (!button || $(button).disabled || $(button).hidden) return;
  if (e.key === "Enter" && e.target.closest?.("button")) return;
  e.preventDefault();
  $(button).click();
});
$("sort").onclick = () => {
  reversed = !reversed;
  renderHand();
};
$("hint").onclick = () => {
  if (!isTurn()) return;
  const choices = legal
    .slice()
    .sort((a, b) => b.length - a.length || a[0] - b[0]);
  if (!choices.length) {
    toast("Không có bộ chặn hợp lệ. Bạn có thể bỏ lượt.");
    return;
  }
  hintIndex = (hintIndex + 1) % choices.length;
  selected = new Set(choices[hintIndex]);
  renderHand();
};
$("show-result").onclick = showResult;
$("result-board").onclick = () => $("result-dialog").close();
$("result-new").onclick = () => {
  $("result-dialog").close();
  if (mode === "online") {
    online.send({ type: "ready" });
    return;
  }
  stopAI();
  session = crypto.randomUUID();
  updateState(
    engine({
      cmd: "new",
      players: names.length,
      seed: seed(),
      scores: game.scores,
      first: game.winner ?? 0,
      rules: game.rules,
    }),
  );
};
for (const d of document.querySelectorAll("dialog")) {
  d.querySelectorAll(".close").forEach(
    (b) =>
      (b.onclick = (e) => {
        e.preventDefault();
        d.close();
      }),
  );
  let down = false;
  const outside = (e) => {
    const r = d.getBoundingClientRect();
    return (
      e.target === d &&
      (e.clientX < r.left ||
        e.clientX > r.right ||
        e.clientY < r.top ||
        e.clientY > r.bottom)
    );
  };
  d.addEventListener("pointerdown", (e) => (down = outside(e)));
  d.addEventListener("click", (e) => {
    if (down && outside(e)) d.close();
    down = false;
  });
}
$("app-info").onclick = () => $("about-dialog").showModal();
$("game-rules").onclick = $("help").onclick = () =>
  $("help-dialog").showModal();
const ios =
  /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
$("ios-install").hidden = !ios;
setupWebClipInstall({ isIOS: ios });
let prompt;
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  prompt = e;
  $("install-app").hidden = false;
});
$("install-app").onclick = async () => {
  await prompt?.prompt();
  $("install-app").hidden = true;
};
const build = document.querySelector('meta[name="samloc-build"]')?.content;
createPWA({
  updated: !!consumeUpdateTransaction(build),
  prepare: async () => {
    if (mode === "online" && game?.phase !== "finished")
      throw Error("Cập nhật sau khi ván online kết thúc.");
    persist();
    return {};
  },
  lock: (value) => {
    locked = value;
    if (value) stopAI();
    else scheduleAI();
    if (game) renderHand();
  },
  canOpenUpdate: () => $("table-screen").hidden || game?.phase === "finished",
  onError: toast,
});
window.addEventListener("pagehide", () => {
  try {
    persist();
  } catch {}
  stopAI();
});
window.addEventListener("pageshow", () => {
  if (mode === "offline" && !$("table-screen").hidden) scheduleAI();
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    try {
      persist();
    } catch {}
    stopAI();
  } else scheduleAI();
});
setInterval(() => {
  if (mode === "online" && view?.deadline && game?.phase !== "finished") {
    $("countdown").textContent =
      `${Math.max(0, Math.ceil((view.deadline - Date.now() - (view.serverNow - view.receivedAt)) / 1000))}s`;
  } else $("countdown").textContent = "";
}, 250);
for (const event of ["gesturestart", "gesturechange", "gestureend"])
  document.addEventListener(event, (e) => e.preventDefault(), {
    passive: false,
  });
document.addEventListener(
  "touchmove",
  (e) => {
    if (e.touches.length > 1) e.preventDefault();
  },
  { passive: false },
);
try {
  const n = localStorage.getItem("sam-loc-nickname");
  if (n) {
    $("nickname").value = n;
    $("join-name").value = n;
  }
} catch {}
const invite = new URL(location.href).searchParams.get("room");
home();
if (invite && /^[A-HJ-NP-Z2-9]{6}$/.test(invite)) {
  $("join-code").value = invite;
  $("online-dialog").showModal();
}
