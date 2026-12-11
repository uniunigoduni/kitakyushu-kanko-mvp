"""開発時に動かす：海を埋め立てた所が「何年から陸か」をマスごとに決めて、data/coast.bin・data/coast.json を作る。

uv run --with pillow --with numpy python -I tools/build_coast.py [地形分類タイルの保存フォルダ] [確認用の画像のフォルダ] [--try]
（フォルダを書かなければ /var/tmp/kitakyushu/lcm/t2 と /var/tmp/kitakyushu/coast。どちらもリポジトリの外に置く）
- data/coast.bin：マスごとの「陸になった年」（2 バイト。-32768＝いつの時代も陸、32767＝海）。アプリは js/map/geo.js で読み、
  出てくる年を小さい順に並べて、海岸線の「段」にする。tools/build_dummy_pins.py もこれを読む
- data/coast.json：年ごとのマスの数と、年を決めたよりどころ（記録・写真・推測）。説明用で、アプリは読まない
- --try を付けると data/ には書かず、確認用の画像のフォルダに coast.bin・coast.json を書き出す（年の決め方を試すとき用。
  公開中のページは data/ をそのまま読むので、試している途中のものを data/ に入れない）
- 2026-12-05 までは、時代ごと（9 段）に推測で決める道具だった（その版は git の履歴にある）

材料
- 埋立地・干拓地の範囲：地理院タイル「地形分類（人工地形）」experimental_landformclassification2 z14
  https://maps.gsi.go.jp/development/ichiran.html
  コードの意味は同じ場所の style.js による（11004〜11007・11014＝盛土地・埋立地、11008＝干拓地、11010＝改変工事中）
- 年代別の空中写真の読み取り：tools/photo_water.png（tools/photo_coast.py が作る。1961〜69年・1974〜78年・2009年度・いま の 4 枚）
- 記録：docs/史実メモ.md にある年（下の REGIONS と RAIL_YEAR に、どの記録かを書いてある）

年の決め方（よりどころは 記録・写真・推測 の 3 つ。どのマスがどれかは coast.json の steps に数を書き出す）
1. 下書き：記録や手がかりのある場所は REGIONS の年、ほかの埋立地は元からの陸に近い所ほど古い年（推測）
2. 写真：埋立地のマスごとに「何枚目の写真まで海だったか」（0〜2）を決める。写真の読み取りと食いちがう数、下書きとのちがい、
   となりのマスとのちがいを足して、いちばん小さくなるものを選ぶ。下書きと同じ区間ならその年のまま、ちがえば写真の区間の年にする。
   下書きとちがう区間にする重みは、下書きのよりどころで変える（記録 ＞ 写真 ＞ 推測。記録のある所は写真 1 枚では動かさない）
3. 昔の写真で海の中にあった小さな陸は、元からの小島にする。数マスだけ年のちがう切れはしは、となりの埋立地の年に合わせる
4. 史跡のピンのまわりは、その史跡の年までに陸にする（その年より前の、いちばん近い段へ寄せる）
5. 年ごとに形をととのえる（陸にはさまれた細い水路と小さな水たまりは陸に、数マスの離れた陸と、角だけで陸につながる 1 マスは次の年へ）。
   ただし、色のついた 1974〜78年の写真で水と読めた所は、水路うめで年を早めない
史跡のピンを足したり動かしたりしたら作り直し、tools/build_dummy_pins.py も動かす。
"""
import json, math, os, re, sys, urllib.error, urllib.request
import numpy as np
from PIL import Image, ImageDraw

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
DATA = os.path.join(ROOT, "data")
_args = [a for a in sys.argv[1:] if not a.startswith("--")]
CACHE = _args[0] if len(_args) > 0 else "/var/tmp/kitakyushu/lcm/t2"
PREVIEW = _args[1] if len(_args) > 1 else "/var/tmp/kitakyushu/coast"
OUT = PREVIEW if "--try" in sys.argv else DATA  # coast.bin・coast.json の書き出し先
UA = {"User-Agent": "moji-history-map-dev/0.1"}
Z = 14
S = 4  # 格子の4倍の細かさで塗ってから、1マスに占める割合にする
FILL = {"11004", "11005", "11006", "11007", "11014", "11010"}  # 盛土地・埋立地と改変工事中
POLDER = {"11008"}  # 干拓地
HMAX = 8.0  # これより高い所は、埋立地の印があっても元からの陸とみなす（m）

NAT, SEA = -32768, 32767  # coast.bin の値：元からの陸／海。ほかは「その年から陸」
REC, PHOTO, GUESS = "記録", "写真", "推測"
RAIL_YEAR = 1891  # 九州鉄道 門司〜（今の門司港駅のあたり）開業
EXT_NOTE = "門司港の岸壁を沖へ出した所（1983〜1989年の工事。1974〜78年の写真では海）"
# 写真の年（幅のある 2 枚は中ほど）と、k 枚目まで海だった所を陸にする年（写真と写真のあいだの目安）
PHOTO_AT = (1965, 1976, 2009)
PHOTO_NAMES = ("1961〜69年", "1974〜78年", "2009年度")
PHOTO_YEAR = {1: 1971, 2: 1989}
NS = 3  # 区間の数：0＝1961〜69年の写真ですでに陸、1＝そのあと 1974〜78年までに陸、2＝そのあと 2009年度までに陸
# 「2009年度の写真では海、いまは陸」の区間は作らない。当てはまるのは新門司の岸壁の数十マスだけで、写真を見ると
# どれも岸壁についた船（2009年度は船がいない＝水、いまは船がいる＝水でない）だった（2026-12-05 に確かめた）
PHOTO_W = (0.7, 1.0, 1.0)  # 写真の重み。白黒の 1961〜69年は、暗い屋根や田を水と読みやすいので軽くする
PRIOR = {GUESS: 0.3, PHOTO: 0.5, REC: 0.8}  # 下書きとちがう区間にするときの重み（下書きのよりどころごと。記録のある所は写真 1 枚では動かさない）
LAM = 0.35  # となりのマスと区間がちがうときの重み
LAKE = 40  # これより小さい水たまり（海とつながらない水）は陸にする（マス）
BORROW = 10  # 写真が読めなかったマスが、読み取りを借りてくる距離（マス）
LEND = 0.5  # 借りてきた読み取りの重み（もとの写真の重みに掛ける）。0.4 に下げると、目で確かめた白野江の岸の 13 マスが下書きの年に戻ってしまう
FRAG = 6  # 同じ年のかたまりがこれより小さければ、となりの埋立地の年に合わせる（マス）
ISLE = 60  # 昔の写真で海の中にあった陸のかたまりがこれより小さければ、元からの小島とみなす（マス）

_props = open(os.path.join(ROOT, "js", "map", "props.js"), encoding="utf-8").read()
RAIL = [(float(a), float(b)) for a, b in re.findall(r"\[([\d.]+), ([\d.]+)\]", re.search(r"const RAIL = \[(.*?)\];", _props, re.S).group(1))]  # (lat, lon)
SITES = json.load(open(os.path.join(DATA, "sites.json"), encoding="utf-8"))["sites"]
# 地図の地名（確かめるだけ）。from のない地名はどの時代にも出る
LABELS = [(t, float(la), float(lo), cls, int(fr) if fr else None) for t, la, lo, cls, fr in re.findall(
    r"\{ t: '([^']+)', lat: ([\d.]+), lon: ([\d.]+), cls: '([^']+)'[^}]*?(?:from: (\d+))? \}",
    open(os.path.join(ROOT, "js", "map", "world.js"), encoding="utf-8").read())]
# 確認用の画像に切り出す場所（名前、経度、緯度、半径マス、1 マスの画素）
VIEWS = [("mojiko", 130.9617, 33.9452, 30, 6), ("dairi", 130.932, 33.907, 34, 6), ("tanoura", 130.983, 33.962, 30, 6),
         ("tachinoura", 131.003, 33.965, 30, 6), ("shinmoji", 130.9953, 33.8618, 46, 4), ("airport", 131.035, 33.846, 46, 4),
         ("sarukui", 130.981, 33.891, 30, 6), ("kokura", 130.885, 33.893, 30, 6), ("shimonoseki", 130.925, 33.95, 46, 4)]

meta = json.load(open(os.path.join(DATA, "terrain.json"), encoding="utf-8"))
nx, ny, B = meta["nx"], meta["ny"], meta["bounds"]
_buf = open(os.path.join(DATA, "terrain.bin"), "rb").read()
raw = np.frombuffer(_buf, "<i2", nx * ny).reshape(ny, nx)
ward = np.frombuffer(_buf, np.uint8, nx * ny, nx * ny * 2).reshape(ny, nx).astype(bool)
land = raw != -32768
h = np.where(land, np.maximum(0.6, raw / 10), 0.0)
LONG, LATG = np.meshgrid(B["lon0"] + np.arange(nx) / (nx - 1) * (B["lon1"] - B["lon0"]),
                         B["lat1"] - np.arange(ny) / (ny - 1) * (B["lat1"] - B["lat0"]))


def cell(lon, lat):
    return (round((B["lat1"] - lat) / (B["lat1"] - B["lat0"]) * (ny - 1)),
            round((lon - B["lon0"]) / (B["lon1"] - B["lon0"]) * (nx - 1)))


def box(lon0, lon1, lat0, lat1):
    return (LONG >= lon0) & (LONG <= lon1) & (LATG >= lat0) & (LATG <= lat1)


def near(lon, lat, r_m):
    return ((LONG - lon) * meta["mPerDegLon"]) ** 2 + ((LATG - lat) * meta["mPerDegLat"]) ** 2 <= r_m ** 2


def tile_xy(lon, lat, z):
    n = 2 ** z
    return (lon + 180) / 360 * n, (1 - math.log(math.tan(math.radians(lat)) + 1 / math.cos(math.radians(lat))) / math.pi) / 2 * n


def fractions():
    """人工地形のタイルを集めて、1マスのうち埋立地・干拓地が占める割合を返す"""
    x0, y0 = map(int, tile_xy(B["lon0"], B["lat1"], Z))
    x1, y1 = map(int, tile_xy(B["lon1"], B["lat0"], Z))
    feats = []
    for ty in range(y0, y1 + 1):
        for tx in range(x0, x1 + 1):
            p = f"{CACHE}/{tx}_{ty}.geojson"
            if not os.path.exists(p):
                os.makedirs(CACHE, exist_ok=True)
                url = f"https://cyberjapandata.gsi.go.jp/xyz/experimental_landformclassification2/{Z}/{tx}/{ty}.geojson"
                try:
                    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=30) as r:
                        data = r.read()
                except urllib.error.HTTPError as e:  # 何もないタイルは 404
                    if e.code != 404:
                        raise
                    data = b'{"features":[]}'
                open(p, "wb").write(data)
            feats += json.load(open(p)).get("features", [])
    W, H = nx * S, ny * S

    def px(lon, lat):
        return (lon - B["lon0"]) / (B["lon1"] - B["lon0"]) * (nx - 1) * S, (B["lat1"] - lat) / (B["lat1"] - B["lat0"]) * (ny - 1) * S

    out = {}
    for name, codes in (("fill", FILL), ("polder", POLDER)):
        im = Image.new("L", (W, H), 0)
        dr = ImageDraw.Draw(im)
        for f in feats:
            if f["properties"].get("code") not in codes:
                continue
            g = f["geometry"]
            polys = [g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"] if g["type"] == "MultiPolygon" else []
            for poly in polys:
                dr.polygon([px(*pt) for pt in poly[0]], fill=255)
                for hole in poly[1:]:
                    dr.polygon([px(*pt) for pt in hole], fill=0)
        # マスの中心 i は細かい格子の i*S。そのまわり S×S 画素の平均をとる
        a = np.pad((np.asarray(im) > 127).astype(np.float32), ((S // 2, S // 2), (S // 2, S // 2)))
        acc = np.zeros((ny, nx), np.float32)
        for dy in range(S):
            for dx in range(S):
                acc += a[dy:dy + ny * S:S, dx:dx + nx * S:S]
        out[name] = acc / (S * S)
    return out


def label(m, conn8=True):
    """True のマスを、つながりごとに 1, 2, … と番号づけする"""
    H, W = m.shape
    W2 = W + 2
    p = np.zeros((H + 2, W2), bool)
    p[1:-1, 1:-1] = m
    f = p.ravel().tolist()
    lab = [0] * len(f)
    nb = (-W2, W2, -1, 1) + ((-W2 - 1, -W2 + 1, W2 - 1, W2 + 1) if conn8 else ())
    n = 0
    for s in np.flatnonzero(p).tolist():
        if lab[s]:
            continue
        n += 1
        lab[s] = n
        stack = [s]
        while stack:
            k = stack.pop()
            for d in nb:
                q = k + d
                if f[q] and not lab[q]:
                    lab[q] = n
                    stack.append(q)
    return np.array(lab, np.int32).reshape(H + 2, W2)[1:-1, 1:-1], n


def dist_from(src):
    """src のマスからの距離（マス数。上下左右 1、斜め √2）"""
    d = np.where(src, 0.0, 1e6)
    idx = np.arange(nx, dtype=float)
    D2 = math.sqrt(2)

    def along(r):
        r = np.minimum.accumulate(r - idx) + idx
        return np.minimum.accumulate((r + idx)[::-1])[::-1] - idx

    for rows in (range(ny), range(ny - 1, -1, -1)):
        prev = None
        for j in rows:
            c = d[j]
            if prev is not None:
                o = d[prev]
                c = np.minimum(c, o + 1)
                c[1:] = np.minimum(c[1:], o[:-1] + D2)
                c[:-1] = np.minimum(c[:-1], o[1:] + D2)
            d[j] = along(c)
            prev = j
    return d


def dilate(m, r=1):
    out = m.copy()
    for _ in range(r):
        o = out.copy()
        o[1:] |= out[:-1]; o[:-1] |= out[1:]; o[:, 1:] |= out[:, :-1]; o[:, :-1] |= out[:, 1:]
        out = o
    return out


def erode(m, r):
    return ~dilate(~m, r)


def component_at(m, lon, lat):
    lab, _ = label(m)
    j, i = cell(lon, lat)
    return (lab == lab[j, i]) & (lab > 0)


def shifted(a, dj, di, fill):
    """a を (dj, di) だけずらした配列（はみ出した所は fill）。out[j, i] = a[j + dj, i + di]"""
    p = np.pad(a, 1, constant_values=fill)
    return p[1 + dj:1 + dj + ny, 1 + di:1 + di + nx]


def photo_spans(obs, area, k0, prior):
    """埋立地のマスごとに「何枚目の写真まで海だったか」（0〜2）を決める。

    obs：3 枚の読み取り（0＝陸・255＝海・128＝わからない）と、いまの写真（4 枚目）
    area：決めるマス。k0：下書きの年が入る区間。prior：下書きとちがう区間にするときの重み（マスごと）
    """
    now_water = obs[3] == 255  # いまの写真でも水に見える所（池・太陽光パネル・ドック）は、昔の「水」をあてにしない
    cost = np.zeros((NS, ny, nx))
    for p in range(3):
        # 読めなかったマス（写真が無い・白くとんでいる）は、近く（BORROW マスまで）の読めた埋立地のマスに合わせる。重みは LEND 倍
        dw, dl = dist_from(area & (obs[p] == 255)), dist_from(area & (obs[p] == 0))
        lent = area & (obs[p] == 128) & (np.minimum(dw, dl) <= BORROW)
        is_w = (obs[p] == 255) | (lent & (dw < dl))
        is_l = (obs[p] == 0) | (lent & (dw >= dl))
        w = PHOTO_W[p] * np.where(lent, LEND, 1.0)
        for k in range(NS):
            if p < k:
                cost[k] += w * is_l  # まだ海のはずなのに、陸に見える
            else:
                cost[k] += np.where(now_water, 0.0, w) * is_w  # もう陸のはずなのに、水に見える
    data = cost.copy()
    for k in range(NS):
        cost[k] += prior * (k0 != k) + 0.01 * k  # 同じなら早く陸になったほうをとる
    span = cost.argmin(0)
    span[~area] = -1
    jj, ii = np.mgrid[0:ny, 0:nx]
    for _ in range(8):
        for parity in (0, 1):
            tot = cost.copy()
            for k in range(NS):
                for dj, di in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                    nb = shifted(span, dj, di, -1)
                    tot[k] += LAM * ((nb >= 0) & (nb != k))
            new = tot.argmin(0)
            upd = area & ((jj + ii) % 2 == parity)
            span[upd] = new[upd]
    # 決めた区間と食いちがう読み取りの数（写真ごと）
    miss = []
    for p in range(3):
        exp_w = p < span
        known = area & (obs[p] != 128)
        bad = known & np.where(exp_w, obs[p] == 0, (obs[p] == 255) & ~now_water)
        miss.append((int(bad.sum()), int(known.sum())))
    return span, miss, data


def main():
    fr = fractions()
    sea = ~land
    shore = land & dilate(sea)
    polder = fr["polder"] >= 0.5
    photo = np.asarray(Image.open(os.path.join(ROOT, "tools", "photo_water.png")).convert("L"))
    assert photo.shape == (ny, nx * 4), photo.shape
    obs = [photo[:, n * nx:(n + 1) * nx] for n in range(4)]

    # 1) 海を埋めた所の候補：低い埋立地・干拓地のうち、海につながっているかたまり
    PORT = box(130.9595, 130.9700, 33.9400, 33.9570) & ward
    cand = land & (h < HMAX) & ((fr["fill"] >= 0.5) | polder)
    cand |= land & PORT & (h < 4.5)  # 門司港の低い所は印がなくても埋立地（明治に海を埋めて港と駅を造った）
    lab, n = label(cand)
    keep = np.zeros(n + 1, bool)
    keep[np.unique(lab[cand & shore])] = True
    keep[0] = False
    recl = keep[lab]

    yr = np.full((ny, nx), SEA, np.int32)
    yr[land] = NAT
    why = np.full((ny, nx), -1, np.int16)  # reasons の番号（元からの陸と海は -1）
    reasons = []

    def rid(basis, note):
        if (basis, note) not in reasons:
            reasons.append((basis, note))
        return reasons.index((basis, note))

    def put(m, year, basis, note):
        yr[m] = year[m] if isinstance(year, np.ndarray) else year
        why[m] = rid(basis, note)

    def natural(m):
        yr[m] = NAT
        why[m] = -1

    # 2) 下書き：元からの陸に近い所ほど古い年にする
    #    区の外（下関・小倉の町）は大正〜1970年代、区の中の手がかりのない岸（漁港など）は戦後〜高度経済成長期
    d = dist_from(land & ~recl)
    gen = np.where(ward, np.where(d <= 3, 1945, 1955), np.select([d <= 2, d <= 5, d <= 10], [1912, 1926, 1955], 1971))
    put(recl & ward, gen, GUESS, "区の中の手がかりのない岸（元からの陸のすぐ外は戦後、その先は高度経済成長期とみなす）")
    put(recl & ~ward, gen, GUESS, "区の外（下関・小倉）の岸（元からの陸に近い所ほど古いとみなす）")

    # 3) 記録や手がかりのある場所（後に書いたものほど優先）
    west = ward & box(130.950, 130.9595, 33.937, 33.947)
    shinmoji = ward & box(130.975, 131.010, 33.840, 33.900)
    # 新門司は南と北で年がちがう。南の大きな区画は 1961〜69年の写真で更地、北（津村島のまわり）は 1974〜78年の写真でもまだ海
    shin_n = shinmoji & (LATG >= 33.8695)
    # 太刀浦は 2 つの区画。西（北西に突き出た区画）は 1974〜78年の写真で工事中、東は同じ写真でまだ海（2026-12-05 に写真で確かめた）
    tachi_e = ward & (box(131.0085, 131.025, 33.955, 33.975) | box(131.000, 131.0085, 33.955, 33.9655))
    tachi_w = ward & box(130.993, 131.0085, 33.955, 33.975) & ~tachi_e
    # 猿喰のあたりの干拓地は 2 つ（地形分類）。南が大字猿喰＝猿喰新田、北は大字伊川で、いつの干拓かは確かめていない
    saru = polder & near(130.981, 33.891, 1500)
    SARU_SPLIT = 33.897
    REGIONS = [
        (ward & box(130.915, 130.9595, 33.893, 33.947), 1912, GUESS, "小森江〜大里の工場地帯と西海岸（工場が並んだ明治の末〜大正とみなす。埋め立ての年は確かめていない）"),
        (west, 1931, REC, "西海岸の埠頭（1919〜1931年の門司港の修築）"),
        # 1961〜69年の写真はここで明るくとんでいて、海を陸と読んでいる。目で見ると 2 枚とも海なので、色のついた 1974〜78年の写真で分ける
        (west & (obs[1] == 255), 1989, REC, EXT_NOTE),
        (PORT, 1890, REC, "門司築港の埋め立て（1890年度に完了）"),
        (ward & box(130.972, 130.993, 33.950, 33.972), 1965, PHOTO, "田野浦の埠頭（1961〜69年の写真で、埋め立てたばかりの更地。開業は1971年6月）"),
        (tachi_w, 1980, REC, "太刀浦の西の区画（第1コンテナターミナル。1980年11月に全面供用開始。1974〜78年の写真では、岸壁で囲った中を埋めている途中）"),
        (tachi_e, 1987, PHOTO, "太刀浦の東の区画（1974〜78年の写真では海、2009年度の写真ではコンテナの岸壁。第2コンテナターミナルは1987年8月に供用開始）"),
        (shinmoji & ~shin_n, 1965, PHOTO, "新門司の南の大きな区画（1961〜69年の写真で、埋め立てたばかりの更地。Ⅰ期は1962年に着手、1975年に完了）"),
        (shin_n, 1989, PHOTO, "新門司の北の区画（1974〜78年の写真では海、2009年度の写真では陸。北地区の埋め立ては1980年から）"),
        (saru & (LATG < SARU_SPLIT), 1759, REC, "猿喰新田（1757年に着手、1759年に干拓）"),
        (saru & (LATG >= SARU_SPLIT), 1759, GUESS, "伊川の干拓地（年は確かめていない。となりの猿喰新田と同じころとみなした）"),
    ]
    print("干拓地のマス（南＝猿喰／北＝伊川）:", int((recl & saru & (LATG < SARU_SPLIT)).sum()), int((recl & saru & (LATG >= SARU_SPLIT)).sum()),
          " 緯度の幅:", [f"{LATG[m_].min():.4f}〜{LATG[m_].max():.4f}" for m_ in (recl & saru & (LATG < SARU_SPLIT), recl & saru & (LATG >= SARU_SPLIT))])
    for m, y, basis, note in REGIONS:
        put(recl & m, y, basis, note)
    # 太刀浦の東の区画の南は、海を埋めた所ではなく、山を削った採石場（1961〜69年の写真では森の山。地形分類では盛土地で、いまは低い）。元からの陸にする
    natural(recl & ward & box(131.0085, 131.025, 33.950, 33.9597))
    # 北九州空港の島（2006年開港）。古い写真が無いので、写真では決めない
    airport = component_at(land, 131.0349, 33.8459)
    put(airport, 1989, GUESS, "北九州空港の島（2006年に開港。島が陸になった年は確かめていない）")
    # 巌流島：決闘のころは今の数分の一の小島。ピンのまわりだけ元の島にして、残りは埋め立て。
    # 年は、観光案内にある「埋め立ての完成を記念する碑が1910年に建った」をとった（市や県の資料では確かめていない。docs/史実メモ.md §6-24）
    g = next(s for s in SITES if s["id"] == "ganryujima")
    ganryu = component_at(land, g["lon"], g["lat"])
    gj, gi = cell(g["lon"], g["lat"])
    core = np.zeros_like(land)
    core[gj - 1:gj + 2, gi - 1:gi + 2] = True
    put(ganryu, 1910, GUESS, "巌流島（決闘のころの小島のまわりを埋め立てた。観光案内に、埋め立ての完成を記念する碑が1910年に建ったとある。市や県の資料では確かめていない）")
    natural(ganryu & core)

    # 3.5) 地形分類で埋立地の印が抜けている所：埋立地にかこまれた低い「元からの陸」の切れはしは、となりと同じ年に埋めたとみなす
    #      （そのままだと、新門司の沖などに昔の時代だけ細い島が浮かぶ。本当の小島はまわりが海なので残る）
    pin_cells = np.zeros_like(land)
    for s in SITES:
        pin_cells[cell(s["lon"], s["lat"])] = True
    lab, n = label(land & (yr == NAT))
    size = np.bincount(lab.ravel(), minlength=n + 1)
    patched = []
    for k in [k for k in np.flatnonzero(size < 500).tolist() if k > 0]:
        comp = lab == k
        if (comp & (pin_cells | core)).any() or h[comp].max() >= 12:
            continue
        ring = dilate(comp) & ~comp
        rec = ring & land & (yr != NAT)
        if rec.sum() < 0.3 * ring.sum():
            continue
        ys, cnt = np.unique(yr[rec], return_counts=True)
        y = int(ys[cnt.argmax()])
        ws, cnt = np.unique(why[rec & (yr == y)], return_counts=True)
        yr[comp] = y
        why[comp] = ws[cnt.argmax()]
        recl |= comp
        j, i = np.argwhere(comp)[0]
        patched.append(f"{LATG[j, i]:.4f},{LONG[j, i]:.4f} {int(comp.sum())}マス→{y}")
    print("印の抜けを埋立地にした所:", patched)

    # 4) 明治の鉄道は、そのころの海岸に沿って敷いた。線路より陸側の低い所（大里の町など）は元からの陸、
    #    線路の幅（両側 1 マスほど）は開業の年から陸にする。門司港は港ごと明治に埋めたので除く
    rail_pts = []
    for (a, b), (c2, d2) in zip(RAIL, RAIL[1:]):
        for t in np.linspace(0, 1, 24, endpoint=False):
            rail_pts.append(cell(b + (d2 - b) * t, a + (c2 - a) * t))
    rail_pts.append(cell(RAIL[-1][1], RAIL[-1][0]))
    band = np.zeros_like(land)
    inner = np.zeros_like(land)
    for j, i in rail_pts:
        if not (0 < j < ny - 1 and 0 < i < nx - 1) or PORT[j, i]:
            continue
        band[max(0, j - 1):j + 2, max(0, i - 1):i + 2] = True
        r = int(math.ceil(d[j, i])) + 2
        j0, j1, i0, i1 = max(0, j - r), min(ny, j + r + 1), max(0, i - r), min(nx, i + r + 1)
        jj, ii = np.mgrid[j0:j1, i0:i1]
        near_ = np.hypot(jj - j, ii - i) <= r
        inner[j0:j1, i0:i1] |= near_ & (d[j0:j1, i0:i1] <= d[j, i] - 1)
    natural(recl & inner & ~band & ~PORT)
    put(recl & band & (yr > RAIL_YEAR), RAIL_YEAR, REC, "九州鉄道の線路（1891年に開業）")

    # 4.5) 写真：何枚目の写真まで海だったか。干拓地（田）・線路・空港の島は写真で動かさない
    area = recl & (yr != NAT) & ~band & ~polder & ~airport
    rec_fixed = np.isin(why, [n_ for n_, (basis, _) in enumerate(reasons) if basis == REC])  # 記録で年を決めたマス（写真で動かなかった分は、切れはしでも残す）
    base = yr.copy()
    k0 = (base > PHOTO_AT[0]).astype(int) + (base > PHOTO_AT[1])
    assert (why[area] >= 0).all()
    prior = np.zeros((ny, nx))
    for n_, (basis, _) in enumerate(reasons):
        prior[why == n_] = PRIOR[basis]
    # 1961〜69年の写真は白黒で、明るくとんだ海を陸と読むことがある。目で見て「まだ海」と確かめた所は、読み取りを海に直す。
    #   太刀浦：この写真には埠頭がまだ無く、自然の海岸と海だけ（2026-12-05 に写真で確かめた）
    seen = [o.copy() for o in obs]
    seen[0][recl & (tachi_w | tachi_e)] = 255
    # 逆の読みちがい（陸を水と読む）も、目で確かめた所は直す。
    #   大里の岸の 2 マス：1961〜69年の写真で水と読むが、目で見ると岸の線は 1974〜78年の写真と同じ。
    #   そのままだと、まわりの読めないマスがこの 2 マスに合わせて、9 マスが 1971 年になる（同じ日に確かめた）
    seen[0][recl & ward & box(130.9330, 130.9343, 33.9108, 33.9120)] = 0
    span, miss, _ = photo_spans(seen, area, k0, prior)
    low_nat = land & ~recl & (h < HMAX)
    print("元からの低い陸で水と読んだ割合（読みちがいの目安）:",
          [f"{PHOTO_NAMES[p] if p < 3 else 'いま'} {(obs[p][low_nat] == 255).mean():.3f}" for p in range(4)])
    print("写真で決めるマス:", int(area.sum()), " 区間ごと:", [int((span[area] == k).sum()) for k in range(NS)],
          " 下書きとちがう:", int((area & (span != k0)).sum()))
    print("決めた区間と食いちがう読み取り:", [f"{PHOTO_NAMES[p]} {b}/{n}" for p, (b, n) in enumerate(miss)])
    chg = area & (span != k0)
    put(chg & (span == 0), PHOTO_AT[0], PHOTO, "1961〜69年の写真ですでに陸（それより前のいつ陸になったかは分からない）")
    put(chg & (span == 1), PHOTO_YEAR[1], PHOTO, "1961〜69年の写真では海、1974〜78年の写真では陸")
    put(chg & (span == 2), PHOTO_YEAR[2], PHOTO, "1974〜78年の写真では海、2009年度の写真では陸")
    put(chg & (span == 2) & (PORT | west), PHOTO_YEAR[2], REC, EXT_NOTE)
    rec_fixed &= ~chg

    # 4.6) 昔の写真で、海の中の小さな陸だった所（新門司の北の小島など）は、埋め立てより前からある島とみなして元からの陸にする。
    #      1974〜78年の写真の時点で大きな陸とつながっていない小さなかたまり（6 マス以上）のうち、1961〜69年の写真ですでに陸のマスがあるもの。
    #      かたまりの中に元からの陸のマス（地形分類に残った岩）があってもよい。ただし、写真より前に年が決まっていたマス
    #      （巌流島のまわりの埋め立てなど）をふくむかたまりは動かさない
    isles = []
    lab, n = label(land & (yr <= PHOTO_YEAR[1]))
    size = np.bincount(lab.ravel(), minlength=n + 1)
    for k in np.flatnonzero((size >= FRAG) & (size < ISLE)).tolist():
        comp = lab == k
        edge = comp[0].any() or comp[-1].any() or comp[:, 0].any() or comp[:, -1].any()  # 格子のふちで切れているものは、島かどうか分からない
        if k == 0 or edge or (comp & (yr != NAT) & ~chg).any() or not (comp & area & (span == 0)).any():
            continue
        j, i = np.argwhere(comp)[0]
        isles.append(f"{LONG[j, i]:.4f},{LATG[j, i]:.4f} {int(comp.sum())}マス")
        natural(comp)
    print("昔の写真で海の中にあった小島（元からの陸にした）:", isles)

    # 4.7) 数マスだけ年のちがう切れはし（写真の読みちがいが多い）は、となりの埋立地でいちばん多い年に合わせる
    moved = 0
    for _ in range(3):
        again = False
        for y in sorted(set(yr[land & (yr != NAT)].tolist())):
            lab, n = label(land & (yr == y))
            size = np.bincount(lab.ravel(), minlength=n + 1)
            for k in np.flatnonzero(size < FRAG).tolist():
                comp = lab == k
                if k == 0 or (comp & (pin_cells | rec_fixed)).any():
                    continue
                ring = dilate(comp) & ~comp & land & (yr != NAT)
                if not ring.any():
                    continue
                ys_, cnt = np.unique(yr[ring], return_counts=True)
                y2 = int(ys_[cnt.argmax()])
                ws, cnt = np.unique(why[ring & (yr == y2)], return_counts=True)
                yr[comp] = y2
                why[comp] = ws[cnt.argmax()]
                moved += int(comp.sum())
                again = True
        if not again:
            break
    print("年のちがう小さな切れはしを、となりの年に合わせた:", moved, "マス")

    # 5) 史跡のピンのまわりは、その史跡の年までに陸にする。年は、その年より前のいちばん近い段（なければ元からの陸）。
    #    岸をなめらかに沖へふくらませる（点では「その年の陸からの距離 + 0.8 マス」まで、まわりへ行くほど 0 に近づける）。
    #    大きな陸にあるピンは、その年の大きな陸（1000 マス以上）とつなげる（近くの数マスの切れはしとつないでも、島になるだけなので）
    dem_lab, _ = label(land)
    dem_size = np.bincount(dem_lab.ravel())

    def main_land(y):
        L = land & (yr <= y)
        lab_, n_ = label(L)
        return L & (np.bincount(lab_.ravel(), minlength=n_ + 1)[lab_] >= 1000)

    years0 = sorted(set(yr[land & (yr != NAT)].tolist()))
    want = {}
    for s in SITES:
        j, i = cell(s["lon"], s["lat"])
        if land[j, i] and yr[j, i] > s["year"]:
            target = max([y for y in years0 if y <= s["year"]], default=NAT)
            want.setdefault(target, []).append((j, i, s["name"], s["year"], bool(dem_size[dem_lab[j, i]] >= 1000)))
    pin_note = rid(GUESS, "史跡のピンのまわり（その史跡の年までには陸だったとみなす）")
    for target in sorted(want):
        for big in (True, False):
            pts = [p for p in want[target] if p[4] == big and yr[p[0], p[1]] > target]
            if not pts:
                continue
            base_land = main_land(target) if big else land & (yr <= target)
            de = dist_from(base_land)
            thr = np.zeros((ny, nx))
            for j, i, name, year, _ in pts:
                v = de[j, i] + 0.8
                R = max(2.5, 1.6 * v)
                r = int(math.ceil(R))
                j0, j1, i0, i1 = max(0, j - r), min(ny, j + r + 1), max(0, i - r), min(nx, i + r + 1)
                jj, ii = np.mgrid[j0:j1, i0:i1]
                k = np.clip(1 - (np.hypot(jj - j, ii - i) / R) ** 2, 0, 1) ** 2
                thr[j0:j1, i0:i1] = np.maximum(thr[j0:j1, i0:i1], v * k)
            m = recl & (yr > target) & (thr > 0) & (de <= thr)
            print(f"ピンのまわりを {'元からの陸' if target == NAT else target} に:", [f"{name}（{year}年）" for _, _, name, year, _ in pts], int(m.sum()), "マス")
            if target == NAT:
                natural(m)
            else:
                yr[m] = target
                why[m] = pin_note

    # 6) 年ごとに形をととのえる：陸にはさまれた細い水路と小さな水たまりは陸にし、ほかとつながらない小さな陸（数マス）と、
    #    角だけで陸につながる 1 マスは次の年へ送る
    tidy = rid(GUESS, "形をととのえた所（陸にはさまれた細い水路、小さな水たまり、数マスの離れた陸、角だけで陸につながるマス）")

    def settle(m, y):
        if y == NAT:
            natural(m)
        else:
            yr[m] = y
            why[m] = tidy

    # 色のついた 1974〜78年の写真で水と読めて、年もそれより後に決めたマスは、水路うめで早めない
    # （新門司の北の小島と岸のあいだの海。うめると、小島が最初から岸とつながってしまう。門司港の岸壁のきわの 2 マスも同じ）。
    # 白黒の 1961〜69年の写真は、田を水と読むことが多いので、ここでは使わない（使うと区の外で 41 マスが 1912→1971 になる）
    seen_wet = (obs[1] == 255) & (obs[3] != 255) & (yr > PHOTO_AT[1])

    def beside(m):
        """上下左右のどこかが m のマス"""
        return shifted(m, 1, 0, False) | shifted(m, -1, 0, False) | shifted(m, 0, 1, False) | shifted(m, 0, -1, False)

    ys = [NAT] + sorted(set(yr[land & (yr != NAT)].tolist()))
    for n_, y in enumerate(ys):
        for _ in range(4):
            changed = False
            # 陸と陸にはさまれた幅 4 マスまでの水路・入り江（線路の盛土など、海を埋めたのではない所）は陸にする
            L = land & (yr <= y)
            gap = erode(dilate(L, 2), 2) & ~L & recl & (yr > y) & ~seen_wet
            if gap.any():
                settle(gap, y)
                changed = True
            wet = land & (yr > y)
            lab, n = label(wet, conn8=False)
            if n:
                open_ = np.zeros(n + 1, bool)
                open_[np.unique(lab[wet & dilate(sea)])] = True
                size = np.bincount(lab.ravel(), minlength=n + 1)
                lake = (lab > 0) & ~open_[lab] & (size[lab] < LAKE)
                if lake.any():
                    settle(lake, y)
                    changed = True
            L = land & (yr <= y)
            lab, n = label(L)
            size = np.bincount(lab.ravel(), minlength=n + 1)
            has_pin = np.zeros(n + 1, bool)
            has_pin[np.unique(lab[L & pin_cells])] = True
            # 島まるごと（元の地形でも離れ島）なら小さくても残す
            whole = np.zeros(n + 1, bool)
            for k in np.unique(lab[L]):
                cells = lab == k
                whole[k] = size[k] == dem_size[np.unique(dem_lab[cells])].sum()
            speck = (lab > 0) & (size[lab] < 6) & ~has_pin[lab] & ~whole[lab]
            if speck.any() and n_ + 1 < len(ys):
                settle(speck, ys[n_ + 1])
                changed = True
            # その年に陸になるマスで、上下左右がどれもまだ水のもの（角だけで陸につながる 1 マス）も、次の年へ送る。
            # 地図では、角だけでつながった陸はひし形の出っぱりに見える（太刀浦の 131.007, 33.9626 の 1 マス。2026-12-10 までの太刀浦コンテナターミナルのピンのすぐ北。
            # 1974〜78年の写真に写る堤防の一部で、1980〜1986 年の岸からひし形に飛び出していた）。ピンのマスと、島まるごとは動かさない。
            # いまの地形でも角だけでつながるマスは、送っても形が変わらないので、そのままにする
            if y != NAT and n_ + 1 < len(ys):
                L = land & (yr <= y)
                lone = L & (yr == y) & ~beside(L) & beside(land) & ~pin_cells & ~whole[lab]
                if lone.any():
                    settle(lone, ys[n_ + 1])
                    changed = True
            if not changed:
                break

    # 7) 確かめる：陸にあるピン・地名が、出てくる年に陸で、大きな陸（島のピンはその島）とつながっているか
    ok = True
    checks = [(s["id"], s["lon"], s["lat"], s["year"]) for s in SITES]
    checks += [(f"地名:{t}", lon, lat, NAT if fr_ is None else fr_) for t, lat, lon, cls, fr_ in LABELS if "sea" not in cls]
    for name, lon, lat, y in checks:
        j, i = cell(lon, lat)
        if not land[j, i]:
            print(f"  （海の上） {name}")
            continue
        L = land & (yr <= y)
        lab, _ = label(L)
        sz = int((lab == lab[j, i]).sum()) if L[j, i] else 0
        big = dem_size[dem_lab[j, i]] >= 1000
        good = bool(L[j, i]) and sz >= (1000 if big else 9)
        note = ""
        if not good and name.startswith("地名:") and not big:
            isle = (dem_lab == dem_lab[j, i]) & (yr <= y)
            if isle[max(0, j - 4):j + 5, max(0, i - 4):i + 5].any():
                good, note = True, "（島のすぐそば）"
        ok &= good
        if not good or yr[j, i] != NAT:
            print(f"  {'OK' if good else 'NG'} {name:24s} {'いつも' if y == NAT else y}  マスの年={'元から' if yr[j, i] == NAT else yr[j, i]} 陸のかたまり {sz}{note}")

    os.makedirs(PREVIEW, exist_ok=True)
    with open(os.path.join(OUT, "coast.bin"), "wb") as f:
        f.write(yr.astype("<i2").tobytes())
    years = sorted(set(yr[land & (yr != NAT)].tolist()))
    steps = []
    for y in years:
        m = land & (yr == y)
        ws, cnt = np.unique(why[m], return_counts=True)
        parts = sorted(({"basis": reasons[w][0], "note": reasons[w][1], "cells": int(c)} for w, c in zip(ws, cnt)), key=lambda p: -p["cells"])
        steps.append({"year": y, "cells": int(m.sum()), "parts": parts})
    info = {
        "source": "国土地理院 地形分類（人工地形）タイル（盛土地・埋立地、干拓地）と、地理院タイルの年代別の空中写真（1961〜69年・1974〜78年・2009年度・最新）の読み取り、門司の記録をもとに作成",
        "layout": "int16 little-endian year[nx*ny] row-major north→south: -32768=いつの時代も陸, 32767=海, ほかはその年から陸",
        "nx": nx, "ny": ny,
        "basis": {REC: "年の記録がある", PHOTO: "年代別の空中写真の読み取り（年は写真と写真のあいだの目安）", GUESS: "手がかりからの推測"},
        "steps": steps,
    }
    json.dump(info, open(os.path.join(OUT, "coast.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    np.save(os.path.join(PREVIEW, "why.npy"), why)  # 確認用（マスごとの、年を決めたよりどころの番号）
    json.dump(reasons, open(os.path.join(PREVIEW, "reasons.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print("書き出し先:", os.path.normpath(OUT), " 確認用の画像:", PREVIEW)
    print("段:", [(s["year"], s["cells"]) for s in steps])
    for s in steps:  # マスの少ない段は、場所を出して確かめる
        if s["cells"] < 40:
            print(f"  {s['year']}年の段のマス:", [f"{LONG[j, i]:.4f},{LATG[j, i]:.4f}" for j, i in np.argwhere(land & (yr == s["year"]))[:40]])
    by = {}
    for s in steps:
        for p in s["parts"]:
            by[p["basis"]] = by.get(p["basis"], 0) + p["cells"]
    print("よりどころごとのマス:", by, " 元からの陸:", int((land & (yr == NAT)).sum()), " 海:", int((~land).sum()))
    print("すべてのピンと地名が陸に乗る" if ok else "陸に乗らないピン・地名がある")
    preview(yr, years, obs, span, area)


PAL = [(214, 120, 70), (225, 180, 70), (150, 190, 90), (90, 170, 160), (110, 130, 210), (180, 110, 200), (220, 110, 150), (240, 230, 120),
       (120, 200, 230), (255, 150, 60), (160, 220, 140), (200, 160, 255), (255, 120, 120), (120, 160, 120), (230, 230, 230), (140, 100, 60)]


def preview(yr, years, obs, span, area):
    """確認用の画像：年ごとの陸の形（区のまわり）と、場所ごとの「写真の読み取り 3 枚 ＋ 決めた年」"""
    col = {y: PAL[n % len(PAL)] for n, y in enumerate(years)}
    g = np.clip(70 + h / 400 * 150, 0, 255).astype(np.uint8)
    grey = np.stack([g, g, g], -1)

    def year_map(until=None):
        a = np.zeros((ny, nx, 3), np.uint8)
        a[:] = (24, 38, 62)
        a[land] = (60, 95, 130)  # まだ海
        nat = land & (yr == NAT)
        a[nat] = grey[nat]
        for y in years:
            if until is None or y <= until:
                a[land & (yr == y)] = col[y]
        return a

    def legend(dr, x, y0):
        for n, y in enumerate(years):
            dr.rectangle([x, y0 + n * 13, x + 10, y0 + n * 13 + 10], fill=col[y])
            dr.text((x + 14, y0 + n * 13), str(y), fill=(255, 255, 255))

    def pins(dr, j0, i0, K, until=None):
        for s in SITES:
            j, i = cell(s["lon"], s["lat"])
            if until is None or s["year"] <= until:
                x, y = (i - i0) * K + K / 2, (j - j0) * K + K / 2
                r = max(2, K // 2)
                dr.ellipse([x - r, y - r, x + r, y + r], outline=(255, 40, 40))

    # 年ごとの形（区のまわり）
    j0, i0 = cell(130.905, 33.975)
    j1, i1 = cell(131.045, 33.830)
    K = 3
    for y in years:
        a = year_map(y)
        im = Image.fromarray(a[j0:j1 + 1, i0:i1 + 1]).resize(((i1 - i0 + 1) * K, (j1 - j0 + 1) * K), Image.NEAREST)
        dr = ImageDraw.Draw(im)
        pins(dr, j0, i0, K, y)
        dr.rectangle([0, 0, 60, 18], fill=(0, 0, 0))
        dr.text((4, 3), str(y), fill=(255, 255, 255))
        im.save(f"{PREVIEW}/step_{y}.png")
    im = Image.fromarray(year_map()[j0:j1 + 1, i0:i1 + 1]).resize(((i1 - i0 + 1) * K, (j1 - j0 + 1) * K), Image.NEAREST)
    dr = ImageDraw.Draw(im)
    dr.rectangle([0, 0, 62, 6 + 13 * len(years)], fill=(0, 0, 0))
    legend(dr, 4, 4)
    im.save(f"{PREVIEW}/years_all.png")

    # 場所ごと：左から 1961〜69年・1974〜78年・2009年度の読み取り（青＝海、灰＝陸、黒＝わからない。白い点＝写真で決めたマス）、右が決めた年
    full = year_map()
    for name, lon, lat, R, K in VIEWS:
        cj, ci = cell(lon, lat)
        j0, j1, i0, i1 = max(0, cj - R), min(ny, cj + R + 1), max(0, ci - R), min(nx, ci + R + 1)
        w, hh = (i1 - i0) * K, (j1 - j0) * K
        sheet = Image.new("RGB", (w * 4 + 9, hh), (0, 0, 0))
        for p in range(4):
            if p < 3:
                a = np.zeros((ny, nx, 3), np.uint8)
                a[obs[p] == 255] = (70, 120, 200)
                a[obs[p] == 0] = (150, 150, 150)
                a[~land] = (24, 38, 62)
                a[(obs[p] == 255) & ~land] = (40, 70, 120)
            else:
                a = full
            im = Image.fromarray(a[j0:j1, i0:i1]).resize((w, hh), Image.NEAREST)
            dr = ImageDraw.Draw(im)
            if p < 3 and K >= 4:
                for j, i in np.argwhere(area[j0:j1, i0:i1]):
                    dr.point((i * K + K // 2, j * K + K // 2), fill=(255, 255, 255))
            if p == 3:
                pins(dr, j0, i0, K)
                dr.rectangle([0, 0, 62, 6 + 13 * len(years)], fill=(0, 0, 0))
                legend(dr, 4, 4)
            else:
                dr.rectangle([0, 0, 70, 14], fill=(0, 0, 0))
                dr.text((3, 2), ("1961-69", "1974-78", "2009")[p], fill=(255, 255, 255))
            sheet.paste(im, (p * (w + 3), 0))
        sheet.save(f"{PREVIEW}/view_{name}.png")


if __name__ == "__main__":
    main()
