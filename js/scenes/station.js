// 門司駅（今の門司港駅）の駅舎の完成（1914年）：線路の終わりに建つ駅舎へ、汽車が着く。
// はじめは駅舎を正面の側から映し、汽車が来たら内陸の側（南東）へまわって、線路を横から見下ろす。奥が海。
// 史料で分かるのは、建った年・場所・設計者・様式・中央部が 2 階建てであることまで（docs/史実メモ.md と史跡の解説）。
// 駅舎の細かい形・ホームの数と長さ・汽車の形と両数・人の数は想像で、札にも「想像をまじえた再現」と出している。
// 屋根の色は建ったばかりの石の板の色にして、あとの年に付いたもの（正面の時計など）は作らない。
// ホームの屋根は海の側だけにして、内陸の側から汽車が見えるようにしている。
// 模型は、引いた視点でも形が分かるよう、実物より大きく作る（駅舎の幅は約 127m ぶん、機関車と炭水車で約 53m ぶん）
import * as THREE from 'three';
import { clamp, smooth } from '../util.js';
import { railCurve } from '../map/props.js';
import { box, cyl, frustum, roof, painted, merge, solidMaterial, yawOf, particles, preset } from './parts.js';

const DUR = 34;     // 場面の長さ（秒）
const T_GO = 2;     // 汽車が動きだす（はじめから走っていて、この時刻から速さを落としていく）
const T_STOP = 23;  // 汽車が止まる
const S_FAR = 46, S_STOP = 2.4; // 機関車の先頭の、線路の終わりからの道のり（はじめ・止まる所）
const TRACK = 70;   // 模型の線路を敷く長さ（線路の終わりから）
const PLAT = 14;    // ホームの長さ

const CAPTIONS = [
  [0, '1914年（大正3年）2月。門司駅の2代目の駅舎が完成した。今の門司港駅の建物である'],
  [8, '1891年に開業した駅は、門司港地区の発展にあわせて、約200m西のこの場所に建て直された'],
  [17, '設計は鉄道院九州鉄道管理局の工務課。ネオ・ルネッサンス風で、中央部は「門」をイメージした2階建てになっている'],
  [26, '九州の玄関口にあたる駅だった。1942年、関門トンネルの開通にともなって「門司港駅」に名前が変わる'],
];

// ---------- 場所（地図の座標。x 東・z 南、1 = 10m） ----------
// 線路の終わり E・線路が延びる向き DIR（ホームの長さぶんの弦の向き）・内陸の側 IN。場面を組み立てる前（構図を決めるとき）にも使う
let site = null;
function locate(geo) {
  if (site) return site;
  const curve = railCurve(geo);
  curve.arcLengthDivisions = 3000;
  const L = curve.getLength();
  const e = curve.getPointAt(0), p = curve.getPointAt(PLAT / L);
  const l = Math.hypot(p.x - e.x, p.z - e.z);
  const DIR = [(p.x - e.x) / l, (p.z - e.z) / l];
  let IN = [-DIR[1], DIR[0]], side = 1; // side：駅舎の模型の ＋x が内陸を向くなら 1、海を向くなら −1
  if (IN[0] + IN[1] < 0) { IN = [-IN[0], -IN[1]]; side = -1; } // 海は北西にあるので、南東を向くほうが内陸
  site = { curve, L, E: [e.x, e.z], DIR, IN, side };
  return site;
}
const pt = (s, d, q = 0) => [s.E[0] + s.DIR[0] * d + s.IN[0] * q, s.E[1] + s.DIR[1] * d + s.IN[1] * q];

// 構図：t 秒になったら、move 秒かけて移る。見る向きは、駅舎の正面の真向かいから内陸の側へ deg 度まわった空。
// 真ん中は線路の終わりから線路に沿って d・内陸へ q の地面、映す範囲は横 w・縦 h
const POLAR = 1.02;
function camera(world) {
  const s = locate(world.geo);
  const az = (deg) => { const r = (deg * Math.PI) / 180, c = Math.cos(r), n = Math.sin(r); return Math.atan2(-s.DIR[0] * c + s.IN[0] * n, -s.DIR[1] * c + s.IN[1] * n); };
  const shot = (t, deg, d, q, w, h, move = 3.2) => { const p = pt(s, d, q); return { t, target: [p[0], 0, p[1]], polar: POLAR, azimuth: az(deg), fit: { w, h }, move }; };
  const narrow = (world?.size.W ?? 1000) < 560;
  return narrow ? [
    shot(0, 28, -0.4, -1.2, 14, 9),         // 駅舎の正面
    shot(6.5, 60, 27, 0, 17, 14),           // 汽車が来る（狭い画面では、汽車を追って 3 回に分けて寄る）
    shot(11.5, 60, 17, 0, 17, 14, 4),
    shot(16.5, 60, 9, 0, 17, 14, 4.5),      // ホームへ入る
    shot(25, 48, 0.5, -1.2, 15, 12, 4),     // 駅舎と、止まった汽車
  ] : [
    shot(0, 28, -0.4, -1.2, 15, 9.5),
    shot(6.5, 60, 15, 0, 46, 15, 3.6),
    shot(16, 60, 7.5, 0, 27, 11.5, 3.6),
    shot(25, 45, 0.5, -1.5, 17, 11, 4),
  ];
}

// ---------- 形 ----------
const WALL = 0xdccfb1, BASE = 0x8d8372, SLATE = 0x3b4046, TOP = 0x4c5158, CORNICE = 0xe3dac1, GLASS = 0x27303a, SHED = 0x4d5155, STONE = 0x9c9584, GRAVEL = 0xb3a98a;
const BLACK = 0x1b1c1e, IRON = 0x2a2b2e, WHEEL = 0x5a201a, BRASS = 0xb38d3c, COACH = 0x5a3a25, COACH_ROOF = 0x2c2c2f;
const at0 = (g, x, y, z, ry = 0) => (ry ? g.rotateY(ry) : g).translate(x, y, z);
const xcyl = (r, len, color, x, y, z, seg = 10) => painted(new THREE.CylinderGeometry(r, r, len, seg).rotateZ(Math.PI / 2).translate(x, y, z), color);
const wheel = (r, color, x, z) => painted(new THREE.CylinderGeometry(r, r, 0.07, 12).rotateX(Math.PI / 2).translate(x, r, z), color);

// 駅舎とホーム。駅舎の正面が ＋z、線路は −z へ延びる。原点は線路の終わり、y = 0 が地面
function stationGeom(rand, side) {
  const g = [];
  const Z = 2.7; // 駅舎の真ん中
  // 地面（駅舎とホームの下。まわりの地面のでこぼこを隠す）
  g.push(frustum(15.5, 1.2, 9.03, 0.93, GRAVEL, 0, -1.2, Z + 0.9), frustum(4.0, 1.2, (PLAT + 1.6) / 0.9, 0.9, GRAVEL, 0, -1.2, -PLAT / 2));
  // 中央部（2 階建て）とマンサード屋根
  g.push(box(5.6, 0.22, 2.7, BASE, 0, 0, Z), box(5.5, 2.1, 2.6, WALL, 0, 0.22, Z));
  g.push(box(5.7, 0.09, 2.8, CORNICE, 0, 2.32, Z), frustum(5.7, 0.85, 2.8, 0.8, SLATE, 0, 2.41, Z), box(4.4, 0.07, 2.1, TOP, 0, 3.26, Z));
  // 「門」の形：正面の両わきを前へ出して高くし、あいだに車寄せのひさしを渡す
  for (const sx of [-1, 1]) {
    g.push(box(1.35, 2.55, 0.5, WALL, sx * 2.1, 0.22, Z + 1.45), frustum(1.45, 0.6, 0.6, 0.6, SLATE, sx * 2.1, 2.77, Z + 1.45));
    for (const y of [0.55, 1.6]) g.push(box(0.55, 0.62, 0.04, GLASS, sx * 2.1, y, Z + 1.71));
  }
  g.push(box(2.9, 0.08, 1.0, SHED, 0, 1.12, Z + 1.75));
  for (const x of [-1.35, -0.45, 0.45, 1.35]) g.push(box(0.07, 1.12, 0.07, IRON, x, 0, Z + 2.18));
  for (const x of [-0.9, 0, 0.9]) g.push(box(0.5, 0.6, 0.04, GLASS, x, 1.5, Z + 1.31), box(0.56, 0.78, 0.04, GLASS, x, 0.24, Z + 1.31));
  // 屋根の正面の小屋根と窓
  g.push(box(1.1, 0.62, 0.3, WALL, 0, 2.41, Z + 1.2), at0(roof(0.5, 1.3, 0.3, SLATE), 0, 3.03, Z + 1.2, Math.PI / 2), box(0.5, 0.36, 0.04, GLASS, 0, 2.52, Z + 1.36));
  // 両翼（1 階建て）
  for (const sx of [-1, 1]) {
    const x = sx * 4.55;
    g.push(box(3.6, 0.2, 2.3, BASE, x, 0, Z), box(3.5, 1.15, 2.2, WALL, x, 0.2, Z), roof(3.8, 2.6, 0.75, SLATE, { hip: 0.2, x, y0: 1.35, z: Z }));
    for (let i = 0; i < 4; i++) g.push(box(0.42, 0.6, 0.04, GLASS, x + (i - 1.5) * 0.8, 0.5, Z + 1.11), box(0.42, 0.6, 0.04, GLASS, x + (i - 1.5) * 0.8, 0.5, Z - 1.11));
  }
  for (let i = 0; i < 6; i++) g.push(box(0.42, 0.55, 0.04, GLASS, (i - 2.5) * 0.85, 1.5, Z - 1.31));
  // 駅舎とホームをつなぐ屋根、車止め
  g.push(box(6.4, 0.08, 1.7, SHED, 0, 1.3, 0.75));
  for (const x of [-3, -1.5, 1.5, 3]) g.push(box(0.07, 1.3, 0.07, IRON, x, 0, 0.1));
  g.push(box(0.56, 0.3, 0.14, 0x8c1f18, 0, 0.05, 0.25));
  // ホーム 2 本。上家は海の側のホームだけ（内陸の側から見る汽車を隠さない）
  for (const sx of [-1, 1]) {
    const x = sx * 1.0;
    g.push(box(0.9, 0.2, PLAT + 1.2, STONE, x, 0, -PLAT / 2 + 0.6));
    if (sx !== side) {
      g.push(at0(roof(PLAT - 1.5, 1.15, 0.22, SHED), x, 1.33, -PLAT / 2 + 0.6, Math.PI / 2));
      for (let z = 0.4; z > -PLAT + 1.6; z -= 1.55) g.push(box(0.07, 1.05, 0.07, IRON, x, 0.2, z));
    }
    // ホームの人（いることだけ分かればよい）
    for (let i = 0; i < 13; i++) {
      const c = [0x2c3140, 0x3d3128, 0x4a2f2a, 0x55524a, 0x1f2a33][Math.floor(rand() * 5)];
      g.push(box(0.13, 0.34, 0.13, c, x + sx * (0.05 + rand() * 0.3), 0.2, 0.2 - rand() * (PLAT - 1.5)));
    }
  }
  // 駅前の人
  for (let i = 0; i < 12; i++) g.push(box(0.13, 0.34, 0.13, [0x2c3140, 0x3d3128, 0x55524a][i % 3], (rand() - 0.5) * 7, 0, Z + 2.5 + rand() * 1.6));
  return merge(g);
}

// 機関車・炭水車・客車（x が前、y = 0 がレールの上）
function locoGeom() {
  const g = [box(3.4, 0.16, 0.5, BLACK, 0, 0.34, 0)];
  g.push(xcyl(0.27, 2.05, BLACK, 0.55, 0.8, 0), xcyl(0.29, 0.22, IRON, 1.62, 0.8, 0));
  g.push(cyl(0.1, 0.13, 0.42, BLACK, 1.45, 1.02, 0), cyl(0.14, 0.12, 0.2, BRASS, 0.75, 1.03, 0), cyl(0.11, 0.09, 0.16, BLACK, 0.05, 1.04, 0));
  g.push(box(0.85, 0.82, 0.6, BLACK, -1.15, 0.5, 0), box(1.0, 0.06, 0.7, IRON, -1.15, 1.32, 0));
  for (const z of [-0.305, 0.305]) g.push(box(0.4, 0.26, 0.02, GLASS, -1.15, 0.95, z));
  g.push(box(0.07, 0.18, 0.6, 0x8c1f18, 1.74, 0.3, 0), box(0.38, 0.22, 0.66, BLACK, 1.25, 0.3, 0)); // 前の梁とシリンダー
  for (const z of [-0.27, 0.27]) {
    for (const x of [-0.55, 0.1, 0.75]) g.push(wheel(0.3, WHEEL, x, z));
    g.push(wheel(0.16, WHEEL, 1.4, z), wheel(0.16, WHEEL, -1.35, z));
    g.push(box(1.5, 0.05, 0.03, 0x9a9a9a, 0.1, 0.28, z * 1.2)); // 連結棒
  }
  return merge(g);
}
function tenderGeom() {
  const g = [box(1.75, 0.62, 0.58, BLACK, 0, 0.34, 0), box(1.3, 0.12, 0.42, 0x0b0b0c, -0.05, 0.96, 0)];
  for (const z of [-0.27, 0.27]) for (const x of [-0.55, 0, 0.55]) g.push(wheel(0.17, WHEEL, x, z));
  return merge(g);
}
function coachGeom() {
  const g = [box(3.3, 0.66, 0.6, COACH, 0, 0.36, 0), box(3.4, 0.07, 0.66, COACH_ROOF, 0, 1.02, 0), box(2.9, 0.09, 0.3, COACH_ROOF, 0, 1.09, 0), box(3.0, 0.1, 0.4, IRON, 0, 0.26, 0)];
  for (const z of [-0.305, 0.305]) for (let i = 0; i < 9; i++) g.push(box(0.2, 0.22, 0.02, 0xd9cfa6, (i - 4) * 0.34, 0.68, z));
  for (const z of [-0.27, 0.27]) for (const x of [-1.25, -0.85, 0.85, 1.25]) g.push(wheel(0.15, IRON, x, z));
  return merge(g);
}
// 汽車の並び：形・長さの半分・機関車の先頭から真ん中までの道のり
const CARS = [['loco', 1.8], ['tender', 4.65], ['coach', 7.55], ['coach', 11.1], ['coach', 14.65]];

function build(ctx) {
  const { geo, rand, world } = ctx;
  const s = locate(geo);
  const { curve, L } = s;
  const group = new THREE.Group();
  const mat = solidMaterial();
  const _p = new THREE.Vector3(), _t = new THREE.Vector3();

  // 駅の地面の高さ（駅舎とホームの下でいちばん高い所）
  let y0 = -Infinity;
  for (let d = -8; d <= PLAT + 1; d += 1.5) for (let q = -7; q <= 7; q += 1.75) {
    if (d > 0.5 && Math.abs(q) > 2) continue;
    const p = pt(s, d, q);
    y0 = Math.max(y0, geo.groundAt(p[0], p[1]));
  }
  y0 += 0.04;
  // レールの高さ：ホームのあいだは駅の地面、その先は地面に沿う
  const railY = (d) => {
    curve.getPointAt(clamp(d / L, 0, 1), _p);
    const k = smooth(clamp((d - PLAT - 1) / 10, 0, 1));
    return y0 + (geo.groundAt(_p.x, _p.z) + 0.1 - y0) * k;
  };

  // 駅舎とホーム
  const station = new THREE.Mesh(stationGeom(rand, s.side), mat);
  station.position.set(s.E[0], y0, s.E[1]);
  station.rotation.y = Math.atan2(-s.DIR[0], -s.DIR[1]);
  station.castShadow = true;
  station.receiveShadow = true;
  group.add(station);

  // 線路（砂利・枕木・レール）。地図の線路の線は、この長さだけ描かないでおく
  const tg = [];
  for (let d = 0; d < TRACK; d += 1) {
    const u = (d + 0.5) / L;
    curve.getPointAt(u, _p);
    curve.getTangentAt(u, _t);
    const yaw = yawOf(_t.x, _t.z), y = railY(d + 0.5), nx = -_t.z, nz = _t.x;
    const put = (w, h, dd, color, along, side, dy) => tg.push(painted(new THREE.BoxGeometry(w, h, dd).rotateY(yaw).translate(_p.x + _t.x * along + nx * side, y + dy, _p.z + _t.z * along + nz * side), color));
    if (d >= PLAT + 1) put(1.06, 0.3, 0.86, 0x7f7767, 0, 0, -0.2);
    put(1.04, 0.05, 0.05, IRON, 0, 0.21, 0);
    put(1.04, 0.05, 0.05, IRON, 0, -0.21, 0);
    put(0.1, 0.03, 0.64, 0x49392b, -0.25, 0, -0.03);
    put(0.1, 0.03, 0.64, 0x49392b, 0.25, 0, -0.03);
  }
  const track = new THREE.Mesh(merge(tg), mat);
  track.receiveShadow = true;
  group.add(track);
  world.rail.userData.trim(TRACK);

  // 汽車
  const geoms = { loco: locoGeom(), tender: tenderGeom(), coach: coachGeom() };
  const cars = CARS.map(([kind, off]) => {
    const m = new THREE.Mesh(geoms[kind], mat);
    m.castShadow = true;
    group.add(m);
    return { m, off };
  });
  const front = (t) => S_STOP + (S_FAR - S_STOP) * Math.pow(1 - clamp((t - T_GO) / (T_STOP - T_GO), 0, 1), 1.7) + (t < T_GO ? (T_GO - t) * 3.6 : 0);

  // 粒：煙突の煙と、止まったあとの蒸気
  const smoke = particles(ctx, { max: 420, kind: 'puff' });
  const steam = particles(ctx, { max: 160, kind: 'soft' });
  group.add(smoke.points, steam.points);
  const SMOKE = preset({ life: [2.6, 4.6], size: [0.5, 3.0], col: [[0.2, 0.2, 0.22], [0.6, 0.6, 0.63]], a: 0.6, drag: 0.9, rise: 0.5, fin: 0.08, fout: 0.45, wind: 0.7, spin: 0.3 });
  const STEAM = preset({ life: [0.7, 1.4], size: [0.25, 1.2], col: [[1, 1, 1], [0.92, 0.95, 1]], a: 0.3, drag: 1.6, rise: 0.4, fin: 0.1, fout: 0.4, wind: 0.3, spin: 0.2 });
  let smokeAcc = 0, steamAcc = 0;

  function update(t, dt) {
    const f = front(t), v = (front(t - 0.05) - f) / 0.05; // 進む速さ（駅へ向かって）
    let lx = 0, ly = 0, lz = 0, tx = 0, tz = 0;
    cars.forEach((c, i) => {
      const d = f + c.off, u = clamp(d / L, 0, 1);
      curve.getPointAt(u, _p);
      curve.getTangentAt(u, _t);
      const y = railY(d) + 0.05;
      c.m.position.set(_p.x, y, _p.z);
      c.m.rotation.y = yawOf(-_t.x, -_t.z);
      if (i === 0) { lx = _p.x; ly = y; lz = _p.z; tx = -_t.x; tz = -_t.z; }
    });
    if (dt > 0) {
      smokeAcc += (5 + v * 7) * dt;
      while (smokeAcc >= 1) {
        smokeAcc -= 1;
        smoke.emit(SMOKE, lx + tx * 1.45, ly + 1.5, lz + tz * 1.45, tx * v * 0.35 + (rand() - 0.5) * 0.3, 1.5 + rand() * 0.8, tz * v * 0.35 + (rand() - 0.5) * 0.3);
      }
      if (t > T_STOP - 1.5 && t < T_STOP + 6) {
        steamAcc += 20 * dt;
        while (steamAcc >= 1) {
          steamAcc -= 1;
          const sd = rand() < 0.5 ? -1 : 1;
          steam.emit(STEAM, lx + tx * 1.25 - tz * sd * 0.36, ly + 0.3, lz + tz * 1.25 + tx * sd * 0.36, -tz * sd * (1.2 + rand()), 0.3 + rand() * 0.5, tx * sd * (1.2 + rand()));
        }
      }
    }
    smoke.update(dt);
    steam.update(dt);
  }

  const a = pt(s, -2.8), b = pt(s, TRACK - 8);
  return {
    group, update,
    hole: { a, b, r: 7.2 },
    dispose() { world.rail.userData.trim(0); smoke.dispose(); steam.dispose(); },
  };
}

export default { captions: CAPTIONS, duration: DUR, still: 28, look: {}, camera, build };
