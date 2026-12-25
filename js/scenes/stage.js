// 特別な場面：特別なピン（壇ノ浦・門司駅・戦時中の港）を開くと、カメラを決まった斜めの視点へ動かし、
// その場所だけの模型と光で出来事を見せる。左下の札に、いま起きていることを短く出す。
// 場面は、札を閉じるまで続く。その間も地図は動かせる（ドラッグ・ホイール・2本指・＋／−）。
// 人が地図を動かしたら、場面のカメラは手を止めて譲り、手が離れてしばらくしてから、次の構図へ移るときに戻ってくる。
import * as THREE from 'three';
import { h, historicalName, reducedMotion, smooth } from '../util.js';
import { createChainPager } from '../ui/chainpager.js';
import { rng } from '../map/geo.js';
import { yearToT } from '../eras.js';
import { startBurst } from '../ui/burst.js';

// 場面の中身は、開いたときに読み込む（史跡の special の値で選ぶ）。
// 場面ができたものから足していく（dannoura：壇ノ浦・station：門司駅・war：戦時中の港）。ここにない史跡は、いつもの吹き出しで開く
const SCENES = { dannoura: () => import('./dannoura.js'), station: () => import('./station.js'), war: () => import('./war.js') };
const cache = {};
const load = (k) => (cache[k] ??= SCENES[k]().then((m) => m.default).catch((err) => { delete cache[k]; throw err; }));

const NOTE = '想像をまじえた再現です';
const M = 12; // 場面を収める四角の、地図の窓・札からの余白
const IDLE = 3; // 人が地図を動かしたあと、場面のカメラが次の構図へ移るのを待つ秒数
const KEYS = ['night', 'bloom', 'threshold', 'tilt'];

export function createStage(app, world, pins, popup) {
  const map = world.renderer.domElement.parentElement;
  const { controls, camera, shared } = world;
  const body = document.body;
  const gl = world.renderer.getContext();
  const pointMax = { value: gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE)[1] };

  // ---------- 左下の札 ----------
  const year = h('p', { class: 'stage-year' });
  const name = h('h2', { class: 'stage-name', id: 'stage-name' });
  const cap = h('p', { class: 'stage-cap', 'aria-live': 'polite' });
  // 説明の長さで札の高さが変わると、収めた場面が札の下に入ってしまう。
  // 全部の説明の見えない写しを同じマスに重ねて、いちばん長い説明の高さを、はじめから取っておく
  const capBox = h('div', { class: 'stage-capbox' }, cap);
  const list = h('ol', { class: 'stage-list', hidden: true });
  const dots = h('div', { class: 'stage-dots', 'aria-hidden': 'true' });
  const read = h('button', { class: 'stage-btn is-main', type: 'button', text: '解説を読む', onclick: (ev) => { startBurst(ev); openDock(); } }); // 開くと、押した場所の下に解説のボタンが来る
  const arBtn = h('button', { class: 'stage-btn', type: 'button', text: 'ARで探検', onclick: () => { if (cur) app.openAR(cur.s); } });
  const again = h('button', { class: 'stage-btn', type: 'button', text: 'もう一度', onclick: () => replay() });
  // 連なり（テーマ）に入っている史跡の場面では、連なりの名前と番号、前後の史跡へ移るボタンを出す
  // （場面の間は地図のピンと点線を隠しているので、札から続きへ移れるようにする）
  const pager = createChainPager(app, () => cur?.s);
  const card = h('section', { class: 'stage-card', 'aria-labelledby': 'stage-name', hidden: true },
    h('button', { class: 'stage-close', type: 'button', 'aria-label': '閉じる', text: '×', onclick: () => app.deselect() }),
    year, name, capBox, list, dots,
    h('div', { class: 'stage-actions' }, read, arBtn, again),
    h('p', { class: 'stage-note', text: NOTE }),
    pager.el);
  map.append(card);

  let cur = null, token = 0, docked = false, overlay = null, hideTimer = 0;

  function fillCard(c) {
    const { s, def } = c;
    const rm = reducedMotion();
    year.textContent = s.yearLabel;
    name.textContent = historicalName(s);
    cap.textContent = '';
    cap.classList.remove('is-in');
    // 動きを減らす設定では、場面を1コマで止めるので、説明はまとめて並べる
    list.replaceChildren(...c.caps.map(([, t]) => h('li', { text: t })));
    capBox.replaceChildren(cap, ...c.caps.map(([, t]) => h('p', { class: 'stage-cap is-sizer', 'aria-hidden': 'true', text: t })));
    list.hidden = !rm;
    capBox.hidden = rm;
    dots.hidden = rm;
    dots.replaceChildren(...c.caps.map(() => h('i')));
    arBtn.hidden = !s.pano;
    again.hidden = rm || !!def.loop;
    pager.fill(s);
  }
  function setCap(c, t) {
    let i = -1;
    for (let k = 0; k < c.caps.length; k++) if (t >= c.caps[k][0]) i = k;
    if (i === c.capI) return;
    c.capI = i;
    cap.textContent = i >= 0 ? c.caps[i][1] : '';
    cap.classList.remove('is-in');
    void cap.offsetWidth;
    cap.classList.add('is-in');
    [...dots.children].forEach((d, k) => d.classList.toggle('is-on', k <= i));
  }
  function showCard() {
    clearTimeout(hideTimer);
    card.hidden = false;
    card.classList.remove('is-under');
    void card.offsetWidth;
    card.classList.add('is-open');
  }
  function hideCard() {
    card.classList.remove('is-open');
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => { if (!cur) card.hidden = true; }, 200);
  }
  // スマホでは札が窓の下いっぱいに出るので、拡大・縮小のボタンをその上へ逃がす（CSS の --stage-h）
  function syncH() {
    let hh = 0;
    if (cur) {
      const r = docked ? popup.rect : null;
      if (r) hh = r[3] - r[1];
      else if (!card.hidden) hh = card.offsetHeight;
    }
    map.style.setProperty('--stage-h', `${Math.round(hh)}px`);
  }

  // ---------- 視点 ----------
  const _t = new THREE.Vector3(), _s = new THREE.Spherical();
  // いまの行き先の視点（場面に入る前の視点として覚えておく）
  function snapshot() {
    controls.getTarget(_t, true);
    controls.getSpherical(_s, true);
    return { target: [_t.x, _t.y, _t.z], distance: _s.radius, polar: _s.phi, azimuth: _s.theta };
  }
  // 札（または横に出した解説）に重ならない、いちばん大きく映せる四角に、場面の範囲 fit を収める
  function obstacle() {
    if (docked) return popup.rect;
    if (card.hidden || card.classList.contains('is-under')) return null;
    return [card.offsetLeft, card.offsetTop, card.offsetLeft + card.offsetWidth, card.offsetTop + card.offsetHeight];
  }
  // 場面の構図は、1 つだけのことも、時刻で移っていくこともある（構図の t 秒になったら、move 秒かけて移る）
  function camAt(c, t) {
    let k = 0;
    for (let i = 1; i < c.cams.length; i++) if (t >= (c.cams[i].t ?? 0)) k = i;
    return c.cams[k];
  }
  // 場面の中の時刻（繰り返す場面は巻き戻し、そうでない場面は終わりで止まる）。動きを減らす設定では、止めて見せる 1 コマの時刻
  const sceneT = (c) => (reducedMotion() ? c.def.still ?? c.def.duration : c.def.loop ? c.t % c.def.duration : Math.min(c.t, c.def.duration));
  const moveTime = (cam) => (cam.move ?? 2.6) / 2.6;
  // time：なめらかに動かすときの、動きの長さの目安（camera-controls の smoothTime。落ち着くまでは、この 2.6 倍ほど）
  function frame(smoothly, time = 0.8) {
    const c = cur;
    if (!c?.cam) return;
    const { W, H } = world.size;
    const { target: P, polar: p, azimuth: a, fit } = c.cam;
    const tan = Math.tan((camera.fov * Math.PI) / 360);
    const need = (r) => Math.max((fit.w * H) / (2 * tan * Math.max(80, r.x1 - r.x0)), (fit.h * H) / (2 * tan * Math.max(80, r.y1 - r.y0)));
    const full = { x0: M, y0: M, x1: W - M, y1: H - M };
    let r = full;
    const ob = obstacle();
    if (ob && ob[0] < full.x1 && ob[2] > full.x0 && ob[1] < full.y1 && ob[3] > full.y0) {
      const cands = [{ ...full, y1: ob[1] - M }, { ...full, y0: ob[3] + M }, { ...full, x1: ob[0] - M }, { ...full, x0: ob[2] + M }]
        .filter((q) => q.x1 - q.x0 >= 80 && q.y1 - q.y0 >= 80);
      if (cands.length) r = cands.reduce((b, q) => (need(q) < need(b) ? q : b));
    }
    const d = need(r);
    const upp = (2 * d * tan) / H;
    const safe = world.safe;
    const cx = (r.x0 + r.x1) / 2, cy = (r.y0 + r.y1) / 2;
    const ax = (cx - (safe.left + W - safe.right) / 2) * upp, ay = (cy - (safe.top + H - safe.bottom) / 2) * upp;
    // 画面の右 = (cos a, 0, −sin a)、画面の上 = (−cos p sin a, sin p, −cos p cos a)。P が (cx, cy) に映るよう、注視点をずらす
    const ca = Math.cos(a), sa = Math.sin(a), cp = Math.cos(p), sp = Math.sin(p);
    const T = [P[0] - ca * ax - cp * sa * ay, P[1] + sp * ay, P[2] + sa * ax - cp * ca * ay];
    env.focus = 1 - cy / H; // ぼかしの帯の真ん中を、場面の真ん中に
    world.setFx({ focus: env.focus });
    if (smoothly) controls.smoothTime = time;
    world.view({ target: T, distance: d, polar: p, azimuth: a }, smoothly);
  }

  // ---------- 光と色（夜の暗さ・にじみ・ぼかし・日の色）を、なめらかに切り替える ----------
  const fx0 = world.fx;
  const BASE = { night: shared.uNight.value, bloom: fx0.bloom, threshold: fx0.threshold, tilt: fx0.tilt, sun: world.sun.color.clone(), sky: world.hemi.color.clone() };
  const env = { ...BASE, sun: BASE.sun.clone(), sky: BASE.sky.clone(), focus: null };
  const goal = { ...BASE, sun: BASE.sun.clone(), sky: BASE.sky.clone() };
  let tau = 0.8, stepping = null;
  function envTo(o, t = 0.8) {
    for (const k of KEYS) if (o[k] != null) goal[k] = o[k];
    if (o.sun) goal.sun.set(o.sun);
    if (o.sky) goal.sky.set(o.sky);
    tau = reducedMotion() ? 0 : t;
    stepping ??= world.onFrame(stepEnv);
    if (tau === 0) stepEnv(1);
  }
  const near = (a, b) => Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b) < 1e-3;
  function stepEnv(dt) {
    const k = tau > 0 ? 1 - Math.exp(-dt / tau) : 1;
    let busy = false;
    for (const key of KEYS) {
      const d = goal[key] - env[key];
      if (Math.abs(d) < 1e-3) env[key] = goal[key];
      else { env[key] += d * k; busy = true; }
    }
    for (const key of ['sun', 'sky']) {
      if (near(env[key], goal[key])) env[key].copy(goal[key]);
      else { env[key].lerp(goal[key], k); busy = true; }
    }
    world.setNight(env.night);
    world.setFx({ bloom: env.bloom, threshold: env.threshold, tilt: env.tilt, focus: env.focus });
    world.setLight(env.sun.equals(BASE.sun) && env.sky.equals(BASE.sky) ? null : { sun: env.sun, sky: env.sky });
    if (!busy && stepping) { stepping(); stepping = null; }
  }

  // ---------- 場面の小物 ----------
  function makeCtx(c) {
    const geo = world.geo;
    const yr = c.def.year ?? app.year;
    const step = geo.coastStepAt(yr);
    return {
      THREE, world, geo, shared, glow: world.glow, year: yr,
      pointScale: { value: 1 }, pointMax,
      wind: new THREE.Vector3(0.6, 0, -0.3),
      rand: rng(7),
      // その年に陸か（埋め立てがまだの所は海）
      land(x, z) { const k = geo.index(x, z); return k >= 0 && !!geo.land[k] && geo.coastStep[k] <= step; },
      ground: (x, z) => geo.groundAt(x, z),
      look: (o, t = 1.5) => envTo(o, t),
      reduced: reducedMotion(),
    };
  }
  function setPointScale(ctx) {
    ctx.pointScale.value = (world.size.H * world.quality.pr) / (2 * Math.tan((camera.fov * Math.PI) / 360));
  }
  function removeInst(inst) {
    inst.group.removeFromParent();
    try { inst.dispose?.(); } catch (err) { console.error(err); }
    inst.group.traverse((o) => {
      o.geometry?.dispose();
      for (const m of [].concat(o.material ?? [])) m.dispose();
    });
  }
  function resetLights() {
    for (const l of world.glow) { l.intensity = 0; l.position.set(0, -500, 0); l.color.set(0xff8a3c); }
    shared.uFlow.value.set(0, 0, 0, 0);
  }
  // 模型を置くところの木と建物を、真ん中から広げるように消す
  function openHole(c, hole) {
    if (c.hole) return;
    c.hole = hole;
    if (reducedMotion()) { world.setHole(hole); return; }
    let k = 0;
    const off = world.onFrame((dt) => {
      k = Math.min(1, k + dt / 0.6);
      world.setHole({ ...hole, r: hole.r * smooth(k) });
      if (k >= 1) off();
    });
    c.holeOff = off;
  }

  async function build(c) {
    const ctx = makeCtx(c);
    setPointScale(ctx);
    let inst;
    try { inst = c.def.build(ctx); } catch (err) { console.error(err); return; }
    await world.precompile(inst.group);
    if (cur !== c) { removeInst(inst); return; }
    c.ctx = ctx;
    c.inst = inst;
    world.fxRoot.add(inst.group);
    if (inst.hole) openHole(c, inst.hole);
    world.focusShadow(inst.shadowBox ?? null, !!inst.liveShadow);
    const d = c.def;
    if (ctx.reduced) {
      // 動きを減らす設定：見せ場の1コマまで進めて止める
      const T = d.still ?? d.duration;
      const dt = 1 / 30;
      for (let t = 0; t < T; t += dt) inst.update(t, dt, t);
      inst.update(T, 0, T);
      c.t = T;
      world.wake();
      return;
    }
    c.offs.push(world.onFrame((dt) => {
      c.t += dt;
      const t = d.loop ? c.t % d.duration : Math.min(c.t, d.duration);
      setPointScale(ctx);
      inst.update(t, dt, c.t);
      setCap(c, t);
      // 次の構図の時刻になったら、ゆっくり移る。人が地図にさわっている間と、動かして手を離したすぐあとは待つ
      const cam = camAt(c, t);
      if (cam !== c.cam && !world.userBusy(c.free ? IDLE : 0)) { c.cam = cam; c.free = false; frame(true, moveTime(cam)); }
      world.wake();
    }));
  }

  // ---------- 入る・出る ----------
  // base：場面に入る前の視点（札を閉じたときにここへ戻す）。読み込めなかったときだけ false を返す
  async function enter(s, base) {
    const id = ++token;
    base ??= snapshot();
    let def;
    try { def = await load(s.special); } catch (err) {
      console.warn('特別な場面を読み込めませんでした', err);
      return id !== token;
    }
    if (id !== token || app.selected !== s) return true;
    const rm = reducedMotion();
    const c = { s, def, base, t: 0, capI: -1, caps: def.captions ?? [], offs: [], cams: [].concat(def.camera(world)), cam: null, inst: null, hole: null, holeOff: null, end: null, free: false, held: false };
    c.cam = camAt(c, sceneT(c));
    cur = c;
    body.classList.add('is-stage');
    fillCard(c);
    showCard();
    syncH();
    // ピンを押したボタンは隠れるので、札のボタンへフォーカスを移す
    if (map.contains(document.activeElement) || document.activeElement === document.body) read.focus({ preventScroll: true });
    popup.rest();
    controls.smoothTime = rm ? 0 : 0.8;
    frame(!rm);
    // 人が地図にさわったら、動いている途中のカメラも止めて、地図を渡す（場面は続ける）。
    // free：人が地図を動かした（次の構図までカメラはそのまま）／held：さわっただけで、まだ動かしていない
    c.end = world.onUser((kind) => {
      if (cur !== c) return;
      if (kind === 'up') {
        // さわっただけで動かさなかったときは、止めていたカメラの動きを続ける
        if (c.held) { c.held = false; frame(!reducedMotion(), moveTime(c.cam)); }
        return;
      }
      if (!c.free && !c.held) { controls.smoothTime = 0.25; world.hold(c.cam.target[1]); }
      c.held = kind === 'down' && !c.free;
      if (kind === 'move') c.free = true;
    });
    envTo(def.look ?? {}, 0.8);
    // 模型に重なる地名は、場面の間だけ持ち上げる
    for (const n in def.lift ?? {}) world.liftLabel(n, def.lift[n]);
    if (def.year != null && Math.abs(app.year - def.year) > 0.6) app.animateT(yearToT(def.year + 0.5));
    build(c);
    return true;
  }

  // mode：'back' 入る前の視点へ／'other' 別の史跡を開くので、カメラはそのまま
  function leave(mode = 'back') {
    const c = cur;
    if (!c) return null;
    cur = null;
    token++;
    for (const off of c.offs) off();
    c.end?.();
    c.holeOff?.();
    if (c.inst) removeInst(c.inst);
    for (const n in c.def.lift ?? {}) world.liftLabel(n);
    resetLights();
    world.setHole(null);
    world.focusShadow(null);
    env.focus = null;
    envTo(BASE, 0.15);
    closeDock(true);
    hideCard();
    body.classList.remove('is-stage');
    syncH();
    const rm = reducedMotion();
    let p = null;
    if (mode === 'back') {
      controls.smoothTime = 0.45;
      p = world.view(c.base, !rm);
    } else controls.smoothTime = 0.4;
    // 戻る動きが終わったら、動きの長さをいつもの地図のものへ戻す
    let done = false;
    const settle = () => {
      if (done) return;
      done = true;
      if (!cur) setTimeout(() => { if (!cur) controls.smoothTime = 0.25; }, 400);
    };
    if (p) { p.then(settle, settle); setTimeout(settle, 1200); } else settle();
    if (app.selected === c.s) app.deselect();
    return c.base;
  }

  function replay() {
    const c = cur;
    if (!c?.inst) return;
    for (const off of c.offs) off();
    c.offs = [];
    removeInst(c.inst);
    c.inst = null;
    c.t = 0;
    c.capI = -1;
    resetLights();
    envTo({ ...BASE, ...(c.def.look ?? {}) }, 0.8); // 場面の途中で変えた光（夕方の色など）も、はじめの色へ戻す
    c.cam = camAt(c, 0); // 構図も、はじめのものへ（人が地図を動かしていても、カメラを場面へ戻す）
    c.free = c.held = false;
    frame(true);
    build(c);
  }

  // 確認用（tools/shots.mjs の eval から呼ぶ。画面のどのボタンからも呼ばない）：
  // 場面を t 秒の所まで一気に進めて、カメラ・光・木の穴も行き先に置く。コマの遅いパソコンでも、途中の絵を撮れるようにする
  function seek(t) {
    const c = cur;
    if (!c?.inst) return false;
    const d = c.def, dt = 1 / 30;
    const at = (u) => (d.loop ? u % d.duration : Math.min(u, d.duration));
    for (let u = c.t; u < t; u += dt) c.inst.update(at(u), dt, u);
    c.t = Math.max(c.t, t);
    c.inst.update(at(c.t), 0, c.t);
    setCap(c, at(c.t));
    c.holeOff?.();
    if (c.hole) world.setHole(c.hole);
    c.cam = camAt(c, at(c.t));
    c.free = c.held = false;
    frame(false);
    tau = 0;
    stepEnv(1);
    world.wake();
    return true;
  }

  // ---------- 解説（いつもの吹き出しの中身を、窓の端に寄せて出す） ----------
  function refit() {
    if (!cur) return;
    cur.free = cur.held = false;
    frame(!reducedMotion());
  }
  function openDock() {
    if (!cur || docked) return;
    docked = true;
    overlay = { close: () => closeDock() };
    app.overlays.push(overlay);
    card.classList.add('is-under');
    popup.open(cur.s, { dock: true, onClose: () => closeDock() });
    // 解説で隠れない所へ場面を収め直す（人が地図を動かしていても、カメラを場面へ戻す）
    requestAnimationFrame(() => { syncH(); refit(); });
  }
  function closeDock(quiet = false) {
    if (!docked) return;
    docked = false;
    const i = app.overlays.indexOf(overlay);
    if (i >= 0) app.overlays.splice(i, 1);
    overlay = null;
    popup.hide();
    card.classList.remove('is-under');
    if (quiet) return;
    syncH();
    requestAnimationFrame(refit);
    read.focus({ preventScroll: true });
  }

  app.on('deselect', () => leave('back'));
  // 時代を動かして、その史跡がない時代に入ったら閉じる
  app.on('era', (era) => { if (cur && !cur.s.eras.includes(era.id)) app.deselect(); });
  new ResizeObserver(() => {
    if (!cur) return;
    syncH();
    // 窓の幅で構図を変える場面があるので、構図を作り直す
    cur.cams = [].concat(cur.def.camera(world));
    cur.cam = camAt(cur, sceneT(cur));
    // 人が地図を動かしている間は、カメラをそのままにしておく
    if (!cur.free && !cur.held) frame(false);
  }).observe(map);
  // 場面の中身は、地図が落ち着いてから先に読み込んでおく
  setTimeout(() => { for (const k in SCENES) load(k).catch(() => {}); }, 2500);

  const stage = {
    has: (s) => !!(s && SCENES[s.special]),
    owns: (s) => stage.has(s),
    enter, leave, snapshot, seek,
    get active() { return !!cur; },
    get site() { return cur?.s ?? null; },
    // 確認用：場面が始まってからの秒数（場面の外では null）
    get time() { return cur ? cur.t : null; },
  };
  app.stage = stage;
  return stage;
}
