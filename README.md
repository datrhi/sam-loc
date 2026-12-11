# Sâm Lốc

Offline-first PWA for **2–5 players**, live at **https://samloc.hieuintech.com**.

- Offline: play against 1–4 bots; Easy, Medium, Hard. Save/continue a hand. New launches open Home.
- Online: private six-character rooms, invite links, no account. Creator and guests have equal gameplay rights.
- Every turn lasts 20 seconds, measured by the server. Timeout passes; a player leading an empty trick plays their smallest single automatically.
- Losing a connection preserves the seat, hand and points. Other players see **Mất kết nối** on that seat. Reconnect authenticates the same seat and receives current state; it does not restart the clock.
- Heartbeats every 10 seconds detect silent outages within about 35 seconds; clean disconnects update immediately. A suspended mobile app may appear disconnected until resumed.
- No host transfer, host-owned room lifetime, automatic room deletion or bot takeover. If everyone disconnects, server alarms keep resolving the current hand. The room/result stays stored.
- PWA: verified offline cache generations, manual/automatic update downloads and progress, safe activation, iOS Web Clip. App IDs and caches are separate from Spider Solitaire/Caro.

## 3D first-person table (opt-in)

The **3D** button on the table switches to a Three.js first-person view: your left hand fans the cards, your right hand picks the selected cards, and the other players' hands hold card backs around the table. Choose **Đánh** for a normal throw (cards arc and slide onto the felt) or **Đập** for a smash (fast drop, bounce, camera shake, vibration where supported). Both use identical rules and scoring; the style is cosmetic and local for now. Opponents smash automatically on plays of 4+ cards.

The view is a display layer only (`app/table3d.js`): the engine and server remain authoritative, and the 2D table remains the default and the fallback when WebGL is unavailable.

- **Play style sync:** the chosen style is sent with the action and the room broadcasts `lastPlay {revision, seat, style}`, so every player sees the same throw. Style never affects rules or scoring; an unknown value is treated as normal. Offline bots smash on plays of 4+ cards.
- **Hands:** `app/assets/hand.glb` is a skinned hand with named bones (`wrist`, `palm`, `{index,middle,ring,pinky}_{1,2,3}`, `thumb_{1,2}`), shared by the player and all opponents. `npm run build:hand` regenerates it; an artist can replace it with a Blender export that keeps the bone names. If it fails to load, procedural hands are used.
- **Three.js r170 (MIT)** is a pinned dev dependency, vendored into `app/vendor/` by `npm run vendor:three` so the scene works offline and is part of the verified PWA cache.

## Engine

Original Rust engine compiled to WebAssembly from the first release. The same WASM module runs offline and in the authoritative Durable Object. JSON ABI (`alloc`, `run`, `result_len`, `release`) avoids separate browser/server rule implementations.

Bots run in a Web Worker. Easy varies among low-cost moves; Medium scores remaining singles, combinations and initiative. Hard samples possible opponent hands from unseen cards and performs bounded rollouts. It uses hand sizes, own cards and exposed history; actual hidden opponent cards never influence its decision. This is a bounded strategy, not a solved game or guaranteed win.

## Rules implemented

10 cards each; 3 < … < A < 2, suits equal. Singles, pairs, triples, quads and straights of 3+ cards. Straights cannot contain 2. Same type and length to beat; quad may chop one 2 or a lower quad. Passing excludes the player until a new trick. First game starts at seat 1; subsequent games start with the previous winner.

Báo Sâm window lasts 20 seconds online; unsubmitted choices become ordinary play. Multiple claims use seating order from the leader. Successful Sâm: each opponent pays 20 points. Caught Sâm: declarer pays 20 × opponents to the catcher. Normal loss: 1 per remaining card, +5 per remaining 2, +5 if no cards played. Chop transfers 15 immediately; delta includes chops and settlement. Finishing with a 2 pays every opponent 15.

Optional ăn trắng: four 2s, three triples, five pairs, ten cards of the same colour, or a ten-card straight. Multiple instant winners use seat order from the leader, not hand-type priority. Optional đền làng: a non-highest single permits the immediately next one-card player to win; that player’s predecessor pays all losses. Automatic one-card announcement. These are the app’s explicit house rules; other variants are not silently mixed in.

## Development

Node 24 and Rust 1.100.1. Generated WASM is checked in so normal builds need only Node.

```sh
npm ci
npm run test:engine
npm run build:engine
npm run check
npm test
npm run build
npx playwright install --with-deps chromium
npm run test:browser
npm run dev
```

Browser tests start an isolated local Wrangler server. `TEST_ORIGIN` targets an existing server; `PWA_CHROMIUM` optionally selects a local browser binary.

## Initial Cloudflare setup

Production runs on Cloudflare Worker **sam-loc**, with SQLite Durable Object **SamLocRoom** and the custom domain **samloc.hieuintech.com**. GitHub Actions secrets are configured with an Individual Workers Editor token restricted to **sam-loc**, expiring December 9, 2027.

The steps below are for provisioning a fresh environment, not routine releases. When using a token with Workers Scripts Edit and Workers Routes Edit only, set `CLOUDFLARE_ZONE_ID` explicitly to avoid requiring zone discovery permission.

In an authenticated local checkout with access to the Cloudflare account managing `hieuintech.com`:

```sh
npm ci
npm run build
npx wrangler login
npm run provision
```

This creates Worker **sam-loc**, SQLite Durable Object **SamLocRoom**, migration `v1`, and custom domain **samloc.hieuintech.com**. It does not modify Spider Solitaire or Caro.

For a fresh environment, add repository Actions secrets `CLOUDFLARE_ACCOUNT_ID` and a `CLOUDFLARE_API_TOKEN` restricted to deploying Worker **sam-loc**. Do not copy another app’s token. Subsequent pushes test once, build once and deploy that exact artifact/version while preserving the existing domain. CI fails visibly if deployment credentials are missing.

## Credits

MIT. PWA foundation adapted from [datrhi/vn-gomoku](https://github.com/datrhi/vn-gomoku), originally from [datrhi/spider-solitaire](https://github.com/datrhi/spider-solitaire) and [btahir/stillplay](https://github.com/btahir/stillplay). Original Sâm Lốc engine and app by Hiếu Đặng. No third-party Sâm Lốc engine was copied.
