import { spawnSync } from "node:child_process";
import { mkdirSync, copyFileSync } from "node:fs";
const r = spawnSync(
  "cargo",
  [
    "build",
    "--manifest-path",
    "engine/Cargo.toml",
    "--target",
    "wasm32-unknown-unknown",
    "--release",
    "--locked",
  ],
  { stdio: "inherit" },
);
if (r.error || r.status !== 0) throw r.error || Error("Rust build failed");
mkdirSync("app/wasm", { recursive: true });
copyFileSync(
  "engine/target/wasm32-unknown-unknown/release/samloc.wasm",
  "app/wasm/samloc.wasm",
);
