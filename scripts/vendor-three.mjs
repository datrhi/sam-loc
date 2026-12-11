// Copies the pinned Three.js build and the few loader modules the 3D table needs
// into app/vendor so the PWA can cache them. Bare "three" imports are rewritten.
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
const root = join(import.meta.dirname, ".."),
  three = join(root, "node_modules/three"),
  out = join(root, "app/vendor");
await mkdir(out, { recursive: true });
await writeFile(
  join(out, "three.module.min.js"),
  await readFile(join(three, "build/three.module.min.js")),
);
await writeFile(
  join(out, "three.LICENSE.txt"),
  await readFile(join(three, "LICENSE")),
);
for (const [src, name] of [
  ["examples/jsm/loaders/GLTFLoader.js", "GLTFLoader.js"],
  ["examples/jsm/utils/SkeletonUtils.js", "SkeletonUtils.js"],
  ["examples/jsm/utils/BufferGeometryUtils.js", "BufferGeometryUtils.js"],
]) {
  const text = (await readFile(join(three, src), "utf8"))
    .replace(/from 'three'/g, "from './three.module.min.js'")
    .replace(/from '\.\.\/utils\/BufferGeometryUtils\.js'/g, "from './BufferGeometryUtils.js'");
  await writeFile(join(out, name), text);
}
console.log("Vendored Three.js", JSON.parse(await readFile(join(three, "package.json"), "utf8")).version);
