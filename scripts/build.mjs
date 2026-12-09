import { mkdir, cp, readFile, writeFile, rm, readdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { dirname, resolve, join, relative } from "node:path";
const root = resolve(import.meta.dirname, "..");
const { version: baseVersion } = JSON.parse(
  await readFile(join(root, "package.json"), "utf8"),
);
let appVersion = baseVersion;
if (process.env.GITHUB_ACTIONS === "true") {
  const { GITHUB_RUN_NUMBER: n, GITHUB_RUN_ATTEMPT: a } = process.env;
  if (!/^[1-9][0-9]*$/.test(n || "") || !/^[1-9][0-9]*$/.test(a || ""))
    throw Error("Invalid build version");
  appVersion += `+build.${n}.${a}`;
} else {
  try {
    const commit = execFileSync("git", ["rev-parse", "--short=12", "HEAD"], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (/^[a-f0-9]{12}$/.test(commit)) appVersion += `+git.${commit}`;
  } catch {
    /* Source archives without Git keep their package version. */
  }
}
await readFile(join(root, "app/wasm/samloc.wasm")); // Fail early if the engine was not built.
const dist = join(root, "dist");
await rm(dist, { recursive: true, force: true });
await cp(join(root, "app"), dist, { recursive: true });
await cp(join(root, "LICENSE"), join(dist, "LICENSE.txt"));

await writeFile(
  join(dist, "credits.txt"),
  "Sâm Lốc by Hiếu Đặng.\nPWA foundation: datrhi/spider-solitaire (MIT), derived from btahir/stillplay (MIT).\nOriginal Sâm Lốc Rust/WASM engine by Hiếu Đặng.\nhttps://github.com/datrhi/sam-loc\nhttps://github.com/datrhi/sam-loc\n",
);
const origin = new URL(
  process.env.APP_ORIGIN || "https://samloc.hieuintech.com",
);
if (origin.protocol !== "https:") throw Error("APP_ORIGIN must use HTTPS");
const icon = (await readFile(join(root, "app/icon-512.png"))).toString(
  "base64",
);
await writeFile(
  join(dist, "sam-loc.mobileconfig"),
  `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>PayloadType</key><string>Configuration</string><key>PayloadVersion</key><integer>1</integer><key>PayloadIdentifier</key><string>com.hieuintech.samloc.webclip-profile</string><key>PayloadUUID</key><string>7877CA8C-D05C-4CA1-8B55-D49B3241EE90</string><key>PayloadDisplayName</key><string>Sâm Lốc</string><key>PayloadOrganization</key><string>Hiếu Đặng</string><key>PayloadContent</key><array><dict><key>PayloadType</key><string>com.apple.webClip.managed</string><key>PayloadVersion</key><integer>1</integer><key>PayloadIdentifier</key><string>com.hieuintech.samloc.webclip</string><key>PayloadUUID</key><string>4823097F-EAD4-46D8-8176-31B0552E151D</string><key>PayloadDisplayName</key><string>Sâm Lốc</string><key>Label</key><string>Sâm Lốc</string><key>URL</key><string>${origin.origin}/</string><key>Icon</key><data>${icon}</data><key>FullScreen</key><true/><key>Precomposed</key><true/><key>IsRemovable</key><true/><key>IgnoreManifestScope</key><false/></dict></array></dict></plist>`,
);
const index = join(dist, "index.html");
await writeFile(
  index,
  (await readFile(index, "utf8")).replaceAll(
    "<!-- app-version -->",
    `v${appVersion}`,
  ),
);
async function walk(dir) {
  const files = [];
  for (const i of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, i.name);
    files.push(...(i.isDirectory() ? await walk(p) : [p]));
  }
  return files;
}
const paths = (await walk(dist))
  .map((p) => "/" + relative(dist, p).replaceAll("\\", "/"))
  .filter((p) => p !== "/_headers")
  .sort();
const hash = createHash("sha256");
for (const p of paths) hash.update(p).update(await readFile(join(dist, p)));
const build = hash.digest("hex").slice(0, 12),
  prefix = `/builds/${build}`,
  versionDir = join(dist, prefix);
await mkdir(versionDir, { recursive: true });
const runtime = paths.filter(
  (p) =>
    !["/service-worker.js", "/index.html", "/sam-loc.mobileconfig"].includes(p),
);
for (const p of runtime) {
  await mkdir(dirname(join(versionDir, p)), { recursive: true });
  await cp(join(dist, p), join(versionDir, p));
  if (p === "/manifest.webmanifest") {
    const m = JSON.parse(await readFile(join(versionDir, p), "utf8"));
    for (const icon of m.icons) icon.src = prefix + icon.src;
    await writeFile(join(versionDir, p), JSON.stringify(m));
  }
}
let html = (await readFile(index, "utf8"))
  .replace(
    "</head>",
    `<meta name="samloc-build" content="${build}"><meta name="samloc-version" content="${appVersion}"></head>`,
  )
  .replace(
    /(href|src)="(\/[^"#]+)"/g,
    (_, attr, url) =>
      `${attr}="${url !== "/manifest.webmanifest" && runtime.includes(url) ? prefix + url : url}"`,
  );
await writeFile(index, html);
await writeFile(join(versionDir, "index.html"), html);
const precache = [];
for (const p of [...runtime, "/index.html"])
  precache.push([
    p === "/index.html" ? prefix + "/" : prefix + p,
    createHash("sha256")
      .update(await readFile(join(versionDir, p)))
      .digest("hex"),
  ]);
const source = await readFile(join(root, "app/service-worker.js"), "utf8");
await writeFile(
  join(dist, "sw.js"),
  source
    .replace(/['"]__BUILD__['"]/, JSON.stringify(build))
    .replace(/['"]__VERSION__['"]/, JSON.stringify(appVersion))
    .replace("__FILES__", JSON.stringify(precache)),
);
await rm(join(dist, "service-worker.js"));
await writeFile(
  join(dist, "version.json"),
  JSON.stringify({ build, version: appVersion }),
);
console.log(
  `Built Sâm Lốc v${appVersion}: ${precache.length} verified offline resources, build ${build}.`,
);
