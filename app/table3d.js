// Góc nhìn thứ nhất 3D cho bàn Sâm Lốc: tay, bài, bàn và các kiểu đánh.
// Chỉ là lớp hiển thị. Luật, lượt và điểm số vẫn do engine/server quyết định.
import * as THREE from "./vendor/three.module.min.js";
import { GLTFLoader } from "./vendor/GLTFLoader.js";
import * as SkeletonUtils from "./vendor/SkeletonUtils.js";

const CW = 0.34,
  CH = 0.48,
  BOARD_Y = 0.05, // bài vừa đánh luôn nổi cao hơn mọi lá đã đánh trước đó
  BOARD_Z = -0.42, // bài vừa đánh nằm xa quạt bài của người chơi để luôn nhìn thấy
  SKIN = 0xe3b08f,
  clamp = (v, a, b) => Math.min(b, Math.max(a, v)),
  ease = (t) => 1 - Math.pow(1 - t, 3),
  rank = (c) => {
    const n = Math.floor(c / 4) + 3;
    return n === 15 ? "2" : { 11: "J", 12: "Q", 13: "K", 14: "A" }[n] || String(n);
  };

export function webglAvailable() {
  try {
    const c = document.createElement("canvas");
    return !!(c.getContext("webgl2") || c.getContext("webgl"));
  } catch {
    return false;
  }
}

function faceCanvas(c) {
  const suit = c % 4,
    s = ["♣", "♠", "♥", "♦"][suit],
    r = rank(c),
    cv = document.createElement("canvas");
  cv.width = 256;
  cv.height = 362;
  const g = cv.getContext("2d");
  g.fillStyle = "#fffaf1";
  g.fillRect(0, 0, 256, 362);
  g.strokeStyle = "#d9ccb4";
  g.lineWidth = 6;
  g.strokeRect(3, 3, 250, 356);
  g.fillStyle = suit >= 2 ? "#b3261e" : "#173b33";
  g.textAlign = "center";
  // Chỉ số góc lớn: trong quạt bài chỉ lộ mép trái của mỗi lá.
  const corner = () => {
    g.font = `700 ${r === "10" ? 70 : 86}px Georgia, serif`;
    g.fillText(r, 48, 88);
    g.font = "64px Georgia, serif";
    g.fillText(s, 48, 152);
    if (r === "6" || r === "9") g.fillRect(24, 98, 48, 6);
  };
  corner();
  g.save();
  g.translate(256, 362);
  g.rotate(Math.PI);
  corner();
  g.restore();
  g.font = "120px Georgia, serif";
  g.fillText(s, 128, 220);
  return cv;
}

function backCanvas() {
  const cv = document.createElement("canvas");
  cv.width = 256;
  cv.height = 362;
  const g = cv.getContext("2d");
  g.fillStyle = "#fffaf1";
  g.fillRect(0, 0, 256, 362);
  g.fillStyle = "#7d1f2e";
  g.fillRect(14, 14, 228, 334);
  g.strokeStyle = "#e6cb8b";
  g.lineWidth = 4;
  g.strokeRect(26, 26, 204, 310);
  g.fillStyle = "#e6cb8b55";
  for (let y = 44; y < 330; y += 28)
    for (let x = 44 + ((y / 28) % 2) * 14; x < 220; x += 28) {
      g.beginPath();
      g.moveTo(x, y - 9);
      g.lineTo(x + 9, y);
      g.lineTo(x, y + 9);
      g.lineTo(x - 9, y);
      g.fill();
    }
  return cv;
}

// Bàn tay procedural, dùng khi chưa tải được assets/hand.glb.
function proceduralRig(skin) {
  const group = new THREE.Group(),
    joints = [];
  const palm = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.03, 0.1), skin);
  palm.castShadow = true;
  group.add(palm);
  const seg = (parent, len, r, z0) => {
    const m = new THREE.Mesh(new THREE.CapsuleGeometry(r, len, 3, 8), skin);
    m.rotation.x = Math.PI / 2;
    m.position.z = z0 - len / 2;
    m.castShadow = true;
    parent.add(m);
  };
  for (const [x, len] of [
    [0.036, 0.046],
    [0.012, 0.054],
    [-0.012, 0.05],
    [-0.036, 0.04],
  ]) {
    const a = new THREE.Group(),
      b = new THREE.Group(),
      c = new THREE.Group();
    a.position.set(x, 0, -0.05);
    seg(a, len, 0.0105, 0);
    b.position.z = -len - 0.01;
    seg(b, len * 0.8, 0.0095, 0);
    c.position.z = -len * 0.8 - 0.008;
    seg(c, len * 0.6, 0.0085, 0);
    a.add(b);
    b.add(c);
    group.add(a);
    joints.push([a, b, c]);
  }
  const t1 = new THREE.Group(),
    t2 = new THREE.Group();
  t1.position.set(0.05, 0, -0.01);
  t1.rotation.y = 0.7;
  seg(t1, 0.04, 0.012, 0);
  t2.position.z = -0.05;
  seg(t2, 0.035, 0.0105, 0);
  t1.add(t2);
  group.add(t1);
  const wrist = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.033, 0.07, 12), skin);
  wrist.rotation.x = Math.PI / 2;
  wrist.position.z = 0.075;
  group.add(wrist);
  return { group, joints, thumb: [t1, t2] };
}

// Bàn tay từ GLB có khung xương đặt tên: {index,middle,ring,pinky}_{1,2,3}, thumb_{1,2}.
function glbRig(proto) {
  const group = SkeletonUtils.clone(proto.scene),
    bone = (n) => group.getObjectByName(n);
  group.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = true;
      o.frustumCulled = false;
    }
  });
  return {
    group,
    joints: ["index", "middle", "ring", "pinky"].map((f) => [1, 2, 3].map((i) => bone(`${f}_${i}`))),
    thumb: [bone("thumb_1"), bone("thumb_2")],
  };
}

function makeHand(sleeve, proto) {
  const root = new THREE.Group(),
    skin = new THREE.MeshStandardMaterial({ color: SKIN, roughness: 0.7 }),
    cloth = new THREE.MeshStandardMaterial({ color: sleeve, roughness: 0.9 });
  let rig;
  try {
    rig = proto ? glbRig(proto) : proceduralRig(skin);
    if (rig.joints.flat().concat(rig.thumb).some((j) => !j)) throw Error("bones");
  } catch {
    rig = proceduralRig(skin);
  }
  const { joints, thumb } = rig;
  root.add(rig.group);
  // Cánh tay nối cổ tay với "vai" ngoài khung hình, nên luôn đi ra từ mép bàn.
  const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.028, 1, 14), cloth);
  arm.castShadow = true;
  root.scale.setScalar(1.5);
  const hand = {
    root,
    arm,
    shoulder: new THREE.Vector3(0, -0.5, 3.4),
    curl: 0,
    set(curl) {
      this.curl = curl;
      for (const [a, b, c] of joints) {
        a.rotation.x = -curl;
        b.rotation.x = -curl * 1.25;
        c.rotation.x = -curl * 0.9;
      }
      thumb[0].rotation.x = -curl * 0.5;
      thumb[1].rotation.x = -curl * 0.7;
    },
    pos: new THREE.Vector3(),
    rot: new THREE.Euler(),
    tPos: new THREE.Vector3(),
    tRot: new THREE.Euler(),
    tCurl: 0.2,
    until: 0,
  };
  hand.set(0.2);
  return hand;
}

// Người ngồi phía sau quạt bài. Gốc đặt ở hông để có thể nghiêng người về phía bàn.
// Trục +z của gốc hướng vào giữa bàn (mặt, mắt nằm ở phía +z).
const HAIR = [0x2b1d14, 0x4a3020, 0x1a1a1a, 0x6b4a2a];
const ARM_UPPER = 0.36,
  ARM_FORE = 0.36;
const UP = new THREE.Vector3(0, 1, 0),
  limbD = new THREE.Vector3();
function limb(a, b, mesh) {
  // đặt một ống trụ cao 1 đơn vị nối từ điểm a tới điểm b
  const d = limbD.copy(b).sub(a),
    len = d.length() || 1;
  mesh.position.copy(a).addScaledVector(d, 0.5);
  mesh.scale.set(1, len, 1);
  mesh.quaternion.setFromUnitVectors(UP, d.multiplyScalar(1 / len));
}
function makeBody(color, i) {
  const root = new THREE.Group(),
    torsoG = new THREE.Group(),
    headG = new THREE.Group(),
    cloth = new THREE.MeshStandardMaterial({ color, roughness: 0.85, emissive: 0xe6cb8b, emissiveIntensity: 0 }),
    skin = new THREE.MeshStandardMaterial({ color: SKIN, roughness: 0.7 }),
    hair = new THREE.MeshStandardMaterial({ color: HAIR[i % 4], roughness: 0.9 }),
    dark = new THREE.MeshStandardMaterial({ color: 0x1b1410, roughness: 0.4 }),
    torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.21, 0.32, 6, 16), cloth),
    neck = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 0.12, 10), skin),
    head = new THREE.Mesh(new THREE.SphereGeometry(0.16, 20, 16), skin),
    cap = new THREE.Mesh(new THREE.SphereGeometry(0.168, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.55), hair),
    nose = new THREE.Mesh(new THREE.SphereGeometry(0.026, 8, 6), skin),
    eyeGeo = new THREE.SphereGeometry(0.018, 8, 6),
    earGeo = new THREE.SphereGeometry(0.035, 8, 6),
    shoulderGeo = new THREE.SphereGeometry(0.075, 12, 10);
  torso.scale.set(1.15, 1, 0.7);
  torso.position.y = 0.28;
  neck.position.y = 0.68;
  headG.position.y = 0.86;
  cap.rotation.x = -0.35;
  nose.position.set(0, -0.01, 0.158);
  nose.scale.set(1, 1.2, 1);
  headG.add(head, cap, nose);
  for (const x of [-0.055, 0.055]) {
    const eye = new THREE.Mesh(eyeGeo, dark);
    eye.position.set(x, 0.03, 0.145);
    const ear = new THREE.Mesh(earGeo, skin);
    ear.position.set(x * 2.85, 0, 0);
    ear.scale.set(0.5, 1, 0.8);
    headG.add(eye, ear);
  }
  // vai hai bên, tay trái đặt hờ trên mép bàn (tay phải cầm bài là bàn tay riêng)
  const shoulders = [-0.2, 0.2].map((x) => {
    const sh = new THREE.Mesh(shoulderGeo, cloth);
    sh.position.set(x, 0.52, 0.02);
    torsoG.add(sh);
    return sh;
  });
  const lu = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.045, 1, 10), cloth),
    lf = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.036, 1, 10), cloth),
    lh = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8), skin),
    lElbow = new THREE.Vector3(0.24, 0.24, 0.12),
    lWrist = new THREE.Vector3(0.12, 0.2, 0.46);
  limb(new THREE.Vector3(0.2, 0.52, 0.02), lElbow, lu);
  limb(lElbow, lWrist, lf);
  lh.position.copy(lWrist);
  lh.scale.set(1, 0.6, 1.3);
  torsoG.add(torso, neck, headG, lu, lf, lh);
  for (const m of [torso, head, cap, lu, lf]) m.castShadow = true;
  root.add(torsoG);
  root.position.z = -0.55;
  const look = new THREE.Quaternion(),
    tmpQ = new THREE.Quaternion();
  return {
    root,
    head: headG,
    lean: 0,
    tLean: 0,
    // vai phải (phía -x) trong toạ độ thế giới, sau khi đã nghiêng người
    shoulder(out) {
      root.updateMatrixWorld(true);
      return shoulders[0].getWorldPosition(out);
    },
    step(dt, t, target) {
      const k = 1 - Math.exp(-dt * 8);
      this.lean += (this.tLean - this.lean) * k;
      // thở nhẹ + nghiêng người về phía bàn khi đánh bài
      root.rotation.x = this.lean + Math.sin(t * 0.0016 + i * 1.7) * 0.012;
      torso.scale.y = 1 + Math.sin(t * 0.0021 + i) * 0.012;
      if (target) {
        tmpQ.copy(headG.quaternion);
        headG.lookAt(target);
        look.copy(headG.quaternion);
        headG.quaternion.copy(tmpQ).slerp(look, 1 - Math.exp(-dt * 5));
      }
    },
    set(active, off) {
      cloth.emissiveIntensity = active ? 0.35 : 0;
      cloth.color.setHex(off ? 0x555555 : color);
    },
  };
}

// Cánh tay hai đoạn (vai → khuỷu → cổ tay), khuỷu cong xuống dưới và ra ngoài.
function makeArm(sleeve) {
  const cloth = new THREE.MeshStandardMaterial({ color: sleeve, roughness: 0.9 }),
    group = new THREE.Group(),
    upper = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.045, 1, 10), cloth),
    fore = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.034, 1, 10), cloth),
    elbow = new THREE.Mesh(new THREE.SphereGeometry(0.047, 10, 8), cloth);
  upper.castShadow = fore.castShadow = true;
  group.add(upper, fore, elbow);
  const e = new THREE.Vector3(),
    d = new THREE.Vector3(),
    pole = new THREE.Vector3();
  group.userData.solve = (S, W, out) => {
    // 2 đoạn: nếu cổ tay ở quá tầm với thì kéo cổ tay về đúng tầm.
    d.copy(W).sub(S);
    let len = d.length() || 1e-6;
    const reach = ARM_UPPER + ARM_FORE - 0.002;
    if (len > reach) {
      W.copy(S).addScaledVector(d, reach / len);
      len = reach;
    }
    d.multiplyScalar(1 / len);
    const a = (ARM_UPPER * ARM_UPPER - ARM_FORE * ARM_FORE + len * len) / (2 * len),
      h = Math.sqrt(Math.max(0, ARM_UPPER * ARM_UPPER - a * a));
    pole.set(out.x, -1, out.z);
    pole.addScaledVector(d, -pole.dot(d)).normalize();
    e.copy(S).addScaledVector(d, a).addScaledVector(pole, h);
    limb(S, e, upper);
    limb(e, W, fore);
    elbow.position.copy(e);
  };
  return group;
}

function plate(container) {
  const el = document.createElement("div");
  el.className = "seat3d";
  el.innerHTML = "<b></b><small></small>";
  container.append(el);
  return { el, key: "" };
}

function drawPlate(p, { name, status, active, off, score, count }) {
  const key = `${name}|${status}|${active}|${off}|${score}|${count}`;
  if (p.key === key) return;
  p.key = key;
  p.el.classList.toggle("active", !!active);
  p.el.classList.toggle("off", !!off);
  p.el.classList.toggle("last", count === 1);
  p.el.children[0].textContent = name;
  p.el.children[1].textContent = score === undefined ? status : `${status} · ${score}đ`;
}

export async function createTable3D(container, { onToggle, onInspect } = {}) {
  let proto = null;
  try {
    proto = await new GLTFLoader().loadAsync(new URL("./assets/hand.glb", import.meta.url).href);
  } catch (e) {
    console.warn("hand.glb unavailable, using procedural hands", e);
  }
  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    alpha: false,
    powerPreference: "high-performance",
  });
  let ratio = Math.min(window.devicePixelRatio || 1, 1.5);
  renderer.setPixelRatio(ratio);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const canvas = renderer.domElement;
  canvas.className = "scene3d";
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", "Bàn bài 3D");
  container.prepend(canvas);
  const scene = new THREE.Scene();
  // Phông nền: phòng tối có quầng đèn ấm phía trên bàn, thay cho nền đen phẳng.
  {
    const cv = document.createElement("canvas");
    cv.width = 8;
    cv.height = 256;
    const g = cv.getContext("2d"),
      gr = g.createLinearGradient(0, 0, 0, 256);
    gr.addColorStop(0, "#07100d");
    gr.addColorStop(0.45, "#173027");
    gr.addColorStop(0.7, "#2a3a2c");
    gr.addColorStop(1, "#0c1a15");
    g.fillStyle = gr;
    g.fillRect(0, 0, 8, 256);
    const bg = new THREE.CanvasTexture(cv);
    bg.colorSpace = THREE.SRGBColorSpace;
    scene.background = bg;
  }
  scene.fog = new THREE.Fog(0x0c1a15, 4, 9);
  let sideX = 1.75,
    narrow = false,
    boardScale = 1.3;
  const camera = new THREE.PerspectiveCamera(60, 1, 0.05, 20),
    camHome = new THREE.Vector3(0, 1.32, 2.05),
    camLook = new THREE.Vector3(0, 0.02, -0.15);
  scene.add(new THREE.HemisphereLight(0xfff2dc, 0x1a2b24, 0.8));
  const lamp = new THREE.SpotLight(0xffe2b0, 55, 9, 0.9, 0.6, 1.6);
  lamp.position.set(0, 3.2, 0.6);
  lamp.castShadow = true;
  lamp.shadow.mapSize.set(512, 512);
  lamp.shadow.bias = -0.0004;
  lamp.shadow.normalBias = 0.015; // tránh vân sọc (shadow acne) trên mặt bài
  scene.add(lamp, lamp.target);

  // Bàn: nỉ xanh, viền gỗ.
  const felt = new THREE.Mesh(
    new THREE.CylinderGeometry(2.3, 2.3, 0.1, 64),
    new THREE.MeshStandardMaterial({ color: 0x1f5c47, roughness: 0.95 }),
  );
  felt.scale.set(1, 1, 0.78);
  felt.position.y = -0.05;
  felt.receiveShadow = true;
  const rim = new THREE.Mesh(
    new THREE.TorusGeometry(2.3, 0.1, 14, 80),
    new THREE.MeshStandardMaterial({ color: 0x5a3a22, roughness: 0.55 }),
  );
  rim.rotation.x = Math.PI / 2;
  rim.scale.set(1, 0.78, 1);
  rim.position.y = 0.0;
  scene.add(felt, rim);
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.17, 0.2, 48),
    new THREE.MeshBasicMaterial({
      color: 0xfff0c0,
      transparent: true,
      opacity: 0.7,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.visible = false;
  scene.add(ring);
  const glowGeo = new THREE.PlaneGeometry(CW + 0.035, CH + 0.035),
    glowMat = new THREE.MeshBasicMaterial({ color: 0xf2cf72, transparent: true, opacity: 0.9 }),
    addGlow = (m) => {
      const g = new THREE.Mesh(glowGeo, glowMat);
      g.position.z = -0.0025;
      // nằm ngay dưới lá bài nên chỉ lộ phần viền sáng quanh lá
      g.name = "glow";
      m.add(g);
    },
    dropGlow = (m) => {
      const g = m.getObjectByName("glow");
      if (g) m.remove(g);
    };

  const cardGeo = new THREE.BoxGeometry(CW, CH, 0.004),
    sideMat = new THREE.MeshStandardMaterial({ color: 0xe9e0cc }),
    backTex = new THREE.CanvasTexture(backCanvas());
  backTex.colorSpace = THREE.SRGBColorSpace;
  backTex.anisotropy = 4;
  const backMat = new THREE.MeshStandardMaterial({ map: backTex, roughness: 0.6 }),
    faceMats = new Map(),
    faceMat = (c) => {
      let m = faceMats.get(c);
      if (!m) {
        const t = new THREE.CanvasTexture(faceCanvas(c));
        t.colorSpace = THREE.SRGBColorSpace;
        t.anisotropy = 4;
        // Tự phát sáng nhẹ để mặt bài vẫn trắng khi nằm xa đèn (bài trên tay).
        m = new THREE.MeshStandardMaterial({
          map: t,
          roughness: 0.6,
          color: 0xf3eee4,
          emissive: 0xffffff,
          emissiveMap: t,
          emissiveIntensity: 0.28,
        });
        faceMats.set(c, m);
      }
      return m;
    },
    makeCard = (c) => {
      const m = new THREE.Mesh(cardGeo, [
        sideMat,
        sideMat,
        sideMat,
        sideMat,
        c === null ? backMat : faceMat(c),
        backMat,
      ]);
      m.castShadow = true;
      m.receiveShadow = true;
      m.userData.card = c;
      return m;
    };

  // Người chơi.
  const mine = new THREE.Group(),
    myCards = new Map(),
    left = makeHand(0x2d4a7a, proto),
    right = makeHand(0x2d4a7a, proto);
  left.root.scale.set(-1.5, 1.5, 1.5);
  scene.add(mine, left.root, right.root, left.arm, right.arm);
  left.shoulder.set(-0.8, -0.6, 3.4);
  right.shoulder.set(0.8, -0.6, 3.4);
  right.pos.set(0.85, 0.5, 1.5);
  left.pos.set(-0.2, 0.42, 1.55);
  [left, right].forEach((h) => {
    h.tPos.copy(h.pos);
    h.root.position.copy(h.pos);
  });

  const opp = []; // {group, hand, label, cards[], slot}
  const pile = [],
    boardCards = [],
    tweens = [],
    shake = { until: 0, amp: 0, dur: 260 },
    state = {
      cards: [],
      selected: new Set(),
      board: null,
      revision: -1,
      style: null,
      styleAt: 0,
      raycast: [],
    };

  const tween = (dur, fn, delay = 0) =>
    tweens.push({ t0: performance.now() + delay, dur, fn });

  // Âm thanh tổng hợp, chỉ tạo sau thao tác của người dùng.
  let ac = null;
  function sound(kind) {
    try {
      ac ||= new (window.AudioContext || window.webkitAudioContext)();
      if (ac.state === "suspended") ac.resume();
      const smash = kind === "smash",
        len = smash ? 0.18 : 0.12,
        buf = ac.createBuffer(1, Math.floor(ac.sampleRate * len), ac.sampleRate),
        d = buf.getChannelData(0);
      for (let i = 0; i < d.length; i++)
        d[i] =
          (Math.random() * 2 - 1) *
          Math.pow(1 - i / d.length, smash ? 3 : 2) *
          (smash ? 0.9 : 0.35);
      const src = ac.createBufferSource(),
        f = ac.createBiquadFilter();
      f.type = smash ? "lowpass" : "highpass";
      f.frequency.value = smash ? 700 : 2200;
      src.buffer = buf;
      src.connect(f).connect(ac.destination);
      src.start();
      if (smash) {
        const o = ac.createOscillator(),
          g = ac.createGain();
        o.frequency.setValueAtTime(150, ac.currentTime);
        o.frequency.exponentialRampToValueAtTime(40, ac.currentTime + 0.22);
        g.gain.setValueAtTime(0.9, ac.currentTime);
        g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + 0.25);
        o.connect(g).connect(ac.destination);
        o.start();
        o.stop(ac.currentTime + 0.26);
      }
    } catch {}
  }

  function layoutMine(now) {
    const n = state.cards.length,
      spread = Math.min(0.11 * (n - 1), 0.62) || 0,
      R = 1.0;
    state.raycast = [];
    const keep = new Set(state.cards);
    for (const [c, m] of myCards)
      if (!keep.has(c)) {
        mine.remove(m);
        myCards.delete(c);
      }
    state.cards.forEach((c, i) => {
      let m = myCards.get(c);
      if (!m) {
        m = makeCard(c);
        m.receiveShadow = false;
        m.userData.mine = true;
        mine.add(m);
        myCards.set(c, m);
        m.position.set(0, -0.3, 0.2);
      }
      const th = n > 1 ? -spread + (2 * spread * i) / (n - 1) : 0,
        sel = state.selected.has(c),
        lift = sel ? 0.16 : 0;
      if (sel !== !!m.getObjectByName("glow")) (sel ? addGlow : dropGlow)(m);
      m.userData.target = {
        x: Math.sin(th) * R + Math.sin(th) * lift,
        y: Math.cos(th) * R - R + lift * Math.cos(th),
        z: i * 0.004, // giữ thứ tự xếp chồng: lá được chọn vẫn nằm dưới lá bên phải
        rz: -th,
      };
      state.raycast.push(m);
    });
  }

  const vA = new THREE.Vector3(),
    vB = new THREE.Vector3(),
    vC = new THREE.Vector3();
  function placeRightHand() {
    if (now() < right.until) return;
    const sel = state.cards.filter((c) => state.selected.has(c) && myCards.has(c));
    if (!sel.length) {
      // Nghỉ ở góc dưới bên phải, không che bài.
      right.tPos.set(narrow ? 0.62 : 0.8, 0.14, narrow ? 1.95 : 1.6);
      right.tRot.set(-0.05, -0.25, 0);
      right.tCurl = 0.3;
      right.shoulder.set(0.9, -0.6, 3.4);
      return;
    }
    // Tay phải chạm vào mép dưới của cụm lá được chọn (từ phía người chơi),
    // ngón tay hướng lên theo mặt bài nên không đè lên số và chất.
    mine.updateMatrixWorld(true);
    vA.set(0, 0, 0);
    for (const c of sel) vA.add(vB.copy(myCards.get(c).position));
    vA.multiplyScalar(1 / sel.length);
    const lowest = Math.min(...sel.map((c) => myCards.get(c).position.y));
    vA.y = lowest - CH * 0.5 - 0.3; // chạm mép dưới, lòng bàn tay không che mặt bài
    vA.z += 0.05;
    mine.localToWorld(vA);
    right.tPos.copy(vA);
    right.tRot.set(0.85, clamp(-vA.x * 0.2, -0.3, 0.3), 0);
    right.tCurl = 0.45;
    right.shoulder.set(0.55 + vA.x * 0.45, -0.6, 3.4);
  }
  const now = () => performance.now();

  function buildOpponents(list) {
    // vị trí: trái, trên, phải (xoay quanh bàn, người kế tiếp ngồi bên trái)
    const n = list.length,
      slots =
        n === 1
          ? [[0, -1.3, 0]]
          : n === 2
            ? [
                [-sideX, -0.2, Math.PI / 2],
                [sideX, -0.2, -Math.PI / 2],
              ]
            : n === 3
              ? [
                  [-sideX, -0.1, Math.PI / 2],
                  [0, -1.25, 0],
                  [sideX, -0.1, -Math.PI / 2],
                ]
              : [
                  [-sideX, 0.1, Math.PI / 2],
                  [-0.5, -1.25, 0],
                  [0.5, -1.25, 0],
                  [sideX, 0.1, -Math.PI / 2],
                ];
    for (const o of opp) {
      scene.remove(o.group, o.hand.root, o.hand.arm);
      o.label.el.remove();
    }
    opp.length = 0;
    const sleeves = [0x7a4a2d, 0x4a2d7a, 0x2d7a5a, 0x7a2d4a];
    slots.forEach(([x, z, ry], i) => {
      const group = new THREE.Group(),
        hand = makeHand(sleeves[i % 4], proto),
        label = plate(container);
      group.position.set(x, 0, z);
      group.rotation.y = ry;
      const body = makeBody(sleeves[i % 4], i);
      if (narrow) body.root.position.z += 0.12; // màn dọc hẹp: ngồi sát bàn hơn để không bị cắt mép
      group.add(body.root);
      hand.root.rotation.order = "YXZ";
      // tay cầm bài nối vào vai phải bằng cánh tay hai đoạn có khuỷu
      hand.arm = makeArm(sleeves[i % 4]);
      hand.body = body;
      hand.out = new THREE.Vector3(-Math.cos(ry), 0, Math.sin(ry)).multiplyScalar(0.6); // khuỷu hướng ra ngoài
      scene.add(group, hand.root, hand.arm);
      group.updateMatrixWorld(true);
      body.shoulder(hand.shoulder);
      const base = new THREE.Vector3(0, 0.34, -0.12);
      group.localToWorld(base);
      hand.pos.copy(base);
      hand.tPos.copy(base);
      hand.root.position.copy(base);
      const o = { group, hand, label, body, cards: [], ry, base, slotIndex: i };
      opp.push(o);
    });
  }

  function layoutOpp(o, count) {
    const n = Math.min(count, 12);
    while (o.cards.length > n) o.group.remove(o.cards.pop());
    while (o.cards.length < n) {
      const m = makeCard(null);
      m.scale.setScalar(0.62);
      o.group.add(m);
      o.cards.push(m);
    }
    const spread = Math.min(0.09 * (n - 1), 0.55) || 0;
    o.cards.forEach((m, i) => {
      const th = n > 1 ? -spread + (2 * spread * i) / (n - 1) : 0;
      m.position.set(Math.sin(th) * 0.55, 0.38 + Math.cos(th) * 0.5 - 0.5, 0.0 - i * 0.002);
      m.rotation.set(-0.35, Math.PI, th * -1, "YXZ");
      m.rotation.z = th;
    });
  }

  function slotFor(i, total) {
    const spacing = Math.min(0.18 * boardScale, 1.7 / Math.max(1, total)),
      x = (i - (total - 1) / 2) * spacing;
    return { x, z: BOARD_Z + ((i * 7) % 5) * 0.004, r: (((i * 13) % 7) - 3) * 0.015 };
  }

  const pileY = (i) => 0.006 + i * 0.0006;
  // Bài của các vòng trước tối đi để bài vừa đánh nổi bật.
  function dim(m) {
    if (m.userData.dim) return;
    m.userData.dim = true;
    m.material = m.material.map((x) => {
      const c = x.clone();
      c.color.multiplyScalar(0.62);
      if (c.emissiveIntensity) c.emissiveIntensity *= 0.35;
      return c;
    });
  }
  function drop(m) {
    scene.remove(m);
    if (m.userData.dim) m.material.forEach((x) => x.dispose());
  }
  function shiftToPile() {
    const old = boardCards.splice(0);
    while (pile.length + old.length > 28) {
      drop(pile.length ? pile.shift() : old.shift());
    }
    pile.forEach((m, i) => (m.position.y = pileY(i)));
    old.forEach((m) => {
      const t = pile.length,
        py = pileY(t),
        px = -1.0 + ((t * 0.37) % 0.18),
        pz = BOARD_Z - 0.08 + ((t * 0.53) % 0.18),
        pr = ((t * 1.7) % 0.8) - 0.4, // xếp gọn, lệch nhẹ
        from = m.position.clone(),
        fr = m.rotation.z,
        fx = m.rotation.x,
        fs = m.scale.x;
      dropGlow(m);
      dim(m);
      tween(260, (p) => {
        const e = ease(p);
        m.position.set(
          from.x + (px - from.x) * e,
          from.y + (py - from.y) * e,
          from.z + (pz - from.z) * e,
        );
        m.rotation.x = fx + (-Math.PI / 2 - fx) * e;
        m.rotation.z = fr + (pr - fr) * e;
        m.scale.setScalar(fs + (boardScale * 0.82 - fs) * e);
      });
      pile.push(m);
    });
  }

  // "Đánh": tay nhẹ nhàng trượt cụm bài ra giữa bàn rồi buông.
  // "Đập": tay nhấc cụm bài lên cao, dừng một nhịp rồi giáng mạnh xuống mặt bàn
  // (rung màn hình, sóng chấn động, bài nảy và văng nhẹ, tiếng trầm).
  function throwCards(cards, style, moverHand, from) {
    shiftToPile();
    const total = cards.length,
      smash = style === "smash",
      dur = smash ? 640 : 520,
      list = [],
      mid = Math.floor((total - 1) / 2),
      apexY = 0.78,
      side = new THREE.Vector3(from.x, 0, from.z - BOARD_Z).normalize();
    if (!isFinite(side.x) || (side.x === 0 && side.z === 0)) side.set(0, 0, 1);
    const scatter = cards.map((_, i) => ({
      x: (Math.sin(i * 12.9 + total) * 0.5) * 0.07,
      z: (Math.cos(i * 7.3 + total) * 0.5) * 0.06,
      r: Math.sin(i * 5.1 + 1) * 0.22,
    }));
    cards.forEach((c, i) => {
      const m = makeCard(c);
      m.userData.card = c;
      m.rotation.order = "XYZ";
      m.scale.setScalar(boardScale);
      addGlow(m);
      m.position.copy(from);
      m.rotation.x = -Math.PI / 2 + 0.7;
      m.visible = false;
      scene.add(m);
      boardCards.push(m);
      list.push(m);
    });
    const slots = cards.map((_, i) => slotFor(i, total)),
      s0 = from.clone();
    let landed = false;
    // Vị trí/góc của cả cụm theo thời gian, p ∈ [0,1].
    const pose = (p) => {
      if (!smash) {
        const e = ease(p);
        return { h: e, y: BOARD_Y + (s0.y - BOARD_Y) * (1 - e) + Math.sin(p * Math.PI) * 0.1, tilt: 0.7 * (1 - e), grip: 0.5 };
      }
      if (p < 0.55) {
        const e = ease(p / 0.55);
        return { h: e, y: s0.y + (apexY - s0.y) * e, tilt: 0.7 + 0.35 * e, grip: 0.9 };
      }
      if (p < 0.74) {
        const q = (p - 0.55) / 0.19;
        return { h: 1, y: apexY + Math.sin(q * 18) * 0.006, tilt: 1.05, grip: 1 };
      }
      const q = (p - 0.74) / 0.26;
      return { h: 1, y: BOARD_Y + (apexY - BOARD_Y) * (1 - q * q), tilt: 1.05 * (1 - q * q), grip: 1 };
    };
    tween(dur, (p) => {
      const ps = pose(p);
      list.forEach((m, i) => {
        const to = slots[i];
        m.visible = true;
        m.position.set(
          s0.x + (to.x - s0.x) * ps.h,
          ps.y + (smash ? 0 : i * 0.001),
          s0.z + (to.z - s0.z) * ps.h,
        );
        m.rotation.x = -Math.PI / 2 + ps.tilt;
        m.rotation.z = to.r * ps.h;
      });
      if (moverHand) {
        const c = list[mid].position,
          h = moverHand;
        // Tay đi cùng cụm bài, nằm phía sau (về phía người đánh).
        h.tPos.set(c.x + side.x * 0.2, c.y + (smash ? 0.1 : 0.08), c.z + side.z * 0.2);
        if (h.body) {
          // Đối thủ: nghiêng người và vươn tay tới tầm với rồi thả, bài tự trượt nốt quãng còn lại.
          const o = opp.find((x) => x.hand === h);
          if (o) h.tPos.lerp(o.base, 0.45).y = Math.max(h.tPos.y, 0.2);
          h.lean = smash ? 0.42 : 0.32;
        }
        h.tCurl = ps.grip * (smash ? 1 : 0.55);
        h.tRot.x = smash ? (p < 0.74 ? 0.25 : -0.9) : 0.15;
      }
      if (p >= 1 && !landed) {
        landed = true;
        sound(smash ? "smash" : "slide");
        if (moverHand) {
          // buông tay, mở bàn tay trước khi rút về
          moverHand.tCurl = 0.1;
        }
        if (smash) impact(list, slots, scatter);
      }
    });
    if (moverHand) {
      const h = moverHand;
      h.until = now() + dur + (smash ? 380 : 300);
    }
  }

  function impact(list, slots, scatter) {
    shake.until = now() + 340;
    shake.dur = 340;
    shake.amp = 0.075;
    try {
      navigator.vibrate?.([40, 20, 25]);
    } catch {}
    // sóng chấn động trên mặt nỉ
    ring.visible = true;
    ring.position.set(0, 0.012, BOARD_Z);
    tween(420, (q) => {
      const e = ease(q);
      ring.scale.setScalar(0.4 + e * 5.5);
      ring.material.opacity = 0.7 * (1 - q);
      if (q >= 1) ring.visible = false;
    });
    // bài nảy lên và văng nhẹ
    list.forEach((m, j) => {
      const to = slots[j],
        sc = scatter[j];
      tween(320, (q) => {
        const e = ease(q);
        m.position.x = to.x + sc.x * e;
        m.position.z = to.z + sc.z * e;
        m.position.y = BOARD_Y + Math.sin(q * Math.PI) * 0.09 * (1 - q * 0.5);
        m.rotation.z = to.r + sc.r * e + Math.sin(q * 14) * 0.03 * (1 - q);
      });
    });
    // bài cũ trên bàn nảy theo
    for (const m of pile) {
      const y0 = m.position.y;
      tween(260, (q) => (m.position.y = y0 + Math.sin(q * Math.PI) * 0.035 * (1 - q)));
    }
  }

  function setBoardInstant(cards) {
    for (const m of boardCards.splice(0)) scene.remove(m);
    cards.forEach((c, i) => {
      const m = makeCard(c),
        s = slotFor(i, cards.length);
      m.scale.setScalar(boardScale);
      m.rotation.x = -Math.PI / 2;
      m.rotation.z = s.r;
      m.position.set(s.x, BOARD_Y, s.z);
      addGlow(m);
      scene.add(m);
      boardCards.push(m);
    });
  }

  const key = (a) => (a ? a.join(",") : "");

  function update(s) {
    // s: {meSeat, mover, cards, selected, board, revision, opponents:[{seat,name,count,status,active,off}]}
    state.lastArgs = s;
    state.cards = s.cards;
    state.selected = s.selected;
    const slots = key(s.opponents.map((o) => o.seat));
    if (state.slots !== slots) {
      state.slots = slots;
      buildOpponents(s.opponents);
    }
    state.meSeat = s.meSeat;
    state.activeSeat = s.opponents.find((o) => o.active)?.seat ?? (s.myTurn ? s.meSeat : null);
    s.opponents.forEach((o, i) => {
      const slot = opp[i];
      slot.seat = o.seat;
      layoutOpp(slot, o.count);
      drawPlate(slot.label, o);
      slot.body.set(o.active, o.off);
    });
    layoutMine();
    if (s.revision < state.revision) {
      // ván mới
      for (const m of [...boardCards, ...pile]) drop(m);
      boardCards.length = 0;
      pile.length = 0;
      state.board = null;
    }
    const nb = key(s.board);
    if (state.board === null) setBoardInstant(s.board);
    else if (nb !== state.board) {
      if (!s.board.length) shiftToPile();
      else if (s.mover !== undefined && s.mover !== null) {
        const isMe = s.mover === s.meSeat,
          idx = s.opponents.findIndex((o) => o.seat === s.mover),
          o = idx >= 0 ? opp[idx] : null,
          lp = s.lastPlay,
          style =
            lp && lp.revision === s.revision && lp.seat === s.mover
              ? lp.style
              : isMe
                ? now() - state.styleAt < 6000
                  ? state.style || "normal"
                  : "normal"
                : s.board.length >= 4
                  ? "smash"
                  : "normal",
          from = isMe
            ? right.pos.clone().add(new THREE.Vector3(0, 0, -0.05))
            : o
              ? o.hand.pos.clone()
              : new THREE.Vector3(0, 0.4, -1.2);
        if (isMe) state.style = null;
        throwCards(s.board, style, isMe ? right : o?.hand, from);
      } else setBoardInstant(s.board);
    }
    state.board = nb;
    state.revision = s.revision;
  }

  // Chọn bài bằng chạm hoặc vuốt qua nhiều lá.
  const ray = new THREE.Raycaster(),
    ndc = new THREE.Vector2();
  let dragging = false,
    visited = new Set();
  function hit(e) {
    const r = canvas.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const h = ray.intersectObjects(state.raycast, false)[0];
    return h?.object.userData.card ?? null;
  }
  function hitBoard(e) {
    const r = canvas.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const h = ray.intersectObjects(state.raycast, false)[0],
      b = ray.intersectObjects(boardCards, false)[0];
    return b && (!h || b.distance < h.distance);
  }
  canvas.addEventListener("pointerdown", (e) => {
    if (hitBoard(e)) return onInspect?.();
    dragging = true;
    visited = new Set();
    canvas.setPointerCapture?.(e.pointerId);
    const c = hit(e);
    if (c !== null) {
      visited.add(c);
      onToggle?.(c);
    }
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const c = hit(e);
    if (c !== null && !visited.has(c)) {
      visited.add(c);
      onToggle?.(c);
    }
  });
  const up = () => (dragging = false);
  canvas.addEventListener("pointerup", up);
  canvas.addEventListener("pointercancel", up);

  function resize() {
    const w = Math.max(1, container.clientWidth),
      h = Math.max(1, container.clientHeight);
    renderer.setSize(w, h, false);
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    camera.aspect = w / h;
    camera.fov = camera.aspect < 0.9 ? 72 : camera.aspect < 1.4 ? 62 : 52;
    narrow = camera.aspect < 0.9;
    boardScale = narrow ? 1.7 : 1.35;
    for (const m of boardCards) m.scale.setScalar(boardScale);
    for (const m of pile) m.scale.setScalar(boardScale * 0.82);
    // Màn dọc: camera cao hơn, nhìn xuống nhiều hơn để bàn lấp đầy khung, không còn khoảng trống tối phía trên.
    camHome.set(0, narrow ? 2.3 : 1.9, narrow ? 2.65 : 2.25);
    // Màn ngang: nhìn xa hơn một chút để đầu người ngồi đối diện không bị biển tên che.
    camLook.set(0, 0.02, narrow ? 0.02 : camera.aspect < 1.4 ? -0.1 : -0.3);
    sideX = narrow ? 1.12 : camera.aspect < 1.4 ? 1.45 : 1.65;
    if (state.slots) {
      state.slots = null;
      if (state.lastArgs) update(state.lastArgs);
    }
    camera.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(resize);
  ro.observe(container);
  resize();

  let raf = 0,
    last = performance.now(),
    running = false;
  const v1 = new THREE.Vector3(),
    v2 = new THREE.Vector3(),
    v3 = new THREE.Vector3(),
    yAxis = new THREE.Vector3(0, 1, 0);
  function stepHand(h, dt) {
    const k = 1 - Math.exp(-dt * 12);
    h.pos.lerp(h.tPos, k);
    h.rot.x += (h.tRot.x - h.rot.x) * k;
    h.rot.y += (h.tRot.y - h.rot.y) * k;
    h.rot.z += (h.tRot.z - h.rot.z) * k;
    h.set(h.curl + (h.tCurl - h.curl) * k);
    h.root.position.copy(h.pos);
    h.root.rotation.set(h.rot.x, h.rot.y, h.rot.z, "YXZ");
    h.root.updateMatrixWorld();
    v2.set(0, 0, 0.08);
    h.root.localToWorld(v2);
    if (h.arm.userData.solve) {
      v3.copy(v2);
      h.arm.userData.solve(h.shoulder, v2, h.out);
      if (v3.distanceToSquared(v2) > 1e-8) {
        // ngoài tầm với: kéo cả bàn tay về theo cổ tay để tay không bị rời
        h.root.position.add(v3.subVectors(v2, v3));
        h.root.updateMatrixWorld();
      }
      return;
    }
    v3.copy(h.shoulder).sub(v2);
    const len = v3.length() || 1;
    h.arm.position.copy(v2).addScaledVector(v3, 0.5);
    h.arm.scale.set(1, len, 1);
    h.arm.quaternion.setFromUnitVectors(yAxis, v3.multiplyScalar(1 / len));
  }
  // Tự giảm độ phân giải (rồi tắt bóng đổ) khi máy yếu, để thao tác vẫn mượt.
  let acc = 0,
    frames = 0;
  function adapt(dtMs) {
    if (dtMs > 250) return; // bỏ qua khung bị treo do chuyển tab
    acc += dtMs;
    if (++frames < 45) return;
    const avg = acc / frames;
    acc = frames = 0;
    if (avg > 26) {
      if (ratio > 0.8) {
        ratio = Math.max(0.75, ratio - 0.35);
        renderer.setPixelRatio(ratio);
        resize();
      } else if (renderer.shadowMap.enabled) {
        renderer.shadowMap.enabled = false;
        felt.material.needsUpdate = true;
        for (const m of [...myCards.values(), ...boardCards, ...pile]) m.material.forEach?.((x) => (x.needsUpdate = true));
      }
    }
  }
  // Bộ đếm FPS (cửa sổ 1 giây) cho nút "FPS" trên giao diện.
  let statsFn = null,
    sFrames = 0,
    sStart = 0,
    sWorst = 0;
  function stats(t, dtMs) {
    if (!statsFn || dtMs > 250) return;
    sStart ||= t;
    sFrames++;
    sWorst = Math.max(sWorst, dtMs);
    if (t - sStart >= 1000) {
      statsFn({
        fps: Math.round((sFrames * 1000) / (t - sStart)),
        worst: Math.round(sWorst),
        ratio: Math.round(ratio * 100) / 100,
        shadows: renderer.shadowMap.enabled,
        calls: renderer.info.render.calls,
        tris: renderer.info.render.triangles,
      });
      sFrames = sWorst = 0;
      sStart = t;
    }
  }
  function frame(t) {
    raf = requestAnimationFrame(frame);
    stats(t, t - last);
    const dt = Math.min(0.05, (t - last) / 1000);
    adapt((t - last));
    last = t;
    for (let i = tweens.length - 1; i >= 0; i--) {
      const w = tweens[i],
        p = (t - w.t0) / w.dur;
      if (p < 0) continue;
      w.fn(clamp(p, 0, 1));
      if (p >= 1) tweens.splice(i, 1);
    }
    // bài trên tay trái
    mine.position.set(0, narrow ? 0.52 : 0.62, narrow ? 1.8 : 1.5);
    mine.rotation.x = narrow ? -0.7 : -0.6;
    mine.scale.setScalar(narrow ? 0.66 : 0.5);
    const kk = 1 - Math.exp(-dt * 14);
    for (const m of myCards.values()) {
      const g = m.userData.target;
      if (!g) continue;
      m.position.x += (g.x - m.position.x) * kk;
      m.position.y += (g.y - m.position.y) * kk;
      m.position.z += (g.z - m.position.z) * kk;
      m.rotation.z += (g.rz - m.rotation.z) * kk;
    }
    // tay trái giữ gốc quạt bài
    left.tPos.set(-0.1, 0.3, narrow ? 1.8 : 1.55);
    left.tRot.set(-0.9, -0.1, 0);
    left.tCurl = 0.8;
    placeRightHand();
    stepHand(left, dt);
    stepHand(right, dt);
    const lookAt = lookTarget();
    for (const o of opp) {
      const busy = now() <= o.hand.until;
      if (!busy) {
        o.hand.tPos.copy(o.base);
        o.hand.tRot.set(-0.5, o.ry + Math.PI, 0);
        o.hand.tCurl = 0.7;
      } else o.hand.tRot.y = o.ry + Math.PI;
      o.body.tLean = busy ? o.hand.lean || 0.3 : 0;
      o.body.step(dt, t, o.seat === state.activeSeat ? boardLook : lookAt);
      o.body.shoulder(o.hand.shoulder);
      stepHand(o.hand, dt);
    }
    camera.position.copy(camHome);
    if (t < shake.until) {
      const a = shake.amp * ((shake.until - t) / (shake.dur || 260));
      camera.position.add(v1.set((Math.random() - 0.5) * a, (Math.random() - 0.5) * a, 0));
    }
    camera.lookAt(camLook);
    placePlates();
    renderer.render(scene, camera);
  }
  // Biển tên đối thủ là DOM (chữ sắc nét), bám theo vị trí ghế trên màn hình.
  const vP = new THREE.Vector3();
  function placePlates() {
    if (!opp.length) return;
    // Đọc kích thước trước, ghi transform sau để không ép trình duyệt tính lại bố cục nhiều lần.
    const w = container.clientWidth,
      h = container.clientHeight,
      hud = container.querySelector("#center"),
      top = hud ? hud.offsetTop + hud.offsetHeight + 4 : 0,
      sizes = opp.map((o) => [o.label.el.offsetWidth, o.label.el.offsetHeight]),
      px = (v) => [(v.x * 0.5 + 0.5) * w, (-v.y * 0.5 + 0.5) * h],
      boxes = [];
    camera.updateMatrixWorld();
    opp.forEach((o, i) => {
      const [pw, ph] = sizes[i],
        [hx, hy] = px(o.body.head.getWorldPosition(vP).project(camera)),
        [, ay] = px(o.body.head.localToWorld(vP.set(0, 0.22, 0)).project(camera));
      let x, y;
      if (ay - ph >= top) {
        // đủ chỗ: biển tên nằm ngay trên đầu
        x = hx - pw / 2;
        y = ay - ph;
      } else {
        // sát mép trên (dòng trạng thái): đặt cạnh đầu, phía hướng vào giữa màn hình
        const r = Math.max(10, hy - ay);
        x = hx > w / 2 + 10 ? hx - r - 6 - pw : hx + r + 6;
        y = Math.max(top, hy - ph / 2);
      }
      boxes[i] = { x: clamp(x, 6, w - pw - 6), y: clamp(y, top, h - ph - 8), w: pw, h: ph };
    });
    // Tránh các biển tên đè lên nhau: đẩy biển nằm thấp hơn xuống dưới.
    const order = boxes.map((_, i) => i).sort((a, b) => boxes[a].y - boxes[b].y);
    for (let k = 1; k < order.length; k++)
      for (let j = 0; j < k; j++) {
        const a = boxes[order[j]],
          b = boxes[order[k]];
        if (a.x < b.x + b.w + 4 && b.x < a.x + a.w + 4 && a.y < b.y + b.h + 4 && b.y < a.y + a.h + 4)
          b.y = a.y + a.h + 4;
      }
    opp.forEach((o, i) => {
      o.label.el.style.transform = `translate(${Math.round(boxes[i].x)}px, ${Math.round(boxes[i].y)}px)`;
    });
  }
  // Mọi người nhìn về người đang đến lượt (hoặc về phía mình); người đang đánh nhìn xuống bàn.
  const boardLook = new THREE.Vector3(0, 0, BOARD_Z),
    lookV = new THREE.Vector3();
  function lookTarget() {
    const a = opp.find((o) => o.seat === state.activeSeat);
    if (a) return a.body.head.getWorldPosition(lookV);
    return state.activeSeat === state.meSeat ? lookV.copy(camera.position).setY(0.7) : boardLook;
  }
  function start() {
    if (running) return;
    running = true;
    last = performance.now();
    raf = requestAnimationFrame(frame);
  }
  function stop() {
    running = false;
    cancelAnimationFrame(raf);
  }
  start();
  return {
    update,
    start,
    stop,
    resize,
    setStyle(style) {
      state.style = style;
      state.styleAt = now();
    },
    // dùng cho kiểm thử
    onStats(fn) {
      statsFn = fn;
      sFrames = sWorst = sStart = 0;
    },
    quality: () => ({ ratio, shadows: renderer.shadowMap.enabled }),
    debug: () => ({ boardCards: boardCards.length, pile: pile.length, cards: myCards.size, opp: opp.length }),
    dispose() {
      stop();
      ro.disconnect();
      for (const o of opp) o.label.el.remove();
      canvas.remove();
      renderer.dispose();
    },
  };
}
