"""Artificial Analysis sıralamaları (ücretsiz API): dil modelleri, video ve görsel üretim arenaları.

Anahtar AA_API_KEY ortam değişkeninden okunur (GitHub gizli değişkeni) ve hiçbir yere yazılmaz.
Ücretsiz katman günde 100 istekle sınırlı; veri REFRESH saniyede bir yenilenir, arada önceki yayın taşınır.
Ücretsiz katmanın şartı gereği panelde Artificial Analysis kaynak olarak gösterilir.

Kullanım: python scripts/fetch_aa.py [çıktı_yolu]
"""
import json
import os
import sys
import time
import urllib.request

OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join("data", "aa.json")
KEY = os.environ.get("AA_API_KEY", "").strip()
PREV_URL = os.environ.get("PREV_AA_URL", "")
BASE = "https://artificialanalysis.ai/api/v2"
REFRESH = 12 * 3600
TOP = 15
NEW_DAYS = 7
VERSION = 2   # veri biçimi değişince bir sonraki çalışma beklemeden yeniler
# (kimlik, uç nokta) — medya arenaları
MEDIA = [
    ("t2v", "/media/text-to-video/models/free"),
    ("t2va", "/media/text-to-video-audio/models/free"),
    ("i2v", "/media/image-to-video/models/free"),
    ("i2va", "/media/image-to-video-audio/models/free"),
    ("t2i", "/media/text-to-image/models/free"),
]


def get(path):
    req = urllib.request.Request(BASE + path, headers={"x-api-key": KEY, "Accept": "application/json",
                                                       "User-Agent": "finans-paneli/1.0"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read(10 * 1024 * 1024).decode("utf-8"))


def previous():
    try:
        if PREV_URL.startswith("https://"):
            req = urllib.request.Request(PREV_URL + "?t=%d" % time.time(), headers={"User-Agent": "finans-paneli/1.0"})
            with urllib.request.urlopen(req, timeout=15) as resp:
                return json.loads(resp.read(5 * 1024 * 1024).decode("utf-8"))
        with open(OUT, encoding="utf-8") as fh:
            return json.load(fh)
    except Exception:
        return {}


def creator(m):
    c = m.get("model_creator") or {}
    return c.get("name") or ""


def llms():
    """Zekâ endeksi olan tüm dil modelleri (karşılaştırma ve zaman çizelgesi için hepsi saklanır)."""
    rows, page = [], 1
    while page <= 10:
        d = get("/language/models/free?page=%d" % page)
        rows += d.get("data") or []
        if not (d.get("pagination") or {}).get("has_more"):
            break
        page += 1
    out = []
    for m in rows:
        ev = m.get("evaluations") or {}
        ii = ev.get("artificial_analysis_intelligence_index")
        if ii is None:
            continue
        pr = m.get("pricing") or {}
        pf = m.get("performance_v3") or {}
        cost = (m.get("artificial_analysis_intelligence_index_cost") or {}).get("total_cost")
        c = m.get("model_creator") or {}
        rnd = lambda v, n=2: round(v, n) if isinstance(v, (int, float)) else None
        out.append({"slug": m.get("slug"), "name": m.get("name"), "org": c.get("name") or "", "color": c.get("color") or "",
                    "score": round(ii, 1), "release": m.get("release_date"),
                    "pin": rnd(pr.get("price_1m_input_tokens")), "pout": rnd(pr.get("price_1m_output_tokens")),
                    "tps": rnd(pf.get("mean_output_tokens_per_second"), 0), "ttft": rnd(pf.get("mean_time_to_first_token_seconds")),
                    "cost": rnd(cost, 0)})
    out.sort(key=lambda r: -r["score"])
    return out


def media(path):
    rows = get(path).get("data") or []
    out = [{"slug": m.get("slug"), "name": m.get("name"), "org": creator(m), "elo": round(m.get("elo") or 0),
            "ci": round(m["ci_95"]) if m.get("ci_95") is not None else None} for m in rows if m.get("elo")]
    out.sort(key=lambda r: -r["elo"])
    return out[:TOP]


def main():
    prev = previous()
    now = int(time.time())
    if not KEY:
        out = prev if prev.get("cats") else {"updated": 0, "status": "nokey"}
        out["status"] = "nokey"
    elif prev.get("cats") and prev.get("v") == VERSION and now - prev.get("updated", 0) < REFRESH:
        out = prev  # henüz yenileme zamanı değil; istek kotası korunur
    else:
        seen = dict(prev.get("seen") or {})
        baseline = not seen  # ilk çalışmada listedekiler "yeni" sayılmaz
        cats, errors = {}, []
        llm_all = None
        try:
            llm_all = llms()
            cats["llm"] = llm_all[:TOP]
        except Exception as exc:
            errors.append("llm")
            print("HATA AA llm", repr(exc)[:160], file=sys.stderr)
        for cid, path in MEDIA:
            try:
                cats[cid] = media(path)
            except Exception as exc:
                errors.append(cid)
                print("HATA AA", cid, repr(exc)[:160], file=sys.stderr)
        old = prev.get("cats") or {}
        for cid in [c for c in ["llm"] + [m[0] for m in MEDIA] if c not in cats and c in old]:
            cats[cid] = old[cid]  # çekilemeyen kategori önceki haliyle kalır
        for cid, rows in cats.items():
            for r in rows:
                k = cid + ":" + (r.get("slug") or r.get("name") or "")
                if k not in seen:
                    seen[k] = 0 if baseline else now
                r["new"] = bool(seen[k]) and now - seen[k] < NEW_DAYS * 86400
        if not cats:
            raise SystemExit("Artificial Analysis verisi alınamadı")
        out = {"v": VERSION, "updated": now if len(errors) < 1 + len(MEDIA) else prev.get("updated", 0), "status": "ok",
               "cats": cats, "llm_all": llm_all if llm_all is not None else prev.get("llm_all") or [], "seen": seen, "errors": errors}
    os.makedirs(os.path.dirname(OUT) or ".", exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as fh:
        json.dump(out, fh, ensure_ascii=False, separators=(",", ":"))
    print("AA:", out.get("status"), {k: len(v) for k, v in (out.get("cats") or {}).items()}, "hata:", out.get("errors"))


if __name__ == "__main__":
    main()
