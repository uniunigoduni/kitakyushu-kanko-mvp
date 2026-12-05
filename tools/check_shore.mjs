// 確認用：なめらかにした波打ち際（js/map/geo.js の coastShape）を、数で確かめる。開発のときだけ動かす。
// 使い方：node tools/check_shore.mjs [リポジトリのフォルダ]（書かなければ、この道具の 1 つ上のフォルダ）
// 段ごとに出すもの：
//   陸が水の下・海が水の上（陸と海が入れ替わった頂点。0 でないとおかしい）、数でない値、高さの変わった陸の頂点（0 でないとおかしい）、
//   深さを変えた海の頂点の数と深さの幅、水ぎわの位置（陸の頂点から海の頂点へ向かう割合 t）の 10%・50%・90% の値（直す前 → 直した後）
// いちばん新しい段では、中心が水面より下の地面にある建物の数（直す前 → 直した後）も出す
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const repo = path.resolve(process.argv[2] ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
const ab = (p) => { const b = fs.readFileSync(p); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
globalThis.fetch = async (url) => {
  const p = path.join(repo, 'data', String(url).split('/').pop());
  return { ok: true, json: async () => JSON.parse(fs.readFileSync(p, 'utf8')), arrayBuffer: async () => ab(p) };
};
const { loadGeo, SUNK, UNIT } = await import(pathToFileURL(path.join(repo, 'js/map/geo.js')).href);
const geo = await loadGeo('data/');
const { nx, ny } = geo, n = nx * ny;
const last = geo.coastYears.length - 1;
// 建物（今の町）の中心
const bin = ab(path.join(repo, 'data/buildings.bin'));
const N = Math.floor(bin.byteLength / 14), dv = new DataView(bin);
const B = [];
for (let i = 0; i < N; i++) {
  if ((dv.getUint8(N * 13 + i) & 0x80) && B.length) continue;
  B.push([dv.getInt16(i * 2, true) * 0.5 / UNIT, dv.getInt16(N * 2 + i * 2, true) * 0.5 / UNIT]);
}
const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : NaN; };
const t0 = Date.now();
let worst = 0;
for (let s = 0; s <= last; s++) {
  const t1 = Date.now();
  const c = geo.coastShape(s);
  worst = Math.max(worst, Date.now() - t1);
  const on = (k) => geo.coastStep[k] <= s;
  const old = geo.y.slice();
  for (let k = 0; k < n; k++) if (geo.land[k] && !on(k)) old[k] = SUNK;
  let flipLand = 0, flipSea = 0, changed = 0, minD = 9, maxD = 0, landChanged = 0, nan = 0;
  const tOld = [], tNew = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i;
    if (!Number.isFinite(c.y[k]) || !Number.isFinite(c.seaDist[k]) || !Number.isFinite(c.landDist[k])) nan++;
    if (on(k)) { if (!(c.y[k] > 0)) flipLand++; if (c.y[k] !== old[k]) landChanged++; }
    else {
      if (!(c.y[k] < 0)) flipSea++;
      if (c.y[k] !== old[k]) { changed++; minD = Math.min(minD, -c.y[k]); maxD = Math.max(maxD, -c.y[k]); }
    }
    for (const kk of [i < nx - 1 ? k + 1 : -1, j < ny - 1 ? k + nx : -1]) {
      if (kk < 0 || on(k) === on(kk)) continue;
      const a = on(k) ? k : kk, b = on(k) ? kk : k;
      tOld.push(old[a] / (old[a] - old[b])); tNew.push(c.y[a] / (c.y[a] - c.y[b]));
    }
  }
  let wetOld = 0, wetNew = 0;
  if (s === last) for (const [x, z] of B) { if (geo.sample(old, x, z) < 0) wetOld++; if (geo.sample(c.y, x, z) < 0) wetNew++; }
  const yr = geo.coastYears[s] === -Infinity ? '元' : geo.coastYears[s];
  console.log(`段${s}（${yr}） 陸が水の下 ${flipLand} 海が水の上 ${flipSea} 数でない ${nan} 陸の高さが変わった ${landChanged} 深さを変えた頂点 ${changed}（${minD.toFixed(2)}〜${maxD.toFixed(2)}） 岸の辺 ${tOld.length} t 前 ${q(tOld, 0.1).toFixed(2)}/${q(tOld, 0.5).toFixed(2)}/${q(tOld, 0.9).toFixed(2)} 後 ${q(tNew, 0.1).toFixed(2)}/${q(tNew, 0.5).toFixed(2)}/${q(tNew, 0.9).toFixed(2)}` + (s === last ? ` 水の中の建物 前 ${wetOld} 後 ${wetNew}（全 ${B.length}）` : ''));
}
console.log(`全部で ${Date.now() - t0} ms、いちばん長い段 ${worst} ms`);
