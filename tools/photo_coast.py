"""開発時に動かす：年代別の空中写真（地理院タイル）から、マスごとに「その写真では海か陸か」を読み取る。

uv run --with pillow --with numpy python -I tools/photo_coast.py <タイルの保存フォルダ> [絵の出力フォルダ]
- タイルは先に tools/fetch_photo_tiles.py で保存しておく（リポジトリの外）。
- 結果は tools/photo_water.png と tools/photo_water.json。絵は写真 4 枚ぶんを横に並べたもの
  （左から 1961〜69年・1974〜78年・2009年度・いま。黒＝陸、白＝海、灰＝写真が無い・読み取れない）。
  tools/build_coast.py がこれを読んで「いつから陸か」を決める。
- 読み取り方：1 マス（60 m）を 3×3 に分け、それぞれ 5×5 画素の明るさ・色・ざらつき（明るさのばらつき）を、
  近くの「いまも海の所（陸から 2 マス以上はなれた海）」とくらべる。ざらつきが少なく、白黒写真は明るさが、カラー写真は色あいが海に近ければ水。
  9 つのうち 5 つ以上が水ならそのマスは海。写真が無い・真っ白・透明な所は「読み取れない」。
  写真の無い所のふち（約 60 m）も読まない。ふちは色がくるっていて、海が陸に見えるため（新門司の北で、そう読んでいた）。
- 確かめ方：いまの写真の読み取りを data/terrain.bin の陸と海にくらべた合い具合を表示する。
  絵の出力フォルダを書くと、場所ごとに写真へ読み取り結果を重ねた絵を出すので、目で確かめる。
- 白黒の 1961〜69年は、暗くて平らな陸（田・干潟・影）を海と取りちがえやすい。使うのは埋立地のマスだけにする（tools/build_coast.py）。
- 海が光っていたり、写真のつなぎ目で色が変わったりして読めない所は「読み取れない」にして、無理に決めない。
"""
import json, math, os, sys
import numpy as np
from PIL import Image, ImageDraw

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
DATA = os.path.join(ROOT, "data")
OUT_PNG = os.path.join(ROOT, "tools", "photo_water.png")
OUT_JSON = os.path.join(ROOT, "tools", "photo_water.json")
Z, X0, X1, Y0, Y1 = 15, 28296, 28314, 13089, 13108
LAYERS = [  # 名前、拡張子、撮った時期、白黒か
    ("ort_old10", "png", "1961〜69年", True),
    ("gazo1", "jpg", "1974〜78年", False),
    ("nendophoto2009", "png", "2009年度", False),
    ("seamlessphoto", "jpg", "いま", False),
]
SUB = 3      # 1 マスを SUB×SUB に分ける
HALF = 2     # 分けた 1 つにつき (2*HALF+1)² 画素を見る
EDGE = 3     # 写真の無い所のふちから、分けた EDGE つぶん（約 60 m）は読まない
DARK_JPG = 16  # JPEG のタイルは、写真の無い所（黒）のふちがにじんで、真っ黒でない暗い画素が残る。ここまでの暗さは「写真が無い」とみる
LAND, WATER, UNKNOWN = 0, 255, 128
# 絵にして確かめる場所（名前、経度、緯度）
VIEWS = [("mojiko", 130.9617, 33.9452), ("dairi", 130.932, 33.907), ("tanoura", 130.983, 33.962), ("tachinoura", 131.003, 33.965),
         ("shinmoji", 130.9953, 33.8618), ("airport", 131.035, 33.846), ("sarukui", 130.981, 33.891)]

meta = json.load(open(os.path.join(DATA, "terrain.json"), encoding="utf-8"))
nx, ny, B = meta["nx"], meta["ny"], meta["bounds"]
_buf = open(os.path.join(DATA, "terrain.bin"), "rb").read()
raw = np.frombuffer(_buf, "<i2", nx * ny).reshape(ny, nx)
land = raw != -32768
height = np.where(land, raw / 10, 0.0)


def pixel(lon, lat):
    """経度・緯度 → つなげた写真の中の画素の位置"""
    n = 2 ** Z * 256
    x = (np.asarray(lon) + 180) / 360 * n - X0 * 256
    y = (1 - np.arcsinh(np.tan(np.radians(np.asarray(lat)))) / math.pi) / 2 * n - Y0 * 256
    return x, y


def mosaic(folder, layer, ext):
    """タイルをつなげた写真（RGB）と、読める画素の印、写真の無い画素の印"""
    W, H = (X1 - X0 + 1) * 256, (Y1 - Y0 + 1) * 256
    rgb = np.zeros((H, W, 3), np.uint8)
    ok = np.zeros((H, W), bool)
    gone = np.ones((H, W), bool)
    n = 0
    for ty in range(Y0, Y1 + 1):
        for tx in range(X0, X1 + 1):
            p = os.path.join(folder, layer, f"{tx}_{ty}.{ext}")
            if not os.path.exists(p):
                continue
            try:
                a = np.asarray(Image.open(p).convert("RGBA"))
            except Exception:  # noqa: BLE001  こわれたタイルは無いものとする
                continue
            if a.shape != (256, 256, 4):
                continue
            ys, xs = (ty - Y0) * 256, (tx - X0) * 256
            rgb[ys:ys + 256, xs:xs + 256] = a[..., :3]
            # 透明・真っ黒は、写真の無い所。真っ白は、写真はあるが読めない所
            photo = (a[..., 3] > 250) & (a[..., :3].max(-1) > (DARK_JPG if ext == "jpg" else 3))
            gone[ys:ys + 256, xs:xs + 256] = ~photo
            ok[ys:ys + 256, xs:xs + 256] = photo & (a[..., :3].min(-1) < 250)
            n += 1
    return rgb, ok, gone, n


def features(rgb, ok, gone):
    """分けた 1 つごとの、明るさの平均・ばらつき、色の平均、読めるか、写真が無いか"""
    sj = (np.arange(ny * SUB) - (SUB - 1) / 2) / SUB
    si = (np.arange(nx * SUB) - (SUB - 1) / 2) / SUB
    lat = B["lat1"] - sj / (ny - 1) * (B["lat1"] - B["lat0"])
    lon = B["lon0"] + si / (nx - 1) * (B["lon1"] - B["lon0"])
    px, _ = pixel(lon, lat[0])
    _, py = pixel(lon[0], lat)
    H, W = ok.shape
    cx, cy = np.round(px).astype(int), np.round(py).astype(int)
    gray = (rgb[..., 0] * 0.299 + rgb[..., 1] * 0.587 + rgb[..., 2] * 0.114).astype(np.float32)
    shape = (len(cy), len(cx))
    cnt = np.zeros(shape, np.float32)
    lost = np.zeros(shape, np.float32)
    s1 = np.zeros(shape, np.float32)
    s2 = np.zeros(shape, np.float32)
    col = np.zeros(shape + (3,), np.float32)
    for dy in range(-HALF, HALF + 1):
        for dx in range(-HALF, HALF + 1):
            yy, xx = cy + dy, cx + dx
            inside = ((yy >= 0) & (yy < H))[:, None] & ((xx >= 0) & (xx < W))[None, :]
            yy, xx = np.clip(yy, 0, H - 1)[:, None], np.clip(xx, 0, W - 1)[None, :]
            v = (ok[yy, xx] & inside).astype(np.float32)
            g = gray[yy, xx]
            cnt += v
            lost += gone[yy, xx] | ~inside
            s1 += g * v
            s2 += g * g * v
            col += rgb[yy, xx].astype(np.float32) * v[..., None]
    n = np.maximum(cnt, 1)
    mean = s1 / n
    std = np.sqrt(np.maximum(s2 / n - mean * mean, 0))
    full = (2 * HALF + 1) ** 2
    return mean, std, col / n[..., None], cnt >= 0.6 * full, lost > 0.4 * full


def dilate(m, r=1):
    out = m.copy()
    for _ in range(r):
        o = out.copy()
        o[1:] |= out[:-1]; o[:-1] |= out[1:]; o[:, 1:] |= out[:, :-1]; o[:, :-1] |= out[:, 1:]
        out = o
    return out


def block_refs(mean, std, col, ref):
    """いまも海の所を BLK マス四方のかたまりに分け、かたまりごとに明るさ・ざらつき・色の「ふつう」（中央値）と幅を出す"""
    bs = BLK * SUB
    out = []
    for bj in range(0, mean.shape[0], bs):
        for bi in range(0, mean.shape[1], bs):
            sl = (slice(bj, bj + bs), slice(bi, bi + bs))
            r = ref[sl]
            if r.sum() < REF_MIN:
                continue
            m, t, c = mean[sl][r], std[sl][r], col[sl][r]
            mm, tm, cm = np.median(m), np.median(t), np.median(c, 0)
            out.append((bj + bs / 2, bi + bs / 2, mm, 1.4826 * np.median(np.abs(m - mm)), tm, 1.4826 * np.median(np.abs(t - tm)),
                        cm, 1.4826 * np.median(np.abs(c - cm), 0)))
    return out


def classify(mean, std, col, valid, mono):
    """分けた 1 つごとに水かどうか → マスごとの 陸・海・読み取れない"""
    up = lambda m: np.repeat(np.repeat(m, SUB, 0), SUB, 1)
    ref = up(~dilate(land, REF_OFF)) & valid
    refs = block_refs(mean, std, col, ref)
    if len(refs) < 5:
        return np.full((ny, nx), UNKNOWN, np.uint8), {"sea_blocks": len(refs)}
    pos = np.array([(r[0], r[1]) for r in refs])
    # 海が光っていたり波で荒れていたりして、ざらつき・明るさの幅が大きいかたまりは、くらべる相手にしない
    bad = np.array([r[4] > S_BAD or r[3] > M_BAD for r in refs])
    bs = BLK * SUB
    water = np.zeros(mean.shape, bool)
    unread = np.zeros(mean.shape, bool)
    for bj in range(0, mean.shape[0], bs):
        for bi in range(0, mean.shape[1], bs):
            sl = (slice(bj, bj + bs), slice(bi, bi + bs))
            d = np.hypot(pos[:, 0] - (bj + bs / 2), pos[:, 1] - (bi + bs / 2))
            order = np.argsort(d)
            # 白黒は近い相手だけ。カラーは撮影ごとに海の色がちがうので、同じ色の海が見つかるよう遠くの相手ともくらべる
            order = order[d[order] <= REACH * SUB][:NEAR if mono else NEAR_COLOR]
            if not len(order):
                continue
            m, t, c = mean[sl], std[sl], col[sl]
            share = c / np.maximum(c.sum(-1, keepdims=True), 1)  # 色あい（R・G・B の割合）
            hit = np.zeros(m.shape, bool)
            for k in order:
                if bad[k]:
                    continue
                _, _, mm, ms, tm, ts, cm, cs = refs[k]
                ok = t <= np.clip(tm + K * ts, TS, TS_MAX)
                if mono:
                    ok &= np.abs(m - mm) <= np.clip(K * ms, TM, TM_MAX)
                else:
                    # カラー写真：色あいが海に近ければ、明るさは少しちがってもよい（堤防で囲んだ埋め立て途中の水面は、外の海よりにごって明るい）
                    ok &= (np.abs(m - mm) <= TM_WIDE) & (np.hypot.reduce(share - cm / max(cm.sum(), 1), axis=-1) <= T_HUE)
                hit |= ok
            water[sl] = hit
            # いちばん近い海が読めないのに、どの海にも似ていない所は、陸と決めずに「読み取れない」
            if bad[order[0]]:
                unread[sl] = ~hit
    water &= valid
    known = valid & ~unread
    blk = lambda m: m.reshape(ny, SUB, nx, SUB).sum((1, 3))
    nv, nw = blk(known), blk(water)
    out = np.where(nv < 5, UNKNOWN, np.where(nw * 2 > nv, WATER, LAND)).astype(np.uint8)
    q = lambda v: [round(float(x), 1) for x in np.percentile(v, [10, 50, 90, 99])]
    return out, {"sea_blocks": len(refs), "bad_blocks": int(bad.sum()),
                 "texture_10_50_90_99": q([r[4] for r in refs]), "bright_spread_10_50_90_99": q([r[3] for r in refs])}


BLK, NEAR, REACH = 6, 6, 30   # 海のかたまりの大きさ（マス）、くらべる相手の数（白黒）、相手をさがす遠さ（マス）
NEAR_COLOR = 40               # くらべる相手の数（カラー）
REF_OFF, REF_MIN = 2, 45      # 「いまも海の所」は陸から何マスはなすか、かたまりに要る数（3×3 に分けた 1 つを 1 と数える）
TM, TM_MAX = 8.0, 22.0        # 白黒写真の明るさの差：ここまでは水とみる下限と上限
TS, TS_MAX = 5.0, 10.0        # ざらつき：同じく
TM_WIDE, T_HUE = 30.0, 0.045  # カラー写真：明るさの差と、色あいの差の上限
K = 3.0                       # 海のばらつきの何倍までを水とみるか
S_BAD, M_BAD = 9.0, 14.0      # 海のざらつき・明るさの幅がこれを超えるかたまりは、くらべる相手にしない


def clean(state):
    """いまの海は海、高い所（8 m 以上）は陸。まわり 8 マスに海がひとつもない、ぽつんとした水は陸"""
    s = state.copy()
    s[~land] = WATER
    s[land & (height >= 8)] = LAND
    w = np.pad(s == WATER, 1)
    around = sum(w[1 + dj:1 + dj + ny, 1 + di:1 + di + nx] for dj in (-1, 0, 1) for di in (-1, 0, 1) if dj or di)
    s[(s == WATER) & land & (around == 0)] = LAND
    return s


def overlay(rgb, state, lon, lat, path, span=160):
    """写真に読み取り結果を重ねる。青＝海と読んだ陸のマス、赤い点＝読み取れない、黄色い線＝いまの海岸"""
    j = round((B["lat1"] - lat) / (B["lat1"] - B["lat0"]) * (ny - 1))
    i = round((lon - B["lon0"]) / (B["lon1"] - B["lon0"]) * (nx - 1))
    j0, j1, i0, i1 = max(0, j - span // 2), min(ny - 1, j + span // 2), max(0, i - span // 2), min(nx - 1, i + span // 2)
    lon_a = B["lon0"] + (i0 - 0.5) / (nx - 1) * (B["lon1"] - B["lon0"])
    lon_b = B["lon0"] + (i1 + 0.5) / (nx - 1) * (B["lon1"] - B["lon0"])
    lat_a = B["lat1"] - (j0 - 0.5) / (ny - 1) * (B["lat1"] - B["lat0"])
    lat_b = B["lat1"] - (j1 + 0.5) / (ny - 1) * (B["lat1"] - B["lat0"])
    (xa, xb), (ya, yb) = pixel([lon_a, lon_b], lat_a)[0], pixel(lon_a, [lat_a, lat_b])[1]
    xa, xb, ya, yb = int(xa), int(xb), int(ya), int(yb)
    im = Image.fromarray(rgb[max(0, ya):yb, max(0, xa):xb]).convert("RGB")
    cw, ch = im.width / (i1 - i0 + 1), im.height / (j1 - j0 + 1)
    tint = Image.new("RGBA", im.size, (0, 0, 0, 0))
    dr = ImageDraw.Draw(tint)
    for jj in range(j0, j1 + 1):
        for ii in range(i0, i1 + 1):
            x, y = (ii - i0) * cw, (jj - j0) * ch
            if land[jj, ii] and state[jj, ii] == WATER:
                dr.rectangle([x, y, x + cw, y + ch], fill=(40, 120, 255, 110))
            elif land[jj, ii] and state[jj, ii] == UNKNOWN:
                dr.ellipse([x + cw / 2 - 2, y + ch / 2 - 2, x + cw / 2 + 2, y + ch / 2 + 2], fill=(255, 60, 60, 255))
            # いまの海岸：陸のマスのうち、となりが海の辺
            if land[jj, ii]:
                if jj > 0 and not land[jj - 1, ii]: dr.line([x, y, x + cw, y], fill=(255, 230, 0, 255), width=2)
                if jj < ny - 1 and not land[jj + 1, ii]: dr.line([x, y + ch, x + cw, y + ch], fill=(255, 230, 0, 255), width=2)
                if ii > 0 and not land[jj, ii - 1]: dr.line([x, y, x, y + ch], fill=(255, 230, 0, 255), width=2)
                if ii < nx - 1 and not land[jj, ii + 1]: dr.line([x + cw, y, x + cw, y + ch], fill=(255, 230, 0, 255), width=2)
    im = Image.alpha_composite(im.convert("RGBA"), tint).convert("RGB")
    if im.width > 1100:
        im = im.resize((1100, round(im.height * 1100 / im.width)), Image.LANCZOS)
    im.save(path, quality=82)


def main():
    if len(sys.argv) < 2:
        sys.exit("使い方: photo_coast.py <タイルの保存フォルダ> [絵の出力フォルダ]")
    folder = sys.argv[1]
    out_dir = sys.argv[2] if len(sys.argv) > 2 else None
    if out_dir:
        os.makedirs(out_dir, exist_ok=True)
    sheet = Image.new("L", (nx * len(LAYERS), ny), UNKNOWN)
    info = []
    for n, (layer, ext, when, mono) in enumerate(LAYERS):
        rgb, ok, gone, tiles = mosaic(folder, layer, ext)
        mean, std, col, valid, gap = features(rgb, ok, gone)
        # 写真の無い所のふちは読まない。1 つだけの欠けは数えず、まとまった欠け（まわり 4 つも欠け）のふちから EDGE つぶん
        valid &= ~dilate(~dilate(~gap, 1), 1 + EDGE)
        rawst, st = classify(mean, std, col, valid, mono)
        print(layer, st, flush=True)
        state = clean(rawst)
        sheet.paste(Image.fromarray(state), (n * nx, 0))
        # 合い具合：いまも海の所（陸から 3 マス以上）と、元からの陸（低い所も含む）で、読み取りがどうなったか
        far_sea = ~dilate(land, 3)
        known = rawst != UNKNOWN
        row = {
            "layer": layer, "when": when, "tiles": tiles,
            "unknown_land_cells": int((land & ~known).sum()),
            "sea_read_as_water": round(float((rawst[far_sea & known] == WATER).mean()), 4) if (far_sea & known).any() else None,
            "land_read_as_water_raw": int((land & (rawst == WATER)).sum()),
            "land_read_as_water": int((land & (state == WATER)).sum()),
        }
        info.append(row)
        print(row, flush=True)
        if out_dir:
            small = Image.fromarray(rgb[::4, ::4])
            small.save(os.path.join(out_dir, f"{layer}_all.jpg"), quality=70)
            for name, lon, lat in VIEWS:
                overlay(rgb, state, lon, lat, os.path.join(out_dir, f"{layer}_{name}.jpg"), span=70)
        del rgb, ok, gone, mean, std, col, valid, gap
    sheet.save(OUT_PNG, optimize=True)
    json.dump({
        "source": "国土地理院 地理院タイル（年代別の空中写真）を読み取って作成",
        "layout": f"photo_water.png は幅 {nx}×{len(LAYERS)}・高さ {ny}。左から layers の順。0=陸、255=海、128=写真が無い・読み取れない",
        "layers": info, "nx": nx, "ny": ny,
        "tiles": {"z": Z, "x": [X0, X1], "y": [Y0, Y1]},
        "params": {"sub": SUB, "half": HALF, "edge": EDGE, "dark_jpg": DARK_JPG, "blk": BLK, "near": [NEAR, NEAR_COLOR], "reach": REACH, "ref": [REF_OFF, REF_MIN], "TM": [TM, TM_MAX], "TS": [TS, TS_MAX],
                   "TM_WIDE": TM_WIDE, "T_HUE": T_HUE, "K": K, "S_BAD": S_BAD, "M_BAD": M_BAD},
    }, open(OUT_JSON, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print("DONE", OUT_PNG)


if __name__ == "__main__":
    main()
