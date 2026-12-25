// 起動：地形と史跡のデータを読み込み、地図と画面の部品をつなぐ。
// 開いた直後は、年代のスライダーを縄文から現代まで1秒で流してから現代で止まる。
import { loadGeo } from './map/geo.js';
import { createWorld } from './map/world.js';
import { NOW_YEAR, ERAS, ERA_BY_ID, eraIndexAtT, accentAtT, tToYear, yearToT, toCss } from './eras.js';
import { clamp, easeInOut, historicalName, reducedMotion, sceneAt } from './util.js';
import { createTitle } from './ui/title.js';
import { createTimeline } from './ui/timeline.js';
import { createBand } from './ui/band.js';
import { createPins, isToday } from './ui/pins.js';
import { createPopup } from './ui/popup.js';
import { createTravel } from './ui/travel.js';
import { createTicker } from './ui/ticker.js';
import { createAR } from './ar.js';
import { createPay } from './pay.js';
import { createAccount } from './account.js';
import { createShare } from './ui/share.js';
import { createFlavor } from './ui/flavor.js';
import { createZoom } from './ui/zoom.js';
import { createStage } from './scenes/stage.js';
import { inBurst } from './ui/burst.js';

// 現代の今年（小数の誤差で前の年に見えないよう、年の途中に置く）
const T_NOW = yearToT(NOW_YEAR + 0.5);
const body = document.body;
const root = document.documentElement;
const loading = document.getElementById('loading');
const params = new URLSearchParams(location.search);

async function loadJSON(url, fallback) {
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${res.status}`);
    return await res.json();
  } catch (err) {
    console.warn(`${url} を読み込めませんでした`, err);
    return fallback;
  }
}
const loadBin = (url) => fetch(url).then((res) => (res.ok ? res.arrayBuffer() : null)).catch(() => null);

// 年表のデータ。timeline.json がまだないときは、史跡から詳しい年表だけを作る
function timelineData(raw, sites) {
  const major = (raw?.major ?? [])
    .map((m) => ({ year: Number(m.year), label: m.label ?? m.text ?? m.title, moji: !!m.moji }))
    .filter((m) => Number.isFinite(m.year) && m.label);
  let detail = (raw?.detail ?? [])
    .map((d) => ({ year: Number(d.year), era: d.era, text: d.text ?? d.label ?? d.title, siteId: d.siteId ?? d.site }))
    .filter((d) => Number.isFinite(d.year) && d.text);
  if (!detail.length) detail = sites.filter((s) => !s.dummy && !s.ad && !s.spot).map((s) => ({ year: s.year, era: s.eras[0], text: historicalName(s), siteId: s.id }));
  return { major, detail };
}

function fail(message, err) {
  console.error(err);
  loading.textContent = message;
  loading.classList.add('is-error');
}

let geo, world;
const [geoResult, sitesData, timelineRaw, arData, dummyData, adsData, roadsData, spotsData, buildingsMeta, buildingsBin, themesData] = await Promise.all([
  loadGeo('data/').catch((err) => err),
  loadJSON('data/sites.json', { sites: [] }),
  loadJSON('data/timeline.json', null),
  loadJSON('data/ar.json', { sites: {}, panos: {} }),
  // MVP 用のダミーの小さいピン（実在の史跡ではない。tools/build_dummy_pins.py）
  loadJSON('data/dummy_pins.json', { sites: [] }),
  // ピン型の広告の見本（架空のお店。現代の地図にだけ出す）
  loadJSON('data/ads.json', { ads: [] }),
  // 現代の道（© OpenStreetMap contributors。tools/build_roads.py）。現代の地図にだけ出す
  loadJSON('data/roads.json', null),
  // 現代の地図に載せる主な観光地
  loadJSON('data/spots.json', { spots: [] }),
  // 現実の建物（国土交通省 PLATEAU。tools/build_buildings.mjs）。読めないときは、見積もった町を置く
  loadJSON('data/buildings.json', null),
  loadBin('data/buildings.bin'),
  // 史跡の連なり（テーマ）。読めないときは、連なりなしで動く
  loadJSON('data/themes.json', { themes: [] }),
]);
if (geoResult instanceof Error) {
  fail('地図のデータを読み込めませんでした。ページを読み込み直してください。', geoResult);
} else {
  geo = geoResult;
  try {
    world = await createWorld(document.getElementById('map'), geo, {
      roads: roadsData,
      buildings: buildingsMeta && buildingsBin ? { meta: buildingsMeta, bin: buildingsBin } : null,
    });
  } catch (err) {
    fail('この端末では立体の地図を表示できませんでした。別のブラウザか、パソコンで開いてください。', err);
  }
}
// 広告は小さいピンと同じく寄ったときに出す。自分の広告の見本（preview）は、お店として登録するまでどの時代にも出さない
const ads = (adsData?.ads ?? []).map((a) => ({ level: 1, year: NOW_YEAR, yearLabel: '広告', eras: a.preview ? [] : ['now'], ...a, ad: true }));
// 観光地は現代の地図に出す（年は今年。番号は下の一覧とピンで同じ）
const spots = (spotsData?.spots ?? []).map((s) => ({ level: 3, year: NOW_YEAR, yearLabel: s.kind, eras: ['now'], ...s, spot: true }));
if (world) start(world, [...(sitesData?.sites ?? []), ...(dummyData?.sites ?? []).map((s) => ({ ...s, dummy: true })), ...ads, ...spots], arData, themesData);

function start(world, sites, arData, themesData) {
  // 360度の画像がある史跡にだけ「ARで探検」を出す。
  // 時代ごとの場面がある史跡（巌流島）は、いまの年の場面を s.pano にして、年を動かすと入れ替える
  const sceneSites = [];
  for (const s of sites) {
    const scenes = arData?.views?.[s.id]?.scenes?.filter((c) => arData.panos?.[c.pano]);
    if (scenes?.length) {
      s.scenes = scenes;
      s.pano = sceneAt(s, NOW_YEAR).pano;
      sceneSites.push(s);
      continue;
    }
    const pano = arData?.sites?.[s.id];
    if (pano && arData.panos?.[pano]) s.pano ??= pano;
  }

  // ---------- 画面全体の状態 ----------
  const listeners = new Map();
  const app = {
    t: -1, year: NOW_YEAR, era: null, selected: null, tNow: T_NOW,
    themes: [], chain: null, // 史跡の連なり（テーマ）と、いま地図に出している連なり
    sites, byId: new Map(sites.map((s) => [s.id, s])),
    overlays: [], // AR・決済・登録の画面、右上のメニュー（上に重なったものから Esc で閉じる）
    on(type, f) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(f);
      return () => listeners.get(type).delete(f);
    },
    emit(type, ...args) { for (const f of listeners.get(type) ?? []) f(...args); },
    setT: (t) => setT(t),
    animateT, selectSite, deselect, backToNow,
    themeOf: (s) => themeOfSite.get(s) ?? null,
    openTheme: (theme) => selectSite(theme.sites[0].id, { from: 'theme' }),
    openAR: () => {},
    openPay: () => {},
    openAccount: () => {},
  };

  // ---------- 史跡の連なり（テーマ） ----------
  // data/themes.json に書いた順に番号をふる。1つの史跡は1つの連なりにだけ入る（あとの連なりに重ねて書いてあっても入れない）。
  // 観光地・広告・ダミー・写真の枠のピンは入れない（ピンの丸に番号を入れられないので）
  const themeOfSite = new Map();
  // 形のおかしい連なり（sites が並びでないなど）は読み飛ばす。同じ史跡を2回書いてあったら、1回目だけ使う
  for (const t of Array.isArray(themesData?.themes) ? themesData.themes : []) {
    if (!Array.isArray(t?.sites)) continue;
    const theme = { id: t.id, name: t.name, sites: [] };
    for (const id of t.sites) {
      const s = app.byId.get(id);
      if (s && !s.dummy && !s.ad && !s.spot && !s.scenes && s.eras.length && !themeOfSite.has(s) && !theme.sites.includes(s)) theme.sites.push(s);
    }
    if (!theme.name || theme.sites.length < 2) continue;
    for (const s of theme.sites) themeOfSite.set(s, theme);
    app.themes.push(theme);
  }
  // いま地図に出している連なり：選んでいる史跡の連なり。前後のボタンで別の時代の史跡へ移る間（heading が行き先）も、
  // 同じ連なりなら出したままにする（年が動いている間に、番号と点線が消えて出直さないように）
  let heading = null, hops = 0;
  function syncChain() {
    const c = app.themeOf(app.selected) ?? (heading && app.themeOf(heading) === app.chain ? app.chain : null);
    if (c === app.chain) return;
    app.chain = c;
    app.emit('chain', c);
  }
  // 吹き出しがピンの大きさを見て置き場所を決めるので、ほかの部品より先に聞く
  app.on('select', syncChain);
  app.on('deselect', syncChain);

  const title = createTitle();

  // 年代を動かす。ピンは時代の区切りで入れ替わり、差し色と年は細かく変わる
  function setT(t, fromAnim = false) {
    if (!fromAnim) stopAnim();
    t = clamp(t, 0, 1);
    if (t === app.t) return;
    app.t = t;
    app.year = Math.min(NOW_YEAR, tToYear(t));
    world.setYear(app.year);
    root.style.setProperty('--era-accent', toCss(accentAtT(t)));
    const era = ERAS[eraIndexAtT(t)];
    if (era !== app.era) {
      const prev = app.era;
      app.era = era;
      title.setEra(era);
      body.dataset.era = era.id;
      app.emit('era', era, prev);
    }
    title.setYear(app.year);
    for (const s of sceneSites) {
      const c = sceneAt(s, app.year);
      if (c.pano !== s.pano) { s.pano = c.pano; app.emit('scene', s, c); }
    }
    app.emit('t', t);
  }

  let anim = null;
  function stopAnim() {
    if (!anim) return;
    cancelAnimationFrame(anim.raf);
    anim.resolve(false);
    anim = null;
  }
  // t をなめらかに動かす。途中で別の操作が入ったら false で終わる
  function animateT(to, ms) {
    stopAnim();
    to = clamp(to, 0, 1);
    const from = app.t;
    if (reducedMotion() || Math.abs(to - from) < 1e-4) { setT(to); return Promise.resolve(true); }
    ms ??= clamp(Math.abs(to - from) * 1400, 280, 720);
    return new Promise((resolve) => {
      const a = { resolve, raf: 0 };
      const t0 = performance.now();
      const step = (now) => {
        if (anim !== a) return;
        const k = Math.min(1, (now - t0) / ms);
        setT(from + (to - from) * easeInOut(k), true);
        if (k < 1) a.raf = requestAnimationFrame(step);
        else { anim = null; resolve(true); }
      };
      anim = a;
      a.raf = requestAnimationFrame(step);
    });
  }

  // ---------- 史跡を選ぶ ----------
  // 吹き出しが下に収まるよう、ピンを地図の窓の上寄り（高さ 28%）・左右の真ん中に置く視点。dist より遠ければ寄る。
  // base（特別な場面に入る前の視点）があれば、いまの視点の代わりにその距離・角度から考える
  function viewFor(s, dist = world.home.distance * 0.55, base = null) {
    const pos = pins.position(s.id);
    const c = world.controls;
    const { H } = world.size;
    const d = Math.min(base?.distance ?? c.distance, dist);
    const polar = base?.polar ?? c.polarAngle, az = base?.azimuth ?? c.azimuthAngle;
    const upp = (2 * d * Math.tan((world.camera.fov * Math.PI) / 360)) / H;
    const shift = ((0.5 - 0.28) * H * upp) / Math.max(0.35, Math.cos(polar));
    return { target: [pos.x + Math.sin(az) * shift, pos.y, pos.z + Math.cos(az) * shift], distance: d, polar, azimuth: az };
  }
  const eraOfSite = (s) => ERA_BY_ID[s.eras.find((id) => s.year >= ERA_BY_ID[id].start && s.year < ERA_BY_ID[id].end) ?? s.eras[0]];

  // 行き先を覚えてから選ぶ（途中でやめたとき・ほかの史跡を選び直したときは、連なりを見直す）
  async function selectSite(id, opts) {
    const mine = ++hops;
    heading = app.byId.get(id) ?? null;
    try { return await pick(id, opts); } finally { if (mine === hops) { heading = null; syncChain(); } }
  }
  // 連なりを前後にたどるとき、行き先のピンが地図の窓の中ほどに見えていれば、視点を動かさない（view は、いまの動きが着く先の視点）
  const _v = {};
  function inView(s, view) {
    world.projectAt(view, pins.position(s.id), _v);
    const { W, H } = world.size;
    return _v.visible && _v.x > W * 0.14 && _v.x < W * 0.86 && _v.y > H * 0.2 && _v.y < H * 0.84;
  }
  // 連なりの史跡が全部、ピンの頭と名前ごと窓に収まる視点（寄りすぎも引きすぎもしない）。
  // 選んだ史跡 s の吹き出しはピンの左か右に出し、その分も窓に収める。側と上下の位置は、ほかの史跡の番号の丸と名前を
  // なるべく隠さないものを選ぶ（同じなら大きく映せる方）。
  // 吹き出しを横に出すと連なりを映す幅が 360px 残らない窓（スマホなど）では、全体を収めない（null）
  function chainView(theme, s, base = null) {
    if (popup.site !== s || popup.reach('left') + 360 > world.size.W) return null;
    const members = theme.sites.map((m) => pins.pins.get(m.id)), i = theme.sites.indexOf(s);
    const points = members.map((p) => p.obj.position);
    const opts = { left: 64, right: 64, top: 84, bottom: 56, min: world.home.distance * 0.22, max: world.home.distance, polar: base?.polar, azimuth: base?.azimuth };
    let best = null;
    for (const side of ['left', 'right']) {
      const view = world.frame(points, { ...opts, [side]: 0, attach: { i, [side]: popup.reach(side) } });
      // ほかの史跡の番号の丸（重み 10）と名前（まだ幅を測っていない名前は 150px と見る）。名前は、いま出ている側を重み 1、
      // 反対の側を重み 0.4 で数える（視点が変わると、まわりのピンしだいで反対の側に出ることがある）
      const boxes = [];
      view.at.forEach((q, k) => {
        if (k === i) return;
        const p = members[k], { w, h, stem } = p.g, cy = q.y - stem, len = (p.w ? Math.max(p.w, w) - w : 150) + 4;
        boxes.push([q.x - w / 2 - 2, cy - h / 2 - 2, q.x + w / 2 + 2, cy + h / 2 + 2, 10]);
        boxes.push([q.x - w / 2 - len, cy - 10, q.x - w / 2, cy + 10, p.left ? 1 : 0.4]);
        boxes.push([q.x + w / 2, cy - 10, q.x + w / 2 + len, cy + 10, p.left ? 0.4 : 1]);
      });
      // 番号の丸を隠す側（2）より、吹き出しを縮めれば隠さずに済む側（1）、縮めなくても隠さない側（0）を選ぶ
      const { slide, cost, height } = popup.settle(side, view.at[i].x, view.at[i].y, boxes);
      const grade = cost >= 10 ? 2 : height ? 1 : 0;
      if (!best || grade < best.grade || (grade === best.grade && (cost < best.cost || (cost === best.cost && view.distance < best.view.distance)))) best = { view, side, slide, cost, height, grade };
    }
    return best;
  }
  function showChain(c) {
    popup.prefer(c.side, c.slide, c.height);
    world.view(c.view);
  }

  async function pick(id, { from = 'list', dist } = {}) {
    const s = app.byId.get(id);
    if (!s || !s.eras.length) return; // まだ出していない自分の広告の見本
    app.emit('choose', s); // 下の帯は、そのカードを真ん中へ寄せて、年を手で動かすまでそこに置く
    if (s.ad) dist ??= world.home.distance * 0.1; // 広告は、まわりの通りが見えるところまで寄って開く
    if (s.spot) dist ??= world.home.distance * 0.16; // 観光地は、まわりの道と広告が見えるところまで寄って開く
    if (from === 'chain') dist ??= Infinity; // 連なりを前後にたどるときは、いまの寄り方のまま
    const theme = from === 'theme' ? app.themeOf(s) : null; // 連なりの札から開いた
    if (app.selected === s) {
      if (stage.site === s || from === 'map') return;
      const c = theme && chainView(theme, s);
      if (c) showChain(c); else world.view(viewFor(s, dist));
      return;
    }
    // 年を動かしている途中（先に選んだ史跡の時代へ移っている・さかのぼっている）なら、そこで止める。
    // 止めないと、先の行き先に着いたところでそちらが選ばれ、いま選ぶ史跡が外れる
    stopAnim();
    // 特別な場面を開いていたら、カメラを戻さずにしまう（次の史跡へは、場面に入る前の視点から動かす）
    const left = stage.active ? stage.leave('other') : null;
    const base = left ?? (stage.has(s) ? stage.snapshot() : null);
    const landYear = world.geo.landYearOf(s.lon, s.lat); // 埋め立て地なら、陸になった年
    if (isToday(s, app.era)) {
      // 現代の地図の一押しの史跡：その場所へ寄りながら、年を数えてその年までさかのぼる
      deselect();
      const e = eraOfSite(s);
      const m = (e.t1 - e.t0) * 0.01;
      world.view(viewFor(s, undefined, base));
      if (!(await travel.go(s, clamp(yearToT(s.year + 0.5), e.t0 + m, e.t1 - m)))) return;
      from = 'travel';
    } else if (!s.eras.includes(app.era.id) || app.year < landYear) {
      // その史跡の時代へ移ってから開く（広告は今年へ）。埋め立て地の史跡は、そこがまだ海の年なら、陸になったあとの年へ移る
      deselect();
      const e = eraOfSite(s);
      const pad = (e.t1 - e.t0) * 0.08;
      const t = Math.max(clamp(yearToT(s.year), e.t0 + pad, e.t1 - pad), landYear > -1e4 ? yearToT(landYear + 0.5) : 0);
      if (!(await animateT(s.ad ? T_NOW : t))) return;
    }
    app.selected = s;
    if (heading === s) heading = null; // 選んだら行き先ではない（場面を読み込んでいる間に閉じたら、連なりも消す）
    app.emit('select', s);
    if (from === 'travel') pins.pop(s.id);
    // 特別な場面のある史跡は、場面がカメラを動かす（読み込めなかったときは、いつもの吹き出し）
    if (stage.has(s)) {
      if (!(await stage.enter(s, base)) && app.selected === s) { popup.open(s); world.view(viewFor(s, dist, base)); }
      return;
    }
    // 連なりの札から開いたときは、連なりの全部が見える所まで引く。
    // 前後にたどるときも、全体が見える寄り方のままなら、次の史跡の吹き出しに合わせて全体を収め直す（人が寄っていたら、下の決め方でその寄り方のまま移る）
    const chain = theme ?? (from === 'chain' ? app.themeOf(s) : null);
    // カメラが動いている途中で押されることもあるので、いまの動きが着く先の視点で決める
    const now = left ?? stage.snapshot();
    const c = chain && chainView(chain, s, now);
    if (c && (theme || now.distance > c.view.distance * 0.75)) { showChain(c); return; }
    // 地図の上で押したとき（さかのぼってきたときも）は、吹き出しが収まらない場合だけ視点を動かす。
    // 視点がほかへ動いている途中で押されて、着く先ではそのピンが窓の外へ出るときは、押したピンへ向かう。
    // 連なりを前後にたどるときも、行き先のピンが窓の中ほどに見えていれば動かさない
    const stay = from === 'map' || from === 'travel' ? popup.showsAt(s, now) : from === 'chain' && inView(s, now);
    if (left || !stay || popup.cramped) world.view(viewFor(s, dist, from === 'chain' ? now : left));
  }
  // 一押しの史跡の吹き出しから、年を数えながら現代へ戻る。戻ったら、いまの場所のピンを弾ませる
  async function backToNow(s) {
    deselect();
    if (await travel.go(s, T_NOW, true)) pins.pop(s.id);
  }
  function deselect() {
    const s = app.selected;
    if (!s) return;
    app.selected = null;
    app.emit('deselect', s);
  }

  // ---------- 画面の部品 ----------
  const { major, detail } = timelineData(timelineRaw, sites);
  const pins = createPins(app, world, sites);
  const popup = createPopup(app, world, pins);
  pins.setCover(() => popup.rect);
  const ticker = createTicker(app, world);
  const travel = createTravel(app, world, ticker); // 行き来の名前は、真ん中の大きな年の下に添える
  const stage = createStage(app, world, pins, popup);
  createZoom(world, popup);
  const ar = createAR(app, world, arData);
  app.openAR = (s, img) => ar.open(s, img);
  const pay = createPay(app, world);
  app.openPay = (s, ev) => pay.open(s, ev);
  // 会員登録（見た目だけのデモ）。右上のボタンは時代の絵より先に置く（絵はボタンの手前で終わる）
  const account = createAccount(app, world);
  app.openAccount = (type) => account.open(type);
  createShare(app, world); // 新規登録の右に「共有」（公開しているページの QR コード）
  // お店として登録した人の、自分の広告の見本：登録した店名と業種で地図に出し、寄って開く
  app.showAdPreview = () => {
    const u = app.user, s = app.byId.get('ad_preview');
    if (u?.type !== 'shop' || !s) return;
    Object.assign(s, { name: u.name, kind: u.kind || 'そのほか', eras: ['now'] });
    pins.refresh(s.id);
    if (app.selected === s) deselect(); // 開いたままなら、新しい中身で開き直す
    selectSite(s.id, { from: 'preview' });
  };
  // ログアウトしたら（お店でなくなったら）見本をしまう
  app.on('user', (u) => {
    const s = app.byId.get('ad_preview');
    if (!s?.eras.length || u?.type === 'shop') return;
    if (app.selected === s) deselect();
    s.eras = [];
    pins.refresh(s.id);
  });
  // 吹き出しを開いたら、360度の画像を先に読み込んでおく
  app.on('select', (s) => { if (s.pano) ar.preload(s.pano).catch(() => {}); });
  // 現代の道は現代の地図にだけ出す（年を動かしている途中では出さず、着いて少し待ってから）
  app.on('era', (era) => world.setRoads(era.id === 'now'));
  // 埋め立て地の史跡を開いたまま、そこがまだ海の年へ戻したら、閉じる（ピンも消えるので）
  app.on('t', () => {
    const s = app.selected;
    if (s && app.year < world.geo.landYearOf(s.lon, s.lat)) deselect();
  });
  createBand(app, sites.filter((s) => !s.dummy && !s.ad)); // ダミーのピンと広告は一覧に出さない（観光地は現代の欄に番号の順で並ぶ）
  createTimeline(app, { major, detail });
  createFlavor(app);

  // Esc：上に重なった画面から閉じる。何もなければ吹き出しを閉じる
  addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const top = app.overlays.at(-1);
    if (top) top.close();
    else deselect();
  });
  // 地図の何もないところを押したら（ドラッグでなければ）吹き出しを閉じる。特別な場面の間は何もしない。
  // 前後のボタンを押した場所をそのまま続けて押した分は数えない（吹き出しが移ったあとの地図に当たり、着いた史跡が外れる）
  const canvas = world.renderer.domElement;
  let down = null;
  canvas.addEventListener('pointerdown', (e) => { down = e.button === 0 ? { x: e.clientX, y: e.clientY, t: performance.now() } : null; });
  canvas.addEventListener('pointerup', (e) => {
    if (down && !stage.active && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 4 && performance.now() - down.t < 300 && !inBurst(e)) deselect();
    down = null;
  });

  // ---------- 最初の画面 ----------
  const linkEra = ERA_BY_ID[params.get('era')];
  const linkT = params.has('t') ? clamp(Number(params.get('t')) || 0, 0, 1) : null;
  const linked = app.byId.get(params.get('site'));
  const linkSite = linked?.eras.length ? linked : null; // まだ出していない自分の広告の見本は開かない
  const deepLink = !!(linkEra || linkT != null || linkSite);
  const playIntro = !deepLink && params.get('intro') !== '0' && !reducedMotion();

  const startT = linkSite ? clamp(yearToT(linkSite.year), eraOfSite(linkSite).t0, eraOfSite(linkSite).t1 - 1e-6)
    : linkEra ? linkEra.tc : linkT ?? (playIntro ? 0 : T_NOW);
  setT(startT);
  world.settleCoast(); // 最初の画面は、その時代の海岸線から始める

  // 題字の書体がそろうまで待つ（最大 1.5 秒）
  const fonts = ['32px "Moji Brush"', '600 29px "Moji Mincho"', '700 27px "Moji Gothic"'].map((f) => document.fonts.load(f, '門司ヒストリーマップ現代'));
  Promise.race([Promise.all(fonts), new Promise((r) => setTimeout(r, 1500))]).then(() => {
    body.classList.remove('is-loading');
    if (playIntro) intro();
    else {
      body.classList.remove('is-intro');
      pins.releaseArrow(700);
      if (linkSite) setTimeout(() => selectSite(linkSite.id, { from: 'link' }), 350);
    }
  });

  // 冒頭の流し：はじめにゆっくり、すぐ速く、最後はブレーキをかけて現代へ（合計 1 秒）
  function sweep(tau) {
    const p = tau <= 0.12 ? 0.6 * tau + (1.6 / 0.24) * tau * tau
      : tau <= 0.45 ? 0.168 + 2.2 * (tau - 0.12)
        : (() => { const u = (tau - 0.45) / 0.55; return 0.894 + 0.55 * (2.2 * u - 1.9 * (u ** 3 - u ** 4 / 2)); })();
    return Math.min(1, p / 1.5815);
  }
  function intro() {
    const c = world.controls, home = world.home;
    let done = false;
    const stop = new AbortController();
    title.spin(true);
    // 少し寄って傾けたところから、引いて真上寄りのいつもの視点へ
    c.smoothTime = 0.5;
    world.view({ target: home.target, distance: home.distance * 0.82, polar: home.polar + 0.12, azimuth: home.azimuth }, false);
    world.goHome(true);
    const finish = () => {
      if (done) return;
      done = true;
      stop.abort();
      setT(T_NOW);
      title.spin(false);
      body.classList.remove('is-intro');
      setTimeout(() => { c.smoothTime = 0.25; }, 1600);
      pins.releaseArrow(1000);
    };
    for (const type of ['pointerdown', 'wheel', 'keydown']) addEventListener(type, finish, { capture: true, passive: true, signal: stop.signal });
    const t0 = performance.now();
    const step = (now) => {
      if (done) return;
      const tau = Math.min(1, (now - t0) / 1000);
      setT(sweep(tau) * T_NOW, true);
      if (tau < 1) requestAnimationFrame(step);
      else finish();
    };
    requestAnimationFrame(step);
  }

  window.__app = app;
}
