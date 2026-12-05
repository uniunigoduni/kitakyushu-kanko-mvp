// 確認用：岸壁の土台（js/map/town.js の scanQuays・quayList）を、数で確かめる。開発のときだけ動かす。
// 使い方：node tools/check_quays.mjs [リポジトリのフォルダ]（書かなければ、この道具の 1 つ上のフォルダ）
// 段（海岸線の形）ごとに出すもの：
//   その段のあいだ建っている箱（今の建物の長方形と、前の建物）の数、
//   中心が「描かれる水面より下の地面」にある箱の数、中心かすみが水にかかる箱の数（土台を付ける箱）、
//   その段のあいだ出ている土台の数、水にかかるのに土台のない箱の数（0 でないとおかしい）
// 最後に、土台の数の合計と、今の建物・前の建物の内わけを出す
import fs from 'node:fs';
import path from 'node:path';
import { register } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
const repo = path.resolve(process.argv[2] ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
// ブラウザーでは index.html の importmap が three の場所を決める。ここでは同じことを、読み込みの手順に足す
const vendor = pathToFileURL(path.join(repo, 'vendor')).href;
register('data:text/javascript,' + encodeURIComponent(`
  const MAP = { three: '${vendor}/three/build/three.module.js', 'camera-controls': '${vendor}/camera-controls/camera-controls.module.js' };
  export async function resolve(spec, context, next) {
    if (MAP[spec]) return { url: MAP[spec], shortCircuit: true };
    if (spec.startsWith('three/addons/')) return { url: '${vendor}/three/examples/jsm/' + spec.slice(13), shortCircuit: true };
    return next(spec, context);
  }`));
const ab = (p) => { const b = fs.readFileSync(p); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
globalThis.fetch = async (url) => {
  const p = path.join(repo, 'data', String(url).split('/').pop());
  return { ok: true, json: async () => JSON.parse(fs.readFileSync(p, 'utf8')), arrayBuffer: async () => ab(p) };
};
const { loadGeo } = await import(pathToFileURL(path.join(repo, 'js/map/geo.js')).href);
const { readTown, scanQuays, quayList } = await import(pathToFileURL(path.join(repo, 'js/map/town.js')).href);
const geo = await loadGeo('data/');
const town = readTown(geo, { meta: JSON.parse(fs.readFileSync(path.join(repo, 'data/buildings.json'), 'utf8')), bin: ab(path.join(repo, 'data/buildings.bin')) });
const { X, Z, W, D, ANG, lots } = town;
// 箱の並び（buildRealTown と同じ）
const boxes = [];
for (const b of lots) {
  for (let i = b.first; i < b.first + b.n; i++) boxes.push({ x: X[i], z: Z[i], w: W[i], d: D[i], ang: ANG[i], born: b.year2, die: Infinity, step: b.step, now: true });
  for (const p of b.pre) boxes.push({ ...p, now: false });
}
const years = geo.coastYears, last = years.length - 1;
// 段を古い順に調べる。調べた直後に wet1 がその段になっている箱が、その段で水にかかる箱
const wetAt = [];
for (let s = 0; s <= last; s++) {
  const n = scanQuays(geo, boxes, s);
  wetAt.push(boxes.filter((p) => p.wet1 === s));
  if (wetAt[s].length !== n) throw new Error(`段 ${s}：水にかかる箱の数が合わない（${n} と ${wetAt[s].length}）`);
}
const quays = quayList(geo, boxes);
console.log(`建物 ${lots.length}、箱 ${boxes.length}（今の建物の長方形 ${town.N}、前の建物 ${town.olds}）`);
let bad = 0;
for (let s = 0; s <= last; s++) {
  const shape = geo.coastShape(s), from = years[s], until = s < last ? years[s + 1] : Infinity;
  const alive = (p) => p.step <= s && p.born < until && p.die > from;
  let live = 0, under = 0, bare = 0;
  for (const p of boxes) {
    if (!alive(p)) continue;
    live++;
    if (geo.sample(shape.y, p.x, p.z) < 0) under++;
  }
  const shown = quays.filter((q) => alive(q));
  // 水にかかる箱には、その箱がこの段のあいだ建っている年をすべておおう土台があるはず
  for (const p of wetAt[s]) {
    const a = Math.max(from, p.born), b = Math.min(until, p.die); // この箱が、この段のあいだ建っている年
    if (!shown.some((q) => q.x === p.x && q.z === p.z && q.step === p.step && q.born <= a && q.die >= b)) bare++;
  }
  bad += bare;
  console.log(`段 ${s}（${Number.isFinite(from) ? from : '元からの陸'}〜）建っている箱 ${live}、中心が水面より下 ${under}、水にかかる箱 ${wetAt[s].length}、出ている土台 ${shown.length}、土台のない箱 ${bare}`);
}
console.log(`土台 ${quays.length}（今の建物 ${quays.filter((q) => q.now).length}、前の建物 ${quays.filter((q) => !q.now).length}）、土台のない箱の合計 ${bad}`);
process.exitCode = bad ? 1 : 0;
