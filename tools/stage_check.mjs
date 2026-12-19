// 開発時に動かす：特別な場面（壇ノ浦の合戦）の間に地図を動かしたときの動きの確認。
// GPU で動くブラウザを画面なしで開き、マウス（パソコン幅 1440×900）と指（スマホ幅 390×844）の操作を実際に送って、
// 海面の 1 点（地図の座標で x 58・z -585）が画面のどこに映るかを 1 コマごとに記録し、
// 絵が跳ばないか・場面が続くか・カメラが場面の構図へ戻るか・閉じたら入る前の視点へ戻るかを判定する。
// 用意は tools/shots.mjs と同じ（リポジトリの外に作業フォルダを作り、そこを今いる場所にして動かす。
// playwright-core は今いる場所の node_modules から読む。ブラウザの置き場所は環境変数 PLAYWRIGHT_BROWSERS_PATH）。
//   node <リポジトリ>/tools/stage_check.mjs <リポジトリ> <出力フォルダ> [desktop|phone]
//   幅を書かなければ両方を続けて確かめる。1 つの幅で約1分半。
// 入れてあるブラウザを使うときは、環境変数 SHOTS_BROWSER に実行ファイルの場所を書く（tools/shots.mjs と同じ）。
// 配信は 127.0.0.1 だけ・キャッシュなしで、この道具の中で立てて、終わったら止める。ブラウザも閉じる。
// 出力は <出力フォルダ>/<幅>_NN_*.jpg と report.json。画面には PASS／FAIL の行と、
// 最後に「RESULT pass 通った数 / 全部の数  errors エラーの数」を出す。
// ブラウザの起動の指定（下の args）は Apple の GPU（Metal）向け。ほかの GPU では、そのパソコンに合う指定に書き換える。
// 場面の時刻は window.__app.stage.time で読み、構図は window.__app.stage.seek(秒) で出す（どちらも確認用）。
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(path.join(process.cwd(), 'noop.js'));
const { chromium } = require('playwright-core');
const root = path.resolve(process.argv[2]), outDir = path.resolve(process.argv[3]);
const only = process.argv[4] ?? 'desktop,phone';
fs.mkdirSync(outDir, { recursive: true });
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.avif': 'image/avif', '.woff2': 'font/woff2', '.bin': 'application/octet-stream', '.mp4': 'video/mp4', '.webm': 'video/webm' };
const server = http.createServer((req, res) => {
  let p; try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400).end(); return; }
  let file = path.join(root, p);
  if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
  let st = null;
  try { st = fs.statSync(file); if (st.isDirectory()) { file = path.join(file, 'index.html'); st = fs.statSync(file); } } catch { st = null; }
  if (!st || !st.isFile()) { res.writeHead(404).end('not found'); return; }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store', 'Content-Length': st.size });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const SIZES = {
  desktop: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
};
const results = [];
const errors = [];
const ok = (size, name, pass, detail) => { results.push({ size, name, pass, detail }); console.log(`${pass ? 'PASS' : 'FAIL'} [${size}] ${name}  ${detail ?? ''}`); };
const browser = await chromium.launch({ headless: true, executablePath: process.env.SHOTS_BROWSER || undefined, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--use-mock-keychain', '--password-store=basic'] });
try {
  for (const size of only.split(',')) {
    const ctx = await browser.newContext(SIZES[size]);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(`[${size}] pageerror: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`[${size}] console: ${m.text().slice(0, 300)}`); });
    await page.goto(base + '/?intro=0', { waitUntil: 'load' });
    await page.waitForFunction(() => window.__app && window.__app.sites && window.__world && !document.body.classList.contains('is-loading'), null, { timeout: 90000 });
    const sleep = (ms) => page.waitForTimeout(ms);
    const shot = (name) => page.screenshot({ path: path.join(outDir, `${size}_${name}.jpg`), type: 'jpeg', quality: 78 });
    await page.evaluate(() => {
      window.__S = { on: false, rows: [], pt: null };
      const tick = () => {
        requestAnimationFrame(tick);
        const S = window.__S;
        if (!S.on) return;
        const w = window.__world;
        S.pt ??= new w.THREE.Vector3(58, 0, -585);
        const q = w.project(S.pt, {});
        S.rows.push([performance.now(), q.x, q.y, w.controls.distance]);
      };
      requestAnimationFrame(tick);
    });
    const gpu = await page.evaluate(() => { const gl = window.__world.renderer.getContext(), e = gl.getExtension('WEBGL_debug_renderer_info'); return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'unknown'; });
    console.log(`[${size}] gpu: ${gpu}`);
    console.log(`[${size}] 解像度の倍率（はじめ） ${await page.evaluate(() => window.__world.renderer.getPixelRatio())}`);
    const state = () => page.evaluate(() => {
      const w = window.__world, c = w.controls, T = w.THREE;
      const p = c.getPosition(new T.Vector3(), false), t = c.getTarget(new T.Vector3(), false);
      const q = w.project(new T.Vector3(58, 0, -585), {});
      return { d: +c.distance.toFixed(2), t: [t.x, t.y, t.z].map((v) => +v.toFixed(2)), p: [p.x, p.y, p.z].map((v) => +v.toFixed(2)), s: [+q.x.toFixed(1), +q.y.toFixed(1)], active: window.__app.stage.active, pr: w.renderer.getPixelRatio(), action: c.currentAction, smooth: c.smoothTime, cap: document.querySelector('.stage-cap')?.textContent ?? '' };
    });
    const near = (a, b, tol = 1.5) => Math.abs(a.d - b.d) < tol && a.t.every((v, i) => Math.abs(v - b.t[i]) < tol);
    const samp = async (on) => page.evaluate((on) => { const S = window.__S; if (on) { S.rows = []; S.on = true; return null; } S.on = false; return S.rows; }, on);
    const steps = (rows) => rows.slice(1).map((r, i) => +Math.hypot(r[1] - rows[i][1], r[2] - rows[i][2]).toFixed(1));
    const sum = (rows) => { const st = steps(rows); return { frames: rows.length, max: Math.max(0, ...st), first: st.slice(0, 10).join(' '), total: rows.length ? [+(rows.at(-1)[1] - rows[0][1]).toFixed(1), +(rows.at(-1)[2] - rows[0][2]).toFixed(1)] : null }; };
    const enter = async () => {
      await page.evaluate(async () => {
        const { yearToT } = await import('/js/eras.js');
        window.__app.setT(yearToT(1100.5));
        window.__world.settleCoast();
      });
      await sleep(600);
      const b = await state();
      await page.evaluate(() => { window.__app.selectSite('dannoura', { from: 'list' }); });
      await page.waitForFunction(() => window.__app.stage.active, null, { timeout: 30000 });
      for (let i = 0; i < 100; i++) { if (await page.evaluate(() => window.__app.stage.seek(0.3))) break; await sleep(100); }
      return b;
    };
    const seek = async (t) => { await page.evaluate((t) => window.__app.stage.seek(t), t); await sleep(250); return Date.now(); };
    const box = await page.evaluate(() => { const b = window.__world.geo.mojiBox; return { x0: b.x0 - 160, x1: b.x1 + 160, z0: b.z0 - 160, z1: b.z1 + 160 }; });
    console.log(`[${size}] boundary ${JSON.stringify(box)}`);

    const waitT = (t) => page.waitForFunction((t) => window.__app.stage.time >= t, t, { timeout: 60000 });
    const time = () => page.evaluate(() => +window.__app.stage.time.toFixed(2));
    const ref = async () => { const t = await time(); await page.evaluate((t) => window.__app.stage.seek(t), t + 0.03); await sleep(200); return state(); };
    const dS = (a, b) => +Math.hypot(a.s[0] - b.s[0], a.s[1] - b.s[1]).toFixed(2);
    if (size === 'desktop') {
      const B0 = await enter();
      await waitT(3.3);
      const S0 = await state();
      console.log(`[${size}] base ${JSON.stringify(B0)}\n[${size}] enter ${JSON.stringify(S0)}`);
      await shot('01_enter');
      // 1) ホイール（1 回ずつ。はじめの 1 回だけ余計に跳ばないか）
      await page.mouse.move(900, 430);
      const m = [];
      for (let i = 0; i < 3; i++) { await samp(true); await page.mouse.wheel(0, -30); await sleep(420); m.push(sum(await samp(false)).max); }
      let s = await state();
      ok(size, 'ホイールで寄っても場面が続く', s.active && s.d < S0.d * 0.75 && m[0] <= m[1] * 1.15, `d ${S0.d}→${s.d} 1回ごとの1コマ最大 ${m.join(' / ')}px`);
      // 2) ドラッグ
      await page.mouse.move(700, 430);
      await samp(true);
      await page.mouse.down();
      for (let i = 1; i <= 12; i++) { await page.mouse.move(700 + i * 10, 430 + i * 4); await sleep(18); }
      await page.mouse.up();
      await sleep(500);
      let r = sum(await samp(false));
      const sD = await state();
      const tD = await time();
      ok(size, 'ドラッグで地図が動き、場面が続く', sD.active && Math.abs(r.total[0] - 120) < 30 && r.max < 40, `印の動き ${JSON.stringify(r.total)}px（指 120,48）1コマ最大 ${r.max}px 場面の時刻 ${tD}`);
      await shot('02_moved');
      // 3) 手を離して 3 秒たつまでは戻らない。そのあと、次の構図（7 秒）でカメラが戻る
      await waitT(7.6);
      const stay = await state();
      await waitT(13.6);
      const R1 = await state(), t1 = await time();
      const Ref1 = await ref();
      ok(size, '手を離して 3 秒たつまで、カメラは人のまま', (tD + 3 < 7.6) || near(stay, sD, 0.5), `ドラッグの終わり ${tD} 秒／7.6 秒のとき d ${stay.d}（ドラッグ後 ${sD.d}）`);
      ok(size, '次の構図でカメラが場面へ戻る', R1.active && t1 < 15.8 && near(R1, Ref1) && !near(Ref1, S0, 3), `${t1} 秒 戻った先 d ${R1.d} t ${JSON.stringify(R1.t)}／構図 d ${Ref1.d} t ${JSON.stringify(Ref1.t)}`);
      await shot('03_returned');
      // 4) 構図が移る途中で、動かさずに押して離す → 押している間は止まり、離すと続ける
      await waitT(16.5);
      const mid0 = await state();
      await page.mouse.move(640, 300);
      await page.mouse.down();
      await sleep(70);
      const hA = await state();
      await sleep(300);
      const hB = await state();
      await page.mouse.up();
      await waitT(23.5);
      const R2 = await state();
      const Ref2 = await ref();
      ok(size, '押している間はカメラが止まる', Math.abs(hA.d - hB.d) < 0.05 && dS(hA, hB) < 0.6, `印のずれ ${dS(hA, hB)}px（押す前後 ${dS(mid0, hA)}px）`);
      ok(size, '動かさずに離すと、構図へ移る動きを続ける', R2.active && near(R2, Ref2) && !near(mid0, Ref2, 2) && !near(Ref1, Ref2, 2), `途中 d ${mid0.d} → 着いた先 d ${R2.d} t ${JSON.stringify(R2.t)}／構図 d ${Ref2.d} t ${JSON.stringify(Ref2.t)}`);
      // 5) 止まっている構図（注視点が海面より下）で押す → 絵は動かない。離すと元の構図
      const q0 = await state();
      await samp(true);
      await page.mouse.down();
      await sleep(120);
      const q1 = await state();
      await page.mouse.up();
      await sleep(3800);
      const qr = await samp(false);
      const q2 = await state();
      const dev = qr.length ? +Math.max(...qr.map((r) => Math.hypot(r[1] - qr[0][1], r[2] - qr[0][2]))).toFixed(2) : -1;
      ok(size, '押しただけでは絵が動かない', dS(q0, q1) < 0.6 && dev >= 0 && dev < 0.8 && near(q2, q0), `印のずれ 押した直後 ${dS(q0, q1)}px・離して元の構図へ戻るまでの最大 ${dev}px（${qr.length} コマ） 注視点の高さ ${q0.t[1]}→${q1.t[1]}→${q2.t[1]} d ${q0.d}→${q1.d}→${q2.d} 解像度の倍率 ${q2.pr}`);
      // 6) その構図からホイール（はじめの 1 回で注視点を海面へ移す）
      await page.mouse.move(900, 430);
      const m2 = [];
      for (let i = 0; i < 3; i++) { await samp(true); await page.mouse.wheel(0, -30); await sleep(420); m2.push(sum(await samp(false)).max); }
      s = await state();
      ok(size, '注視点が海面より下の構図から寄っても跳ばない', s.active && m2[0] <= m2[1] * 1.15, `1回ごとの1コマ最大 ${m2.join(' / ')}px d ${q0.d}→${s.d} 注視点の高さ ${s.t[1]}`);
      // 7) ＋／−のボタン
      const zb = page.locator('.map-zoom button');
      const z0 = await state();
      await zb.nth(1).click();
      await sleep(900);
      const z1 = await state();
      await zb.nth(0).click();
      await sleep(900);
      const z2 = await state();
      ok(size, '＋／−で寄り引きしても場面が続く', z2.active && z1.d > z0.d * 1.2 && z2.d < z1.d * 0.9, `d ${z0.d}→${z1.d}→${z2.d}`);
      // 8) 大きく引いて、影と地名の見え方を撮る
      await page.mouse.move(700, 430);
      for (let i = 0; i < 7; i++) { await page.mouse.wheel(0, 40); await sleep(90); }
      await sleep(1200);
      const far = await state();
      await shot('04_zoom_out');
      console.log(`[${size}] zoom out d ${far.d} t ${JSON.stringify(far.t)} ${await time()} 秒 cap「${far.cap}」`);
      // 9) 解説を開く・閉じる → 場面を収め直す
      await page.locator('.stage-btn.is-main').click();
      await sleep(2800);
      const dk = await state();
      await shot('05_dock');
      await page.keyboard.press('Escape');
      await sleep(2800);
      const dk2 = await state();
      ok(size, '解説を開くと場面を収め直し、閉じても場面が続く', dk.active && dk2.active && dk.d < far.d * 0.5 && dk2.d < far.d * 0.5, `開いた d ${dk.d} 閉じた d ${dk2.d}（引いた d ${far.d}）`);
      // 10) もう一度 → はじめの構図へ
      await page.mouse.move(700, 430);
      await page.mouse.down();
      for (let i = 1; i <= 8; i++) { await page.mouse.move(700 - i * 12, 430); await sleep(18); }
      await page.mouse.up();
      await page.locator('.stage-btn', { hasText: 'もう一度' }).click();
      await sleep(3600);
      const R3 = await state();
      ok(size, '「もう一度」で、はじめの構図へ戻る', R3.active && near(R3, S0, 3), `d ${R3.d} t ${JSON.stringify(R3.t)}／はじめ d ${S0.d} t ${JSON.stringify(S0.t)}`);
      // 11) 動かしたあと × で閉じる → 入る前の視点へ
      await page.mouse.move(700, 430);
      for (let i = 0; i < 3; i++) { await page.mouse.wheel(0, 30); await sleep(90); }
      await sleep(400);
      await page.locator('.stage-close').click();
      await sleep(2800);
      const X = await state();
      ok(size, '× で閉じると場面が終わり、入る前の視点へ戻る', !X.active && near(X, B0, 3) && Math.abs(X.smooth - 0.25) < 1e-6, `d ${X.d} t ${JSON.stringify(X.t)}／入る前 d ${B0.d} t ${JSON.stringify(B0.t)} smoothTime ${X.smooth}`);
      await shot('06_closed');
      // 12) もう一度入り、動かしてから Esc
      const B1 = await enter();
      await sleep(2500);
      await page.mouse.move(700, 430);
      await page.mouse.down();
      for (let i = 1; i <= 8; i++) { await page.mouse.move(700 + i * 12, 430 + i * 6); await sleep(18); }
      await page.mouse.up();
      await sleep(300);
      await page.keyboard.press('Escape');
      await sleep(2800);
      const E = await state();
      ok(size, 'Esc でも場面が終わり、入る前の視点へ戻る', !E.active && near(E, B1, 3), `d ${E.d}／入る前 d ${B1.d}`);
      // 13) 場面の間に年代を変える → 場面が終わる
      await enter();
      await sleep(1500);
      await page.evaluate(async () => { const { yearToT } = await import('/js/eras.js'); window.__app.setT(yearToT(1925.5)); });
      await sleep(1500);
      const Y = await state();
      ok(size, '年代を変えると場面が終わる', !Y.active, `active ${Y.active}`);
    } else {
      const cdp = await ctx.newCDPSession(page);
      const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
      const B0 = await enter();
      await waitT(2.9);
      await shot('01_enter');
      // 16 秒の構図（29 秒まで続く）で確かめる
      await page.evaluate(() => window.__app.stage.seek(19.5));
      await sleep(400);
      const S0 = await state();
      console.log(`[${size}] base ${JSON.stringify(B0)}\n[${size}] cut16 ${JSON.stringify(S0)}`);
      await shot('02_cut16');
      // 1) 指を下ろしただけでは絵が変わらない（注視点を海面の高さへ移すだけ）
      await samp(true);
      await touch('touchStart', [[195, 260]]);
      await sleep(120);
      const H1 = await state();
      ok(size, '指を下ろしただけでは絵が動かない', dS(H1, S0) < 0.8, `印のずれ ${dS(H1, S0)}px 注視点の高さ ${S0.t[1]}→${H1.t[1]} d ${S0.d}→${H1.d}`);
      // 2) 1本指のドラッグ
      for (let i = 1; i <= 12; i++) { await touch('touchMove', [[195 + i * 5, 260 + i * 3]]); await sleep(18); }
      await touch('touchEnd', []);
      await sleep(600);
      let r = sum(await samp(false));
      const sD = await state();
      ok(size, '1本指のドラッグで地図が動き、場面が続く', sD.active && Math.abs(r.total[0] - 60) < 20 && r.max < 30, `印の動き ${JSON.stringify(r.total)}px（指 60,36）1コマ最大 ${r.max}px はじめ [${r.first}] target ${JSON.stringify(sD.t)}`);
      await shot('03_drag');
      // 3) 2本指で広げて寄る
      await samp(true);
      await touch('touchStart', [[160, 260]]);
      await touch('touchStart', [[160, 260], [230, 260]]);
      for (let i = 1; i <= 10; i++) { await touch('touchMove', [[160 - i * 4, 260], [230 + i * 4, 260]]); await sleep(18); }
      await touch('touchEnd', []);
      await sleep(700);
      r = sum(await samp(false));
      const sP = await state();
      ok(size, '2本指で寄っても場面が続く', sP.active && sP.d < sD.d * 0.8 && r.max < 40, `d ${sD.d}→${sP.d} 1コマ最大 ${r.max}px はじめ [${r.first}] ${await time()} 秒`);
      await shot('04_pinch');
      // 4) 次の構図（29 秒）でカメラが戻る
      await waitT(35.2);
      const R1 = await state(), t1 = await time();
      const Ref1 = await ref();
      ok(size, '次の構図でカメラが場面へ戻る', R1.active && t1 < 37.3 && near(R1, Ref1) && !near(Ref1, S0, 3), `${t1} 秒 戻った先 d ${R1.d} t ${JSON.stringify(R1.t)}／構図 d ${Ref1.d} t ${JSON.stringify(Ref1.t)}`);
      await shot('05_returned');
      // 5) 構図が移る途中のタップ（指が少しぶれる）→ 動きを続ける
      await waitT(38.3);
      const mid0 = await state();
      await touch('touchStart', [[195, 200]]);
      await sleep(40);
      await touch('touchMove', [[196, 202]]);
      await sleep(40);
      await touch('touchEnd', []);
      await sleep(9000);
      const R2 = await state();
      const Ref2 = await ref();
      ok(size, '構図が移る途中でタップしても、動きを続ける', R2.active && near(R2, Ref2) && !near(mid0, Ref2, 2), `途中 d ${mid0.d} → 着いた先 d ${R2.d} t ${JSON.stringify(R2.t)}／構図 d ${Ref2.d} t ${JSON.stringify(Ref2.t)}`);
      await shot('06_last');
      // 6) ＋のボタン
      const zb = page.locator('.map-zoom button');
      const zvis = await zb.first().isVisible().catch(() => false);
      if (zvis) {
        const z0 = await state();
        await zb.nth(0).tap();
        await sleep(800);
        const z1 = await state();
        ok(size, '＋で寄っても場面が続く', z1.active && z1.d < z0.d * 0.9, `d ${z0.d}→${z1.d}`);
      } else console.log(`[${size}] ＋／−のボタンは、この幅では出ていない`);
      // 7) 大きく引いて撮る
      await touch('touchStart', [[120, 260]]);
      await touch('touchStart', [[120, 260], [270, 260]]);
      for (let i = 1; i <= 10; i++) { await touch('touchMove', [[120 + i * 5, 260], [270 - i * 5, 260]]); await sleep(18); }
      await touch('touchEnd', []);
      await sleep(1000);
      const far = await state();
      await shot('07_zoom_out');
      console.log(`[${size}] zoom out d ${far.d} t ${JSON.stringify(far.t)} cap「${far.cap}」`);
      // 8) × で閉じる
      await page.locator('.stage-close').tap();
      await sleep(2800);
      const X = await state();
      ok(size, '× で閉じると場面が終わり、入る前の視点へ戻る', !X.active && near(X, B0, 3), `d ${X.d} t ${JSON.stringify(X.t)}／入る前 d ${B0.d} t ${JSON.stringify(B0.t)}`);
      await shot('08_closed');
    }
    await ctx.close();
  }
} catch (e) {
  errors.push('道具の失敗: ' + (e.stack ?? e));
} finally {
  await browser.close();
  server.close();
}
fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify({ results, errors }, null, 1));
console.log(`RESULT pass ${results.filter((r) => r.pass).length} / ${results.length}  errors ${errors.length}`);
for (const e of errors.slice(0, 20)) console.log('  ' + e);
console.log('DONE');
