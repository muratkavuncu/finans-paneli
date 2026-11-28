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
VERSION = 3   # veri biçimi değişince bir sonraki çalışma beklemeden yeniler
NEW_MEDIA_DAYS = 30
# Takip başlamadan önce çıkmış, tarihi bilinen önemli modeller (ilk çalışmada "eski" sayılmasınlar)
KNOWN = {"magi-2": int(time.mktime((2026, 11, 24, 12, 0, 0, 0, 0, 0)))}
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
    return out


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
        full_baseline = not prev.get("full_tracked")  # tam medya listesi ilk kez taranıyorsa o da taban sayılır
        cats, errors = {}, []
        llm_all = None
        try:
            llm_all = llms()
            if not llm_all:
                raise ValueError("dil modeli listesi boş")
            cats["llm"] = llm_all[:TOP]
        except Exception as exc:
            errors.append("llm")
            print("HATA AA llm", repr(exc)[:160], file=sys.stderr)
        full = {}  # medya kategorilerinin tam listesi: yeni model ilk 15'e girmese de yakalanır
        for cid, path in MEDIA:
            try:
                full[cid] = media(path)
                cats[cid] = full[cid][:TOP]
            except Exception as exc:
                errors.append(cid)
                print("HATA AA", cid, repr(exc)[:160], file=sys.stderr)
        old = prev.get("cats") or {}
        for cid in [c for c in ["llm"] + [m[0] for m in MEDIA] if c not in cats and c in old]:
            cats[cid] = old[cid]  # çekilemeyen kategori önceki haliyle kalır
        for cid, rows in list(cats.items()) + [(c, r) for c, r in full.items()]:
            first = baseline or (full_baseline and cid in full)
            for r in rows:
                slug = r.get("slug") or r.get("name") or ""
                k = cid + ":" + slug
                if k not in seen:
                    # Ücretsiz veride medya modelinin çıkış tarihi yok: ilk görüldüğü an kaydedilir.
                    # İlk çalışmada listedekiler taban sayılır; tarihi bilinen yeni çıkışlar KNOWN'dan alınır.
                    seen[k] = KNOWN.get(slug, 0) if first else now
                elif seen[k] == 0 and slug in KNOWN:
                    seen[k] = KNOWN[slug]
                r["new"] = bool(seen[k]) and now - seen[k] < NEW_DAYS * 86400
        # Yeni video ve görsel modelleri: son NEW_MEDIA_DAYS günde herhangi bir medya sıralamasına giren modeller
        media_new = {}
        for cid, rows in full.items():
            for i, r in enumerate(rows):
                slug = r.get("slug") or r.get("name") or ""
                ts = seen.get(cid + ":" + slug, 0)
                if not ts or now - ts > NEW_MEDIA_DAYS * 86400:
                    continue
                m = media_new.setdefault(slug, {"slug": slug, "name": r.get("name"), "org": r.get("org"), "ts": ts, "cats": []})
                m["ts"] = min(m["ts"], ts)
                m["cats"].append({"cat": cid, "rank": i + 1, "elo": r.get("elo")})
        if not cats:
            raise SystemExit("Artificial Analysis verisi alınamadı")
        out = {"v": VERSION, "updated": now if len(errors) < 1 + len(MEDIA) else prev.get("updated", 0), "status": "ok",
               "cats": cats, "llm_all": llm_all if llm_all is not None else prev.get("llm_all") or [],
               "media_new": sorted(media_new.values(), key=lambda m: -m["ts"]) if full else prev.get("media_new") or [],
               "seen": seen, "full_tracked": bool(full) or bool(prev.get("full_tracked")), "errors": errors}
    os.makedirs(os.path.dirname(OUT) or ".", exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as fh:
        json.dump(out, fh, ensure_ascii=False, separators=(",", ":"))
    print("AA:", out.get("status"), {k: len(v) for k, v in (out.get("cats") or {}).items()}, "hata:", out.get("errors"))


if __name__ == "__main__":
    main()
