"""RENDER sinyal pilotu (sürüm 2): günlük mum, 5 yıllık veri, iki dönemli sınama, TL hesabı, kâğıt portföy.

Yöntem
- Veri: Binance günlük mumları. RENDER'ın Temmuz 2024 öncesi geçmişi eski RNDR paritesinden gelir.
- Kurallar baştan, aynı şartlarla oynatılır: karar günlük mum kapanınca verilir, işlem ertesi günün açılışından yapılır,
  her alım ve satımda COST kadar maliyet düşülür.
- İki dönem: ayarlar ilk dönemde seçilmiş sayılır, ikinci dönem (SPLIT sonrası) hiç dokunulmadan sınamadır.
- Sağlamlık: her kuralın komşu ayarları da ikinci dönemde denenir; sonuç tek bir ayara bağlıysa kural "kırılgan"dır.
- Pilot kural PILOT_RULE sabittir (seçim ölçütü aşağıda, 28.11.2026'da bu ölçütle seçildi); sonradan değiştirilmez.
- Kâğıt portföy: PILOT_START'ta 10.000 TL ile başlar; içerideyken RENDER, dışarıdayken TL vadeli mevduat tutar.
  Her sinyal ilk görüldüğü an "seen" olarak kaydedilir ve önceki yayından taşınır.

Kağıt üstünde denemedir; emir vermez, tavsiye değildir.
Kullanım: python scripts/signals.py [çıktı_yolu]
"""
import calendar
import json
import os
import sys
import time
import urllib.request

API = "https://data-api.binance.vision/api/v3/klines?symbol=%s&interval=1d&limit=1000&startTime=%d"
COST = 0.0025                     # işlem başına %0,25 (BtcTurk komisyonu + alış-satış farkı için kaba pay)
WARM = 210                        # en uzun gösterge (SMA 200) otursun diye atlanan ilk günler
SPLIT = calendar.timegm((2024, 6, 1, 0, 0, 0))   # ikinci (sınama) döneminin başı
PILOT_START = calendar.timegm((2026, 11, 28, 0, 0, 0))
PILOT_CAPITAL = 10000.0           # TL
PILOT_RULE = "sma20"             # 28.11.2026 itibarıyla seçim ölçütünün seçtiği kural (bkz. build)
OK_KEEP = 0.5                     # seçim ölçütü: sınama döneminde paranın en az yarısı korunmuş olmalı
RISK = 0.02                       # pozisyon önerisi: zarar-durdurda sermayenin en fazla %2'si kaybedilsin

# 1 aya kadar vadeli TL mevduat, ağırlıklı ortalama yıllık brüt % (TCMB EVDS TP.TRY.MT01).
# 2024 ve sonrası EVDS'den; 2021-2023 yaklaşık değerlerdir. Son ay yayımlanmadıysa son bilinen oran kullanılır.
RATES = {
    "2021-11": 17.5, "2021-12": 18.5, "2022-01": 17.5, "2022-02": 16.5, "2022-03": 16.5, "2022-04": 17.5,
    "2022-05": 18.5, "2022-06": 20.5, "2022-07": 21.0, "2022-08": 19.5, "2022-09": 17.0, "2022-10": 15.5,
    "2022-11": 13.5, "2022-12": 12.0, "2023-01": 11.0, "2023-02": 10.0, "2023-03": 9.5, "2023-04": 9.0,
    "2023-05": 9.0, "2023-06": 14.0, "2023-07": 22.0, "2023-08": 27.0, "2023-09": 32.0, "2023-10": 36.0,
    "2023-11": 39.0, "2023-12": 42.0,
    "2024-01": 44.22, "2024-02": 44.01, "2024-03": 47.48, "2024-04": 55.40, "2024-05": 56.18,
    "2024-06": 55.33, "2024-07": 54.61, "2024-08": 54.00, "2024-09": 54.42, "2024-10": 54.62,
    "2024-11": 54.72, "2024-12": 54.71, "2025-01": 52.51, "2025-02": 50.05, "2025-03": 48.90,
    "2025-04": 52.13, "2025-05": 56.20, "2025-06": 56.02, "2025-07": 53.79, "2025-08": 50.62,
    "2025-09": 48.80, "2025-10": 47.46, "2025-11": 46.50, "2025-12": 45.67, "2026-01": 44.32,
    "2026-02": 43.36, "2026-03": 44.60, "2026-04": 46.26, "2026-05": 46.50, "2026-06": 46.55,
    "2026-07": 46.37, "2026-08": 45.80, "2026-09": 43.75, "2026-10": 42.75,
}


def day_rate(ts):
    key = time.strftime("%Y-%m", time.gmtime(ts))
    return RATES.get(key, RATES[max(RATES)] if key > max(RATES) else RATES[min(RATES)]) / 100 / 365


def fetch(symbol, start):
    rows = []
    while True:
        req = urllib.request.Request(API % (symbol, start), headers={"User-Agent": "finans-paneli"})
        with urllib.request.urlopen(req, timeout=30) as resp:
            part = json.loads(resp.read(5 * 1024 * 1024).decode("utf-8"))
        if not part:
            break
        rows += part
        if len(part) < 1000:
            break
        start = part[-1][0] + 1
    now_ms = time.time() * 1000
    return [r for r in rows if r[6] < now_ms]  # yalnızca kapanmış günler


def load_data():
    old = fetch("RNDRUSDT", 0)
    new = fetch("RENDERUSDT", 0)
    by = {r[0]: r for r in old}
    by.update({r[0]: r for r in new})
    rows = [by[k] for k in sorted(by)]
    start = rows[0][0]
    btc = {r[0]: float(r[4]) for r in fetch("BTCUSDT", start)}
    usd = {r[0]: (float(r[1]), float(r[4])) for r in fetch("USDTTRY", start)}
    rows = [r for r in rows if r[0] in btc and r[0] in usd]
    return {
        "t": [int(r[0] / 1000) for r in rows], "o": [float(r[1]) for r in rows], "h": [float(r[2]) for r in rows],
        "l": [float(r[3]) for r in rows], "c": [float(r[4]) for r in rows], "n": len(rows),
        "btc": [btc[r[0]] for r in rows], "try_o": [usd[r[0]][0] for r in rows], "try_c": [usd[r[0]][1] for r in rows],
    }


def sma(a, k):
    out, s = [None] * len(a), 0.0
    for i, v in enumerate(a):
        s += v
        if i >= k:
            s -= a[i - k]
        if i >= k - 1:
            out[i] = s / k
    return out


def ema(a, k):
    out, e, m = [None] * len(a), None, 2.0 / (k + 1)
    for i, v in enumerate(a):
        e = v if e is None else v * m + e * (1 - m)
        if i >= k - 1:
            out[i] = e
    return out


# Kural fabrikaları: step(d, i, içeride_mi) -> içeride olmalı mı; stop(d, i) -> kuralın çıkış seviyesi (varsa)
def r_sma(k):
    def make(d):
        m = d.setdefault("sma%d" % k, sma(d["c"], k))
        return (lambda d, i, p: d["c"][i] > m[i]), (lambda d, i: m[i])
    return make


def r_brk(up, down):
    def make(d):
        return ((lambda d, i, p: d["c"][i] >= min(d["l"][i - down:i]) if p else d["c"][i] > max(d["h"][i - up:i])),
                (lambda d, i: min(d["l"][i - down + 1:i + 1])))
    return make


def r_ema(a, b):
    def make(d):
        ea, eb = ema(d["c"], a), ema(d["c"], b)
        return (lambda d, i, p: ea[i] > eb[i]), (lambda d, i: None)
    return make


def r_mom(k):
    def make(d):
        return (lambda d, i, p: d["c"][i] > d["c"][i - k]), (lambda d, i: d["c"][i - k + 1])
    return make


def r_sma_btc(k, kb):
    def make(d):
        m = d.setdefault("sma%d" % k, sma(d["c"], k))
        mb = sma(d["btc"], kb)
        return (lambda d, i, p: d["c"][i] > m[i] and d["btc"][i] > mb[i]), (lambda d, i: m[i])
    return make


def r_btc(kb):
    def make(d):
        mb = sma(d["btc"], kb)
        return (lambda d, i, p: d["btc"][i] > mb[i]), (lambda d, i: None)
    return make


# (kimlik, ad, açıklama, ana kural, komşu ayarlar)
RULES = [
    ("brk20", "20 gün zirve kırılımı", "Son 20 günün zirvesi aşılınca al, son 10 günün dibi kırılınca sat.",
     r_brk(20, 10), [r_brk(15, 8), r_brk(25, 12), r_brk(20, 7), r_brk(20, 15)]),
    ("brk50", "50 gün zirve kırılımı", "Son 50 günün zirvesi aşılınca al, son 20 günün dibi kırılınca sat.",
     r_brk(50, 20), [r_brk(40, 15), r_brk(60, 25)]),
    ("sma20", "SMA 20 trendi", "Kapanış 20 günlük ortalamanın üstündeyse içeride, altına inince sat.",
     r_sma(20), [r_sma(15), r_sma(25)]),
    ("sma50", "SMA 50 trendi", "Kapanış 50 günlük ortalamanın üstündeyse içeride, altına inince sat.",
     r_sma(50), [r_sma(40), r_sma(60)]),
    ("sma50btc", "SMA 50 + BTC filtresi", "RENDER 50 günlük, BTC 100 günlük ortalamasının üstündeyse içeride.",
     r_sma_btc(50, 100), [r_sma_btc(40, 100), r_sma_btc(60, 100), r_sma_btc(50, 80), r_sma_btc(50, 120)]),
    ("sma200", "SMA 200 trendi", "Kapanış 200 günlük ortalamanın üstündeyse içeride.",
     r_sma(200), [r_sma(150), r_sma(250)]),
    ("ema", "EMA 20 / 50 kesişimi", "Kısa ortalama uzunun üstündeyse içeride.",
     r_ema(20, 50), [r_ema(15, 40), r_ema(25, 60)]),
    ("mom30", "30 gün momentum", "Fiyat 30 gün öncesinden yüksekse içeride.",
     r_mom(30), [r_mom(20), r_mom(40)]),
    ("mom90", "90 gün momentum", "Fiyat 90 gün öncesinden yüksekse içeride.",
     r_mom(90), [r_mom(70), r_mom(110)]),
    ("btc100", "Yalnız BTC filtresi", "BTC 100 günlük ortalamasının üstündeyse RENDER'da içeride.",
     r_btc(100), [r_btc(80), r_btc(120)]),
]


def simulate(d, step, a, z):
    """[a, z) günlerinde kuralı oynatır (USDT bazında, dışarıda nakit faizsiz)."""
    cash, units, pos, entry, entry_t = 1.0, 0.0, False, 0.0, 0
    trades, peak, dd, inside = [], 1.0, 0.0, 0
    for i in range(a, z):
        want = step(d, i - 1, pos)
        if want and not pos:
            entry, entry_t, pos = d["o"][i] * (1 + COST), d["t"][i], True
            units = cash / entry
        elif not want and pos:
            out = d["o"][i] * (1 - COST)
            cash, pos = units * out, False
            trades.append({"in_t": entry_t, "in_p": round(entry / (1 + COST), 6), "out_t": d["t"][i],
                           "out_p": round(d["o"][i], 6), "ret": round((out / entry - 1) * 100, 2)})
        v = units * d["c"][i] if pos else cash
        inside += pos
        peak = max(peak, v)
        dd = min(dd, v / peak - 1)
    v = units * d["c"][z - 1] * (1 - COST) if pos else cash
    return {"x": v, "dd": dd * 100, "trades": trades, "pos": pos, "entry": entry, "entry_t": entry_t,
            "exposure": inside / max(1, z - a)}


def hold(d, a, z):
    peak, dd = 0.0, 0.0
    for i in range(a, z):
        peak = max(peak, d["c"][i])
        dd = min(dd, d["c"][i] / peak - 1)
    return {"x": d["c"][z - 1] / (d["o"][a] * (1 + COST)) * (1 - COST), "dd": dd * 100}


def tl_run(d, step, a, z, deposit):
    """TL bazında: içerideyken RENDER (USDT x USDTTRY), dışarıdayken TL vadeli (deposit) ya da USDT tutulur."""
    cash_tl, usdt, units, pos = 1.0, 0.0, 0.0, False
    if not deposit:
        usdt, cash_tl = 1.0 / d["try_o"][a], 0.0
    for i in range(a, z):
        want = step(d, i - 1, pos)
        if want and not pos:
            budget = cash_tl / d["try_o"][i] if deposit else usdt
            units, cash_tl, usdt, pos = budget / (d["o"][i] * (1 + COST)), 0.0, 0.0, True
        elif not want and pos:
            got = units * d["o"][i] * (1 - COST)
            if deposit:
                cash_tl = got * d["try_o"][i]
            else:
                usdt = got
            units, pos = 0.0, False
        if not pos and deposit:
            cash_tl *= 1 + day_rate(d["t"][i])
    last = z - 1
    if pos:
        return units * d["c"][last] * (1 - COST) * d["try_c"][last]
    return cash_tl if deposit else usdt * d["try_c"][last]


def rule_block(d, rid, name, desc, make, neighbors, split_i):
    step, stop = make(d)
    n = d["n"]
    full = simulate(d, step, WARM, n)
    p1 = simulate(d, step, WARM, split_i)
    p2 = simulate(d, step, split_i, n)
    near = [simulate(d, mk(d)[0], split_i, n)["x"] for mk in neighbors]
    last = n - 1
    want = step(d, last, full["pos"])
    signal = None
    if want != full["pos"]:
        signal = {"side": "AL" if want else "SAT", "t": d["t"][last] + 86400, "price": round(d["c"][last], 6)}
    open_pos = None
    if full["pos"]:
        open_pos = {"in_t": full["entry_t"], "in_p": round(full["entry"] / (1 + COST), 6),
                    "ret": round((d["c"][last] * (1 - COST) / full["entry"] - 1) * 100, 2)}
    lvl = stop(d, last)
    return {
        "id": rid, "name": name, "desc": desc, "in": full["pos"], "signal": signal, "open": open_pos,
        "stop": round(lvl, 6) if lvl else None,
        "p1": round(p1["x"], 3), "p2": round(p2["x"], 3), "all": round(full["x"], 3),
        "dd": round(full["dd"], 1), "dd_p2": round(p2["dd"], 1),
        "trades": len(full["trades"]), "wins": sum(1 for t in full["trades"] if t["ret"] > 0),
        "exposure": round(full["exposure"] * 100), "p2_trades": len(p2["trades"]),
        "near": [round(min(near), 3), round(max(near), 3)] if near else None,
        "tl_dep": round(tl_run(d, step, WARM, n, True), 3), "tl_usdt": round(tl_run(d, step, WARM, n, False), 3),
        "recent": full["trades"][-6:],
    }


def previous():
    site = os.environ.get("SITE", "")
    if not site.startswith("https://"):
        return {}
    try:
        req = urllib.request.Request("%s/signals.json?t=%d" % (site, time.time()), headers={"User-Agent": "finans-paneli"})
        with urllib.request.urlopen(req, timeout=15) as resp:
            return json.loads(resp.read(5 * 1024 * 1024).decode("utf-8"))
    except Exception:
        return {}


def risk_info(d, stop):
    """Zarar-durdur ve pozisyon önerisi: zarar-durdurda sermayenin en fazla RISK kadarı kaybedilsin.
    Çıkış seviyesi fiyata çok yakınsa tek günlük sert hareket (1,5 x ATR 14) esas alınır."""
    last = d["n"] - 1
    price = d["c"][last]
    lvl = stop(d, last)
    tr = [max(d["h"][i] - d["l"][i], abs(d["h"][i] - d["c"][i - 1]), abs(d["l"][i] - d["c"][i - 1])) for i in range(last - 13, last + 1)]
    atr = sum(tr) / len(tr) / price
    rule_dist = (price - lvl) / price if lvl and lvl < price else 0.0
    dist = max(rule_dist, 1.5 * atr) + 2 * COST
    return {"atr": round(atr * 100, 1), "stop": round(price * (1 - dist + 2 * COST), 6),
            "stop_dist": round(dist * 100, 1), "size": round(min(1.0, RISK / dist) * 100)}


def paper(d, make, prev):
    """Kâğıt portföy: PILOT_START gününden itibaren TL ile oynatılır; dışarıdayken TL vadeli faiz işler."""
    step, stop = make(d)
    n = d["n"]
    s = next((i for i in range(n) if d["t"][i] >= PILOT_START), None)
    out = {"rule": PILOT_RULE, "start": PILOT_START, "capital": PILOT_CAPITAL, "trades": [], "curve": []}
    seen = {t["in_t"]: t.get("seen") for t in (prev.get("pilot") or {}).get("trades", [])}
    seen_sig = {}
    for t in (prev.get("pilot") or {}).get("trades", []):
        if t.get("out_seen"):
            seen_sig[t["in_t"]] = t["out_seen"]
    now = int(time.time())
    if s is None or s < 1:
        out.update({"value": PILOT_CAPITAL, "hold": PILOT_CAPITAL, "in": False, "signal": None})
        out.update(risk_info(d, stop))
        return out
    # Pilot nakitle başlar; kural başlangıç gününden itibaren geçmiş sınamadaki gibi işler
    cash, units, pos, entry_tl, entry_t = PILOT_CAPITAL, 0.0, False, 0.0, 0
    hold_units = PILOT_CAPITAL / (d["o"][s] * (1 + COST) * d["try_o"][s])
    for i in range(s, n):
        want = step(d, i - 1, pos)
        if want and not pos:
            px = d["o"][i] * (1 + COST) * d["try_o"][i]
            units, entry_tl, entry_t, cash, pos = cash / px, px, d["t"][i], 0.0, True
            out["trades"].append({"in_t": entry_t, "in_p": round(d["o"][i], 6), "in_tl": round(d["o"][i] * d["try_o"][i], 4),
                                  "seen": seen.get(entry_t) or now})
        elif not want and pos:
            px = d["o"][i] * (1 - COST) * d["try_o"][i]
            cash, pos = units * px, False
            t = out["trades"][-1]
            t.update({"out_t": d["t"][i], "out_p": round(d["o"][i], 6), "out_tl": round(d["o"][i] * d["try_o"][i], 4),
                      "ret": round((px / entry_tl - 1) * 100, 2), "out_seen": seen_sig.get(entry_t) or now})
            units = 0.0
        if not pos:
            cash *= 1 + day_rate(d["t"][i])
        value = units * d["c"][i] * d["try_c"][i] if pos else cash
        out["curve"].append([d["t"][i], round(value, 2), round(hold_units * d["c"][i] * d["try_c"][i], 2)])
    last = n - 1
    want = step(d, last, pos)
    out["signal"] = None
    if want != pos:
        out["signal"] = {"side": "AL" if want else "SAT", "t": d["t"][last] + 86400, "price": round(d["c"][last], 6),
                         "price_tl": round(d["c"][last] * d["try_c"][last], 4)}
    out["in"] = pos
    out["value"] = out["curve"][-1][1]
    out["hold"] = out["curve"][-1][2]
    # Risk bilgisi: kuralın çıkış seviyesine göre zarar-durdur ve sermayenin en fazla %RISK'i riske girecek pozisyon
    out.update(risk_info(d, stop))
    return out


def build(out_path=None):
    d = load_data()
    n = d["n"]
    if n < WARM + 400:
        raise ValueError("yeterli gün yok")
    split_i = next(i for i in range(n) if d["t"][i] >= SPLIT)
    rules = [rule_block(d, *r, split_i) for r in RULES]
    h_all, h1, h2 = hold(d, WARM, n), hold(d, WARM, split_i), hold(d, split_i, n)
    # Seçim ölçütü ("ayakta kalan"): tüm dönemde al-tutu geçmiş; sınama döneminde parasının en az yarısını korumuş
    # ve komşu ayarları da en az yarısını korumuş (tek bir ayara bağlı değil). Bunlardan tüm dönemdeki en büyük düşüşü
    # en küçük olan; eşitlikte komşu ayarları daha iyi olan
    for r in rules:
        r["ok"] = bool(r["all"] > h_all["x"] and r["p2"] >= OK_KEEP and r["near"] and r["near"][0] >= OK_KEEP)
    ok = [r for r in rules if r["ok"]]
    best = max(ok, key=lambda r: (round(r["dd"]), r["near"][0]))["id"] if ok else None
    tl_hold = d["c"][n - 1] * d["try_c"][n - 1] / (d["o"][WARM] * (1 + COST) * d["try_o"][WARM]) * (1 - COST)
    make = next(r[3] for r in RULES if r[0] == PILOT_RULE)
    out = {
        "v": 2, "updated": int(time.time()), "pair": "RENDER/USDT", "interval": "1d", "cost": COST,
        "from": d["t"][WARM], "split": d["t"][split_i], "to": d["t"][n - 1], "candle": d["t"][n - 1] + 86400,
        "price": d["c"][n - 1], "usdtry": d["try_c"][n - 1], "pilot_rule": PILOT_RULE, "best": best,
        "hold": {"all": round(h_all["x"], 3), "p1": round(h1["x"], 3), "p2": round(h2["x"], 3),
                 "dd": round(h_all["dd"], 1), "dd_p2": round(h2["dd"], 1), "tl": round(tl_hold, 3)},
        "rules": rules, "pilot": paper(d, make, previous()), "risk": RISK,
    }
    if out_path:
        os.makedirs(os.path.dirname(out_path) or ".", exist_ok=True)
        with open(out_path, "w", encoding="utf-8") as fh:
            json.dump(out, fh, ensure_ascii=False, separators=(",", ":"))
    return out


if __name__ == "__main__":
    res = build(sys.argv[1] if len(sys.argv) > 1 else os.path.join("data", "signals.json"))
    h = res["hold"]
    print("al-tut: tüm x%.2f  1.dönem x%.2f  2.dönem x%.2f  düşüş %.0f%%  TL x%.2f" % (h["all"], h["p1"], h["p2"], h["dd"], h["tl"]))
    for r in res["rules"]:
        print("%-24s tüm x%-6.2f 1. x%-6.2f 2. x%-6.2f düşüş %4.0f%% işlem %3d komşu %s TL(vadeli) x%-6.2f TL(usdt) x%-6.2f %s %s" % (
            r["name"], r["all"], r["p1"], r["p2"], r["dd"], r["trades"], r["near"], r["tl_dep"], r["tl_usdt"],
            "UYGUN" if r["ok"] else "", "içeride" if r["in"] else "dışarıda"))
    print("ölçüte göre en iyi:", res["best"], "| pilot:", res["pilot_rule"])
    p = res["pilot"]
    print("pilot:", {k: p.get(k) for k in ("in", "value", "hold", "signal", "stop", "stop_dist", "size")})
