// 地形データ（国土地理院の標高・門司区の範囲）と、緯度経度 ⇔ 3D座標の変換。
// 1単位 = 10 m。高さは 1.7 倍に強調する。x = 東、z = 南、y = 上。
import { ERAS } from '../eras.js';

export const UNIT = 10;
export const VEX = 1.7;
export const Y_PER_M = VEX / UNIT;
const SEA = -32768;
// まだ埋め立てていない所の高さ（水面のすぐ下に沈めておく）
export const SUNK = -0.15;

export async function loadGeo(base = 'data/') {
  const [meta, buf, coast] = await Promise.all([
    fetch(base + 'terrain.json').then((r) => r.json()),
    fetch(base + 'terrain.bin').then((r) => r.arrayBuffer()),
    // 埋め立て・干拓で陸になった年（マスごと。tools/build_coast.py）。読めなければ今の形のまま
    fetch(base + 'coast.bin').then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null),
  ]);
  return new Geo(meta, buf, coast);
}

// 陸（または海）からの距離（マス数）。1 と √2 の重みで2回なめる。
function distanceField(isSource, nx, ny) {
  const INF = 1e9, D2 = Math.SQRT2;
  const d = new Float32Array(nx * ny);
  for (let k = 0; k < d.length; k++) d[k] = isSource(k) ? 0 : INF;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i;
    let v = d[k];
    if (i > 0) v = Math.min(v, d[k - 1] + 1);
    if (j > 0) {
      v = Math.min(v, d[k - nx] + 1);
      if (i > 0) v = Math.min(v, d[k - nx - 1] + D2);
      if (i < nx - 1) v = Math.min(v, d[k - nx + 1] + D2);
    }
    d[k] = v;
  }
  for (let j = ny - 1; j >= 0; j--) for (let i = nx - 1; i >= 0; i--) {
    const k = j * nx + i;
    let v = d[k];
    if (i < nx - 1) v = Math.min(v, d[k + 1] + 1);
    if (j < ny - 1) {
      v = Math.min(v, d[k + nx] + 1);
      if (i < nx - 1) v = Math.min(v, d[k + nx + 1] + D2);
      if (i > 0) v = Math.min(v, d[k + nx - 1] + D2);
    }
    d[k] = v;
  }
  return d;
}

// 波打ち際をなめらかにするための値。陸か海か（1/0）を少しぼかし、水ぎわからの距離（マス。陸が正、海が負）に直す。
// まっすぐな岸では、陸のはしの頂点が +0.5、そのとなりの海の頂点が -0.5 くらいになる（水ぎわは頂点と頂点の真ん中）
const SOFT_SIGMA = 0.9; // ぼかす幅（マス）
function softDistance(land, nx, ny) {
  const n = nx * ny, R = 3;
  const w = new Float32Array(R * 2 + 1);
  let sum = 0;
  for (let d = -R; d <= R; d++) sum += w[d + R] = Math.exp(-d * d / (2 * SOFT_SIGMA * SOFT_SIGMA));
  for (let d = 0; d < w.length; d++) w[d] /= sum;
  const b = new Float32Array(n), out = new Float32Array(n);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    let v = 0;
    for (let d = -R; d <= R; d++) v += w[d + R] * land[j * nx + Math.min(nx - 1, Math.max(0, i + d))];
    b[j * nx + i] = v;
  }
  const FAR = SOFT_SIGMA * Math.log(1e4) / 1.702;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    let v = 0;
    for (let d = -R; d <= R; d++) v += w[d + R] * b[Math.min(ny - 1, Math.max(0, j + d)) * nx + i];
    // ぼかした値 → 距離（正規分布の逆関数を、ロジットで近似する。岸から 1.5 マスくらいまで合う）
    out[j * nx + i] = v < 1e-4 ? -FAR : v > 1 - 1e-4 ? FAR : SOFT_SIGMA * Math.log(v / (1 - v)) / 1.702;
  }
  return out;
}
// 水ぎわを通す位置（陸の頂点から海の頂点へ向かう割合）と、海の頂点の深さの幅
const SOFT_OUT = 0.12;             // 水ぎわを海のほうへ寄せる幅（マス）
const SOFT_T = [0.12, 0.92];
const SOFT_DEPTH = [0.08, 2.5];
const smooth01 = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export class Geo {
  constructor(meta, buf, coast = null) {
    const { nx, ny } = meta;
    this.meta = meta;
    this.nx = nx; this.ny = ny;
    this.W = meta.width / UNIT; this.D = meta.depth / UNIT;
    this.dx = this.W / (nx - 1); this.dz = this.D / (ny - 1);
    const n = nx * ny;
    const raw = new Int16Array(buf, 0, n);
    this.mask = new Uint8Array(buf, n * 2, n);
    this.land = new Uint8Array(n);
    this.hm = new Float32Array(n); // 陸の標高 m（海は 0）
    for (let k = 0; k < n; k++) {
      if (raw[k] !== SEA) { this.land[k] = 1; this.hm[k] = Math.max(0.6, raw[k] / 10); }
    }
    this.seaDist = distanceField((k) => this.land[k] === 1, nx, ny); // 海のマスから陸まで
    this.landDist = distanceField((k) => this.land[k] === 0, nx, ny); // 陸のマスから海まで
    this.wardDist = distanceField((k) => this.mask[k] === 1 && this.land[k] === 1, nx, ny); // 門司区の陸まで
    // 頂点の高さ。海底は岸から沖へゆるく下げる（水面との交わりがちょうど岸になる）
    this.y = new Float32Array(n);
    for (let k = 0; k < n; k++) {
      this.y[k] = this.land[k] ? this.hm[k] * Y_PER_M : -(0.15 + (Math.min(this.seaDist[k], 12) - 1) * 0.9);
    }
    // 門司区の陸の範囲（ワールド座標の外接箱）。区の境界は海の上にも引かれているので、陸のマスで測る
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      if (!this.mask[k] || !this.land[k]) continue;
      const x = this.xOf(i), z = this.zOf(j);
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
    }
    this.mojiBox = { x0, x1, z0, z1 };
    this.mojiRings = meta.mojiRings.map((r) => r.map(([mx, mz]) => [mx / UNIT, mz / UNIT]));

    // 埋め立て・干拓：陸のマスが陸になった年。形が変わる年だけを「段」に並べ（coastYears。段 0 = 元からの陸だけ）、
    // coastStep[k] にその段の番号を入れる（海は 255）。段 s の形 = 段 s 以下のマスだけが陸
    const NAT = -32768; // 元からの陸
    let yearOf = () => NAT;
    if (coast?.byteLength === n * 2) {
      // マスごとに 2 バイトの年（-32768 = 元からの陸、32767 = 海）
      const view = new DataView(coast);
      yearOf = (k) => { const y = view.getInt16(k * 2, true); return y === 32767 ? NAT : y; };
    } else if (coast?.byteLength === n) {
      // 前の形：マスごとに 1 バイトの時代の番号（0 = 元からの陸）。その時代のはじめの年に読みかえる
      const from = new Uint8Array(coast);
      yearOf = (k) => (from[k] > 0 && from[k] < ERAS.length ? ERAS[from[k]].start : NAT);
    }
    const used = new Set();
    for (let k = 0; k < n; k++) if (this.land[k] && yearOf(k) !== NAT) used.add(yearOf(k));
    // 段の番号は 1 バイトで持つ（255 は海）。年の数が多すぎるファイルは読まない
    if (used.size > 200) { used.clear(); yearOf = () => NAT; }
    this.coastYears = [-Infinity, ...[...used].sort((a, b) => a - b)];
    const stepOf = new Map(this.coastYears.map((y, s) => [y, s]));
    this.coastStep = new Uint8Array(n).fill(255);
    this.landYear = new Float32Array(n).fill(-1e5); // 陸になった年（元からの陸と海は -1e5）
    for (let k = 0; k < n; k++) {
      if (!this.land[k]) continue;
      const y = yearOf(k);
      this.coastStep[k] = y === NAT ? 0 : stepOf.get(y);
      if (y !== NAT) this.landYear[k] = y;
    }
    this.shapes = new Map();
  }

  // その年の海岸線の段
  coastStepAt(year) {
    let s = 0;
    for (let i = 1; i < this.coastYears.length; i++) if (this.coastYears[i] <= year) s = i;
    return s;
  }
  // 段 s の陸の形：海のマスから陸まで・陸のマスから海までの距離と、頂点の高さ（初めて使うときに作って覚えておく）。
  // 陸か海かは 60 m のマスで決まるので、そのままだと波打ち際がマスの角のとおりにぎざぎざになる。
  // 陸の頂点の高さは変えず、陸のとなりの海の頂点の深さを変えて、水ぎわ（高さ 0 の線）がなめらかな線を通るようにする
  coastShape(s) {
    let c = this.shapes.get(s);
    if (c) return c;
    const { nx, ny } = this, n = nx * ny;
    const on = new Uint8Array(n); // この段で陸の頂点
    const y = this.y.slice();
    for (let k = 0; k < n; k++) {
      if (this.coastStep[k] <= s) on[k] = 1;
      else if (this.land[k]) y[k] = SUNK;
    }
    const seaDist = distanceField((k) => on[k] === 1, nx, ny), landDist = distanceField((k) => on[k] === 0, nx, ny);
    const soft = softDistance(on, nx, ny);
    // 陸にふれる海の頂点（辺でふれる = 1、角だけでふれる = √2）の深さを決める
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      if (on[k] || seaDist[k] > 1.5) continue;
      // となりの陸の頂点ごとに、水ぎわを通したい位置 t から深さを出して、ならす（かけ算の平均）
      const sb = Math.min(soft[k], -0.05), edge = seaDist[k] < 1.2;
      let sum = 0, cnt = 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        if ((di !== 0 && dj !== 0) === edge || (di === 0 && dj === 0)) continue;
        const ii = i + di, jj = j + dj;
        if (ii < 0 || jj < 0 || ii >= nx || jj >= ny || !on[jj * nx + ii]) continue;
        const sa = Math.max(soft[jj * nx + ii], 0.05);
        const t = Math.min(SOFT_T[1], Math.max(SOFT_T[0], (sa + SOFT_OUT) / (sa - sb)));
        sum += Math.log(y[jj * nx + ii] * (1 - t) / t); cnt++;
      }
      if (cnt) y[k] = -Math.min(SOFT_DEPTH[1], Math.max(SOFT_DEPTH[0], Math.exp(sum / cnt)));
    }
    // 距離も、岸の近く（2 マスくらいまで）はなめらかな値にする。波の泡と砂浜の帯が、水ぎわと同じ線に沿う
    for (let k = 0; k < n; k++) {
      const sea = Math.max(0, 0.5 - soft[k]), land = Math.max(0, 0.5 + soft[k]);
      if (on[k]) { seaDist[k] = sea; landDist[k] = land + (landDist[k] - land) * smooth01(1.5, 2.5, landDist[k]); }
      else { landDist[k] = land; seaDist[k] = sea + (seaDist[k] - sea) * smooth01(1.5, 2.5, seaDist[k]); }
    }
    c = { seaDist, landDist, y };
    this.shapes.set(s, c);
    return c;
  }
  // その地点が陸になった年（元からの陸は -1e5）
  landYearAt(x, z) { const k = this.index(x, z); return k < 0 ? -1e5 : this.landYear[k]; }
  // 同じことを、経度・緯度で
  landYearOf(lon, lat) { const [x, z] = this.toXZ(lon, lat); return this.landYearAt(x, z); }

  toXZ(lon, lat) {
    const c = this.meta.center;
    return [(lon - c.lon) * this.meta.mPerDegLon / UNIT, -(lat - c.lat) * this.meta.mPerDegLat / UNIT];
  }
  toLonLat(x, z) {
    const c = this.meta.center;
    return [c.lon + x * UNIT / this.meta.mPerDegLon, c.lat - z * UNIT / this.meta.mPerDegLat];
  }
  gx(x) { return (x + this.W / 2) / this.dx; }
  gz(z) { return (z + this.D / 2) / this.dz; }
  xOf(i) { return -this.W / 2 + i * this.dx; }
  zOf(j) { return -this.D / 2 + j * this.dz; }
  index(x, z) {
    const i = Math.round(this.gx(x)), j = Math.round(this.gz(z));
    if (i < 0 || j < 0 || i >= this.nx || j >= this.ny) return -1;
    return j * this.nx + i;
  }
  sample(arr, x, z) {
    const fx = Math.min(Math.max(this.gx(x), 0), this.nx - 1.001);
    const fz = Math.min(Math.max(this.gz(z), 0), this.ny - 1.001);
    const i = Math.floor(fx), j = Math.floor(fz), ax = fx - i, az = fz - j;
    const k = j * this.nx + i;
    return (arr[k] * (1 - ax) + arr[k + 1] * ax) * (1 - az) + (arr[k + this.nx] * (1 - ax) + arr[k + this.nx + 1] * ax) * az;
  }
  heightAt(x, z) { return this.sample(this.y, x, z); }
  groundAt(x, z) { return Math.max(0, this.heightAt(x, z)); }
  isLand(x, z) { const k = this.index(x, z); return k >= 0 && this.land[k] === 1; }
  inMoji(x, z) { const k = this.index(x, z); return k >= 0 && this.mask[k] === 1; }
  // 斜面の傾き（m/m）
  slopeAt(x, z) {
    const e = this.dx;
    const hx = (this.sample(this.hm, x + e, z) - this.sample(this.hm, x - e, z)) / (2 * e * UNIT);
    const hz = (this.sample(this.hm, x, z + e) - this.sample(this.hm, x, z - e)) / (2 * e * UNIT);
    return Math.hypot(hx, hz);
  }
}

// 決まった種から同じ並びを出す乱数（毎回同じ町並み・森になる）
export function rng(seed = 1) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 町の広がり：種の場所から年 spread m ずつ、max m まで広がる。返り値はその地点が町になる年（ならなければ Infinity）
// 門司の市街は西の海岸ぞい（門司港〜小森江〜大里）に細長く、東側は田野浦と新門司・吉志のほかは浦の集落が点在する
export const TOWN_SEEDS = [
  { name: '門司港', lat: 33.9445, lon: 130.9620, start: 1889, spread: 40, max: 2300 },
  { name: '小森江', lat: 33.9262, lon: 130.9448, start: 1905, spread: 30, max: 1500 },
  { name: '大里', lat: 33.9050, lon: 130.9330, start: 1891, spread: 35, max: 2800 },
  { name: '田野浦', lat: 33.9560, lon: 130.9870, start: 1910, spread: 25, max: 1300 },
  { name: '新門司', lat: 33.8618, lon: 130.9953, start: 1975, spread: 60, max: 2400 },
  { name: '吉志', lat: 33.8760, lon: 130.9750, start: 1970, spread: 45, max: 1400 },
];
export const VILLAGES = [
  { name: '門司関', lat: 33.9563, lon: 130.9656, start: 800, r: 22, n: 26 },
  { name: '大里宿', lat: 33.9070, lon: 130.9320, start: 1650, r: 26, n: 40 },
  { name: '田野浦', lat: 33.9560, lon: 130.9870, start: 1200, r: 20, n: 22 },
  { name: '白野江', lat: 33.9442, lon: 131.0088, start: 1600, r: 18, n: 16 },
  { name: '青浜', lat: 33.9511, lon: 131.0178, start: 1600, r: 16, n: 14 },
  { name: '恒見', lat: 33.8553, lon: 130.9862, start: 1600, r: 18, n: 16 },
];
export function townYearFn(geo) {
  const seeds = TOWN_SEEDS.map((s) => ({ ...s, xz: geo.toXZ(s.lon, s.lat) }));
  return (x, z) => {
    let best = Infinity;
    for (const s of seeds) {
      const dm = Math.hypot(x - s.xz[0], z - s.xz[1]) * UNIT;
      if (dm <= s.max) best = Math.min(best, s.start + dm / s.spread);
    }
    return best;
  };
}
