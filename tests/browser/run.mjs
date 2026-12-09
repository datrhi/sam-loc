import { spawn } from "node:child_process";
import { writeFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
const origin = process.env.TEST_ORIGIN || "http://127.0.0.1:8787";
let server, shim;
try {
  if (!process.env.TEST_ORIGIN) {
    // Some managed Linux environments cannot enumerate network interfaces.
    // This affects Wrangler's port discovery, not application behavior.
    shim = join(tmpdir(), `samloc-test-${process.pid}.cjs`);
    await writeFile(
      shim,
      "const os=require('node:os');const f=os.networkInterfaces;os.networkInterfaces=()=>{try{return f();}catch{return {};}};",
    );
    server = spawn(
      process.execPath,
      [
        "node_modules/wrangler/bin/wrangler.js",
        "dev",
        "--local",
        "--port",
        "8787",
        "--ip",
        "127.0.0.1",
        "--persist-to",
        join(tmpdir(), `samloc-rooms-${process.pid}`),
      ],
      {
        stdio: ["ignore", "pipe", "pipe"],
        env: {
          ...process.env,
          WRANGLER_SEND_METRICS: "false",
          NODE_OPTIONS: `${process.env.NODE_OPTIONS || ""} --require=${shim}`,
        },
      },
    );
    let logs = "";
    server.stdout.on("data", (b) => (logs += b));
    server.stderr.on("data", (b) => (logs += b));
    let ready = false;
    for (let i = 0; i < 240; i++) {
      if (server.exitCode !== null) throw Error(logs);
      try {
        const r = await fetch(origin + "/version.json");
        if (r.ok) {
          ready = true;
          break;
        }
      } catch {}
      await delay(250);
    }
    if (!ready) throw Error("Wrangler not ready\n" + logs);
  }
  const child = spawn(
    process.execPath,
    ["--test", ...(process.env.TEST_PATTERN ? ["--test-name-pattern",process.env.TEST_PATTERN] : []), "tests/browser/game.test.mjs"],
    { stdio: "inherit", env: { ...process.env, TEST_ORIGIN: origin } },
  );
  process.exitCode = await new Promise((resolve) =>
    child.on("exit", (code) => resolve(code ?? 1)),
  );
} finally {
  server?.kill("SIGTERM");
  if (shim) await unlink(shim).catch(() => {});
}
