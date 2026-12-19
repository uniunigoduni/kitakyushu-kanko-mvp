// 戦時中の門司港（1937〜1945年）：昼、岸壁から兵士と軍馬が船に乗る。夜、空襲を受ける。そのあと、海峡に機雷が落ちる。
// 史料で分かるのは、兵士と軍馬が門司港から戦地へ向かったこと、岸壁一帯に軍馬の水飲み場があったこと、
// 1944年6月16日未明の空襲の機数・時間・被害、1945年3月からの機雷の数まで（docs/史実メモ.md と史跡の解説）。
// 岸壁・倉庫・船・水飲み場の形と場所、人と馬の数、探照灯、飛行機の形・高さ・並び・通り道、爆弾と機雷の落ちた所は想像で、
// 札にも「想像をまじえた再現」と出している。
// 飛行機は、史料の「彦島の方向から」に合わせて南西から来る。高さは実際よりずっと低くして、画面に入るようにしている。
// 模型は、引いた視点でも形が分かるよう、実物より大きく作る（人と馬と飛行機は実物の約 2 倍、船は長さ約 170m ぶん）
import * as THREE from 'three';
import { clamp, smooth } from '../util.js';
import { box, cyl, frustum, roof, hull, lit, painted, merge, solidMaterial, glowMaterial, fleet, yawOf, particles, preset, streaks, beamMaterial } from './parts.js';

const DUR = 44;       // 場面の長さ（秒）
const T_NIGHT = 13.5; // 夜へ移りはじめる
const T_MINE = 31.5;  // 機雷を落とす編隊が出る
const PIN = [130.9581, 33.9438]; // 史跡のピン（data/sites.json の moji_port_war）
const SHIFT = 6;      // 模型の真ん中：ピンから岸壁に沿って南西へ（北東にある駅のまわりに掛からないようにする）
const HALF = 26, QUAY = 7.5, BACK = 4; // 岸壁の模型：長さの半分・海に面した壁・内陸の端（真ん中を通る線からの離れ）
const ALT = 17, V = 14;                // 飛行機の高さ・速さ
const FX = -0.983, FZ = -0.184;        // 飛行機の進む向き（岸壁に沿って北東へ、少し内陸へ）
const VX = V * -FX, SLOPE = FZ / FX;
const X0 = 75;                         // 編隊が t0 に通る所（模型の真ん中から岸壁に沿って南西へ。画面の外）
const NIGHT = { night: 0.8, sun: 0x9db4e6, sky: 0x3a4a6a };

const CAPTIONS = [
  [0, '日中戦争から太平洋戦争にかけて、門司港からは多くの兵士と軍馬が戦地へ向かった'],
  [7.5, '門司市畜産組合は、港の岸壁一帯に、出征する軍馬の水飲み場を造っている'],
  [15, '1944年（昭和19年）6月16日の未明、B29とB24の約24機が門司を襲った'],
  [21.5, '攻撃は約2時間つづき、東郷地区を除く門司の全域に及んだ'],
  [27.5, '死者33人を含む262人が死傷し、全壊19戸を含む233戸が壊れた。1945年6月にも門司は空襲を受けている'],
  [34, '1945年3月から、アメリカ軍は関門海峡に機雷を落とした。その数は約4,700個で、全国に落とされた約1万1千個の半数近くにあたる'],
];

// 編隊（3 機ずつ）：t0 に X0 を通る。zc は、模型の真ん中の横を通るときの海の側への離れ。drop は落とすもの
// 空襲は 8 編隊で 24 機（史料の「約24機」に合わせた）。機雷は 2 編隊
const VICS = [
  { t0: 16, zc: -6, alt: ALT, drop: 'bomb' }, { t0: 16.9, zc: 12, alt: ALT + 1, drop: 'bomb' }, { t0: 17.4, zc: -26, alt: ALT + 1.2, drop: 'bomb' }, { t0: 18.5, zc: -44, alt: ALT + 2, drop: 'bomb' },
  { t0: 21.2, zc: 3, alt: ALT, drop: 'bomb' }, { t0: 22, zc: -16, alt: ALT + 1, drop: 'bomb' }, { t0: 22.7, zc: -36, alt: ALT + 1.2, drop: 'bomb' }, { t0: 23.6, zc: 22, alt: ALT + 2, drop: 'bomb' },
  { t0: T_MINE, zc: 30, alt: 13, drop: 'mine' }, { t0: T_MINE + 1.1, zc: 50, alt: 13.6, drop: 'mine' },
];
const WING = [[0, 0], [4.6, 4.4], [4.6, -4.4]]; // 先頭と、うしろの左右

// ---------- 場所（地図の座標。x 東・z 南、1 = 10m） ----------
// 模型の座標：真ん中 O から、岸壁に沿って南西へ x、海の側（北西）へ z。1944 年の海岸線は、ピンのまわりで北東から南西へ延びている
let site = null;
function locate(geo) {
  if (site) return site;
  const [px, pz] = geo.toXZ(PIN[0], PIN[1]);
  const n = Math.hypot(0.88, 0.47);
  const AL = [-0.88 / n, 0.47 / n], SEA = [-0.47 / n, -0.88 / n];
  site = { O: [px + AL[0] * SHIFT, pz + AL[1] * SHIFT], AL, SEA };
  return site;
}
const pt = (s, x, z = 0) => [s.O[0] + s.AL[0] * x + s.SEA[0] * z, s.O[1] + s.AL[1] * x + s.SEA[1] * z];

// 構図：t 秒になったら、move 秒かけて移る。見る向きは、内陸の側（海の真向かい）から南西へ deg 度まわった空。
// 真ん中は模型の座標の (x, z) の地面、映す範囲は横 w・縦 h
const POLAR = 1.0;
function camera(world) {
  const s = locate(world.geo);
  const az = (deg) => { const r = (deg * Math.PI) / 180, c = Math.cos(r), n = Math.sin(r); return Math.atan2(-s.SEA[0] * c + s.AL[0] * n, -s.SEA[1] * c + s.AL[1] * n); };
  const shot = (t, deg, x, z, w, h, move = 3.2) => { const p = pt(s, x, z); return { t, target: [p[0], 0, p[1]], polar: POLAR, azimuth: az(deg), fit: { w, h }, move }; };
  const narrow = (world?.size.W ?? 1000) < 560;
  return narrow ? [
    shot(0, -24, 5.5, 3.5, 19, 15),         // 岸壁の船と、乗りこむ列（南西の山が手前に入らないよう、北東の側から見る）
    shot(7, 38, 16.5, -0.6, 11, 10),        // 水飲み場の軍馬
    shot(13, -8, 0, -8, 46, 50, 3.6),       // 夜。編隊が来る
    shot(26.5, -14, -4, -12, 40, 44, 3.6),  // 燃える町
    shot(32.5, 0, 0, 36, 62, 66, 3.6),      // 海峡に落ちる機雷
  ] : [
    shot(0, 32, 4, 3.5, 30, 13),
    shot(7, 38, 15, 0, 17, 9.5),
    shot(13, 8, 0, -10, 100, 52, 3.6),
    shot(26.5, -14, -4, -12, 74, 40, 3.6),
    shot(32.5, 0, 0, 36, 110, 58, 3.6),
  ];
}

// ---------- 形 ----------
const CONCRETE = 0x9c988b, FACE = 0x77726a, PAD = 0x9a917a, BRICK = 0x8a5846, SHEDROOF = 0x4a4d50, DOOR = 0x3a3230;
const KHAKI = 0x6f6a42, CAP = 0x55522f, CRATE = 0x8d7448, IRON = 0x2a2b2e, WOOD = 0x6b5a45;
const HORSE = [0x5b3a24, 0x3a2a1e, 0x70492b, 0x2b2420, 0x7a5a3a];
const SHIP_X = 5, SHIP_Z = QUAY + 1.3, DECK = 0.9, GANG = 7.2; // 船の真ん中・甲板の高さ・渡り板の場所
const TROUGH_X = 17, TROUGH_Z = -2.2;

// 馬（x が前、y = 0 が地面）。drink は、水を飲んで首を下げている姿
function horse(g, x, y, z, yaw, col, drink) {
  const p = [box(0.46, 0.2, 0.15, col, 0, 0.22, 0), box(0.04, 0.16, 0.04, 0x1c1714, -0.24, 0.2, 0)];
  for (const lx of [-0.17, 0.17]) for (const lz of [-0.05, 0.05]) p.push(box(0.05, 0.22, 0.05, col, lx, 0, lz));
  if (drink) p.push(box(0.2, 0.1, 0.1, col, 0.33, 0.2, 0), box(0.14, 0.1, 0.09, col, 0.46, 0.13, 0));
  else p.push(box(0.11, 0.24, 0.1, col, 0.25, 0.32, 0), box(0.2, 0.1, 0.09, col, 0.36, 0.5, 0));
  for (const q of p) g.push(q.rotateY(yaw).translate(x, y, z));
}

// 輸送船（x が船首、y = 0 が水面）
function shipGeom() {
  const g = [hull(17, 2.3, 1.5, 0x4b5057, 0x756b5a, { bow: 0.5, stern: 0.28, sheer: 0.22, draft: 0.4 })];
  g.push(box(4.2, 0.7, 1.8, 0x8d9194, -0.8, DECK, 0), box(2.8, 0.6, 1.5, 0x9da1a3, -0.5, DECK + 0.7, 0), box(1.5, 0.45, 1.3, 0x9da1a3, 0.1, DECK + 1.3, 0));
  g.push(box(1.53, 0.13, 1.33, 0x1e2327, 0.1, DECK + 1.48, 0)); // 船橋の窓
  g.push(cyl(0.42, 0.38, 1.5, 0x25272a, -1.3, DECK + 1.3, 0, 12));
  for (const [x, len] of [[4.3, 3.2], [-5.2, 3.0]]) {
    g.push(cyl(0.06, 0.035, len, WOOD, x, DECK, 0, 6));
    for (const sx of [-1, 1]) g.push(painted(new THREE.BoxGeometry(2.4, 0.05, 0.05).rotateZ(sx * 0.6).translate(x + sx * 1.0, DECK + 1.05, 0), WOOD)); // 荷を吊る腕
  }
  for (const [x, w] of [[2.5, 2.2], [6.0, 1.3], [-3.7, 1.6], [-6.4, 1.2]]) g.push(box(w, 0.16, 1.2, 0x3b3e41, x, DECK, 0)); // 荷の口
  return merge(g);
}

// 岸壁・倉庫・船・水飲み場（いつもある物）。y0 は岸壁の上の高さ、gy(x, z) は地面の高さ
function portGeom(rand, y0, gy) {
  const g = [];
  g.push(frustum(2 * HALF + 3, y0 + 1.55, 6, 0.93, PAD, 0, -1.6, -BACK - 1)); // 内陸の側は、地面へなだらかにつなぐ
  g.push(box(2 * HALF, y0 + 1.6, QUAY + BACK, CONCRETE, 0, -1.6, (QUAY - BACK) / 2), box(2 * HALF + 0.1, y0 + 1.5, 0.16, FACE, 0, -1.6, QUAY + 0.02));
  for (let x = -HALF + 2; x <= HALF - 2; x += 4) g.push(cyl(0.11, 0.09, 0.2, IRON, x, y0, QUAY - 0.45));
  // 岸壁の線路と貨車
  for (const z of [-3.1, -3.42]) g.push(box(2 * HALF - 1, 0.03, 0.05, IRON, 0, y0, z));
  for (let i = 0; i < 6; i++) g.push(box(1.25, 0.42, 0.4, i % 3 ? 0x4a3a30 : 0x3c3f42, -21 + i * 1.42, y0 + 0.1, -3.26), box(1.05, 0.1, 0.3, IRON, -21 + i * 1.42, y0 + 0.02, -3.26));
  // 倉庫 3 棟（岸壁のうしろ）
  for (const x of [-18.5, -5.5, 19.5]) {
    const w = 11.5, d = 3.8, zc = -BACK - 5.2;
    let y = y0;
    for (let i = -1; i <= 1; i++) for (const k of [-1, 1]) y = Math.max(y, gy(x + (i * w) / 2, zc + (k * d) / 2) + 0.04);
    g.push(frustum(w + 1.6, y + 1.6, d + 1.6, 0.93, PAD, x, -1.6, zc));
    g.push(box(w, 1.3, d, BRICK, x, y, zc), roof(w + 0.3, d + 0.4, 0.8, SHEDROOF, { x, y0: y + 1.3, z: zc }));
    for (let i = 0; i < 4; i++) for (const k of [-1, 1]) g.push(box(1.1, 0.85, 0.05, DOOR, x + (i - 1.5) * 2.7, y, zc + k * (d / 2 + 0.01)));
  }
  // 積んだ荷
  for (let i = 0; i < 5; i++) for (let j = 0; j < 3; j++) {
    const n = 1 + Math.floor(rand() * 2.4);
    for (let k = 0; k < n; k++) g.push(box(0.62, 0.42, 0.5, k % 2 ? 0x7d6540 : CRATE, -23 + i * 0.8, y0 + k * 0.42, 4 + j * 0.65));
  }
  // 軍馬の水飲み場（石の水槽）
  g.push(box(9, 0.2, 0.44, 0x8f8b80, TROUGH_X, y0, TROUGH_Z), box(8.7, 0.03, 0.28, 0x5f93a6, TROUGH_X, y0 + 0.19, TROUGH_Z));
  // 船と渡り板
  g.push(shipGeom().translate(SHIP_X, 0, SHIP_Z));
  const run = 1.45, rise = DECK - y0;
  g.push(painted(new THREE.BoxGeometry(0.3, 0.05, Math.hypot(run, rise)).rotateX(-Math.atan2(rise, run)).translate(GANG, (DECK + y0) / 2 + 0.02, QUAY - 0.9 + run / 2), WOOD));
  return merge(g);
}

// 昼だけいるもの：並んで待つ兵士、水を飲む馬と引かれていく馬、甲板の兵士
function dayGeom(rand, y0) {
  const g = [];
  const man = (x, y, z, c = KHAKI) => g.push(box(0.13, 0.3, 0.13, c, x, y, z), box(0.12, 0.06, 0.12, CAP, x, y + 0.3, z));
  for (const bx of [-11, -6.2, -1.4]) for (let i = 0; i < 10; i++) for (let j = 0; j < 6; j++) man(bx + (i - 4.5) * 0.36, y0, 3.3 + j * 0.36, (i + j) % 7 ? KHAKI : 0x64603c);
  for (let i = 0; i < 11; i++) {
    const x = TROUGH_X - 4 + i * 0.8;
    horse(g, x, y0, TROUGH_Z + 0.5, Math.PI / 2, HORSE[Math.floor(rand() * HORSE.length)], true);
    if (i % 2 === 0) man(x + 0.36, y0, TROUGH_Z + 0.8);
  }
  for (let i = 0; i < 5; i++) {
    const x = 10.6 + i * 1.25;
    horse(g, x, y0, 3.2, Math.PI, HORSE[Math.floor(rand() * HORSE.length)], false);
    man(x - 0.5, y0, 3.2 + 0.18);
  }
  for (let i = 0; i < 34; i++) man(SHIP_X + 0.9 + rand() * 3.1, DECK + (rand() < 0.3 ? 0.16 : 0), SHIP_Z - 0.95 + rand() * 0.5);
  return merge(g);
}

// 爆撃機（x が前）。夜の空で形が分かるよう、光の当たり方によらない薄い色で塗る
function planeGeom() {
  const c = [0.3, 0.33, 0.39], d = [0.22, 0.24, 0.29];
  const g = [
    lit(new THREE.CylinderGeometry(0.3, 0.3, 4, 8).rotateZ(Math.PI / 2), c),
    lit(new THREE.ConeGeometry(0.3, 0.8, 8).rotateZ(-Math.PI / 2).translate(2.4, 0, 0), c),
    lit(new THREE.ConeGeometry(0.3, 1.3, 8).rotateZ(Math.PI / 2).translate(-2.65, 0, 0), c),
    lit(new THREE.BoxGeometry(1.2, 0.09, 8.6).translate(0.4, 0.05, 0), d),
    lit(new THREE.BoxGeometry(0.7, 0.07, 3).translate(-2.8, 0.1, 0), d),
    lit(new THREE.BoxGeometry(1.0, 1.0, 0.08).translate(-2.8, 0.55, 0), c),
  ];
  for (const z of [-2.7, -1.35, 1.35, 2.7]) g.push(lit(new THREE.CylinderGeometry(0.17, 0.17, 1.1, 6).rotateZ(Math.PI / 2).translate(1.1, 0, z), c));
  return merge(g);
}
// 落下傘の付いた機雷（y = 0 が機雷の下）
function mineGeom() {
  return merge([
    lit(new THREE.SphereGeometry(0.85, 10, 5, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 1.45, 0), [0.6, 0.6, 0.56]),
    lit(new THREE.CylinderGeometry(0.16, 0.16, 0.7, 8).translate(0, 0.35, 0), [0.1, 0.1, 0.11]),
  ]);
}

function build(ctx) {
  const { geo, rand } = ctx;
  const s = locate(geo);
  const { O, AL, SEA } = s;
  const wx = (x, z) => O[0] + AL[0] * x + SEA[0] * z, wz = (x, z) => O[1] + AL[1] * x + SEA[1] * z;
  const gy = (x, z) => geo.groundAt(wx(x, z), wz(x, z));
  const group = new THREE.Group();
  const local = new THREE.Group(); // 模型の座標で置くもの
  local.position.set(O[0], 0, O[1]);
  local.rotation.y = yawOf(AL[0], AL[1]);
  group.add(local);
  const mat = solidMaterial(), flat = glowMaterial();
  const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _v = new THREE.Vector3(), _d = new THREE.Vector3();
  const UP = new THREE.Vector3(0, 1, 0);

  // 岸壁の上の高さ（岸壁の下の地面でいちばん高い所。高くなりすぎないようにする）
  let y0 = 0.45;
  for (let x = -HALF; x <= HALF; x += 2) for (let z = -BACK; z <= QUAY; z += 1.5) y0 = Math.max(y0, gy(x, z) + 0.04);
  y0 = Math.min(y0, 0.8);

  const port = new THREE.Mesh(portGeom(rand, y0, gy), mat);
  port.castShadow = true;
  port.receiveShadow = true;
  const day = new THREE.Mesh(dayGeom(rand, y0), mat);
  day.castShadow = true;
  local.add(port, day);

  // 乗りこむ列：岸壁を北東から歩いてきて、渡り板を上がる
  const N_ROW = 80, GAP = 0.483, WALK = 0.75;
  const L1 = GANG + 25, L2 = QUAY - 0.9 - 1.6, L3 = 1.45, PATH = L1 + L2 + L3;
  const column = fleet(merge([box(0.13, 0.3, 0.13, KHAKI), box(0.12, 0.06, 0.12, CAP, 0, 0.3, 0)]), mat, N_ROW * 2);
  column.mesh.castShadow = true;
  local.add(column.mesh);

  // 飛行機・機雷・探照灯
  const planeAt = (i, t, out) => {
    const vic = VICS[Math.floor(i / 3)], w = WING[i % 3];
    const x = X0 + w[0] - VX * (t - vic.t0);
    return out.set(x, vic.alt + (i % 3 ? 0.5 : 0), vic.zc + w[1] + SLOPE * x);
  };
  const N_PLANE = VICS.length * 3;
  const planes = fleet(planeGeom(), flat, N_PLANE);
  const mines = fleet(mineGeom(), flat, 12);
  local.add(planes.mesh, mines.mesh);
  const PLANE_YAW = yawOf(FX, FZ);
  const drops = [];
  VICS.forEach((vic, v) => WING.forEach((w, k) => {
    const n = vic.drop === 'bomb' ? 4 : 2;
    for (let j = 0; j < n; j++) {
      const xr = vic.drop === 'bomb' ? 42 - 11 * j - rand() * 6 : 34 - 17 * j - rand() * 9;
      drops.push({ t: vic.t0 + (X0 + w[0] - xr) / VX, i: v * 3 + k, kind: vic.drop });
    }
  }));
  drops.sort((p, q) => p.t - q.t);
  let nextDrop = 0;
  const M = [];

  const BEAMS = [[-24, -16, 0.5, [0, 4, 8]], [22, -22, 1.0, [2, 6, 9]], [-2, -40, 0.8, [1, 5, 7]]].map(([x, z, az, track]) => { // 追う編隊の番号
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(5, 0.25, 90, 20, 1, true).translate(0, 45, 0), beamMaterial([0.6, 0.7, 0.9]));
    const y = Math.max(0, gy(x, z)) + 0.3;
    mesh.position.set(x, y, z);
    mesh.frustumCulled = false;
    mesh.visible = false;
    mesh.renderOrder = 3;
    local.add(mesh);
    return { mesh, x, y, z, az, track, dir: new THREE.Vector3(0, 1, 0), init: false };
  });

  // 粒と筋：煙、炎、水しぶき、落ちていく爆弾
  const smoke = particles(ctx, { max: 700, kind: 'puff' });
  const fire = particles(ctx, { max: 520, kind: 'soft', additive: true });
  const spray = particles(ctx, { max: 260, kind: 'soft', lit: false });
  const bombs = streaks(ctx, { max: 80 });
  group.add(smoke.points, fire.points, spray.points, bombs.lines);
  const FUNNEL = preset({ life: [2.4, 4.2], size: [0.5, 2.6], col: [[0.2, 0.2, 0.22], [0.55, 0.55, 0.58]], a: 0.5, drag: 0.9, rise: 0.4, fin: 0.08, fout: 0.45, wind: 0.7, spin: 0.3 });
  const FLAME = preset({ life: [0.5, 1.0], size: [2.6, 0.7], col: [[1.9, 1.0, 0.3], [1.4, 0.3, 0.05]], a: 0.7, drag: 1.2, rise: 2.2, fin: 0.1, fout: 0.4, wind: 0.5, spin: 0.6 });
  const FLASH = preset({ life: [0.22, 0.34], size: [3, 9], col: [[2.4, 1.9, 1.1], [1.6, 0.6, 0.15]], a: 0.9, drag: 0, fin: 0.05, fout: 0.3, wind: 0, spin: 0 });
  const SPARK = preset({ life: [0.5, 1.0], size: [1.2, 0.3], col: [[1.8, 1.3, 0.6], [1.2, 0.5, 0.1]], a: 0.9, drag: 1.2, rise: -6, fin: 0.05, fout: 0.4, wind: 0.2, spin: 0 });
  const BLAST = preset({ life: [1.6, 3], size: [1.4, 5], col: [[0.3, 0.26, 0.24], [0.22, 0.22, 0.24]], a: 0.55, drag: 1.4, rise: 0.3, fin: 0.06, fout: 0.4, wind: 1, spin: 0.4 });
  const FSMOKE = preset({ life: [3.5, 6.5], size: [1.6, 7.5], col: [[0.36, 0.2, 0.13], [0.2, 0.2, 0.22]], a: 0.5, drag: 0.5, rise: 0.5, fin: 0.1, fout: 0.4, wind: 1.1, spin: 0.3 });
  const SPLASH = preset({ life: [0.8, 1.3], size: [0.9, 2.8], col: [[0.56, 0.62, 0.7], [0.42, 0.5, 0.6]], a: 0.6, drag: 1.2, rise: -7, fin: 0.08, fout: 0.4, wind: 0, spin: 0.3 });
  const fires = [];
  let funnelAcc = 0, night = false;

  // 爆弾が着く高さ。岸壁の模型の上は岸壁、その年の陸は地面、ほかは海
  const floorAt = (x, z) => {
    const dx = x - O[0], dz = z - O[1], lx = dx * AL[0] + dz * AL[1], lz = dx * SEA[0] + dz * SEA[1];
    if (Math.abs(lx) < HALF && lz > -BACK && lz < QUAY) return y0;
    return ctx.land(x, z) ? Math.max(0.05, geo.groundAt(x, z)) : 0.02;
  };
  const splash = (x, z, n) => {
    for (let k = 0; k < n; k++) { const a = rand() * 6.283, r = rand() * 0.9; spray.emit(SPLASH, x, 0.2, z, Math.cos(a) * r, 5 + rand() * 4, Math.sin(a) * r); }
  };
  function boom(x, y, z) {
    if (y < 0.04) { splash(x, z, 12); return; }
    fire.emit(FLASH, x, y + 0.8, z);
    for (let k = 0; k < 12; k++) { const a = rand() * 6.283, r = 2 + rand() * 4; fire.emit(SPARK, x, y + 0.4, z, Math.cos(a) * r, 3 + rand() * 5, Math.sin(a) * r); }
    for (let k = 0; k < 5; k++) smoke.emit(BLAST, x + rand() - 0.5, y + 0.5, z + rand() - 0.5, (rand() - 0.5) * 2, 1.5 + rand() * 2, (rand() - 0.5) * 2);
    if (fires.length < 14 && fires.every((f) => (f.x - x) ** 2 + (f.z - z) ** 2 > 30)) fires.push({ x, y, z, k: 0.7 + rand() * 0.6, acc: 0, acc2: 0 });
  }

  function update(t, dt) {
    // 昼：乗りこむ列。夜になったら、人と馬はいなくなる
    const isDay = t < T_NIGHT + 1.6;
    day.visible = column.mesh.visible = isDay;
    if (isDay) {
      for (let r = 0; r < N_ROW; r++) {
        const d = (r * GAP + WALK * t) % PATH;
        for (let f = 0; f < 2; f++) {
          const o = f ? 0.17 : -0.17;
          if (d < L1) column.set(r * 2 + f, -25 + d, y0, 1.6 + o);
          else if (d < L1 + L2) column.set(r * 2 + f, GANG + o * 0.6, y0, 1.6 + (d - L1));
          else { const q = (d - L1 - L2) / L3; column.set(r * 2 + f, GANG + o * 0.6, y0 + (DECK - y0) * q + 0.04, QUAY - 0.9 + q * L3); }
        }
      }
      column.done();
    }
    if (!night && t >= T_NIGHT) { night = true; ctx.look(NIGHT, 2.8); }
    const nk = smooth(clamp((t - T_NIGHT - 0.6) / 2.4, 0, 1));

    // 飛行機
    for (let i = 0; i < N_PLANE; i++) {
      const u = t - VICS[Math.floor(i / 3)].t0;
      if (u < 0 || u > 13.5) { planes.hide(i); continue; }
      planeAt(i, t, _a);
      planes.set(i, _a.x, _a.y, _a.z, PLANE_YAW);
    }
    planes.done();

    // 落とす：爆弾は筋、機雷は落下傘
    while (nextDrop < drops.length && drops[nextDrop].t <= t) {
      const ev = drops[nextDrop++];
      planeAt(ev.i, ev.t, _a);
      if (ev.kind === 'mine') { if (M.length < 12) M.push({ t: ev.t, x: _a.x, y: _a.y, z: _a.z, n: M.length, wet: false }); continue; }
      bombs.fire({
        p: _b.set(wx(_a.x, _a.z), _a.y - 0.4, wz(_a.x, _a.z)),
        v: _v.set((AL[0] * FX + SEA[0] * FZ) * V, -0.5, (AL[1] * FX + SEA[1] * FZ) * V),
        len: 1.0, g: 11, life: 5, c: [0.78, 0.8, 0.84, 0.9], floor: floorAt, hit: boom,
      });
    }
    for (const m of M) {
      if (m.wet) continue;
      const u = t - m.t, y = m.y - 0.6 - 2.5 * u;
      const x = m.x - (VX * 0.5 * (1 - Math.exp(-1.2 * u))) / 1.2 + 0.35 * Math.sin(u * 1.7 + m.n);
      if (y <= 0.25) { m.wet = true; mines.hide(m.n); splash(wx(x, m.z), wz(x, m.z), 16); continue; }
      mines.set(m.n, x, y, m.z, 0, 0.12 * Math.sin(u * 1.7 + m.n), 0, 0.15 + 0.85 * smooth(clamp(u / 0.9, 0, 1)));
    }
    mines.done();

    // 探照灯：近くを飛ぶ先頭の機を追う。いないときは、空をゆっくり掃く
    BEAMS.forEach((b, n) => {
      let hit = false;
      for (const v of b.track) {
        if (t - VICS[v].t0 < 0.8) continue;
        planeAt(v * 3, t, _a);
        if (Math.abs(_a.x) < 62) { hit = true; break; }
      }
      if (hit) _d.set(_a.x - b.x, _a.y - b.y, _a.z - b.z).normalize();
      else {
        const az = b.az + 0.55 * Math.sin(t * 0.33 + n * 2.1), ps = 0.62 + 0.2 * Math.sin(t * 0.27 + n);
        _d.set(Math.sin(ps) * Math.cos(az), Math.cos(ps), Math.sin(ps) * Math.sin(az));
      }
      if (!b.init) { b.dir.copy(_d); b.init = true; } else if (dt > 0) b.dir.lerp(_d, 1 - Math.exp(-2.6 * dt)).normalize();
      b.mesh.quaternion.setFromUnitVectors(UP, b.dir);
      b.mesh.material.uniforms.uA.value = nk * 0.8;
      b.mesh.visible = nk > 0.01;
    });

    if (dt > 0) {
      // 船の煙突の煙
      funnelAcc += 3.5 * dt;
      while (funnelAcc >= 1) {
        funnelAcc -= 1;
        smoke.emit(FUNNEL, wx(SHIP_X - 1.3, SHIP_Z), DECK + 2.9, wz(SHIP_X - 1.3, SHIP_Z), (rand() - 0.5) * 0.3, 1.2 + rand() * 0.6, (rand() - 0.5) * 0.3);
      }
      // 燃えつづける火
      for (const f of fires) {
        f.acc += 9 * f.k * dt;
        while (f.acc >= 1) { f.acc -= 1; fire.emit(FLAME, f.x + (rand() - 0.5) * 1.6, f.y + 0.5, f.z + (rand() - 0.5) * 1.6, (rand() - 0.5) * 0.6, 1.2 + rand() * 1.4, (rand() - 0.5) * 0.6); }
        f.acc2 += 2.6 * f.k * dt;
        while (f.acc2 >= 1) { f.acc2 -= 1; smoke.emit(FSMOKE, f.x + (rand() - 0.5) * 1.2, f.y + 1.6, f.z + (rand() - 0.5) * 1.2, (rand() - 0.5) * 0.5, 1.6 + rand(), (rand() - 0.5) * 0.5); }
      }
    }
    // 火の明かり（地図に 2 つ置いてある光を使う）
    ctx.glow.forEach((l, n) => {
      const f = fires[n === 0 ? 0 : 3];
      if (!f) return;
      l.position.set(f.x, f.y + 2.5, f.z);
      l.intensity = 220 * (0.8 + 0.2 * Math.sin(t * 13 + n * 2));
    });
    bombs.update(dt);
    smoke.update(dt);
    fire.update(dt);
    spray.update(dt);
  }

  return {
    group, update,
    hole: { a: pt(s, -19, -2.2), b: pt(s, 19, -2.2), r: 11 },
    dispose() { smoke.dispose(); fire.dispose(); spray.dispose(); bombs.dispose(); },
  };
}

export default { captions: CAPTIONS, duration: DUR, still: 24, look: {}, camera, build };
