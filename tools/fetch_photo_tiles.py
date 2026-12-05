# 開発時に動かす：地理院タイルの年代別の空中写真を、手元のフォルダに保存する（海岸線がいつ陸になったかを読み取る材料）
#   python3 -I tools/fetch_photo_tiles.py <保存フォルダ> [レイヤー名をコンマで区切って（書かなければ 4 つ全部）]
# - タイルはリポジトリに入れない。保存フォルダはリポジトリの外にする（例：/var/tmp/kitakyushu/phototiles）
# - 範囲はズーム 15 の x 28296〜28314・y 13089〜13108（地図の全域。1 レイヤー 380 枚）。1 枚ごとに 0.2 秒あける
# - 保存済みの分は取らないので、止まってもやり直せば続きから。タイルが無い所（404）は <x>_<y>.none を置いて覚えておく
# 読み取りは tools/photo_coast.py
import os
import sys
import time
import urllib.error
import urllib.request

UA = {"User-Agent": "tile-coverage-check/0.1"}
BASE = "https://cyberjapandata.gsi.go.jp/xyz/{layer}/{z}/{x}/{y}.{ext}"
LAYERS = {"ort_old10": "png", "gazo1": "jpg", "nendophoto2009": "png", "seamlessphoto": "jpg"}
Z, X0, X1, Y0, Y1 = 15, 28296, 28314, 13089, 13108


def fetch(url):
    """中身を返す。タイルが無ければ None。ほかのエラーは 3 回までやり直してから例外"""
    for n in range(3):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=30) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            err = e
        except Exception as e:  # noqa: BLE001
            err = e
        time.sleep(2)
    raise err


def main():
    if len(sys.argv) < 2:
        sys.exit("使い方: python3 -I tools/fetch_photo_tiles.py <保存フォルダ> [レイヤー名,…]")
    out = sys.argv[1]
    names = sys.argv[2].split(",") if len(sys.argv) > 2 else list(LAYERS)
    for layer in names:
        ext = LAYERS[layer]
        d = os.path.join(out, layer)
        os.makedirs(d, exist_ok=True)
        got = none = had = bad = 0
        for y in range(Y0, Y1 + 1):
            for x in range(X0, X1 + 1):
                p = os.path.join(d, f"{x}_{y}.{ext}")
                if os.path.exists(p) or os.path.exists(os.path.join(d, f"{x}_{y}.none")):
                    had += 1
                    continue
                try:
                    data = fetch(BASE.format(layer=layer, z=Z, x=x, y=y, ext=ext))
                except Exception as e:  # noqa: BLE001
                    bad += 1
                    print(f"  失敗 {layer} {x}_{y}: {type(e).__name__}", flush=True)
                    continue
                if data is None:
                    open(os.path.join(d, f"{x}_{y}.none"), "wb").close()
                    none += 1
                else:
                    with open(p + ".part", "wb") as f:
                        f.write(data)
                    os.replace(p + ".part", p)
                    got += 1
                time.sleep(0.2)
        print(f"{layer} 取得 {got} 枚・無し {none} 枚・保存済み {had} 枚・失敗 {bad} 枚", flush=True)
    print("DONE")


main()
