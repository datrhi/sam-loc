import { readdir } from "node:fs/promises";
import { spawnSync } from "node:child_process";
for (const d of ["app", "worker", "scripts"])
  for (const f of await readdir(d)) {
    if (!/\.(m?js)$/.test(f)) continue;
    const r = spawnSync(process.execPath, ["--check", `${d}/${f}`], {
      stdio: "inherit",
    });
    if (r.status) process.exit(r.status);
  }
