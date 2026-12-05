// 確認用：壇ノ浦の場面を、画面なしで組み立てて動かす。
// KK_REPO=<リポジトリ> node --import ./reg_three.mjs dan_dry.mjs [地図を出す時刻をカンマ区切りで]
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

function makeCtx(looks) {
  return {
    THREE, world: null, geo, shared: { uFlow: { value: new THREE.Vector4() }, uNight: { value: 0 } }, glow: null,
    year: 1185, pointScale: { value: 1 }, pointMax: { value: 64 }, wind: new THREE.Vector3(0.6, 0, -0.3), rand: rng(7),
    land, ground: (x, z) => geo.groundAt(x, z), look: (o, t) => looks.push([o, t]), reduced: false,
  };
}
const cam = [].concat(def.camera(null))[0];
console.log('camera', JSON.stringify(cam));
console.log('captions', def.captions.map((c) => c[0]).join(','), 'duration', def.duration, 'still', def.still);

// 画面の見え方（遠近つき）：本物のカメラと同じ式で、海・陸・船を文字で並べる
const TAN = Math.tan((30 * Math.PI) / 360);
function view(boats, t, { d, aspect, cols, rows, label, shiftY = 0 }, extra = []) {
  const p = cam.polar, a = cam.azimuth;
  const sp = Math.sin(p), cp = Math.cos(p), sa = Math.sin(a), ca = Math.cos(a);
  const right = [ca, 0, -sa], up = [-cp * sa, sp, -cp * ca], fwd = [-sp * sa, -cp, -sp * ca];
  // shiftY：場面の真ん中を、画面の真ん中から上へずらす量（画面の半分の高さを 1 として）
  const T = [cam.target[0] - up[0] * shiftY * d * TAN, cam.target[1] - up[1] * shiftY * d * TAN, cam.target[2] - up[2] * shiftY * d * TAN];
  const eye = [T[0] + d * sp * sa, T[1] + d * cp, T[2] + d * sp * ca];
  const grid = [];
  for (let r = 0; r < rows; r++) {
    const row = [];
    for (let c = 0; c < cols; c++) {
      const X = (((c + 0.5) / cols) * 2 - 1) * TAN * aspect, Y = (1 - ((r + 0.5) / rows) * 2) * TAN;
      const dir = [fwd[0] + right[0] * X + up[0] * Y, fwd[1] + right[1] * X + up[1] * Y, fwd[2] + right[2] * X + up[2] * Y];
      let ch = ' ';
      if (dir[1] < 0) {
        const s0 = -eye[1] / dir[1];
        ch = '.';
        for (let s = s0 * 0.3; s <= s0; s += s0 * 0.008) {
          const x = eye[0] + dir[0] * s, y = eye[1] + dir[1] * s, z = eye[2] + dir[2] * s;
          if (land(x, z)) { const h = geo.heightAt(x, z); if (h >= y) { ch = h > 18 ? '^' : '#'; break; } }
        }
      }
      row.push(ch);
    }
    grid.push(row);
  }
  let outside = 0;
  const put = (x, y, z, ch, count) => {
    const v = [x - eye[0], y - eye[1], z - eye[2]];
    const zf = v[0] * fwd[0] + v[1] * fwd[1] + v[2] * fwd[2];
    const X = (v[0] * right[0] + v[1] * right[1] + v[2] * right[2]) / zf, Y = (v[0] * up[0] + v[1] * up[1] + v[2] * up[2]) / zf;
    const c = Math.floor(((X / (TAN * aspect) + 1) / 2) * cols), r = Math.floor(((1 - Y / TAN) / 2) * rows);
    if (zf > 0 && r >= 0 && r < rows && c >= 0 && c < cols) grid[r][c] = ch;
    else if (count) outside++;
  };
  // 枠（fit）の四すみ
  for (const [qx, qy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    const w = (qx * cam.fit.w) / 2, h = (qy * cam.fit.h) / 2;
    put(cam.target[0] + right[0] * w + up[0] * h, cam.target[1] + up[1] * h, cam.target[2] + right[2] * w + up[2] * h, '+');
  }
  for (const b of boats) put(b.x, b.y, b.z, b.ch, true);
  for (const e of extra) put(e[0], e[1], e[2], e[3]);
  console.log(`--- t=${t.toFixed(1)} ${label}（d=${d.toFixed(0)}。h 平氏 / g 源氏 / x 転覆 / 大文字=大きい船 / F 柵 / Y 義経 / + 枠のすみ）画面の外の船 ${outside}`);
  console.log(grid.map((r) => r.join('')).join('\n'));
}
const DESK = { d: (cam.fit.h * 900) / (2 * TAN * 852), aspect: 1.6, cols: 118, rows: 37, label: 'パソコン 1440×900' };
// スマホ：札が下 3 割を隠す前提で、場面を上へずらす
const PHONE = { d: (cam.fit.w * 844) / (2 * TAN * 342), aspect: 390 / 844, cols: 46, rows: 50, label: 'スマホ 390×844（下 14 行ほどは札の下）', shiftY: 0.28 };

function readBoats(inst) {
  // 船のまとまり：InstancedMesh のうち、旗でないほう（先に足したほう）
  const im = inst.group.children.filter((o) => o.isInstancedMesh);
  const out = [];
  [[im[0], 'h'], [im[2], 'g']].forEach(([m, ch]) => {
    const a = m.instanceMatrix.array;
    for (let i = 0; i < m.count; i++) {
      const o = i * 16;
      const k = Math.hypot(a[o], a[o + 1], a[o + 2]);
      if (k === 0) continue;
      // 横倒し：船の上向き（行列の 2 列め）の y
      const up = a[o + 5] / k;
      out.push({ i, side: ch, x: a[o + 12], y: a[o + 13], z: a[o + 14], k, up, ux: a[o] / k, uz: a[o + 2] / k, ch: up < 0.4 ? 'x' : k > 1.2 ? ch.toUpperCase() : ch });
    }
  });
  return out;
}
function finite(inst) {
  let bad = 0;
  inst.group.traverse((o) => {
    if (o.isInstancedMesh) for (const v of o.instanceMatrix.array) if (!Number.isFinite(v)) bad++;
    const p = o.geometry?.attributes?.position;
    if (p) for (const v of p.array) if (!Number.isFinite(v)) bad++;
  });
  return bad;
}

// 2 艘の船体（少し小さめの長方形）が重なっているか
function overlap(p, q) {
  const hl = [3.2 * p.k, 3.2 * q.k], hw = [0.85 * p.k, 0.85 * q.k];
  const ax = [[p.ux, p.uz], [-p.uz, p.ux], [q.ux, q.uz], [-q.uz, q.ux]];
  const dx = q.x - p.x, dz = q.z - p.z;
  for (const [nx, nz] of ax) {
    const rp = hl[0] * Math.abs(p.ux * nx + p.uz * nz) + hw[0] * Math.abs(-p.uz * nx + p.ux * nz);
    const rq = hl[1] * Math.abs(q.ux * nx + q.uz * nz) + hw[1] * Math.abs(-q.uz * nx + q.ux * nz);
    if (Math.abs(dx * nx + dz * nz) > rp + rq) return false;
  }
  return true;
}
const marks = (process.argv[2] ?? '0,6,14,20,25,28,31.2,38,42,46,52').split(',').map(Number);

// 1) ふつうの再生：1/60 秒ずつ。終わったあとも 14 秒ぶん回す（最後の絵のまま、粒だけ動く）
{
  const looks = [];
  const ctx = makeCtx(looks);
  const t0 = Date.now();
  const inst = def.build(ctx);
  console.log('build ms', Date.now() - t0, 'children', inst.group.children.map((o) => `${o.type}${o.isInstancedMesh ? '×' + o.count : ''}`).join(' '), 'hole', JSON.stringify(inst.hole));
  let tris = 0;
  inst.group.traverse((o) => { const p = o.geometry?.attributes?.position; if (p && o.isMesh) tris += (p.count / 3) * (o.isInstancedMesh ? o.count : 1); });
  console.log('三角形（全部のインスタンスを合わせて）', tris, '数でない値', finite(inst));
  const dt = 1 / 60;
  let wet = 0, maxSp = 0, maxSpAt = null, minD = [9e9, 0, null], prev = null, frames = 0, worst = 0;
  const hits = new Map(); // 重なった組 → [はじめの時刻, 終わりの時刻, 回数]
  const landHits = new Map();
  let mi = 0;
  for (let c = 0; c <= def.duration + 14; c += dt) {
    const t = Math.min(c, def.duration);
    const f0 = performance.now();
    inst.update(t, dt, c);
    worst = Math.max(worst, performance.now() - f0);
    frames++;
    const B = readBoats(inst);
    for (const b of B) {
      if (land(b.x, b.z)) { wet++; const key = `${b.side}${b.i}`; if (!landHits.has(key)) landHits.set(key, [c.toFixed(2), b.x.toFixed(1), b.z.toFixed(1)]); }
    }
    if (prev && prev.length === B.length) {
      for (let i = 0; i < B.length; i++) {
        const sp = Math.hypot(B[i].x - prev[i].x, B[i].z - prev[i].z) / dt;
        if (sp > maxSp) { maxSp = sp; maxSpAt = [c.toFixed(2), B[i].side + B[i].i]; }
      }
    }
    prev = B;
    if (frames % 6 === 0) {
      for (let i = 0; i < B.length; i++) for (let j = i + 1; j < B.length; j++) {
        const d = Math.hypot(B[i].x - B[j].x, B[i].z - B[j].z);
        if (d < minD[0]) minD = [d, c.toFixed(2), B[i].side + B[i].i + '/' + B[j].side + B[j].i];
        if (d < 9 && B[i].up > 0.4 && B[j].up > 0.4 && overlap(B[i], B[j])) {
          const key = B[i].side + B[i].i + '/' + B[j].side + B[j].i;
          const h = hits.get(key) ?? [c, c, 0];
          h[1] = c; h[2]++;
          hits.set(key, h);
        }
      }
    }
    while (mi < marks.length && c >= marks[mi]) {
      const extra = [[inst.hole.a[0], geo.heightAt(inst.hole.a[0], inst.hole.a[1]) + 4, inst.hole.a[1], 'F']];
      const hero = inst.group.children.find((o) => o.isMesh && !o.isInstancedMesh && o.material.type === 'MeshBasicMaterial');
      if (hero?.visible) extra.push([hero.position.x, hero.position.y, hero.position.z, 'Y']);
      view(B, c, DESK, extra);
      if (process.env.PHONE) view(B, c, PHONE, extra);
      mi++;
    }
  }
  const parts = inst.group.children.filter((o) => o.isPoints || o.isLineSegments).map((o) => o.type);
  console.log('コマ数', frames, '1 コマの最長 ms', worst.toFixed(2), '数でない値', finite(inst));
  console.log('陸の上にいた回数', wet, [...landHits].slice(0, 12).map(([k, v]) => `${k}@${v.join('/')}`).join(' '));
  console.log('いちばん速い船', maxSp.toFixed(1), '単位/秒', maxSpAt, ' いちばん近い 2 艘', minD[0].toFixed(2), minD[1], minD[2]);
  const hl = [...hits].sort((p, q) => q[1][2] - p[1][2]);
  console.log('船体が重なった組', hl.length, hl.slice(0, 24).map(([k, h]) => `${k}@${h[0].toFixed(1)}-${h[1].toFixed(1)}(${(h[2] / 10).toFixed(1)}s)`).join(' '));
  console.log('look の呼び出し', JSON.stringify(looks), 'uFlow', ctx.shared.uFlow.value.toArray().map((v) => v.toFixed(1)).join(','), parts.join(' '));
  inst.dispose();
}

// 2) 動きを減らす設定のとき：1/30 秒ずつ進めて、最後に dt = 0 で 1 回
for (const T of [def.still, 6, 22, 44, def.duration]) {
  const looks = [];
  const ctx = makeCtx(looks);
  const inst = def.build(ctx);
  for (let t = 0; t < T; t += 1 / 30) inst.update(t, 1 / 30, t);
  inst.update(T, 0, T);
  const B = readBoats(inst);
  const hero = inst.group.children.find((o) => o.isMesh && !o.isInstancedMesh && o.material.type === 'MeshBasicMaterial');
  console.log(`still ${T}: 船 ${B.length} 転覆 ${B.filter((b) => b.ch === 'x').length} 陸の上 ${B.filter((b) => land(b.x, b.z)).length} 数でない値 ${finite(inst)} look ${looks.length} 義経 ${hero.visible ? hero.position.toArray().map((v) => v.toFixed(1)).join(',') : '見えない'}`);
  inst.dispose();
}
