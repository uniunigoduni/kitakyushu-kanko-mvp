// 確認用：壇ノ浦の場面の画面を、本物の舞台（js/scenes/stage.js の frame）と同じ枠取りの式で、文字で描く。
// KK_REPO=<リポジトリ> node --import ./reg_three.mjs dan_view.mjs <desk|lap|phone> <時刻,…>   （SHOT=番号 で構図を固定）
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const repo = process.env.KK_REPO;
const ab = (p) => { const b = fs.readFileSync(p); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
globalThis.fetch = async (url) => {
  const p = path.join(repo, 'data', String(url).split('/').pop());
  return { ok: true, json: async () => JSON.parse(fs.readFileSync(p, 'utf8')), arrayBuffer: async () => ab(p) };
};
const ctx2d = { createRadialGradient: () => ({ addColorStop() {} }), beginPath() {}, arc() {}, fill() {}, fillStyle: '' };
globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx2d }) };
const imp = (p) => import(pathToFileURL(path.join(repo, p)).href);
const THREE = await imp('vendor/three/build/three.module.js');
const { loadGeo, rng } = await imp('js/map/geo.js');
const geo = await loadGeo('data/');
const def = (await imp('js/scenes/dannoura.js')).default;
const step = geo.coastStepAt(1185);
const land = (x, z) => { const k = geo.index(x, z); return k >= 0 && !!geo.land[k] && geo.coastStep[k] <= step; };

const kind = process.argv[2] ?? 'desk';
const WIN = {
  desk: { W: 1092, H: 692, card: [12, 692 - 12 - 261, 324, 680] },
  lap: { W: 932, H: 512, card: [12, 512 - 12 - 261, 324, 500] },
  phone: { W: 290, H: 676, card: [8, 676 - 8 - 271, 282, 668] },
}[kind];
const CW = Number(process.env.CW ?? 8), CH = CW * 2;
const marks = (process.argv[3] ?? '3').split(',').map(Number);
const cams = [].concat(def.camera({ size: { W: WIN.W, H: WIN.H } }));
const camAt = (t) => { let k = 0; for (let i = 1; i < cams.length; i++) if (t >= (cams[i].t ?? 0)) k = i; return process.env.SHOT != null ? Number(process.env.SHOT) : k; };

// 地名（world.js の LABELS を文字として読む）
const LABELS = [];
for (const m of fs.readFileSync(path.join(repo, 'js/map/world.js'), 'utf8').matchAll(/\{ t: '([^']+)', lat: ([\d.]+), lon: ([\d.]+), cls: '([^']+)'(?:, alt: \[\[(\d+), '([^']+)'\]\])?(?:, from: (\d+))?/g)) {
  if (m[7] && 1185 < +m[7]) continue;
  const [x, z] = geo.toXZ(+m[3], +m[2]);
  const lift = m[4].includes('sea') ? 2 : m[4].includes('peak') ? 3 : 4;
  LABELS.push({ name: m[5] && 1185 < +m[5] ? m[6] : m[1], x, y: Math.max(0, geo.heightAt(x, z)) + lift + (def.lift?.[m[1]] ?? 0), z, w: m[1].length * 13 + 12 });
}

const TAN = Math.tan((30 * Math.PI) / 360), M = 12;
function frameOf(cam) {
  const { W, H, card: ob } = WIN;
  const { target: P, polar: p, azimuth: a, fit } = cam;
  const need = (r) => Math.max((fit.w * H) / (2 * TAN * Math.max(80, r.x1 - r.x0)), (fit.h * H) / (2 * TAN * Math.max(80, r.y1 - r.y0)));
  const full = { x0: M, y0: M, x1: W - M, y1: H - M };
  let r = full, which = '全体';
  if (ob && ob[0] < full.x1 && ob[2] > full.x0 && ob[1] < full.y1 && ob[3] > full.y0) {
    const cands = [{ ...full, y1: ob[1] - M, n: '札の上' }, { ...full, y0: ob[3] + M, n: '札の下' }, { ...full, x1: ob[0] - M, n: '札の左' }, { ...full, x0: ob[2] + M, n: '札の右' }]
      .filter((q) => q.x1 - q.x0 >= 80 && q.y1 - q.y0 >= 80);
    if (cands.length) { r = cands.reduce((b, q) => (need(q) < need(b) ? q : b)); which = r.n; }
  }
  const d = need(r), upp = (2 * d * TAN) / H;
  const cx = (r.x0 + r.x1) / 2, cy = (r.y0 + r.y1) / 2;
  const ax = (cx - W / 2) * upp, ay = (cy - H / 2) * upp;
  const ca = Math.cos(a), sa = Math.sin(a), cp = Math.cos(p), sp = Math.sin(p);
  const T = [P[0] - ca * ax - cp * sa * ay, P[1] + sp * ay, P[2] + sa * ax - cp * ca * ay];
  return { d, upp, r, which, T, right: [ca, 0, -sa], up: [-cp * sa, sp, -cp * ca], fwd: [-sp * sa, -cp, -sp * ca], eye: [T[0] + d * sp * sa, T[1] + d * cp, T[2] + d * sp * ca] };
}

function draw(t, k, things) {
  const cam = cams[k], f = frameOf(cam);
  const { W, H, card } = WIN;
  const cols = Math.round(W / CW), rows = Math.round(H / CH), aspect = W / H;
  const { eye, right, up, fwd } = f;
  const grid = [];
  let landCells = 0;
  for (let r = 0; r < rows; r++) {
    const row = [];
    for (let c = 0; c < cols; c++) {
      const X = (((c + 0.5) / cols) * 2 - 1) * TAN * aspect, Y = (1 - ((r + 0.5) / rows) * 2) * TAN;
      const dir = [fwd[0] + right[0] * X + up[0] * Y, fwd[1] + right[1] * X + up[1] * Y, fwd[2] + right[2] * X + up[2] * Y];
      let ch = ' ';
      const s0 = dir[1] < 0 ? -eye[1] / dir[1] : 4000;
      if (dir[1] < 0) ch = geo.index(eye[0] + dir[0] * s0, eye[2] + dir[2] * s0) < 0 ? ' ' : '.';
      for (let s = 4; s <= s0; s += Math.max(0.6, s * 0.006)) {
        const x = eye[0] + dir[0] * s, y = eye[1] + dir[1] * s, z = eye[2] + dir[2] * s;
        if (y < 60 && land(x, z)) { const h = geo.heightAt(x, z); if (h >= y) { ch = h > 18 ? '^' : h > 6 ? 'm' : '#'; landCells++; break; } }
      }
      row.push(ch);
    }
    grid.push(row);
  }
  const proj = (x, y, z) => {
    const v = [x - eye[0], y - eye[1], z - eye[2]];
    const zf = v[0] * fwd[0] + v[1] * fwd[1] + v[2] * fwd[2];
    const X = (v[0] * right[0] + v[1] * right[1] + v[2] * right[2]) / zf, Y = (v[0] * up[0] + v[1] * up[1] + v[2] * up[2]) / zf;
    return [((X / (TAN * aspect) + 1) / 2) * W, ((1 - Y / TAN) / 2) * H, zf];
  };
  const put = (px, py, ch) => { const c = Math.floor(px / CW), r = Math.floor(py / CH); if (r >= 0 && r < rows && c >= 0 && c < cols) { grid[r][c] = ch; return true; } return false; };
  const inRect = (px, py, q) => px >= q[0] && px <= q[2] && py >= q[1] && py <= q[3];
  // 札のふち
  for (let x = card[0]; x <= card[2]; x += CW / 2) { put(x, card[1], ':'); put(x, card[3] - 1, ':'); }
  for (let y = card[1]; y <= card[3]; y += CH / 2) { put(card[0], y, ':'); put(card[2] - 1, y, ':'); }
  // 枠（fit）の四すみ
  const P = cam.target;
  for (const [qx, qy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    const w = (qx * cam.fit.w) / 2, h = (qy * cam.fit.h) / 2;
    const q = proj(P[0] + right[0] * w + up[0] * h, P[1] + up[1] * h, P[2] + right[2] * w + up[2] * h);
    put(q[0], q[1], '+');
  }
  const cnt = { in: 0, out: 0, card: 0, fit: 0 };
  const rr = f.r;
  for (const b of things.boats) {
    const L = 3.6 * b.k;
    const a = proj(b.x - b.ux * L, b.y + 0.5, b.z - b.uz * L), e = proj(b.x + b.ux * L, b.y + 0.5, b.z + b.uz * L);
    const n = Math.max(1, Math.ceil(Math.hypot(e[0] - a[0], e[1] - a[1]) / (CW * 0.7)));
    for (let i = 0; i <= n; i++) put(a[0] + ((e[0] - a[0]) * i) / n, a[1] + ((e[1] - a[1]) * i) / n, b.ch);
    if (b.ch !== 'x') put(e[0], e[1], Math.abs(e[0] - a[0]) > Math.abs(e[1] - a[1]) ? (e[0] > a[0] ? '>' : '<') : (e[1] > a[1] ? 'v' : 'A'));
    const c = proj(b.x, b.y, b.z);
    if (inRect(c[0], c[1], [0, 0, W, H])) { cnt.in++; if (inRect(c[0], c[1], card)) cnt.card++; if (inRect(c[0], c[1], [rr.x0, rr.y0, rr.x1, rr.y1])) cnt.fit++; } else cnt.out++;
  }
  for (const e of things.extra) { const q = proj(e[0], e[1], e[2]); put(q[0], q[1], e[3]); }
  const legend = [];
  LABELS.forEach((L, i) => {
    const q = proj(L.x, L.y, L.z);
    if (q[2] > 0 && inRect(q[0], q[1], [0, 0, W, H])) {
      for (let x = q[0] - L.w / 2; x <= q[0] + L.w / 2; x += CW) put(x, q[1], '=');
      put(q[0], q[1], String(i % 10));
      legend.push(`${i % 10}=${L.name}(${Math.round(q[0])},${Math.round(q[1])})`);
    }
  });
  console.log(`--- ${kind} t=${t.toFixed(1)} 構図${k}（${f.which}に収める ${Math.round(rr.x1 - rr.x0)}×${Math.round(rr.y1 - rr.y0)}px）d=${f.d.toFixed(0)} 1px=${f.upp.toFixed(3)} 船の長さ ${(7.2 / f.upp).toFixed(0)}px　船：窓の中 ${cnt.in}（枠の中 ${cnt.fit}・札の下 ${cnt.card}）窓の外 ${cnt.out}　陸のマス ${(100 * landCells / (cols * rows)).toFixed(0)}%　地名 ${legend.join(' ')}`);
  console.log(grid.map((r) => r.join('')).join('\n'));
}

function readBoats(inst) {
  const im = inst.group.children.filter((o) => o.isInstancedMesh);
  const out = [];
  [[im[0], 'h'], [im[2], 'g']].forEach(([m, ch]) => {
    const a = m.instanceMatrix.array;
    for (let i = 0; i < m.count; i++) {
      const o = i * 16, k = Math.hypot(a[o], a[o + 1], a[o + 2]);
      if (k === 0) continue;
      const upY = a[o + 5] / k;
      out.push({ x: a[o + 12], y: a[o + 13], z: a[o + 14], k, ux: a[o] / k, uz: a[o + 2] / k, ch: upY < 0.4 ? 'x' : k > 1.2 ? ch.toUpperCase() : ch });
    }
  });
  return out;
}
const looks = [];
const ctx = {
  THREE, world: null, geo, shared: { uFlow: { value: new THREE.Vector4() }, uNight: { value: 0 } }, glow: null,
  year: 1185, pointScale: { value: 1 }, pointMax: { value: 64 }, wind: new THREE.Vector3(0.6, 0, -0.3), rand: rng(7),
  land, ground: (x, z) => geo.groundAt(x, z), look: (o, t) => looks.push([o, t]), reduced: false,
};
const inst = def.build(ctx);
console.log('構図', cams.map((c, i) => `${i}:t${c.t ?? 0} 幅${c.fit.w}×${c.fit.h}`).join(' / '), ' 穴', JSON.stringify(inst.hole));
const dt = 1 / 30;
let mi = 0;
const last = Math.max(...marks);
for (let c = 0; c <= last + dt; c += dt) {
  const t = Math.min(c, def.duration);
  inst.update(t, dt, c);
  while (mi < marks.length && c >= marks[mi] - 1e-6) {
    const [hx, hz] = inst.hole.a, hy = geo.heightAt(hx, hz);
    const extra = [[hx, hy + 6.6, hz, 'F'], [hx - 6, geo.heightAt(hx - 6, hz), hz, 'f'], [hx + 6, geo.heightAt(hx + 6, hz), hz, 'f'], [hx, geo.heightAt(hx, hz - 5.2), hz - 5.2, 'f'], [hx, geo.heightAt(hx, hz + 5.2), hz + 5.2, 'f']];
    const hero = inst.group.children.find((o) => o.isMesh && !o.isInstancedMesh && o.material.type === 'MeshBasicMaterial');
    if (hero?.visible) extra.push([hero.position.x, hero.position.y + 1, hero.position.z, '@']);
    draw(marks[mi], camAt(marks[mi]), { boats: readBoats(inst), extra });
    mi++;
  }
}
inst.dispose();
