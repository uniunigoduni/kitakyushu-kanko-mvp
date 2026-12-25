// 史跡の連なり（テーマ）の中を前後にたどる段：「‹ ② 平家の足跡 3／5 ④ ›」。
// 吹き出しの下と、特別な場面の札の下に出す。getSite は、いま開いている史跡を返す関数
import { h, historicalName } from '../util.js';
import { startBurst } from './burst.js';

// 前後のボタンにフォーカスがある状態で押したときの向き。移り終えるまで覚えておく。
// キーボードで押したときのほか、押すとボタンにフォーカスが移るブラウザではマウスで押したときも入る
// （マウスだけで操作しているあいだ、フォーカスの輪は :focus-visible の決まりで出ない）。
// 吹き出しの段と場面の札の段で同じものを見る（場面へ入るとき・出るときは、押した段と移った先の段が違う）
let keep = null;

export function createChainPager(app, getSite) {
  const name = h('p', { class: 'chain-pager-name' });
  const steps = [-1, 1].map((direction) => h('button', {
    class: `chain-step ${direction < 0 ? 'is-prev' : 'is-next'}`, type: 'button',
    onclick: (ev) => {
      const s = getSite(), chain = s && app.themeOf(s);
      const target = chain?.sites[chain.sites.indexOf(s) + direction];
      if (!target) return;
      startBurst(ev); // 移ると、押した場所の下にほかのボタンや地図が来る
      const mine = keep = document.activeElement === ev.currentTarget ? { direction } : null;
      Promise.resolve(app.selectSite(target.id, { from: 'chain' })).finally(() => { if (keep === mine) keep = null; });
    },
  }, h('span', { class: 'chain-step-n', 'aria-hidden': 'true' })));
  const el = h('div', { class: 'chain-pager', hidden: true }, steps[0], name, steps[1]);
  // s が連なりに入っていれば、連なりの名前と番号、前後の史跡の番号を入れて出す（入っていなければ隠す）
  function fill(s) {
    const chain = s ? app.themeOf(s) : null;
    el.hidden = !chain;
    if (!chain) return;
    const i = chain.sites.indexOf(s);
    name.replaceChildren(chain.name, h('span', { class: 'spot-route-n', text: `${i + 1}／${chain.sites.length}` }));
    steps.forEach((button, k) => {
      const j = i + (k ? 1 : -1), target = chain.sites[j] ?? null, side = k ? '次' : '前';
      button.disabled = !target;
      button.firstChild.textContent = target ? String(j + 1) : '';
      button.setAttribute('aria-label', target ? `${side}の史跡 ${j + 1} ${historicalName(target)}` : `${side}の史跡はありません`);
      button.title = target ? `${j + 1}. ${historicalName(target)}` : '';
    });
    // 前後のボタンにフォーカスがある状態で押して移ってきたら、同じ向きのボタン（端に着いてそのボタンが無いときは、逆の向きのボタン）へ
    // フォーカスを戻す。時代をまたぐときは吹き出しをいちど閉じ、場面へ入るとき・出るときは段が替わるので、
    // 何もしないとフォーカスが外れて、続けて押せない。その間に人がほかの所へフォーカスを移していたら、動かさない
    const at = document.activeElement;
    if (keep && (!at || at === document.body || at.closest('.chain-pager'))) {
      const k = keep.direction < 0 ? 0 : 1, button = steps[k].disabled ? steps[1 - k] : steps[k];
      queueMicrotask(() => { if (!button.disabled && !el.hidden) button.focus({ preventScroll: true }); });
    }
  }
  return { el, fill };
}
