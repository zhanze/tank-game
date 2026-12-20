// =============================================================
// 钢铁荒原 · 3D 坦克突击
// 模块划分：配置 / 工具 / 地形 / 障碍物 / 坦克 / 炮弹 / 粒子 /
//          敌人 AI / 输入 / 音频 / 界面 / 主循环 / 测试钩子
// =============================================================
import * as THREE from 'three';

// ---------------- 配置 ----------------
const CFG = {
  mapHalf: 92,              // 可活动范围（半边长）
  enemyCount: 5,
  tankRadius: 2.3,
  gravity: 24,
  player: { maxFwd: 13, maxRev: 6, accel: 16, turn: 1.7, turretTurn: 3.6, hp: 100, shellSpeed: 76, cooldown: 0.55, mag: 6, reload: 2.6, damage: 36 },
  enemy:  { maxFwd: 9,  maxRev: 5, accel: 12, turn: 1.3, turretTurn: 1.6, hp: 100, shellSpeed: 66, damage: 16, sight: 72 },
  splashRadius: 5,
};

// ---------------- 工具 ----------------
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const seeded = mulberry32(20261220);
const rand = Math.random;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const wrapAngle = (a) => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };
const approachAngle = (cur, target, maxStep) => { const d = wrapAngle(target - cur); return cur + clamp(d, -maxStep, maxStep); };
const fmtTime = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const $ = (id) => document.getElementById(id);
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3();
const _q1 = new THREE.Quaternion(), _m1 = new THREE.Matrix4();

// ---------------- 渲染器与场景 ----------------
const isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
if (isTouch) document.body.classList.add('touch');

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, isTouch ? 1.5 : 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
$('app').appendChild(renderer.domElement);

const scene = new THREE.Scene();
const SKY = new THREE.Color('#e3c79a');
scene.background = SKY;
scene.fog = new THREE.Fog(SKY, 70, 210);

const camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.5, 600);

// 天空渐变穹顶
{
  const geo = new THREE.SphereGeometry(400, 24, 12);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { top: { value: new THREE.Color('#8fa9b8') }, bottom: { value: SKY } },
    vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
    fragmentShader: 'uniform vec3 top; uniform vec3 bottom; varying vec3 vP; void main(){ float h = clamp(normalize(vP).y*2.2, 0.0, 1.0); gl_FragColor = vec4(mix(bottom, top, h), 1.0); }',
  });
  const sky = new THREE.Mesh(geo, mat);
  sky.renderOrder = -1;
  scene.add(sky);
  scene.userData.sky = sky;
}

const hemi = new THREE.HemisphereLight('#f6e3c0', '#6b5a40', 1.15);
scene.add(hemi);
const sun = new THREE.DirectionalLight('#fff1d6', 2.4);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -60; sun.shadow.camera.right = 60;
sun.shadow.camera.top = 60; sun.shadow.camera.bottom = -60;
sun.shadow.camera.near = 10; sun.shadow.camera.far = 220;
sun.shadow.bias = -0.0006;
sun.shadow.normalBias = 0.4;
scene.add(sun); scene.add(sun.target);
const SUN_OFFSET = new THREE.Vector3(-55, 90, -35);

// 爆炸闪光（复用一盏点光源）
const flashLight = new THREE.PointLight('#ffb35c', 0, 40, 2);
scene.add(flashLight);

// ---------------- 地形 ----------------
function heightAt(x, z) {
  let h = 2.4 * Math.sin(x * 0.042 + 0.5) * Math.cos(z * 0.048)
        + 1.3 * Math.sin(x * 0.1 + 1.3) * Math.sin(z * 0.085 + 0.7)
        + 0.45 * Math.sin(x * 0.23 + z * 0.19);
  const e = Math.max(Math.abs(x), Math.abs(z)) - 88;
  if (e > 0) { const k = Math.min(e, 16); h += k * k * 0.11 + Math.sin(x * 0.3) * Math.cos(z * 0.27) * k * 0.15; }
  return h;
}
function normalAt(x, z, out) {
  const e = 0.8;
  return out.set(heightAt(x - e, z) - heightAt(x + e, z), 2 * e, heightAt(x, z - e) - heightAt(x, z + e)).normalize();
}

const terrain = (() => {
  const size = 280, seg = 140;
  let geo = new THREE.PlaneGeometry(size, size, seg, seg);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) pos.setY(i, heightAt(pos.getX(i), pos.getZ(i)));
  geo = geo.toNonIndexed();
  geo.computeVertexNormals();
  const p = geo.attributes.position;
  const colors = new Float32Array(p.count * 3);
  const sand = new THREE.Color('#cfa96c'), dune = new THREE.Color('#b88e57'), scrub = new THREE.Color('#8f8a55'), rockC = new THREE.Color('#8d7457');
  const c = new THREE.Color();
  for (let i = 0; i < p.count; i += 3) {
    const cx = (p.getX(i) + p.getX(i + 1) + p.getX(i + 2)) / 3;
    const cz = (p.getZ(i) + p.getZ(i + 1) + p.getZ(i + 2)) / 3;
    const cy = (p.getY(i) + p.getY(i + 1) + p.getY(i + 2)) / 3;
    const n = Math.sin(cx * 0.13 + cz * 0.07) * Math.cos(cz * 0.11 - cx * 0.05);
    c.copy(sand).lerp(dune, clamp(0.5 - cy * 0.15 + n * 0.2, 0, 1));
    if (n > 0.45) c.lerp(scrub, (n - 0.45) * 1.6);
    if (cy > 6) c.lerp(rockC, clamp((cy - 6) / 10, 0, 1));
    const j = 0.94 + seeded() * 0.1;
    for (let k = 0; k < 3; k++) { colors[(i + k) * 3] = c.r * j; colors[(i + k) * 3 + 1] = c.g * j; colors[(i + k) * 3 + 2] = c.b * j; }
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.95 }));
  mesh.receiveShadow = true;
  scene.add(mesh);
  return mesh;
})();

// ---------------- 障碍物 ----------------
// 圆形障碍：{kind:'circle', x,z,r, top}；方形障碍：{kind:'box', x,z,hw,hd, top}
const obstacles = [];
const PLAYER_SPAWN = { x: 0, z: -72, heading: 0 };
const ENEMY_SPAWNS = [
  { x: -55, z: 52 }, { x: 0, z: 74 }, { x: 56, z: 48 }, { x: -38, z: 12 }, { x: 40, z: 8 },
];
const spawnPts = [PLAYER_SPAWN, ...ENEMY_SPAWNS];

function spotFree(x, z, r, gap) {
  for (const s of spawnPts) if (Math.hypot(x - s.x, z - s.z) < r + 9) return false;
  for (const o of obstacles) {
    const orr = o.kind === 'circle' ? o.r : Math.hypot(o.hw, o.hd);
    if (Math.hypot(x - o.x, z - o.z) < r + orr + gap) return false;
  }
  return true;
}

const matRock = new THREE.MeshStandardMaterial({ color: '#8a7a66', flatShading: true, roughness: 0.9 });
const matRock2 = new THREE.MeshStandardMaterial({ color: '#a08a6c', flatShading: true, roughness: 0.9 });
const matTrunk = new THREE.MeshStandardMaterial({ color: '#5d4630', flatShading: true });
const matLeaf = new THREE.MeshStandardMaterial({ color: '#6f7a3c', flatShading: true });
const matWall = new THREE.MeshStandardMaterial({ color: '#c4ad86', flatShading: true, roughness: 0.95 });
const matWallDark = new THREE.MeshStandardMaterial({ color: '#8c7655', flatShading: true });

function shadowed(m) { m.castShadow = true; m.receiveShadow = true; return m; }

function addRock(x, z, r) {
  const geo = new THREE.DodecahedronGeometry(r, 0);
  const pa = geo.attributes.position;
  for (let i = 0; i < pa.count; i++) {
    pa.setXYZ(i, pa.getX(i) * (0.85 + seeded() * 0.3), pa.getY(i) * (0.6 + seeded() * 0.25), pa.getZ(i) * (0.85 + seeded() * 0.3));
  }
  geo.computeVertexNormals();
  const m = shadowed(new THREE.Mesh(geo, seeded() > 0.5 ? matRock : matRock2));
  const y = heightAt(x, z);
  m.position.set(x, y + r * 0.25, z);
  m.rotation.set(seeded() * 0.4, seeded() * Math.PI * 2, seeded() * 0.4);
  scene.add(m);
  obstacles.push({ kind: 'circle', x, z, r: r * 0.95, top: y + r * 0.9, mesh: m });
}
const treeTrunkGeo = new THREE.CylinderGeometry(0.22, 0.32, 2.4, 6);
const treeLeafGeo = new THREE.ConeGeometry(1.6, 3.6, 7);
function addTree(x, z) {
  const y = heightAt(x, z);
  const g = new THREE.Group();
  const trunk = shadowed(new THREE.Mesh(treeTrunkGeo, matTrunk)); trunk.position.y = 1.2;
  const leaf = shadowed(new THREE.Mesh(treeLeafGeo, matLeaf)); leaf.position.y = 3.6;
  const leaf2 = shadowed(new THREE.Mesh(treeLeafGeo, matLeaf)); leaf2.position.y = 4.9; leaf2.scale.setScalar(0.7);
  g.add(trunk, leaf, leaf2);
  const s = 0.8 + seeded() * 0.5; g.scale.setScalar(s);
  g.position.set(x, y, z); g.rotation.y = seeded() * 6.28;
  scene.add(g);
  obstacles.push({ kind: 'circle', x, z, r: 0.8 * s, top: y + 6 * s, mesh: g, tree: true });
}
function addRuin(x, z, w, d, h) {
  const y = Math.min(heightAt(x - w / 2, z - d / 2), heightAt(x + w / 2, z + d / 2), heightAt(x - w / 2, z + d / 2), heightAt(x + w / 2, z - d / 2));
  const g = new THREE.Group();
  const body = shadowed(new THREE.Mesh(new THREE.BoxGeometry(w, h + 2, d), matWall)); body.position.y = (h + 2) / 2 - 2;
  const slab = shadowed(new THREE.Mesh(new THREE.BoxGeometry(w + 0.4, 0.4, d + 0.4), matWallDark)); slab.position.y = h;
  g.add(body, slab);
  // 残破的上层墙体
  const part = shadowed(new THREE.Mesh(new THREE.BoxGeometry(w * 0.45, h * 0.45, d * 0.9), matWall));
  part.position.set(-w * 0.2, h + h * 0.22, 0); g.add(part);
  // 窗洞（深色贴片）
  for (let i = -1; i <= 1; i += 2) {
    const win = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 1.2), matWallDark);
    win.position.set(i * w * 0.25, h * 0.55, d / 2 + 0.01); g.add(win);
    const win2 = win.clone(); win2.position.z = -d / 2 - 0.01; win2.rotation.y = Math.PI; g.add(win2);
  }
  g.position.set(x, y, z);
  scene.add(g);
  obstacles.push({ kind: 'box', x, z, hw: w / 2, hd: d / 2, top: y + h * 1.4, mesh: g });
}

(function generateObstacles() {
  let tries = 0, ruins = 0;
  while (ruins < 11 && tries++ < 400) {
    const x = (seeded() * 2 - 1) * 74, z = (seeded() * 2 - 1) * 74;
    const w = 5 + seeded() * 5, d = 5 + seeded() * 4, h = 3.5 + seeded() * 3;
    if (spotFree(x, z, Math.hypot(w, d) / 2, 7)) { addRuin(x, z, w, d, h); ruins++; }
  }
  let rocks = 0; tries = 0;
  while (rocks < 46 && tries++ < 1200) {
    const x = (seeded() * 2 - 1) * 84, z = (seeded() * 2 - 1) * 84, r = 1.3 + seeded() * 2.6;
    if (spotFree(x, z, r, 5)) { addRock(x, z, r); rocks++; }
  }
  let trees = 0; tries = 0;
  while (trees < 36 && tries++ < 1200) {
    const x = (seeded() * 2 - 1) * 86, z = (seeded() * 2 - 1) * 86;
    if (spotFree(x, z, 1, 4)) { addTree(x, z); trees++; }
  }
  // 边界外装饰岩石（不参与碰撞）
  for (let i = 0; i < 40; i++) {
    const a = seeded() * Math.PI * 2, rr = 97 + seeded() * 12;
    const x = Math.cos(a) * rr, z = Math.sin(a) * rr, r = 3 + seeded() * 5;
    const m = new THREE.Mesh(new THREE.DodecahedronGeometry(r, 0), matRock);
    m.position.set(x, Math.min(heightAt(x, z), heightAt(x + r, z), heightAt(x - r, z), heightAt(x, z + r), heightAt(x, z - r)) - r * 0.25, z); m.rotation.set(seeded(), seeded() * 6, seeded());
    m.receiveShadow = true;
    scene.add(m);
  }
})();

// 点是否在障碍物内（用于炮弹与视线检测）
function obstacleAt(x, y, z, pad = 0) {
  for (const o of obstacles) {
    if (y > o.top) continue;
    if (o.kind === 'circle') {
      const dx = x - o.x, dz = z - o.z, r = o.r + pad;
      if (dx * dx + dz * dz < r * r) return o;
    } else if (Math.abs(x - o.x) < o.hw + pad && Math.abs(z - o.z) < o.hd + pad) return o;
  }
  return null;
}

// 圆与障碍物碰撞，返回是否发生碰撞（会就地修正 pos）
function resolveObstacles(pos, r) {
  let hit = false;
  for (const o of obstacles) {
    if (o.kind === 'circle') {
      const dx = pos.x - o.x, dz = pos.z - o.z, min = r + o.r;
      const d2 = dx * dx + dz * dz;
      if (d2 < min * min) {
        const d = Math.sqrt(d2) || 0.001;
        pos.x = o.x + (dx / d) * min; pos.z = o.z + (dz / d) * min; hit = true;
      }
    } else {
      const cx = clamp(pos.x, o.x - o.hw, o.x + o.hw), cz = clamp(pos.z, o.z - o.hd, o.z + o.hd);
      const dx = pos.x - cx, dz = pos.z - cz, d2 = dx * dx + dz * dz;
      if (d2 < r * r) {
        if (d2 > 1e-6) {
          const d = Math.sqrt(d2); pos.x = cx + (dx / d) * r; pos.z = cz + (dz / d) * r;
        } else {
          // 中心落在方块内部：沿最近的边推出
          const px = o.hw - Math.abs(pos.x - o.x), pz = o.hd - Math.abs(pos.z - o.z);
          if (px < pz) pos.x = o.x + Math.sign(pos.x - o.x || 1) * (o.hw + r);
          else pos.z = o.z + Math.sign(pos.z - o.z || 1) * (o.hd + r);
        }
        hit = true;
      }
    }
  }
  const lim = CFG.mapHalf;
  if (Math.abs(pos.x) > lim || Math.abs(pos.z) > lim) { pos.x = clamp(pos.x, -lim, lim); pos.z = clamp(pos.z, -lim, lim); hit = true; }
  return hit;
}

// 视线检测：两点之间是否被地形或障碍物遮挡
function lineOfSight(a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
  const len = Math.hypot(dx, dz);
  const steps = Math.ceil(len / 1.5);
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const x = a.x + dx * t, y = a.y + dy * t, z = a.z + dz * t;
    if (y < heightAt(x, z) + 0.2) return false;
    if (obstacleAt(x, y, z)) return false;
  }
  return true;
}

// ---------------- 坦克 ----------------
const geoCache = {
  hull: new THREE.BoxGeometry(3.0, 0.9, 4.8),
  glacis: new THREE.BoxGeometry(2.9, 0.5, 1.3),
  track: new THREE.BoxGeometry(0.85, 1.0, 5.3),
  fender: new THREE.BoxGeometry(1.0, 0.12, 5.5),
  wheel: new THREE.CylinderGeometry(0.42, 0.42, 0.92, 10),
  turret: new THREE.CylinderGeometry(1.2, 1.45, 0.8, 8),
  turretBox: new THREE.BoxGeometry(1.7, 0.55, 1.4),
  hatch: new THREE.CylinderGeometry(0.38, 0.38, 0.16, 8),
  barrel: new THREE.CylinderGeometry(0.15, 0.2, 3.6, 10),
  muzzle: new THREE.CylinderGeometry(0.25, 0.25, 0.5, 10),
  antenna: new THREE.CylinderGeometry(0.03, 0.03, 2.2, 4),
  stripe: new THREE.BoxGeometry(3.05, 0.2, 0.5),
};

class Tank {
  constructor(isPlayer) {
    this.isPlayer = isPlayer;
    const C = isPlayer ? { hull: '#6b7440', accent: '#f0a032', dark: '#2e2c22' } : { hull: '#545454', accent: '#c8402f', dark: '#262422' };
    this.mats = {
      hull: new THREE.MeshStandardMaterial({ color: C.hull, roughness: 0.75, metalness: 0.15, flatShading: true }),
      dark: new THREE.MeshStandardMaterial({ color: C.dark, roughness: 0.9, flatShading: true }),
      accent: new THREE.MeshStandardMaterial({ color: C.accent, roughness: 0.6, flatShading: true }),
    };
    this.baseColors = Object.fromEntries(Object.entries(this.mats).map(([k, m]) => [k, m.color.clone()]));
    const M = this.mats;
    const root = new THREE.Group();
    const add = (parent, geo, mat, x, y, z) => { const m = shadowed(new THREE.Mesh(geo, mat)); m.position.set(x, y, z); parent.add(m); return m; };

    add(root, geoCache.hull, M.hull, 0, 0.95, 0);
    const gl = add(root, geoCache.glacis, M.hull, 0, 1.05, 2.45); gl.rotation.x = 0.55;
    add(root, geoCache.track, M.dark, 1.75, 0.6, 0);
    add(root, geoCache.track, M.dark, -1.75, 0.6, 0);
    add(root, geoCache.fender, M.hull, 1.75, 1.15, 0);
    add(root, geoCache.fender, M.hull, -1.75, 1.15, 0);
    for (let s = -1; s <= 1; s += 2) for (let i = 0; i < 5; i++) {
      const w = add(root, geoCache.wheel, M.dark, s * 1.78, 0.45, -1.9 + i * 0.95); w.rotation.z = Math.PI / 2; w.castShadow = false;
    }
    add(root, geoCache.stripe, M.accent, 0, 1.42, -2.0);

    const turret = new THREE.Group(); turret.position.set(0, 1.4, -0.15); root.add(turret);
    add(turret, geoCache.turret, M.hull, 0, 0.4, 0);
    add(turret, geoCache.turretBox, M.hull, 0, 0.55, -0.9);
    add(turret, geoCache.hatch, M.dark, 0.45, 0.88, -0.2);
    const ant = add(turret, geoCache.antenna, M.dark, -0.7, 1.8, -1.2); ant.castShadow = false;
    const pivot = new THREE.Group(); pivot.position.set(0, 0.45, 0.9); turret.add(pivot);
    const barrel = add(pivot, geoCache.barrel, M.hull, 0, 0, 1.8); barrel.rotation.x = Math.PI / 2;
    const mz = add(pivot, geoCache.muzzle, M.dark, 0, 0, 3.55); mz.rotation.x = Math.PI / 2;
    const tip = new THREE.Object3D(); tip.position.set(0, 0, 3.9); pivot.add(tip);

    this.group = root; this.turret = turret; this.pivot = pivot; this.tip = tip; this.antenna = ant;
    scene.add(root);

    this.pos = new THREE.Vector3();
    this.up = new THREE.Vector3(0, 1, 0);
    this.reset(0, 0, 0);
  }

  reset(x, z, heading) {
    this.pos.set(x, heightAt(x, z), z);
    this.heading = heading;
    this.speed = 0;
    this.turretYaw = 0;       // 炮塔相对车身的偏航
    this.pitch = 0.05;
    this.recoil = 0;
    this.hp = this.isPlayer ? CFG.player.hp : CFG.enemy.hp;
    this.alive = true;
    this.cooldown = 1.0 + (this.isPlayer ? 0 : rand() * 1.5);
    this.wreckSmoke = 0;
    this.hitFlash = 0;
    this.dustTimer = 0;
    for (const k in this.mats) { this.mats[k].color.copy(this.baseColors[k]); this.mats[k].emissive.setRGB(0, 0, 0); }
    this.turret.position.set(0, 1.4, -0.15); this.turret.rotation.set(0, 0, 0);
    this.group.visible = true;
    normalAt(x, z, this.up);
    this.syncVisual(1);
  }

  get turretWorldYaw() { return this.heading + this.turretYaw; }

  // 驾驶：throttle -1..1，steer -1..1（正值左转）
  drive(throttle, steer, dt, P) {
    const target = throttle >= 0 ? throttle * P.maxFwd : throttle * P.maxRev;
    const rate = Math.sign(target - this.speed) === Math.sign(this.speed) || this.speed === 0 ? P.accel : P.accel * 1.6;
    if (this.speed < target) this.speed = Math.min(target, this.speed + rate * dt);
    else this.speed = Math.max(target, this.speed - rate * dt);
    const turnScale = 0.55 + 0.45 * (1 - Math.abs(this.speed) / P.maxFwd);
    this.heading = wrapAngle(this.heading + steer * P.turn * turnScale * dt);
    // 坡度影响速度
    const fx = Math.sin(this.heading), fz = Math.cos(this.heading);
    const slope = (heightAt(this.pos.x + fx * 2, this.pos.z + fz * 2) - heightAt(this.pos.x - fx * 2, this.pos.z - fz * 2)) / 4;
    const slopeFactor = clamp(1 - slope * Math.sign(this.speed) * 0.9, 0.5, 1.15);
    this.pos.x += fx * this.speed * slopeFactor * dt;
    this.pos.z += fz * this.speed * slopeFactor * dt;
    const hit = resolveObstacles(this.pos, CFG.tankRadius);
    if (hit) this.speed *= 0.85;
    this.pos.y = heightAt(this.pos.x, this.pos.z);
    return hit;
  }

  aimTurret(worldYaw, dt, rate) {
    const local = wrapAngle(worldYaw - this.heading);
    this.turretYaw = approachAngle(this.turretYaw, local, rate * dt);
    return Math.abs(wrapAngle(local - this.turretYaw));
  }

  syncVisual(blend = 0.15) {
    normalAt(this.pos.x, this.pos.z, _v1);
    this.up.lerp(_v1, blend).normalize();
    const f = _v2.set(Math.sin(this.heading), 0, Math.cos(this.heading));
    f.addScaledVector(this.up, -f.dot(this.up)).normalize();
    const xAxis = _v3.crossVectors(this.up, f).normalize();
    _m1.makeBasis(xAxis, this.up, f);
    this.group.quaternion.setFromRotationMatrix(_m1);
    this.group.position.copy(this.pos);
    if (this.alive) this.turret.rotation.y = this.turretYaw;
    this.pivot.rotation.x = -this.pitch;
    this.pivot.position.z = 0.9 - this.recoil * 0.5;
    this.antenna.rotation.x = clamp(-this.speed * 0.02, -0.25, 0.25);
  }

  muzzleWorld(out) { this.group.updateMatrixWorld(true); return this.tip.getWorldPosition(out); }
}

// ---------------- 弹道 ----------------
// 已知水平距离 d、高度差 dy、初速 v 与重力 g，求低抛射角
function solvePitch(d, dy, v, g) {
  if (d < 0.5) return 0;
  const v2 = v * v;
  const disc = v2 * v2 - g * (g * d * d + 2 * dy * v2);
  if (disc < 0) return Math.PI / 4;
  return Math.atan((v2 - Math.sqrt(disc)) / (g * d));
}

// ---------------- 炮弹（对象池） ----------------
const shellGeo = new THREE.SphereGeometry(0.22, 8, 6);
const shellMat = new THREE.MeshBasicMaterial({ color: '#ffe2a0', toneMapped: false });
const shellMatEnemy = new THREE.MeshBasicMaterial({ color: '#ff8a5c', toneMapped: false });
const shells = [];
for (let i = 0; i < 48; i++) {
  const m = new THREE.Mesh(shellGeo, shellMat); m.scale.set(1, 1, 2.6); m.visible = false; scene.add(m);
  shells.push({ mesh: m, active: false, pos: new THREE.Vector3(), vel: new THREE.Vector3(), owner: null, life: 0 });
}
function fireShell(tank, speed) {
  const s = shells.find((x) => !x.active);
  if (!s) return null;
  tank.muzzleWorld(s.pos);
  const yaw = tank.turretWorldYaw, p = tank.pitch;
  s.vel.set(Math.sin(yaw) * Math.cos(p), Math.sin(p), Math.cos(yaw) * Math.cos(p)).multiplyScalar(speed);
  s.owner = tank; s.life = 0; s.active = true;
  s.mesh.material = tank.isPlayer ? shellMat : shellMatEnemy;
  s.mesh.visible = true;
  s.mesh.position.copy(s.pos);
  return s;
}

// ---------------- 粒子（InstancedMesh 对象池） ----------------
const MAXP = 900;
const particleMesh = new THREE.InstancedMesh(
  new THREE.BoxGeometry(1, 1, 1),
  new THREE.MeshBasicMaterial({ toneMapped: false, transparent: false }),
  MAXP,
);
particleMesh.frustumCulled = false;
particleMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
scene.add(particleMesh);
const P = {
  pos: new Float32Array(MAXP * 3), vel: new Float32Array(MAXP * 3),
  life: new Float32Array(MAXP), max: new Float32Array(MAXP), size: new Float32Array(MAXP),
  grow: new Float32Array(MAXP), grav: new Float32Array(MAXP), drag: new Float32Array(MAXP),
  rot: Array.from({ length: MAXP }, () => new THREE.Quaternion()),
  cursor: 0,
};
const _pc = new THREE.Color(), _ps = new THREE.Vector3(), _pp = new THREE.Vector3();
{
  const zero = new THREE.Matrix4().makeScale(0, 0, 0);
  for (let i = 0; i < MAXP; i++) { particleMesh.setMatrixAt(i, zero); particleMesh.setColorAt(i, _pc.set(1, 1, 1)); }
}
function spawnParticle(x, y, z, vx, vy, vz, life, size, grow, grav, drag, color) {
  const i = P.cursor; P.cursor = (P.cursor + 1) % MAXP;
  P.pos[i * 3] = x; P.pos[i * 3 + 1] = y; P.pos[i * 3 + 2] = z;
  P.vel[i * 3] = vx; P.vel[i * 3 + 1] = vy; P.vel[i * 3 + 2] = vz;
  P.life[i] = life; P.max[i] = life; P.size[i] = size; P.grow[i] = grow; P.grav[i] = grav; P.drag[i] = drag;
  P.rot[i].setFromEuler(new THREE.Euler(rand() * 6, rand() * 6, rand() * 6));
  particleMesh.setColorAt(i, _pc.set(color));
}
function updateParticles(dt) {
  for (let i = 0; i < MAXP; i++) {
    if (P.life[i] <= 0) continue;
    P.life[i] -= dt;
    if (P.life[i] <= 0) { particleMesh.setMatrixAt(i, _m1.makeScale(0, 0, 0)); continue; }
    const k = 1 - P.drag[i] * dt;
    P.vel[i * 3] *= k; P.vel[i * 3 + 1] = P.vel[i * 3 + 1] * k - P.grav[i] * dt; P.vel[i * 3 + 2] *= k;
    P.pos[i * 3] += P.vel[i * 3] * dt; P.pos[i * 3 + 1] += P.vel[i * 3 + 1] * dt; P.pos[i * 3 + 2] += P.vel[i * 3 + 2] * dt;
    const gy = heightAt(P.pos[i * 3], P.pos[i * 3 + 2]);
    if (P.pos[i * 3 + 1] < gy) { P.pos[i * 3 + 1] = gy; P.vel[i * 3 + 1] *= -0.3; P.vel[i * 3] *= 0.6; P.vel[i * 3 + 2] *= 0.6; }
    const t = 1 - P.life[i] / P.max[i];
    let s = P.size[i] + P.grow[i] * t;
    if (t > 0.7) s *= (1 - t) / 0.3;
    _pp.set(P.pos[i * 3], P.pos[i * 3 + 1], P.pos[i * 3 + 2]);
    _m1.compose(_pp, P.rot[i], _ps.set(s, s, s));
    particleMesh.setMatrixAt(i, _m1);
  }
  particleMesh.instanceMatrix.needsUpdate = true;
  if (particleMesh.instanceColor) particleMesh.instanceColor.needsUpdate = true;
}
const FIRE = ['#fff1b8', '#ffd060', '#ff9a2e', '#f2611f'];
const SMOKE = ['#4a443c', '#5d564b', '#6f675a', '#3b3631'];
const DUST = ['#c9a873', '#b99a68', '#d8bb88'];
const pick = (arr) => arr[(rand() * arr.length) | 0];

function explosionFX(pos, big) {
  const n = big ? 70 : 26, sp = big ? 13 : 8;
  for (let i = 0; i < n; i++) {
    const a = rand() * Math.PI * 2, u = rand();
    spawnParticle(pos.x, pos.y + 0.3, pos.z, Math.cos(a) * sp * u, rand() * sp * 0.9 + 2, Math.sin(a) * sp * u,
      0.35 + rand() * 0.4, (big ? 0.9 : 0.55) * (0.5 + rand()), -0.2, 4, 2.5, pick(FIRE));
  }
  for (let i = 0; i < n * 0.5; i++) {
    const a = rand() * Math.PI * 2, u = rand();
    spawnParticle(pos.x + Math.cos(a) * u, pos.y + 0.5, pos.z + Math.sin(a) * u, Math.cos(a) * 3 * u, 1.5 + rand() * 3, Math.sin(a) * 3 * u,
      1.0 + rand() * 1.0, 0.45 + rand() * 0.4, big ? 1.8 : 1.0, -0.6, 1.2, pick(SMOKE));
  }
  for (let i = 0; i < n * 0.5; i++) {
    const a = rand() * Math.PI * 2;
    spawnParticle(pos.x, pos.y + 0.2, pos.z, Math.cos(a) * sp * 0.8, rand() * 9 + 4, Math.sin(a) * sp * 0.8,
      0.8 + rand() * 0.6, 0.18 + rand() * 0.2, 0, 22, 0.3, pick(DUST));
  }
  flashLight.position.set(pos.x, pos.y + 2, pos.z);
  flashLight.intensity = big ? 260 : 120;
}
function muzzleFX(tank) {
  tank.muzzleWorld(_v1);
  const yaw = tank.turretWorldYaw;
  const fx = Math.sin(yaw), fz = Math.cos(yaw);
  for (let i = 0; i < 12; i++) {
    const s = 4 + rand() * 8;
    spawnParticle(_v1.x, _v1.y, _v1.z, fx * s + (rand() - 0.5) * 3, rand() * 2, fz * s + (rand() - 0.5) * 3, 0.14 + rand() * 0.12, 0.45, 0.2, 0, 6, pick(FIRE));
  }
  for (let i = 0; i < 8; i++) {
    spawnParticle(_v1.x, _v1.y, _v1.z, fx * 3 + (rand() - 0.5) * 2, 1 + rand(), fz * 3 + (rand() - 0.5) * 2, 0.6 + rand() * 0.4, 0.3, 0.8, -0.5, 2, pick(SMOKE));
  }
  flashLight.position.copy(_v1); flashLight.intensity = Math.max(flashLight.intensity, 60);
}

// ---------------- 补给箱 ----------------
const crateGeo = new THREE.BoxGeometry(1.4, 1.4, 1.4);
const crateMat = new THREE.MeshStandardMaterial({ color: '#7d6a3a', flatShading: true });
const crossMat = new THREE.MeshBasicMaterial({ color: '#a3c95c', toneMapped: false });
const crossGeoA = new THREE.BoxGeometry(1.46, 0.3, 0.7), crossGeoB = new THREE.BoxGeometry(0.7, 0.3, 1.46);
const crates = [];
function spawnCrate(x, z) {
  const g = new THREE.Group();
  g.add(shadowed(new THREE.Mesh(crateGeo, crateMat)));
  const a = new THREE.Mesh(crossGeoA, crossMat); a.position.y = 0.6; const b = new THREE.Mesh(crossGeoB, crossMat); b.position.y = 0.6;
  g.add(a, b);
  g.position.set(x, heightAt(x, z) + 1.2, z);
  scene.add(g);
  crates.push({ mesh: g, x, z, t: 0 });
}
function clearCrates() { for (const c of crates) scene.remove(c.mesh); crates.length = 0; }

// ---------------- 瞄准地面标记 ----------------
const aimRing = new THREE.Mesh(new THREE.RingGeometry(0.9, 1.15, 28), new THREE.MeshBasicMaterial({ color: '#f1e8d4', transparent: true, opacity: 0.8, depthWrite: false, toneMapped: false }));
aimRing.rotation.x = -Math.PI / 2; aimRing.renderOrder = 2; aimRing.visible = false;
scene.add(aimRing);

// ---------------- 音频（Web Audio 程序化合成） ----------------
const Audio = {
  ctx: null, master: null, sfx: null, music: null, muted: false, engine: null, noiseBuf: null, step: 0, nextTime: 0, timer: null,
  init() {
    if (this.ctx) { this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain(); this.master.gain.value = 0.8; this.master.connect(this.ctx.destination);
    this.sfx = this.ctx.createGain(); this.sfx.gain.value = 0.9; this.sfx.connect(this.master);
    this.music = this.ctx.createGain(); this.music.gain.value = 0.22; this.music.connect(this.master);
    const len = this.ctx.sampleRate * 1.5;
    this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    // 引擎声
    const osc = this.ctx.createOscillator(); osc.type = 'sawtooth'; osc.frequency.value = 40;
    const osc2 = this.ctx.createOscillator(); osc2.type = 'square'; osc2.frequency.value = 20;
    const lp = this.ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 260;
    const g = this.ctx.createGain(); g.gain.value = 0;
    osc.connect(lp); osc2.connect(lp); lp.connect(g); g.connect(this.sfx);
    osc.start(); osc2.start();
    this.engine = { osc, osc2, g, lp };
    this.startMusic();
  },
  noise(dur, freq, q, vol, type = 'lowpass', decay = dur) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource(); src.buffer = this.noiseBuf;
    const f = this.ctx.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(freq, t); f.frequency.exponentialRampToValueAtTime(Math.max(40, freq * 0.25), t + dur); f.Q.value = q;
    const g = this.ctx.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + decay);
    src.connect(f); f.connect(g); g.connect(this.sfx);
    src.start(t, Math.random() * 0.5); src.stop(t + dur + 0.05);
  },
  tone(freq, dur, type, vol, slideTo) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    const g = this.ctx.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(this.sfx); o.start(t); o.stop(t + dur + 0.02);
  },
  fire(near = 1) { this.noise(0.5, 1800, 0.7, 0.7 * near, 'lowpass', 0.45); this.tone(120, 0.25, 'triangle', 0.5 * near, 40); },
  boom(vol = 1, big = false) { this.noise(big ? 1.4 : 0.9, big ? 900 : 1200, 0.5, 0.9 * vol, 'lowpass', big ? 1.3 : 0.8); this.tone(big ? 70 : 90, big ? 0.8 : 0.5, 'sine', 0.7 * vol, 28); },
  clank() { this.tone(900, 0.08, 'square', 0.12); setTimeout(() => this.tone(600, 0.1, 'square', 0.1), 70); },
  hurt() { this.noise(0.3, 3000, 1, 0.5, 'bandpass', 0.3); this.tone(220, 0.2, 'sawtooth', 0.15, 110); },
  pickup() { this.tone(520, 0.12, 'triangle', 0.25); setTimeout(() => this.tone(780, 0.18, 'triangle', 0.25), 90); },
  click() { this.tone(660, 0.06, 'triangle', 0.15); },
  setEngine(speed, active) {
    if (!this.engine) return;
    const t = this.ctx.currentTime, s = Math.abs(speed);
    this.engine.osc.frequency.setTargetAtTime(38 + s * 3.2, t, 0.1);
    this.engine.osc2.frequency.setTargetAtTime(19 + s * 1.6, t, 0.1);
    this.engine.lp.frequency.setTargetAtTime(220 + s * 30, t, 0.1);
    this.engine.g.gain.setTargetAtTime(active ? 0.05 + s * 0.008 : 0, t, 0.15);
  },
  // 背景音乐：低音鼓点 + 小调贝斯 + 远处号角
  startMusic() {
    const bpm = 96, stepDur = 60 / bpm / 4;
    const bass = [55, 0, 55, 0, 65.4, 0, 55, 0, 49, 0, 49, 0, 58.3, 0, 49, 61.7];
    const lead = [220, 0, 0, 0, 0, 0, 261.6, 0, 246.9, 0, 0, 0, 196, 0, 0, 0];
    this.nextTime = this.ctx.currentTime + 0.1;
    const schedule = () => {
      while (this.nextTime < this.ctx.currentTime + 0.25) {
        const t = this.nextTime, i = this.step % 16, bar = Math.floor(this.step / 16) % 4;
        if (i % 4 === 0 || i === 10) this.drum(t, 1);
        if (i === 4 || i === 12) this.snare(t);
        if (bass[i]) this.mtone(t, bass[i] * (bar === 3 ? 0.89 : 1), stepDur * 1.8, 'sawtooth', 0.18, 300);
        if (bar % 2 === 1 && lead[i]) this.mtone(t, lead[i], stepDur * 5, 'triangle', 0.06, 1400);
        this.nextTime += stepDur; this.step++;
      }
    };
    this.timer = setInterval(schedule, 60);
  },
  drum(t, v) {
    const o = this.ctx.createOscillator(); o.frequency.setValueAtTime(110, t); o.frequency.exponentialRampToValueAtTime(40, t + 0.15);
    const g = this.ctx.createGain(); g.gain.setValueAtTime(0.5 * v, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
    o.connect(g); g.connect(this.music); o.start(t); o.stop(t + 0.3);
  },
  snare(t) {
    const src = this.ctx.createBufferSource(); src.buffer = this.noiseBuf;
    const f = this.ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 1200;
    const g = this.ctx.createGain(); g.gain.setValueAtTime(0.18, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
    src.connect(f); f.connect(g); g.connect(this.music); src.start(t, Math.random()); src.stop(t + 0.2);
  },
  mtone(t, freq, dur, type, vol, cutoff) {
    const o = this.ctx.createOscillator(); o.type = type; o.frequency.value = freq;
    const f = this.ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = cutoff;
    const g = this.ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.02); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(f); f.connect(g); g.connect(this.music); o.start(t); o.stop(t + dur + 0.05);
  },
  toggleMute() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.setTargetAtTime(this.muted ? 0 : 0.8, this.ctx.currentTime, 0.05);
    $('btn-mute').textContent = this.muted ? '声音 关' : '声音 开';
  },
};

// ---------------- 游戏状态 ----------------
const player = new Tank(true);
const enemies = Array.from({ length: CFG.enemyCount }, () => new Tank(false));

const state = {
  mode: 'menu',            // menu | playing | paused | won | lost
  score: 0, kills: 0, time: 0, shots: 0, hits: 0,
  ammo: CFG.player.mag, reloading: 0,
  endTimer: -1,
  camDist: isTouch ? 24 : 20, camYaw: 0, menuAngle: 0,
  aim: new THREE.Vector3(), aimOnEnemy: false,
  shake: 0,
};

function resetGame() {
  player.reset(PLAYER_SPAWN.x, PLAYER_SPAWN.z, PLAYER_SPAWN.heading);
  enemies.forEach((e, i) => {
    const s = ENEMY_SPAWNS[i];
    e.reset(s.x, s.z, Math.atan2(PLAYER_SPAWN.x - s.x, PLAYER_SPAWN.z - s.z) + (rand() - 0.5));
    e.ai = { state: 'patrol', wp: randomWaypoint(s.x, s.z), wpTimer: 10, lastSeen: new THREE.Vector3(), lostTime: 0,
      losTimer: rand() * 0.3, canSee: false, strafeDir: rand() > 0.5 ? 1 : -1, strafeTimer: 3, stuckTimer: 0, unstick: 0,
      lastPos: new THREE.Vector3(s.x, 0, s.z), aimErr: new THREE.Vector3() };
  });
  for (const s of shells) { s.active = false; s.mesh.visible = false; }
  clearCrates();
  Object.assign(state, { score: 0, kills: 0, time: 0, shots: 0, hits: 0, ammo: CFG.player.mag, reloading: 0, endTimer: -1, shake: 0 });
  state.camYaw = player.heading;
  buildAmmoPips();
  updateHUD(true);
}

function randomWaypoint(cx, cz) {
  for (let i = 0; i < 20; i++) {
    const x = clamp(cx + (rand() - 0.5) * 70, -80, 80), z = clamp(cz + (rand() - 0.5) * 70, -80, 80);
    if (!obstacleAt(x, -100, z, 3) && !obstacleAt(x, heightAt(x, z), z, 3)) return new THREE.Vector3(x, 0, z);
  }
  return new THREE.Vector3(cx, 0, cz);
}

// ---------------- 输入 ----------------
const keys = new Set();
const mouse = { x: window.innerWidth / 2, y: window.innerHeight / 2, down: false, has: false };
const touch = { joyId: null, jx: 0, jy: 0, fire: false };

window.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (['w', 'a', 's', 'd', ' ', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) e.preventDefault();
  keys.add(k);
  if (k === 'escape' || k === 'p') { if (state.mode === 'playing') pauseGame(); else if (state.mode === 'paused') resumeGame(); }
  if (k === 'm') Audio.toggleMute();
  if (k === 'r' && state.mode === 'playing') startReload();
  if (k === '`' || k === 'f3') $('debug').classList.toggle('hidden');
  if (k === 'enter' && state.mode === 'menu') startGame();
});
window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
window.addEventListener('blur', () => { keys.clear(); mouse.down = false; if (state.mode === 'playing') pauseGame(); });

const canvas = renderer.domElement;
window.addEventListener('mousemove', (e) => {
  mouse.x = e.clientX; mouse.y = e.clientY; mouse.has = true;
  const r = $('reticle'); r.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`;
});
canvas.addEventListener('mousedown', (e) => { if (e.button === 0) mouse.down = true; });
window.addEventListener('mouseup', (e) => { if (e.button === 0) mouse.down = false; });
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
window.addEventListener('wheel', (e) => {
  if (state.mode !== 'playing') return;
  state.camDist = clamp(state.camDist + Math.sign(e.deltaY) * 2.5, 10, 42);
}, { passive: true });

// 触屏摇杆
const joy = $('joy'), knob = $('joy-knob');
joy.addEventListener('touchstart', (e) => { e.preventDefault(); touch.joyId = e.changedTouches[0].identifier; moveJoy(e.changedTouches[0]); }, { passive: false });
joy.addEventListener('touchmove', (e) => { e.preventDefault(); for (const t of e.changedTouches) if (t.identifier === touch.joyId) moveJoy(t); }, { passive: false });
const endJoy = (e) => { for (const t of e.changedTouches) if (t.identifier === touch.joyId) { touch.joyId = null; touch.jx = touch.jy = 0; knob.style.transform = ''; } };
joy.addEventListener('touchend', endJoy); joy.addEventListener('touchcancel', endJoy);
function moveJoy(t) {
  const r = joy.getBoundingClientRect();
  let dx = (t.clientX - (r.left + r.width / 2)) / (r.width / 2), dy = (t.clientY - (r.top + r.height / 2)) / (r.height / 2);
  const l = Math.hypot(dx, dy); if (l > 1) { dx /= l; dy /= l; }
  touch.jx = dx; touch.jy = dy;
  knob.style.transform = `translate(${dx * 38}px, ${dy * 38}px)`;
}
const fireBtn = $('touch-fire');
fireBtn.addEventListener('touchstart', (e) => { e.preventDefault(); touch.fire = true; }, { passive: false });
fireBtn.addEventListener('touchend', () => { touch.fire = false; });

// ---------------- 界面 ----------------
const ui = {
  score: $('score'), enemies: $('enemies'), time: $('time'), hpText: $('hp-text'), hpBar: $('hp-bar'),
  ammoText: $('ammo-text'), pips: $('ammo-pips'), reloadBar: $('reload-bar'), reloadLabel: $('reload-label'),
  toast: $('toast'), flash: $('damage-flash'), reticle: $('reticle'), ebars: $('ebars'), debug: $('debug'),
};
function buildAmmoPips() {
  ui.pips.innerHTML = '';
  for (let i = 0; i < CFG.player.mag; i++) { const d = document.createElement('div'); d.className = 'pip'; ui.pips.appendChild(d); }
}
const ebarEls = enemies.map(() => { const d = document.createElement('div'); d.className = 'ebar'; d.innerHTML = '<i></i>'; ui.ebars.appendChild(d); return d; });

let toastTimer = 0;
function toast(msg, color) {
  ui.toast.textContent = msg; ui.toast.style.color = color || ''; ui.toast.classList.add('show'); toastTimer = 1.8;
}
let lastHud = {};
function updateHUD(force) {
  const alive = enemies.filter((e) => e.alive).length;
  const vals = { score: state.score, alive, t: Math.floor(state.time), hp: Math.ceil(Math.max(0, player.hp)), ammo: state.ammo, rl: state.reloading > 0 ? Math.round(state.reloading * 20) : -1 };
  if (force || vals.score !== lastHud.score) ui.score.textContent = vals.score;
  if (force || vals.alive !== lastHud.alive) ui.enemies.textContent = vals.alive;
  if (force || vals.t !== lastHud.t) ui.time.textContent = fmtTime(vals.t);
  if (force || vals.hp !== lastHud.hp) {
    ui.hpText.textContent = vals.hp;
    ui.hpBar.style.width = `${vals.hp}%`;
    ui.hpBar.style.background = vals.hp > 55 ? 'var(--color-ok)' : vals.hp > 25 ? 'var(--color-primary)' : 'var(--color-danger)';
  }
  if (force || vals.ammo !== lastHud.ammo || vals.rl !== lastHud.rl) {
    ui.ammoText.textContent = `${state.ammo} / ${CFG.player.mag}`;
    [...ui.pips.children].forEach((p, i) => p.classList.toggle('empty', i >= state.ammo));
    if (state.reloading > 0) {
      ui.reloadBar.style.width = `${(1 - state.reloading / CFG.player.reload) * 100}%`;
      ui.reloadLabel.textContent = '装填中…';
    } else {
      ui.reloadBar.style.width = `${(1 - clamp(player.cooldown / CFG.player.cooldown, 0, 1)) * 100}%`;
      ui.reloadLabel.textContent = player.cooldown > 0 ? '炮管冷却' : '就绪';
    }
  }
  lastHud = vals;
}

// 小地图
const mm = $('minimap'), mctx = mm.getContext('2d');
const mmBase = document.createElement('canvas'); mmBase.width = mmBase.height = 360;
(function drawMinimapBase() {
  const c = mmBase.getContext('2d'), S = 360, half = CFG.mapHalf;
  const toM = (v) => ((v + half) / (half * 2)) * S;
  c.fillStyle = '#3a3226'; c.fillRect(0, 0, S, S);
  // 地形明暗
  for (let i = 0; i < 60; i++) for (let j = 0; j < 60; j++) {
    const x = -half + (i + 0.5) * (half * 2 / 60), z = -half + (j + 0.5) * (half * 2 / 60);
    const h = heightAt(x, z); const l = 34 + h * 3.5;
    c.fillStyle = `hsl(36, 28%, ${clamp(l, 22, 52)}%)`;
    c.fillRect(S - toM(x) - S / 60, S - toM(z) - S / 60, S / 60 + 1, S / 60 + 1);
  }
  for (const o of obstacles) {
    c.fillStyle = o.tree ? '#6f7a3c' : o.kind === 'box' ? '#d9c7a0' : '#8a7a66';
    if (o.kind === 'circle') { c.beginPath(); c.arc(S - toM(o.x), S - toM(o.z), Math.max(2.5, (o.r / (half * 2)) * S), 0, Math.PI * 2); c.fill(); }
    else { const w = (o.hw * 2 / (half * 2)) * S, d = (o.hd * 2 / (half * 2)) * S; c.fillRect(S - toM(o.x) - w / 2, S - toM(o.z) - d / 2, w, d); }
  }
})();
// 小地图坐标：北(+z)朝上，东(-x 在屏幕右侧，与默认镜头一致)
function drawMinimap() {
  const S = 360, half = CFG.mapHalf;
  const mx = (x) => S - ((x + half) / (half * 2)) * S, mz = (z) => S - ((z + half) / (half * 2)) * S;
  mctx.drawImage(mmBase, 0, 0);
  const tri = (x, z, yaw, color, size) => {
    mctx.save(); mctx.translate(mx(x), mz(z)); mctx.rotate(-yaw + Math.PI);
    mctx.fillStyle = color; mctx.strokeStyle = 'rgba(0,0,0,.7)'; mctx.lineWidth = 3;
    mctx.beginPath(); mctx.moveTo(0, size); mctx.lineTo(size * 0.7, -size * 0.7); mctx.lineTo(-size * 0.7, -size * 0.7); mctx.closePath();
    mctx.stroke(); mctx.fill(); mctx.restore();
  };
  for (const e of enemies) {
    if (!e.alive) { mctx.fillStyle = 'rgba(30,26,22,.9)'; mctx.fillRect(mx(e.pos.x) - 5, mz(e.pos.z) - 5, 10, 10); continue; }
    tri(e.pos.x, e.pos.z, e.heading, '#e8503e', 11);
  }
  for (const c of crates) { mctx.fillStyle = '#a3c95c'; mctx.fillRect(mx(c.x) - 6, mz(c.z) - 6, 12, 12); }
  tri(player.pos.x, player.pos.z, player.heading, '#f0a032', 14);
  mctx.strokeStyle = 'rgba(240,214,160,.25)'; mctx.lineWidth = 2; mctx.strokeRect(1, 1, S - 2, S - 2);
}

// ---------------- 流程控制 ----------------
function showOverlay(id) { ['menu', 'pause', 'end'].forEach((o) => $(o).classList.toggle('hidden', o !== id)); }
function startGame() {
  Audio.init(); Audio.click();
  resetGame();
  state.mode = 'playing';
  showOverlay(null);
  $('hud').classList.remove('hidden');
  if (isTouch) $('touch').classList.remove('hidden');
  document.body.classList.add('playing');
  camPos.set(player.pos.x, player.pos.y + 14, player.pos.z - 30);
  toast('消灭全部 5 辆敌方坦克', '');
}
function pauseGame() { state.mode = 'paused'; showOverlay('pause'); document.body.classList.remove('playing'); Audio.setEngine(0, false); }
function resumeGame() { Audio.init(); state.mode = 'playing'; showOverlay(null); document.body.classList.add('playing'); }
function endGame(win) {
  state.mode = win ? 'won' : 'lost';
  if (win) state.score += Math.max(0, Math.round(600 - state.time * 2)) + Math.round(player.hp * 3);
  $('end').className = `overlay ${win ? 'win' : 'lose'}`;
  $('end-eyebrow').textContent = win ? '荒原已肃清' : '你的坦克已被摧毁';
  $('end-title').textContent = win ? '胜利' : '失败';
  $('end-score').textContent = state.score;
  $('end-kills').textContent = `${state.kills} / ${CFG.enemyCount}`;
  $('end-time').textContent = fmtTime(state.time);
  $('end-acc').textContent = state.shots ? `${Math.round((state.hits / state.shots) * 100)}%` : '0%';
  document.body.classList.remove('playing');
  $('touch').classList.add('hidden');
  Audio.setEngine(0, false);
}
$('btn-start').addEventListener('click', startGame);
$('btn-resume').addEventListener('click', resumeGame);
$('btn-restart-p').addEventListener('click', startGame);
$('btn-restart').addEventListener('click', startGame);
$('btn-pause').addEventListener('click', () => (state.mode === 'playing' ? pauseGame() : state.mode === 'paused' && resumeGame()));
$('btn-mute').addEventListener('click', () => Audio.toggleMute());
document.addEventListener('visibilitychange', () => { if (document.hidden && state.mode === 'playing') pauseGame(); });

// ---------------- 玩家逻辑 ----------------
const raycaster = new THREE.Raycaster();
const _ndc = new THREE.Vector2();
function updateAim() {
  state.aimOnEnemy = false;
  if (isTouch) {
    // 触屏：自动瞄准最近的可见敌人
    let best = null, bd = 80;
    _v1.copy(player.pos).y += 2;
    for (const e of enemies) {
      if (!e.alive) continue;
      const d = e.pos.distanceTo(player.pos);
      if (d < bd && lineOfSight(_v1, _v2.copy(e.pos).setY(e.pos.y + 1.5))) { bd = d; best = e; }
    }
    if (best) { state.aim.copy(best.pos).y += 1.2; state.aimOnEnemy = true; }
    else { const y = player.heading; state.aim.set(player.pos.x + Math.sin(y) * 30, 0, player.pos.z + Math.cos(y) * 30); state.aim.y = heightAt(state.aim.x, state.aim.z); }
    return;
  }
  _ndc.set((mouse.x / window.innerWidth) * 2 - 1, -(mouse.y / window.innerHeight) * 2 + 1);
  raycaster.setFromCamera(_ndc, camera);
  const o = raycaster.ray.origin, d = raycaster.ray.direction;
  // 先检测敌方坦克（球体近似）
  let tHit = Infinity;
  for (const e of enemies) {
    if (!e.alive) continue;
    _v1.copy(e.pos); _v1.y += 1.2;
    const t = raycaster.ray.distanceSqToPoint(_v1) < 2.6 * 2.6 ? o.distanceTo(_v1) : Infinity;
    if (t < tHit) { tHit = t; state.aim.copy(_v1); state.aimOnEnemy = true; }
  }
  // 再沿射线步进求与地形的交点
  let prev = 0, found = false;
  for (let t = 1; t < 360; t += 1.5) {
    const y = o.y + d.y * t, x = o.x + d.x * t, z = o.z + d.z * t;
    if (y < heightAt(x, z)) {
      let lo = prev, hi = t;
      for (let k = 0; k < 10; k++) { const m = (lo + hi) / 2; if (o.y + d.y * m < heightAt(o.x + d.x * m, o.z + d.z * m)) hi = m; else lo = m; }
      if (hi < tHit) { state.aim.set(o.x + d.x * hi, 0, o.z + d.z * hi); state.aim.y = heightAt(state.aim.x, state.aim.z); state.aimOnEnemy = false; }
      found = true; break;
    }
    prev = t;
  }
  if (!found && tHit === Infinity) { state.aim.set(o.x + d.x * 150, 0, o.z + d.z * 150); state.aim.y = heightAt(state.aim.x, state.aim.z); }
  // 限制最大射程，防止鼠标指向天空时瞄准点过远
  const ax = state.aim.x - player.pos.x, az = state.aim.z - player.pos.z, al = Math.hypot(ax, az), maxR = 140;
  if (al > maxR) { state.aim.x = player.pos.x + ax / al * maxR; state.aim.z = player.pos.z + az / al * maxR; state.aim.y = heightAt(state.aim.x, state.aim.z); }
}

function startReload() {
  if (state.reloading > 0 || state.ammo === CFG.player.mag) return;
  state.reloading = CFG.player.reload; Audio.clank();
}

function updatePlayer(dt) {
  if (!player.alive) { player.speed *= 0.95; return; }
  let thr = 0, steer = 0;
  if (keys.has('w') || keys.has('arrowup')) thr += 1;
  if (keys.has('s') || keys.has('arrowdown')) thr -= 1;
  if (keys.has('a') || keys.has('arrowleft')) steer += 1;
  if (keys.has('d') || keys.has('arrowright')) steer -= 1;
  if (touch.joyId !== null) { thr = -touch.jy; steer = -touch.jx; if (Math.abs(thr) < 0.15) thr = 0; }
  player.drive(thr, steer, dt, CFG.player);

  // 炮塔与炮管俯仰
  const dx = state.aim.x - player.pos.x, dz = state.aim.z - player.pos.z;
  player.aimTurret(Math.atan2(dx, dz), dt, CFG.player.turretTurn);
  player.muzzleWorld(_v1);
  const dist = Math.hypot(state.aim.x - _v1.x, state.aim.z - _v1.z);
  const target = clamp(solvePitch(dist, state.aim.y + 0.3 - _v1.y, CFG.player.shellSpeed, CFG.gravity), -0.12, 0.5);
  player.pitch += clamp(target - player.pitch, -1.5 * dt, 1.5 * dt);

  player.cooldown -= dt;
  player.recoil = Math.max(0, player.recoil - dt * 3);
  if (state.reloading > 0) {
    state.reloading -= dt;
    if (state.reloading <= 0) { state.reloading = 0; state.ammo = CFG.player.mag; Audio.clank(); }
  }
  const wantFire = mouse.down || keys.has(' ') || touch.fire;
  if (wantFire && player.cooldown <= 0 && state.reloading <= 0 && state.ammo > 0) {
    if (fireShell(player, CFG.player.shellSpeed)) {
      player.cooldown = CFG.player.cooldown; player.recoil = 1; state.ammo--; state.shots++;
      muzzleFX(player); Audio.fire(1); state.shake = Math.max(state.shake, 0.35);
      if (state.ammo === 0) startReload();
    }
  }
  // 拾取补给
  for (let i = crates.length - 1; i >= 0; i--) {
    const c = crates[i];
    if (Math.hypot(c.x - player.pos.x, c.z - player.pos.z) < 3.2) {
      const before = player.hp;
      player.hp = Math.min(CFG.player.hp, player.hp + 35);
      scene.remove(c.mesh); crates.splice(i, 1); Audio.pickup();
      toast(`装甲修复 +${Math.round(player.hp - before)}`, 'var(--color-ok)');
    }
  }
  Audio.setEngine(player.speed, state.mode === 'playing');
}

// ---------------- 敌人 AI ----------------
function updateEnemy(e, dt) {
  if (!e.alive) {
    e.wreckSmoke -= dt;
    if (e.wreckSmoke > 0 && rand() < dt * 8) spawnParticle(e.pos.x + (rand() - 0.5), e.pos.y + 2, e.pos.z + (rand() - 0.5), (rand() - 0.5), 2.5 + rand(), (rand() - 0.5), 2 + rand(), 0.55, 1.3, -0.3, 0.6, pick(SMOKE));
    if (e.wreckSmoke > 18 && rand() < dt * 10) spawnParticle(e.pos.x, e.pos.y + 1.8, e.pos.z, (rand() - 0.5) * 2, 3, (rand() - 0.5) * 2, 0.4, 0.5, 0.2, -1, 1, pick(FIRE));
    return;
  }
  const A = e.ai, EP = CFG.enemy;
  const dx = player.pos.x - e.pos.x, dz = player.pos.z - e.pos.z, dist = Math.hypot(dx, dz);

  // 视线（每 0.25 秒检测一次）
  A.losTimer -= dt;
  if (A.losTimer <= 0) {
    A.losTimer = 0.25;
    A.canSee = player.alive && dist < EP.sight && lineOfSight(_v1.copy(e.pos).setY(e.pos.y + 2.2), _v2.copy(player.pos).setY(player.pos.y + 1.6));
  }
  if (A.canSee) { A.state = 'attack'; A.lastSeen.copy(player.pos); A.lostTime = 0; }
  else if (A.state === 'attack') { A.lostTime += dt; if (A.lostTime > 1.2) { A.state = 'hunt'; A.huntTimer = 9; } }

  let tx = 0, tz = 0, throttle = 0;
  if (A.state === 'patrol') {
    A.wpTimer -= dt;
    const wx = A.wp.x - e.pos.x, wz = A.wp.z - e.pos.z;
    if (Math.hypot(wx, wz) < 5 || A.wpTimer <= 0) { A.wp = randomWaypoint(e.pos.x, e.pos.z); A.wpTimer = 12; }
    tx = wx; tz = wz; throttle = 0.55;
  } else if (A.state === 'hunt') {
    A.huntTimer -= dt;
    tx = A.lastSeen.x - e.pos.x; tz = A.lastSeen.z - e.pos.z; throttle = 0.85;
    if (Math.hypot(tx, tz) < 6 || A.huntTimer <= 0) { A.state = 'patrol'; A.wp = randomWaypoint(e.pos.x, e.pos.z); }
  } else {
    A.strafeTimer -= dt;
    if (A.strafeTimer <= 0) { A.strafeDir *= -1; A.strafeTimer = 2.5 + rand() * 2.5; }
    if (dist > 34) { tx = dx; tz = dz; throttle = 0.9; }
    else if (dist < 15) { tx = -dx; tz = -dz; throttle = 0.7; }
    else { tx = -dz * A.strafeDir; tz = dx * A.strafeDir; throttle = 0.45; }
  }

  // 避障：前方探测，被挡则尝试左右偏转
  let desired = Math.atan2(tx, tz);
  const probe = (yaw, d) => { const px = e.pos.x + Math.sin(yaw) * d, pz = e.pos.z + Math.cos(yaw) * d; return obstacleAt(px, -100, pz, 2.2) || Math.abs(px) > CFG.mapHalf - 2 || Math.abs(pz) > CFG.mapHalf - 2; };
  if (probe(e.heading, 6) || probe(desired, 6)) {
    for (const off of [0.6, -0.6, 1.2, -1.2, 1.8, -1.8]) { const y = desired + off * A.strafeDir; if (!probe(y, 6) && !probe(y, 3)) { desired = y; break; } }
  }
  // 卡住检测
  A.stuckTimer += dt;
  if (A.stuckTimer > 1.5) {
    if (A.lastPos.distanceTo(_v1.set(e.pos.x, 0, e.pos.z)) < 1.2 && throttle > 0) A.unstick = 1.2;
    A.lastPos.set(e.pos.x, 0, e.pos.z); A.stuckTimer = 0;
  }
  let steer = clamp(wrapAngle(desired - e.heading) * 2, -1, 1);
  if (Math.abs(wrapAngle(desired - e.heading)) > 1.3) throttle *= 0.25;
  if (A.unstick > 0) { A.unstick -= dt; throttle = -0.8; steer = A.strafeDir; }
  e.drive(throttle, steer, dt, EP);

  // 炮塔：发现目标时瞄准玩家，否则朝向前方
  let aimErr = 1;
  if (A.state === 'attack' && player.alive) {
    aimErr = e.aimTurret(Math.atan2(dx, dz), dt, EP.turretTurn);
    e.muzzleWorld(_v1);
    const pd = Math.hypot(player.pos.x - _v1.x, player.pos.z - _v1.z);
    const tp = clamp(solvePitch(pd, player.pos.y + 1.0 - _v1.y, EP.shellSpeed, CFG.gravity), -0.12, 0.5);
    e.pitch += clamp(tp - e.pitch, -dt, dt);
  } else {
    e.aimTurret(e.heading, dt, EP.turretTurn * 0.5);
    e.pitch += clamp(0.04 - e.pitch, -dt, dt);
  }
  e.cooldown -= dt;
  e.recoil = Math.max(0, e.recoil - dt * 3);
  if (A.state === 'attack' && A.canSee && e.cooldown <= 0 && aimErr < 0.06 && state.mode === 'playing') {
    // 加入随距离增大的射击误差
    const spread = 0.012 + dist * 0.0009;
    const savedYaw = e.turretYaw, savedPitch = e.pitch;
    e.turretYaw += (rand() - 0.5) * 2 * spread; e.pitch += (rand() - 0.5) * 2 * spread * 0.8;
    if (fireShell(e, EP.shellSpeed)) {
      muzzleFX(e);
      const vol = clamp(1 - dist / 120, 0.15, 0.8);
      Audio.fire(vol);
    }
    e.turretYaw = savedYaw; e.pitch = savedPitch;
    e.cooldown = 2.3 + rand() * 1.6; e.recoil = 1;
  }

  // 履带扬尘
  e.dustTimer -= dt;
  if (Math.abs(e.speed) > 3 && e.dustTimer <= 0) { e.dustTimer = 0.08; trackDust(e); }
}
function trackDust(t) {
  const bx = -Math.sin(t.heading) * 2.4, bz = -Math.cos(t.heading) * 2.4;
  const sx = Math.cos(t.heading) * 1.75, sz = -Math.sin(t.heading) * 1.75;
  for (const s of [-1, 1]) spawnParticle(t.pos.x + bx + sx * s, t.pos.y + 0.3, t.pos.z + bz + sz * s, (rand() - 0.5), 0.8 + rand(), (rand() - 0.5), 0.9 + rand() * 0.5, 0.5, 1.4, -0.2, 1.5, pick(DUST));
}

// 坦克之间的碰撞
function resolveTankCollisions() {
  const all = [player, ...enemies];
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
    const a = all[i], b = all[j];
    const dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z, d = Math.hypot(dx, dz), min = CFG.tankRadius * 2;
    if (d < min && d > 0.001) {
      const push = (min - d) / 2, nx = dx / d, nz = dz / d;
      if (a.alive) { a.pos.x -= nx * push; a.pos.z -= nz * push; } else { b.pos.x += nx * push; b.pos.z += nz * push; }
      if (b.alive) { b.pos.x += nx * push; b.pos.z += nz * push; } else { a.pos.x -= nx * push; a.pos.z -= nz * push; }
      a.speed *= 0.9; b.speed *= 0.9;
    }
  }
}

// ---------------- 炮弹更新与伤害 ----------------
function damageTank(t, dmg, attacker) {
  if (!t.alive) return;
  t.hp -= dmg; t.hitFlash = 0.25;
  if (t.isPlayer) {
    ui.flash.style.transition = 'none'; ui.flash.style.opacity = '1';
    requestAnimationFrame(() => { ui.flash.style.transition = 'opacity 500ms'; ui.flash.style.opacity = '0'; });
    Audio.hurt(); state.shake = Math.max(state.shake, 0.8);
  } else {
    t.ai.state = 'attack'; t.ai.lastSeen.copy(player.pos); t.ai.lostTime = 0;
    if (attacker === player) state.score += 10;
  }
  if (t.hp <= 0) destroyTank(t);
}
function destroyTank(t) {
  t.alive = false; t.hp = 0; t.speed = 0;
  _v1.copy(t.pos); _v1.y += 1;
  explosionFX(_v1, true);
  Audio.boom(t.isPlayer ? 1 : clamp(1 - t.pos.distanceTo(player.pos) / 110, 0.25, 1), true);
  for (const k in t.mats) t.mats[k].color.multiplyScalar(0.22);
  // 炮塔被炸飞歪斜
  t.turret.position.set((rand() - 0.5) * 0.8, 1.55, -0.15 + (rand() - 0.5) * 0.6);
  t.turret.rotation.set((rand() - 0.5) * 0.5, t.turretYaw + (rand() - 0.5), (rand() - 0.5) * 0.5);
  t.wreckSmoke = 22;
  state.shake = Math.max(state.shake, t.isPlayer ? 1.2 : 0.6);
  if (t.isPlayer) {
    state.endTimer = 2.0; toast('坦克被击毁', 'var(--color-danger)');
  } else {
    state.kills++; state.score += 100;
    const left = enemies.filter((e) => e.alive).length;
    toast(left ? `敌方坦克已摧毁 +100 · 剩余 ${left}` : '最后一辆敌方坦克已摧毁', 'var(--color-primary)');
    if (rand() < 0.55 || player.hp < 50) {
      // 在残骸旁掉落修理箱
      for (let k = 0; k < 8; k++) {
        const a = rand() * Math.PI * 2, x = t.pos.x + Math.cos(a) * 4.5, z = t.pos.z + Math.sin(a) * 4.5;
        if (!obstacleAt(x, -100, z, 1)) { spawnCrate(x, z); break; }
      }
    }
    if (!left) state.endTimer = 1.6;
  }
}

function explodeAt(pos, owner, directTarget) {
  explosionFX(pos, false);
  const d = pos.distanceTo(player.pos);
  Audio.boom(clamp(1 - d / 110, 0.12, 0.9), false);
  if (d < 30) state.shake = Math.max(state.shake, 0.5 * (1 - d / 30));
  const all = [player, ...enemies];
  const baseDmg = owner.isPlayer ? CFG.player.damage : CFG.enemy.damage;
  let hitEnemy = false;
  for (const t of all) {
    if (!t.alive) continue;
    if (t === directTarget) { damageTank(t, baseDmg, owner); if (!t.isPlayer) hitEnemy = true; continue; }
    _v1.copy(t.pos); _v1.y += 1;
    const sd = _v1.distanceTo(pos);
    if (sd < CFG.splashRadius && t !== owner) {
      damageTank(t, baseDmg * 0.45 * (1 - sd / CFG.splashRadius), owner);
      if (!t.isPlayer) hitEnemy = true;
    }
  }
  if (owner.isPlayer && hitEnemy) state.hits++;
  // 击中树木：树会倒下
  const o = obstacleAt(pos.x, pos.y, pos.z, 0.8);
  if (o && o.tree && !o.fallen) { o.fallen = true; o.top = heightAt(o.x, o.z) + 0.6; o.fallT = 0; o.fallDir = Math.atan2(pos.x - o.x, pos.z - o.z) + Math.PI; }
}

function updateShells(dt) {
  for (const s of shells) {
    if (!s.active) continue;
    s.life += dt;
    s.vel.y -= CFG.gravity * dt;
    // 分两个子步进，避免高速穿透
    let exploded = false;
    for (let sub = 0; sub < 2 && !exploded; sub++) {
      s.pos.addScaledVector(s.vel, dt / 2);
      // 坦克
      for (const t of [player, ...enemies]) {
        if (t === s.owner || !t.alive) continue;
        _v1.copy(t.pos); _v1.y += 1.1;
        if (_v1.distanceToSquared(s.pos) < 2.3 * 2.3) { explodeAt(s.pos, s.owner, t); exploded = true; break; }
      }
      if (exploded) break;
      // 残骸也能挡住炮弹
      for (const t of enemies) {
        if (t.alive) continue;
        _v1.copy(t.pos); _v1.y += 1;
        if (_v1.distanceToSquared(s.pos) < 2.0 * 2.0) { explodeAt(s.pos, s.owner, null); exploded = true; break; }
      }
      if (exploded) break;
      const gh = heightAt(s.pos.x, s.pos.z);
      if (s.pos.y < gh || obstacleAt(s.pos.x, s.pos.y, s.pos.z)) {
        if (s.pos.y < gh) s.pos.y = gh;
        explodeAt(s.pos, s.owner, null); exploded = true;
      }
    }
    if (exploded || s.life > 5 || Math.abs(s.pos.x) > 140 || Math.abs(s.pos.z) > 140) { s.active = false; s.mesh.visible = false; continue; }
    s.mesh.position.copy(s.pos);
    s.mesh.lookAt(_v1.copy(s.pos).add(s.vel));
    if (rand() < 0.6) spawnParticle(s.pos.x, s.pos.y, s.pos.z, 0, 0.3, 0, 0.45, 0.22, 0.6, -0.2, 0.5, '#d8cbb0');
  }
}

// 倒下的树动画
function updateTrees(dt) {
  for (const o of obstacles) {
    if (!o.fallen || o.fallT >= 1) continue;
    o.fallT = Math.min(1, o.fallT + dt * 1.6);
    const ang = (o.fallT * o.fallT) * (Math.PI / 2 - 0.15);
    o.mesh.rotation.set(0, 0, 0);
    o.mesh.rotateOnWorldAxis(_v1.set(Math.cos(o.fallDir), 0, -Math.sin(o.fallDir)), ang);
  }
}

// ---------------- 主更新 ----------------
function step(dt) {
  if (state.mode === 'paused') return;
  if (state.mode === 'playing') {
    state.time += dt;
    updateAim();
    updatePlayer(dt);
  }
  for (const e of enemies) updateEnemy(e, dt);
  resolveTankCollisions();
  if (state.mode !== 'menu') for (const t of [player, ...enemies]) resolveObstacles(t.pos, CFG.tankRadius), t.pos.y = heightAt(t.pos.x, t.pos.z);
  updateShells(dt);
  updateParticles(dt);
  updateTrees(dt);
  // 玩家扬尘
  player.dustTimer -= dt;
  if (player.alive && Math.abs(player.speed) > 3 && player.dustTimer <= 0) { player.dustTimer = 0.07; trackDust(player); }
  if (!player.alive) {
    player.wreckSmoke -= dt;
    if (rand() < dt * 8) spawnParticle(player.pos.x, player.pos.y + 2, player.pos.z, (rand() - 0.5), 2.5, (rand() - 0.5), 2, 0.55, 1.3, -0.3, 0.6, pick(SMOKE));
  }
  // 补给箱动画
  for (const c of crates) { c.t += dt; c.mesh.rotation.y += dt * 1.2; c.mesh.position.y = heightAt(c.x, c.z) + 1.1 + Math.sin(c.t * 3) * 0.2; }
  // 受击闪烁
  for (const t of [player, ...enemies]) {
    if (t.hitFlash > 0) { t.hitFlash -= dt; const v = Math.max(0, t.hitFlash) * 3; t.mats.hull.emissive.setRGB(v, v * 0.4, v * 0.2); }
    t.syncVisual(0.15);
  }
  flashLight.intensity *= Math.pow(0.0005, dt);
  state.shake = Math.max(0, state.shake - dt * 2.2);
  if (toastTimer > 0) { toastTimer -= dt; if (toastTimer <= 0) ui.toast.classList.remove('show'); }
  if (state.endTimer > 0 && state.mode === 'playing') {
    state.endTimer -= dt;
    if (state.endTimer <= 0) { state.endTimer = -1; endGame(player.alive); if (player.alive) showOverlay('end'); else showOverlay('end'); }
  }
}

// ---------------- 镜头与渲染 ----------------
const camTarget = new THREE.Vector3();
const camPos = new THREE.Vector3(0, 30, -110);
function updateCamera(dt) {
  if (state.mode === 'menu') {
    state.menuAngle += dt * 0.06;
    const r = 70;
    _v1.set(Math.sin(state.menuAngle) * r, 26, Math.cos(state.menuAngle) * r - 10);
    camPos.lerp(_v1, 1 - Math.pow(0.02, dt));
    camera.position.copy(camPos);
    camera.lookAt(0, 2, 0);
    return;
  }
  state.camYaw = approachAngle(state.camYaw, player.heading, (1 - Math.pow(0.08, dt)) * Math.abs(wrapAngle(player.heading - state.camYaw)) + 0.0001);
  const d = state.camDist, pitch = 0.42 + (d - 10) * 0.006;
  _v1.set(
    player.pos.x - Math.sin(state.camYaw) * d * Math.cos(pitch),
    player.pos.y + 2 + d * Math.sin(pitch),
    player.pos.z - Math.cos(state.camYaw) * d * Math.cos(pitch),
  );
  _v1.y = Math.max(_v1.y, heightAt(_v1.x, _v1.z) + 2);
  camPos.lerp(_v1, 1 - Math.pow(0.0015, dt));
  camera.position.copy(camPos);
  if (state.shake > 0) camera.position.add(_v2.set((rand() - 0.5), (rand() - 0.5), (rand() - 0.5)).multiplyScalar(state.shake * 0.6));
  camTarget.set(player.pos.x + Math.sin(state.camYaw) * 6, player.pos.y + 2.5, player.pos.z + Math.cos(state.camYaw) * 6);
  camera.lookAt(camTarget);
}

function updateWorldUI() {
  // 地面瞄准圈
  const showAim = state.mode === 'playing' && player.alive;
  aimRing.visible = showAim;
  if (showAim) {
    aimRing.position.set(state.aim.x, state.aimOnEnemy ? state.aim.y - 1.0 : state.aim.y + 0.15, state.aim.z);
    aimRing.material.color.set(state.aimOnEnemy ? '#e8503e' : '#f1e8d4');
    const s = 1 + Math.hypot(state.aim.x - player.pos.x, state.aim.z - player.pos.z) * 0.012;
    aimRing.scale.setScalar(s);
  }
  ui.reticle.classList.toggle('enemy', state.aimOnEnemy);
  ui.reticle.classList.toggle('reloading', state.reloading > 0 || player.cooldown > 0);
  // 敌人血条
  const W = window.innerWidth, H = window.innerHeight;
  enemies.forEach((e, i) => {
    const el = ebarEls[i];
    const show = state.mode !== 'menu' && e.alive && e.hp < CFG.enemy.hp && e.pos.distanceTo(player.pos) < 90;
    if (!show) { el.style.display = 'none'; return; }
    _v1.copy(e.pos); _v1.y += 4.2; _v1.project(camera);
    if (_v1.z > 1 || Math.abs(_v1.x) > 1.1 || Math.abs(_v1.y) > 1.1) { el.style.display = 'none'; return; }
    el.style.display = 'block';
    el.style.transform = `translate(${(_v1.x * 0.5 + 0.5) * W}px, ${(-_v1.y * 0.5 + 0.5) * H}px)`;
    el.firstChild.style.width = `${(e.hp / CFG.enemy.hp) * 100}%`;
  });
}

// 调试信息
let fpsFrames = 0, fpsLast = performance.now(), fps = 60;
function updateDebug() {
  fpsFrames++;
  const now = performance.now();
  if (now - fpsLast >= 1000) {
    fps = (fpsFrames * 1000) / (now - fpsLast); fpsFrames = 0; fpsLast = now;
    const i = renderer.info;
    ui.debug.textContent = `FPS ${fps.toFixed(0)} · Draw ${i.render.calls} · Tri ${(i.render.triangles / 1000).toFixed(1)}k · Geo ${i.memory.geometries}`;
  }
}

function render(dt) {
  updateCamera(dt);
  const focus = state.mode === 'menu' ? _v3.set(0, 0, 0) : player.pos;
  sun.position.copy(focus).add(SUN_OFFSET);
  sun.target.position.copy(focus);
  scene.userData.sky.position.copy(camera.position);
  updateWorldUI();
  if (state.mode !== 'menu') { updateHUD(false); drawMinimap(); }
  renderer.info.reset();
  renderer.render(scene, camera);
  updateDebug();
}

// ---------------- 主循环 ----------------
const STEP = 1 / 60;
let acc = 0, lastT = performance.now(), manualTime = false;
function frame(now) {
  requestAnimationFrame(frame);
  const dt = clamp((now - lastT) / 1000, 0, 0.1); lastT = now;
  if (!manualTime) {
    acc += dt;
    let n = 0;
    while (acc >= STEP && n++ < 6) { step(STEP); acc -= STEP; }
    if (n >= 6) acc = 0;
  }
  render(dt);
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// 菜单背景：敌人在荒原上巡逻
resetGame();
state.mode = 'menu';
requestAnimationFrame(frame);

// ---------------- 测试钩子 ----------------
window.advanceTime = (ms) => {
  manualTime = true;
  const steps = Math.max(1, Math.round(ms / (1000 / 60)));
  for (let i = 0; i < steps; i++) { step(STEP); updateCamera(STEP); }
  render(STEP);
  manualTime = false; lastT = performance.now(); acc = 0;
};
window.render_game_to_text = () => JSON.stringify({
  note: '世界坐标：x 向西为正，z 向北为正，y 向上；玩家初始位于南侧',
  mode: state.mode,
  player: { x: +player.pos.x.toFixed(1), z: +player.pos.z.toFixed(1), heading: +player.heading.toFixed(2), speed: +player.speed.toFixed(1), hp: Math.round(player.hp), ammo: state.ammo, reloading: +state.reloading.toFixed(2), turretYaw: +player.turretWorldYaw.toFixed(2), pitch: +player.pitch.toFixed(2) },
  aim: { x: +state.aim.x.toFixed(1), z: +state.aim.z.toFixed(1), onEnemy: state.aimOnEnemy },
  enemies: enemies.map((e) => ({ x: +e.pos.x.toFixed(1), z: +e.pos.z.toFixed(1), hp: Math.round(e.hp), alive: e.alive, ai: e.ai.state, dist: +e.pos.distanceTo(player.pos).toFixed(1) })),
  shellsActive: shells.filter((s) => s.active).length,
  crates: crates.length,
  score: state.score, kills: state.kills, time: +state.time.toFixed(1), shots: state.shots, hits: state.hits,
});
window.__cam = camera;
window.__game = { state, player, enemies, startGame, CFG, keys, mouse, destroyTank, damageTank };
