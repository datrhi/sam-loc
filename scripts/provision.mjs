import { readFile, writeFile, unlink } from "node:fs/promises";
import { spawnSync } from "node:child_process";
const path = "wrangler.provision.json";
const config = JSON.parse(await readFile("wrangler.jsonc", "utf8"));
config.routes = [{
  pattern: "samloc.hieuintech.com",
  custom_domain: true,
  ...(process.env.CLOUDFLARE_ZONE_ID ? { zone_id: process.env.CLOUDFLARE_ZONE_ID } : {}),
}];
try {
  await writeFile(path, JSON.stringify(config, null, 2));
  const result = spawnSync(
    process.execPath,
    ["node_modules/wrangler/bin/wrangler.js", "deploy", "--config", path],
    { stdio: "inherit" },
  );
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  await unlink(path).catch(() => {});
}
