// 壇ノ浦の戦い（1185年）：田野浦・和布刈の沖で、平氏（赤い旗）と源氏（白い旗）の船団がぶつかる。
// 南南東の空（門司の側）から、北北西を見下ろす。船が横向きに見える向きで、絵巻のように、左（西）から平氏が出てきて、右（東）から源氏が進む。
// 手前の山の頂が古城山の柵、手前の岸が門司、奥の岸が下関。カメラは場面の進みに合わせて、柵と瀬戸 → 平氏の陣 → 両軍 → 入り乱れる所 → 引き、と移る。
// 史料で分かるのは、両軍がどこから来て、どこに陣を置いたかまで（docs/史実メモ.md）。
// 船の数・並び・一艘ごとの動き・矢・旗・戦いの終わり方は想像で、札にも「想像をまじえた再現」と出している。
// 潮の向きで勝ち負けが決まったという説は、いまはほぼ否定されているので、潮は同じ向きにゆるく流すだけにする
import * as THREE from 'three';
import { clamp, smooth } from '../util.js';
import { box, roof, hull, lit, merge, solidMaterial, glowMaterial, fleet, yawOf, particles, preset, streaks } from './parts.js';

const DUR = 46;      // 場面の長さ（秒）
const T_SHOOT = 21;  // 矢を射かけ始める
const T_MELEE = 26;  // 船と船が入り乱れ始める
const T_HOP = 31;    // 八艘跳び
const T_END = 37;    // 平氏が崩れ始める

const CAPTIONS = [
  [0, '1185年3月24日。平氏は門司関を固めていた。古城山の頂には、平知盛が柵を築かせたという'],
  [8, '平氏の船団は彦島を出て赤間関を過ぎ、門司側の田野浦の沖に陣を置いた（『吾妻鏡』による）'],
  [17, '満珠島・干珠島のあたりに着いていた源義経の船団が、東から進んでくる'],
  [T_MELEE, '田野浦・和布刈の沖で、両軍の船が入り乱れて戦う。義経が船から船へ跳び移った「八艘跳び」も、ここでの出来事と伝わる'],
  [T_END, '平氏は敗れ、滅びた。源氏と平氏の最後の海戦になった'],
];

// ---------- 場所（地図の座標。x 東・z 南、1 = 10m） ----------
const U = [0.423, 0.906];   // 平氏の列が延びる向き（南南東。画面では手前）
const F = [0.906, -0.423];  // 平氏の列から見た前（東北東。源氏が来るほう、画面では右）
const H0 = [58, -585];      // 平氏の列の真ん中（田野浦の沖）
const GAP = 58;             // 射かけ合うときの、両軍の列の間
const LANE = 5.6;           // 列の中の、船と船の間
const at = (o, a, b = 0) => [o[0] + U[0] * a + F[0] * b, o[1] + U[1] * a + F[1] * b];
const M0 = at(H0, 0, GAP / 2); // 入り乱れる所の真ん中
// 列ごと：艘の数・先頭の列からの下がり・大きさ・横の間・入り乱れたときの前後の位置（M0 から。＋が東）。
// 平氏は LANE の整数倍の筋、源氏はその半分ずれた筋に並ぶ。入り乱れても筋は保つので、敵の船と横並びになり、船どうしは重ならない
const HEIKE = [
  { n: 13, back: 0, k: 1, step: LANE, band: [6, 14] },
  { n: 11, back: 9.5, k: 1, step: LANE, band: [-11, -3.5] },
  { n: 4, back: 21, k: 1.45, step: LANE * 2, band: [-27, -21] }, // 後ろに控える大きな船
];
const GENJI = [
  { n: 14, back: 0, k: 1, step: LANE, band: [-9, -1] },
  { n: 14, back: 9, k: 1, step: LANE, band: [8.5, 15] },
  { n: 14, back: 18, k: 1, step: LANE, band: [24, 29] },
];
// 平氏が通る道：彦島のほうから赤間関の前を過ぎ、早鞆の瀬戸を抜けて田野浦の沖へ
const HEIKE_WAY = [[-150, -505], [-112, -545], [-70, -585], [-4, -579]];
const WAY_W = [1, 1, 1.1, 1.8]; // 道の点ごとの、横の広がり（瀬戸を抜けたら広がる）
// 道の点ごとの、横の向き（進む向きに直角。＋が門司側）
const WAY_SIDE = HEIKE_WAY.map((p, i) => {
  const a = HEIKE_WAY[Math.max(0, i - 1)], b = HEIKE_WAY[i + 1] ?? H0;
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
  return [-(b[1] - a[1]) / l, (b[0] - a[0]) / l];
});
const KOJO = [-12, -506];       // 古城山の頂のあたり（いちばん高い所は、組み立てるときに探す）

// 南南東（門司の側）から北北西を見下ろす（画面の手前 = ＋U、画面の右 = ＋F = 東）。2026-12-06 の指示で、下関の側からの向きを逆にした。
// 西日の照り返しが強く出る向き（東南東から見下ろす向き）とは約40度の開きがある。海が白く光って船が見えなくなることがないのは、画面で確かめた
const AZ = Math.atan2(U[0], U[1]), POLAR = 0.9;

// 構図：t 秒になったら、move 秒かけて移る。真ん中は H0 から東へ f・手前（門司の側）へ u の海面、映す範囲は横 w・縦 h（画面の向きで測った長さ）
const shot = (t, f, u, w, h, move = 2.8) => ({ t, target: [H0[0] + F[0] * f + U[0] * u, 0, H0[1] + F[1] * f + U[1] * u], polar: POLAR, azimuth: AZ, fit: { w, h }, move });
function camera(world) {
  // スマホのように横に狭い窓では、柵と船団を 1 つの構図に入れると船が小さくなりすぎる。
  // はじめに柵だけを映してから船団を追い、あとの構図も左右を切り詰めて船を大きく映す
  const narrow = (world?.size.W ?? 1000) < 560;
  return narrow ? [
    shot(0, -100, 26, 56, 60),        // 古城山の柵（山の頂は海面の点より上に映るので、真ん中を奥へずらす）
    shot(3.2, -70, -20, 70, 64, 3.6), // 岬の前を過ぎる平氏の船団を追う
    shot(7.8, -13, 3, 50, 52, 3.8),   // 平氏が陣を置く（先頭の船が枠を出る前に動きだす）
    shot(16, 28, 0, 112, 56),         // 東から源氏が来て、矢を射かけ合い、突っ込む
    shot(29, 31, 0, 68, 62),          // 入り乱れる所へ寄る（八艘跳び）
    shot(37.5, 27, 4, 84, 76, 5),     // 引いて、戦いの終わり
  ] : [
    // 古城山の柵と、岬の前を過ぎる平氏 → 平氏が陣を置く → 両軍 → 入り乱れる所 → 引き
    shot(0, -102, 8, 115, 116),
    shot(7, -16, 3, 92, 50),
    shot(16, 40, 0, 150, 56),
    shot(29, 29, 7, 86, 72),   // 手前の船ほど大きく映るので、真ん中を手前へずらして下の列が切れないようにする
    shot(37.5, 26, 6, 104, 80, 5),
  ];
}

// ---------- 形 ----------
const WOOD = 0x8a6a48, DECK = 0xc4a678; // 船べりはこちらを向いた面が日かげになるので、明るめの木の色にしておく
// 旗と義経は、光の当たり方に左右されない色で塗る（視点が西日に向いていて、こちらを向いた面は日かげになるので）
const RED = [0.78, 0.05, 0.035], WHITE = [0.93, 0.92, 0.86], POLE = [0.05, 0.035, 0.025], GOLD = [1, 0.74, 0.12], ARMOR = [0.42, 0.07, 0.04];
// 船：x が船首。引いた視点でも形が分かるよう、実物の 3 倍ほどの大きさ
function boatGeom() {
  const g = [hull(7.2, 1.9, 1.0, WOOD, DECK, { bow: 0.55, stern: 0.32, sheer: 0.5, draft: 0.35 })];
  // 乗っている人（漕ぎ手と武者）。小さな箱で、いることだけ分かればよい
  for (const [x, z, c] of [[-2.3, 0.28, 0x2c3140], [-1.3, -0.3, 0x3d3128], [-0.3, 0.3, 0x2c3140], [0.7, -0.28, 0x3d3128], [1.7, 0.22, 0x2c3140], [2.5, -0.1, 0x55301f]]) {
    g.push(box(0.42, 0.95, 0.42, c, x, 0.62, z));
  }
  return merge(g);
}
// 旗（流れ旗）：竿の上の横木から、細長い布を下げる。布は x–y の面
function flagGeom(color) {
  const part = (w, h, d, x, y0, c) => lit(new THREE.BoxGeometry(w, h, d).translate(x, y0 + h / 2, 0), c);
  return merge([part(0.16, 4.0, 0.16, 0, 0.5, POLE), part(1.7, 0.12, 0.12, 0.72, 4.4, POLE), part(1.45, 2.9, 0.06, 0.8, 1.5, color)]);
}
// 古城山の頂の柵と櫓（地面の高さに沿って杭を並べる）。船と同じく、大きめに作る
function fortGeom(geo, sx, sz) {
  const g = [];
  const n = 52, rx = 6.0, rz = 5.2;
  for (let i = 0; i < n; i++) {
    if (i === 35 || i === 36) continue; // 門（北北西の向き。視点のほうへ開く）
    const a = (i / n) * Math.PI * 2;
    const x = sx + Math.cos(a) * rx, z = sz + Math.sin(a) * rz;
    g.push(box(0.46, 2.7, 0.46, i % 2 ? 0x6b5238 : 0x5d4630, x, geo.heightAt(x, z) - 0.7, z));
  }
  const y0 = geo.heightAt(sx, sz) - 0.3;
  for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) g.push(box(0.3, 4.2, 0.3, 0x4d3b2a, sx + dx, y0, sz + dz));
  g.push(box(2.9, 0.24, 2.9, 0x7a6145, sx, y0 + 4.2, sz));
  g.push(box(2.3, 0.95, 2.3, 0x5a4632, sx, y0 + 4.44, sz));
  g.push(roof(3.5, 3.2, 1.2, 0x3f3428, { hip: 0.5, x: sx, y0: y0 + 5.39, z: sz }));
  return merge(g);
}

// ---------- 動きの道具 ----------
// 点の列をなめらかにつないだ道（Catmull-Rom）。返す関数は、道のりの割合 u = 0…1 の所を out に入れる。len は道の長さ
function route(P) {
  const n = P.length - 1, N = n * 14;
  const pts = [], len = [0];
  for (let i = 0; i <= N; i++) {
    const s = (i / N) * n, j = Math.min(n - 1, Math.floor(s)), t = s - j;
    const a = P[Math.max(0, j - 1)], b = P[j], c = P[j + 1], d = P[Math.min(n, j + 2)];
    const t2 = t * t, t3 = t2 * t, q = [0, 0];
    for (let k = 0; k < 2; k++) {
      q[k] = 0.5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t2 + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t3);
    }
    pts.push(q);
    if (i) len.push(len[i - 1] + Math.hypot(q[0] - pts[i - 1][0], q[1] - pts[i - 1][1]));
  }
  const L = len[N];
  const f = (u, out) => {
    const s = clamp(u, 0, 1) * L;
    let i = 1;
    while (i < N && len[i] < s) i++;
    const k = (s - len[i - 1]) / Math.max(1e-6, len[i] - len[i - 1]);
    out[0] = pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * k;
    out[1] = pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * k;
    return out;
  };
  f.len = L;
  return f;
}
const ramp = (t, t0, d) => smooth(clamp((t - t0) / d, 0, 1));
// 一定の速さで進んできて、着く手前でゆるめる
const glide = (t, t0, d) => { const k = clamp((t - t0) / d, 0, 1); return k < 0.6 ? 1.25 * k : 1 - 1.5625 * (1 - k) * (1 - k); };
const turn = (to, from) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

// 入り乱れた所での位置：敵の船と横並びのまま、前後に小さく押し合う
function jostle(b, t, out) {
  const k = ramp(t, b.go.t0 + b.go.d, 1.5);
  const s = Math.sin(b.om * t + b.ph) * b.amp * k, c = Math.cos(b.om * 0.7 * t + b.ph * 1.7) * 0.2 * k;
  out[0] = b.m[0] + F[0] * s + U[0] * c;
  out[1] = b.m[1] + F[1] * s + U[1] * c;
  return out;
}
// 時刻 t の船の位置：入ってくる → 並んで待つ → 突っ込む → 押し合う → （負けた平氏の一部は）漂う
function place(b, t, out) {
  if (b.out && t >= b.out.t0) return b.out.at(ramp(t, b.out.t0, b.out.d), out);
  if (t >= b.go.t0 + b.go.d) return jostle(b, Math.min(t, b.tEnd), out);
  if (t >= b.go.t0) return b.go.at(ramp(t, b.go.t0, b.go.d), out);
  b.in.at(glide(t, b.in.t0, b.in.d), out);
  // 並んだあとは、その場で小さく揺れながら待つ
  const k = ramp(t, b.in.t0 + b.in.d, 2) * (1 - ramp(t, b.go.t0 - 1.5, 1.5)) * 0.5;
  const s = Math.sin(t * 0.5 + b.ph) * k, c = Math.cos(t * 0.37 + b.ph) * 0.6 * k;
  out[0] += U[0] * s + F[0] * c;
  out[1] += U[1] * s + F[1] * c;
  return out;
}

// 船の一覧を作る。side 0 = 平氏、1 = 源氏
function makeBoats(rand) {
  const B = [];
  const jit = (k) => (rand() - 0.5) * 2 * k;
  const make = (side, rank, j, def) => {
    const a = (j - (def.n - 1) / 2) * def.step;
    return {
      side, rank, j, a, k: def.k,
      slot: at(H0, a + jit(0.45), (side ? GAP + def.back : -def.back) + jit(1.1)),
      m: at(M0, a * 1.2 + jit(0.3), def.band[0] + rand() * (def.band[1] - def.band[0])),
    };
  };
  // way を speed の速さで進んで、列の持ち場に着く（どの船も同じ速さなので、後ろの船が前の船に追いつかない）
  const launch = (b, way, t0, speed) => {
    const path = route([...way, b.slot]), dur = (1.25 * path.len) / speed;
    // 突っ込むのは前の列から（同じ筋の後ろの船が、前の船に追いつかないように）
    const tg = Math.max(T_MELEE + b.rank * 1.25 + rand() * 0.9, t0 + dur + 0.4);
    Object.assign(b, {
      in: { t0, d: dur, at: path },
      go: { t0: tg, d: 4.6, at: route([b.slot, b.m]) },
      out: null,
      amp: 0.5 + rand() * 0.7, om: 0.5 + rand() * 0.4, ph: rand() * 6.283,
      bob: [rand() * 6.283, rand() * 6.283, rand() * 6.283],
      tEnd: T_END + rand() * 3.2, fate: 'hold', dir: rand() < 0.5 ? -1 : 1,
      face: yawOf(b.side ? -F[0] : F[0], b.side ? -F[1] : F[1]),
      x: 0, z: 0, yaw: 0, v: 0,
    });
    B.push(b);
  };
  // 平氏：5 艘ずつ横に並んで瀬戸を抜け、前の列から順に並ぶ。隣どうしの船が続けて来ないよう、順を散らす
  const order = [];
  HEIKE.forEach((def, rank) => {
    const s = [5, 4, 3][rank];
    for (let i = 0; i < def.n; i++) order.push(make(0, rank, (i * s) % def.n, def));
  });
  for (let r = 0; r * 5 < order.length; r++) {
    const row = order.slice(r * 5, r * 5 + 5).sort((p, q) => p.a - q.a);
    row.forEach((b, l) => {
      const side = (l - (row.length - 1) / 2) * 4.3 + jit(0.6);
      const way = HEIKE_WAY.map(([x, z], i) => [x + WAY_SIDE[i][0] * side * WAY_W[i], z + WAY_SIDE[i][1] * side * WAY_W[i]]);
      launch(b, way, -6.0 + r * 0.8 + jit(0.05), 16);
    });
  }
  // 源氏：東の沖から 3 列で進んでくる（画面の外から入ってくるよう、遠くから始める）
  GENJI.forEach((def, rank) => {
    for (let j = 0; j < def.n; j++) {
      const b = make(1, rank, j, def);
      launch(b, [at(b.slot, b.a * 0.15 + jit(1.5), 130), at(b.slot, b.a * 0.05 + jit(0.6), 45)], 10.3 + rank + rand() * 0.8, 11);
    }
  });
  // 負けた平氏：転覆するか、旗を下ろして潮に漂う
  for (const b of B) {
    if (b.side) continue;
    b.fate = rand() < 0.45 ? 'sink' : 'drift';
    if (b.fate !== 'drift') continue;
    const p = jostle(b, b.tEnd, [0, 0]);
    b.out = { t0: b.tEnd, d: DUR - b.tEnd - 0.4, at: route([p, at(p, jit(0.4), 1.2 + rand() * 1.5)]) };
  }
  return B;
}

function build(ctx) {
  const { geo, rand, shared } = ctx;
  const group = new THREE.Group();
  const mat = solidMaterial(), flat = glowMaterial();
  const B = makeBoats(rand);
  const heike = B.filter((b) => !b.side), genji = B.filter((b) => b.side);
  const _p = [0, 0], _q = [0, 0], _a = new THREE.Vector3(), _v = new THREE.Vector3();
  // はじめの位置と向き（最初のコマで、船が跳んだり回ったりしないように）
  for (const b of B) {
    place(b, 0, _p);
    place(b, 0.2, _q);
    b.x = _p[0]; b.z = _p[1];
    b.yaw = Math.hypot(_q[0] - _p[0], _q[1] - _p[1]) > 0.02 ? yawOf(_q[0] - _p[0], _q[1] - _p[1]) : b.face;
  }

  // 古城山の頂（このあたりでいちばん高い所）
  let sx = KOJO[0], sz = KOJO[1], top = -1;
  for (let z = KOJO[1] - 14; z <= KOJO[1] + 14; z++) for (let x = KOJO[0] - 14; x <= KOJO[0] + 14; x++) {
    const y = geo.heightAt(x, z);
    if (y > top) { top = y; sx = x; sz = z; }
  }
  const fort = new THREE.Mesh(fortGeom(geo, sx, sz), mat);
  fort.castShadow = true;
  fort.receiveShadow = true;
  group.add(fort);
  // 柵に立てる平氏の旗
  const fortFlags = [[-3.6, -2.0], [3.4, -2.6], [-1.8, 3.2], [4.0, 2.2]].map(([dx, dz]) => {
    const x = sx + dx, z = sz + dz;
    return { x, z, y: geo.heightAt(x, z) - 0.3, ph: rand() * 6.283 };
  });

  // 船と旗（軍ごとに 1 つずつのまとまり）
  const boatG = boatGeom();
  const sets = [heike, genji].map((list, side) => {
    const boats = fleet(side ? boatG.clone() : boatG, mat, list.length);
    const flags = fleet(flagGeom(side ? WHITE : RED), flat, list.length + (side ? 0 : fortFlags.length));
    group.add(boats.mesh, flags.mesh);
    return { list, boats, flags };
  });
  // 旗は、画面の左右の向きにそろえて風下へなびかせる（どの船の旗も、広い面がこちらを向く）
  const flagYaw = AZ + (Math.cos(AZ) * ctx.wind.x - Math.sin(AZ) * ctx.wind.z >= 0 ? 0 : Math.PI);

  // 義経（八艘跳び）：源氏の先頭の列の船を、隣へ隣へと 8 回跳び移る
  const chain = genji.filter((b) => b.rank === 0).sort((p, q) => q.j - p.j).slice(3, 12);
  // 人の形に見えるよう、足もとを暗い色、上を金色にする（船の上の人より、ひとまわり大きい）
  const hero = new THREE.Mesh(merge([
    lit(new THREE.BoxGeometry(0.8, 1.0, 0.8).translate(0, 0.5, 0), ARMOR),
    lit(new THREE.BoxGeometry(1.15, 1.6, 1.15).translate(0, 1.8, 0), GOLD),
  ]), flat);
  hero.visible = false;
  group.add(hero);
  const HOP = 0.56, HOP_GAP = 0.74;

  // 粒：船の引く波と矢の水しぶき、義経のまわりの光と跳んだ跡、海に漂う赤い旗
  const foam = particles(ctx, { max: 700, kind: 'soft' });
  const sparks = particles(ctx, { max: 140, kind: 'soft', additive: true });
  const drift = particles(ctx, { max: 220, kind: 'soft' });
  const arrows = streaks(ctx, { max: 240 });
  group.add(drift.points, foam.points, arrows.lines, sparks.points);
  const WAKE = preset({ life: [1.3, 2.3], size: [0.7, 2.1], col: [[0.9, 0.95, 1], [0.8, 0.9, 1]], a: 0.4, drag: 1.6, fin: 0.1, fout: 0.3, wind: 0, spin: 0.2 });
  const SPLASH = preset({ life: [0.35, 0.6], size: [0.4, 1.4], col: [[1, 1, 1], [0.85, 0.93, 1]], a: 0.7, drag: 2, rise: -2.5, fin: 0.1, fout: 0.4, wind: 0, spin: 0.3 });
  const SPARK = preset({ life: [0.45, 0.85], size: [1.5, 0.3], col: [[1.6, 1.3, 0.6], [1.2, 0.6, 0.15]], a: 0.85, drag: 2, fin: 0.05, fout: 0.3, wind: 0, spin: 0 });
  const HALO = preset({ life: [0.4, 0.6], size: [4.4, 3.2], col: [[1, 0.72, 0.25], [1, 0.55, 0.12]], a: 0.15, drag: 0, fin: 0.3, fout: 0.5, wind: 0, spin: 0 });
  const BANNER = preset({ life: [9, 14], size: [0.85, 0.95], col: [[0.78, 0.06, 0.04], [0.6, 0.05, 0.04]], a: 0.9, drag: 0.8, fin: 0.06, fout: 0.8, wind: 0.5, spin: 0.1 });

  const pick = (list) => list[Math.floor(rand() * list.length) % list.length];
  // 矢を射る・ねらわれるのは、列に着くころから（平氏は、崩れるまで）
  const fighting = (b, t) => t >= b.in.t0 + b.in.d * 0.8 && (b.side || t < b.tEnd);
  let shootAcc = 0, driftAcc = 0, sparkAcc = 0, haloAcc = 0, dusk = false;

  function shoot(t) {
    // 射る船と、相手の船。試しに選んだ何艘かのうち、近い相手をねらう
    const from = pick(rand() < 0.5 ? heike : genji);
    if (!fighting(from, t)) return;
    const foes = from.side ? heike : genji;
    let to = null, d = 95;
    for (let i = 0; i < 4; i++) {
      const q = pick(foes), dq = Math.hypot(q.x - from.x, q.z - from.z);
      if (dq >= 7 && dq < d && fighting(q, t)) { to = q; d = dq; }
    }
    if (!to) return;
    const dx = to.x - from.x + (rand() - 0.5) * 5, dz = to.z - from.z + (rand() - 0.5) * 5;
    const T = clamp(d / 40, 0.7, 2.0), g = 16;
    arrows.fire({
      p: _a.set(from.x, 1.6, from.z), v: _v.set(dx / T, (g * T) / 2 - 1.5 / T, dz / T), len: 1.9, g, life: T + 0.6,
      c: [1, 0.97, 0.86, 0.95],
      floor: () => 0.03,
      hit: (x, y, z) => foam.emit(SPLASH, x, 0.12, z, 0, 1.6, 0),
    });
  }

  function update(t, dt, total) {
    // 潮：海峡に沿って、東北東へゆるく流す
    shared.uFlow.value.x = F[0] * 1.6 * total;
    shared.uFlow.value.y = F[1] * 1.6 * total;
    if (!dusk && t >= T_END - 1) { dusk = true; ctx.look({ sun: 0xffb877, sky: 0xd8c4b4, night: 0.14 }, 5); }

    for (const { list, boats, flags } of sets) {
      for (let i = 0; i < list.length; i++) {
        const b = list[i];
        place(b, t, _p);
        const vx = dt > 0 ? (_p[0] - b.x) / dt : 0, vz = dt > 0 ? (_p[1] - b.z) / dt : 0;
        const sp = Math.hypot(vx, vz);
        b.x = _p[0]; b.z = _p[1];
        if (t < b.in.t0) { boats.hide(i); flags.hide(i); continue; } // まだ沖にいる源氏
        const ended = !b.side && t >= b.tEnd;
        if (dt > 0) {
          b.v += (sp - b.v) * Math.min(1, dt * 4);
          if (!ended) {
            // 進んでいるときは進む向き。止まっているときは敵のほうを向き、押し合いの間は少し首を振る
            const melee = t >= b.go.t0 + b.go.d;
            const want = !melee && sp > 0.9 ? yawOf(vx, vz) : b.face + (melee ? Math.sin(total * 0.45 + b.ph) * 0.12 : 0);
            b.yaw += turn(want, b.yaw) * (1 - Math.exp(-dt * 2.6));
          }
          // 進んでいる船は、船尾に白い波を引く
          if (b.v > 1.3 && rand() < Math.min(1, b.v * dt * 0.55)) {
            foam.emit(WAKE, b.x - Math.cos(b.yaw) * 3.3 * b.k + (rand() - 0.5) * 0.8, 0.08, b.z + Math.sin(b.yaw) * 3.3 * b.k + (rand() - 0.5) * 0.8);
          }
        }
        // 波に揺れる。転覆する船は横倒しになって少し沈む
        const sink = ended && b.fate === 'sink' ? ramp(t, b.tEnd, 3.2) : 0;
        const y = Math.sin(total * 1.3 + b.bob[0]) * 0.06 - sink * 0.38;
        const pitch = Math.sin(total * 1.1 + b.bob[1]) * 0.035;
        const roll = Math.sin(total * 0.9 + b.bob[2]) * 0.05 * (1 - sink) + b.dir * 1.9 * sink;
        boats.set(i, b.x, y, b.z, b.yaw, pitch, roll, b.k);
        // 旗は船尾寄りに立つ。負けた平氏の旗は、船と一緒に倒れるか、下ろされる
        const fx = b.x - Math.cos(b.yaw) * 2.0 * b.k, fz = b.z + Math.sin(b.yaw) * 2.0 * b.k;
        const down = ended && b.fate === 'drift' ? ramp(t, b.tEnd + 0.6, 1.8) : 0;
        if (down >= 1) flags.hide(i);
        else flags.set(i, fx, y + 0.1 - sink * 0.9 - down * 1.2, fz, flagYaw + Math.sin(total * 2.3 + b.bob[1]) * 0.13, b.dir * sink * 1.5, 0, b.k * (1 - down * 0.85));
      }
      if (list === heike) {
        fortFlags.forEach((f, j) => flags.set(heike.length + j, f.x, f.y, f.z, flagYaw + Math.sin(total * 2.1 + f.ph) * 0.13, 0, 0, 1.7));
      }
      boats.done();
      flags.done();
    }

    // 矢：近づくにつれて増え、平氏が崩れると止む
    if (dt > 0 && t >= T_SHOOT && t < T_END + 2.5) {
      const rate = t < T_MELEE ? 30 * ramp(t, T_SHOOT, 2.5) + 6 : t < T_END ? 56 : 56 * (1 - ramp(t, T_END, 2.5));
      shootAcc += rate * dt;
      while (shootAcc >= 1) { shootAcc -= 1; shoot(t); }
    }

    // 義経：入り乱れ始めたら船の上に見せ、8 艘を次々に跳び移る。小さくても見つけられるよう、まわりを金色に光らせる
    if (t >= T_MELEE + 1) {
      const u = (t - T_HOP) / HOP_GAP;
      const i = clamp(Math.floor(u), 0, 8), s = t < T_HOP || i >= 8 ? 0 : clamp(((u - i) * HOP_GAP) / HOP, 0, 1);
      const a = chain[i], b = chain[Math.min(8, i + 1)];
      const e = smooth(s);
      hero.position.set(a.x + (b.x - a.x) * e, 0.72 + 4 * 4.0 * s * (1 - s), a.z + (b.z - a.z) * e);
      hero.rotation.y = a.yaw;
      hero.visible = true;
      if (dt > 0) {
        haloAcc += 14 * dt;
        while (haloAcc >= 1) { haloAcc -= 1; sparks.emit(HALO, hero.position.x, hero.position.y + 1.6, hero.position.z); }
        if (s > 0 && s < 1) {
          sparkAcc += 90 * dt;
          while (sparkAcc >= 1) { sparkAcc -= 1; sparks.emit(SPARK, hero.position.x, hero.position.y + 1.3, hero.position.z); }
        }
      }
    } else hero.visible = false;

    // 海に漂う赤い旗（崩れた平氏の船のまわり）
    if (dt > 0 && t >= T_END + 0.8) {
      driftAcc += (t < DUR ? 13 : 5) * dt;
      while (driftAcc >= 1) {
        driftAcc -= 1;
        const b = pick(heike);
        if (t < b.tEnd + 0.5) continue;
        drift.emit(BANNER, b.x + (rand() - 0.5) * 7, 0.07, b.z + (rand() - 0.5) * 7, (rand() - 0.5) * 0.8, 0, (rand() - 0.5) * 0.8);
      }
    }

    foam.update(dt);
    sparks.update(dt);
    drift.update(dt);
    arrows.update(dt);
  }

  return {
    group, update,
    hole: { a: [sx, sz], r: 9.5 },
    dispose() { foam.dispose(); sparks.dispose(); drift.dispose(); arrows.dispose(); },
  };
}

// lift：柵と旗に重なる地名「古城山」を、場面の間だけ旗の上へ持ち上げる
export default { captions: CAPTIONS, duration: DUR, still: 32.76, look: {}, lift: { 古城山: 7 }, camera, build };
