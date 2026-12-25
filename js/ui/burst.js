// 同じ場所での続け押し（連打）が、押すつもりのなかったボタンに当たらないようにする。
// 前後の史跡へ移るボタンや「ガイドとつながる」を押すと、吹き出しが別のピンへ移ったり、決済の画面が重なったりして、
// 止めたままのポインタの下に別のボタンや何もない地図が来る。続けて押した分がそこに当たると、
// 着いたばかりの史跡の選択が外れたり、決済の確定まで進んだりする。
// 押すと画面が動くボタンは、自分の click で startBurst を呼ぶ。そのあと同じ場所（NEAR 以内）を WAIT 以内に押した分は、
// はじめに押したボタンに当たったときだけ通す。止めた押しからも WAIT を数え直すので、続け押しが終わるまで止まる。
// キーボードで押したとき（click の detail が 0）は、ポインタの下に何が来ても押されないので数えない
const WAIT = 500; // 続け押しとみなす間隔（ミリ秒）
const NEAR = 30;  // 同じ場所とみなす距離（px）
let first = null; // 続け押しのはじめの押し：{ x, y, t, el, until }

// 押すと画面が動くボタンの click で呼ぶ（ev はその click）。
// hold を渡すと、押す間隔が WAIT より長くても、はじめの押しから hold ミリ秒がたつまでは、同じ場所の押しを止める
export function startBurst(ev, hold = 0) {
  if (!ev?.detail) return;
  first = { x: ev.clientX, y: ev.clientY, t: ev.timeStamp, el: ev.currentTarget, until: ev.timeStamp + hold };
}

// e（ポインタの押し）が、続け押しの続きとして同じ場所に来たものなら true
export function inBurst(e) {
  if (!first) return false;
  const far = Math.hypot(e.clientX - first.x, e.clientY - first.y) > NEAR;
  if (far || (e.timeStamp - first.t > WAIT && e.timeStamp > first.until)) { first = null; return false; }
  first.t = e.timeStamp;
  return true;
}

// 続け押しの続きが、はじめに押したボタン以外に当たったら、その click を止める
addEventListener('click', (e) => {
  if (!e.detail || !first) return;
  const el = e.target instanceof Element ? e.target.closest('button, a') : null;
  if (el !== first.el && inBurst(e)) { e.stopPropagation(); e.preventDefault(); }
}, true);
