// Generates app/assets/hand.glb: a skinned right hand (fingers along -Z, palm down,
// thumb toward +X) with named bones, so an artist can later replace the file with a
// Blender-made hand that keeps the same bone names. Run: node scripts/make-hand.mjs
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";

globalThis.FileReader ??= class {
  readAsArrayBuffer(blob) {
    blob.arrayBuffer().then((b) => {
      this.result = b;
      this.onloadend?.();
    });
  }
  readAsDataURL(blob) {
    blob.arrayBuffer().then((b) => {
      this.result = "data:application/octet-stream;base64," + Buffer.from(b).toString("base64");
      this.onloadend?.();
    });
  }
};

const bones = [],
  add = (name, parent, x, y, z) => {
    const b = new THREE.Bone();
    b.name = name;
    b.position.set(x, y, z);
    parent?.add(b);
    bones.push(b);
    return b;
  },
  root = add("wrist", null, 0, 0, 0.08),
  palm = add("palm", root, 0, 0, -0.08),
  parts = [];

// Mỗi phần thân là một hình thon (capsule/box) gắn cứng vào một xương,
// các đầu khớp chồng lên nhau nên khi gập không hở.
function part(geo, bone, matrix) {
  geo.applyMatrix4(matrix);
  const n = geo.attributes.position.count,
    idx = new Uint16Array(n * 4),
    w = new Float32Array(n * 4),
    bi = bones.indexOf(bone);
  for (let i = 0; i < n; i++) {
    idx[i * 4] = bi;
    w[i * 4] = 1;
  }
  geo.setAttribute("skinIndex", new THREE.BufferAttribute(idx, 4));
  geo.setAttribute("skinWeight", new THREE.BufferAttribute(w, 4));
  geo.deleteAttribute("uv");
  parts.push(geo);
}
const world = (b) => {
  b.updateWorldMatrix(true, false);
  return b.matrixWorld;
};
function capsuleAlongZ(bone, len, r, z0 = 0) {
  const m = new THREE.Matrix4()
    .copy(world(bone))
    .multiply(new THREE.Matrix4().makeTranslation(0, 0, z0 - len / 2))
    .multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2));
  part(new THREE.CapsuleGeometry(r, len, 3, 8), bone, m);
}
// Lòng bàn tay và cổ tay.
part(new THREE.BoxGeometry(0.095, 0.03, 0.1), palm, new THREE.Matrix4().copy(world(palm)).multiply(new THREE.Matrix4().makeTranslation(0, 0, 0.0)));
capsuleAlongZ(root, 0.05, 0.03, 0.02);

const fingers = [
  ["index", 0.036, 0.046],
  ["middle", 0.012, 0.054],
  ["ring", -0.012, 0.05],
  ["pinky", -0.036, 0.04],
];
for (const [name, x, len] of fingers) {
  const a = add(`${name}_1`, palm, x, 0, -0.05),
    b = add(`${name}_2`, a, 0, 0, -len - 0.01),
    c = add(`${name}_3`, b, 0, 0, -len * 0.8 - 0.008);
  capsuleAlongZ(a, len, 0.0105);
  capsuleAlongZ(b, len * 0.8, 0.0095);
  capsuleAlongZ(c, len * 0.6, 0.0085);
}
const t1 = add("thumb_1", palm, 0.05, 0, -0.01);
t1.rotation.y = 0.7;
const t2 = add("thumb_2", t1, 0, 0, -0.05);
capsuleAlongZ(t1, 0.04, 0.012);
capsuleAlongZ(t2, 0.035, 0.0105);

const geometry = mergeGeometries(parts),
  mesh = new THREE.SkinnedMesh(
    geometry,
    new THREE.MeshStandardMaterial({ name: "skin", color: 0xe3b08f, roughness: 0.7 }),
  );
mesh.name = "hand";
const scene = new THREE.Scene();
scene.add(root, mesh);
scene.updateMatrixWorld(true);
mesh.bind(new THREE.Skeleton(bones));

const exporter = new GLTFExporter();
const glb = await new Promise((res, rej) =>
  exporter.parse(scene, res, rej, { binary: true }),
);
await writeFile(join(import.meta.dirname, "../app/assets/hand.glb"), Buffer.from(glb));
console.log("hand.glb", glb.byteLength, "bytes,", bones.length, "bones");
