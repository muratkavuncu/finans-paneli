"""Artificial Analysis sıralamaları (ücretsiz API): dil modelleri, video ve görsel üretim arenaları.

Anahtar AA_API_KEY ortam değişkeninden okunur (GitHub gizli değişkeni) ve hiçbir yere yazılmaz.
Ücretsiz katman günde 100 istekle sınırlı; veri REFRESH saniyede bir yenilenir, arada önceki yayın taşınır.
Ücretsiz katmanın şartı gereği panelde Artificial Analysis kaynak olarak gösterilir.

Kullanım: python scripts/fetch_aa.py [çıktı_yolu]
"""
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request

OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join("data", "aa.json")
KEY = os.environ.get("AA_API_KEY", "").strip()
PREV_URL = os.environ.get("PREV_AA_URL", "")
BASE = "https://artificialanalysis.ai/api/v2"
REFRESH = 12 * 3600
TOP = 15
NEW_DAYS = 7
VERSION = 7   # veri biçimi değişince bir sonraki çalışma beklemeden yeniler
NEW_MEDIA_DAYS = 30
# Takip başlamadan önce çıkmış, tarihi bilinen önemli modeller (ilk çalışmada "eski" sayılmasınlar)
KNOWN = {"magi-2": int(time.mktime((2026, 11, 24, 12, 0, 0, 0, 0, 0)))}
# (kimlik, uç nokta) — medya ve ses sıralamaları
MEDIA = [
    ("t2v", "/media/text-to-video/models/free"),
    ("t2va", "/media/text-to-video-audio/models/free"),
    ("i2v", "/media/image-to-video/models/free"),
    ("i2va", "/media/image-to-video-audio/models/free"),
    ("t2i", "/media/text-to-image/models/free"),
    ("ied", "/media/image-editing/models/free"),
    ("tts", "/media/text-to-speech/models/free"),
    ("s2s", "/media/speech-to-speech/models/free"),
    ("stt", "/media/speech-to-text/models/free"),
    ("musv", "/media/music/with-vocals/models/free"),
    ("musi", "/media/music/instrumental/models/free"),
]
# Arena dışı ölçüler: (alan, büyük olan mı iyi). stt: kelime hata oranı (düşük iyi), s2s: Big Bench Audio puanı
METRIC = {"stt": ("aa_wer_index", False), "s2s": ("bba_score", True)}


def get(path):
    req = urllib.request.Request(BASE + path, headers={"x-api-key": KEY, "Accept": "application/json",
                                                       "User-Agent": "finans-paneli/1.0"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read(10 * 1024 * 1024).decode("utf-8"))


HF_API = "https://huggingface.co/api/models?search=%s&sort=downloads&direction=-1&limit=20"
# Hugging Face'te topluluk kopyası (quantize, ince ayar) yapan hesaplar: bunlar açıklığın kanıtı sayılmaz,
# yalnızca asıl yayıncının deposu sayılır (topluluk kopyası çoğu zaman ancak asıl ağırlık açıksa çıkar ama emin olmak için)
HF_COPY = re.compile(r"gguf|awq|gptq|exl2|mlx|nvfp4|fp8|int4|int8|abliterated|heretic|quant|q[2-8]_|iq\d|bpw|lora|distill|uncensored", re.I)


def base_name(n):
    return re.sub(r"\s+", " ", re.sub(r"\s*\([^)]*\)", " ", n or "")).strip()


# AA şirket adı -> Hugging Face'teki yayıncı hesabında geçen ad parçaları (yalnız asıl yayıncının deposu kanıt sayılır)
HF_ORG = {"alibaba": ["qwen", "alibaba", "wanai"], "sk telecom": ["skt"], "z ai": ["zai", "thudm", "zhipu"], "kimi": ["moonshot"],
          "xiaomi": ["xiaomi"], "institute of foundation models": ["mbzuai", "llm360", "ifm"], "meta": ["meta", "facebook"],
          "thinking machines": ["thinkingmachines"], "lg ai research": ["lgai"], "sapiens ai": ["agnes"], "joy future academy": ["jdopensource"],
          "multiverse computing": ["multiverse"], "china mobile": ["chinamobile", "jiutian"], "liquid ai": ["liquidai"],
          "nvidia": ["nvidia"], "google": ["google"], "bytedance seed": ["bytedance"], "sand.ai": ["sandai"], "ant group": ["inclusionai", "antgroup"],
          "inclusionai": ["inclusionai"], "tencent": ["tencent"], "klingai": ["kling", "kwai"], "black forest labs": ["blackforestlabs"]}


def org_keys(org):
    o = (org or "").lower()
    keys = HF_ORG.get(o) or [re.sub(r"[^a-z0-9]+", "", o)[:6]]
    return [k for k in keys if len(k) >= 3]


def hf_open(name, org=""):
    """Model adının ağırlıkları Hugging Face'te asıl yayıncı tarafından yayımlanmış mı? True / False (bulunamadı) / None (sorgu hatası)."""
    slug = re.sub(r"[^a-z0-9]+", "", base_name(name).lower())
    keys = org_keys(org)
    if len(slug) < 4:
        return False
    q = urllib.parse.quote(base_name(name).replace(" ", "-"))
    try:
        req = urllib.request.Request(HF_API % q, headers={"User-Agent": "finans-paneli/1.0"})
        with urllib.request.urlopen(req, timeout=20) as resp:
            rows = json.loads(resp.read(2 * 1024 * 1024).decode("utf-8"))
    except Exception:
        return None
    for m in rows:
        mid = m.get("id") or ""
        author, repo = (mid.split("/", 1) + [""])[:2] if "/" in mid else ("", mid)
        if HF_COPY.search(repo):
            continue
        a = re.sub(r"[^a-z0-9]+", "", author.lower())
        if keys and not any(k in a for k in keys):
            continue  # şirketin kendi hesabı değil (topluluk kopyası ya da aynı adlı başka proje)
        rslug = re.sub(r"[^a-z0-9]+", "", repo.lower())
        if rslug.startswith(slug) and (m.get("downloads") or 0) >= 50 and len(rslug) - len(slug) <= 14:
            return True
    return False


def check_open(names, prev_map, now):
    """Açıklık önbelleği: açık bulunan kalıcı; bulunamayanlar her yenilemede (12 saat) yeniden sorulur. names: {ad: şirket}"""
    out = {k: v for k, v in (prev_map or {}).items() if v.get("v") == 2}  # eski (yayıncı denetimsiz) sonuçlar atılır
    for n, org in names.items():
        b = base_name(n)
        cur = out.get(b)
        if cur and cur.get("open"):
            continue
        got = hf_open(b, org)
        if got is None:
            continue
        out[b] = {"open": got, "t": now, "v": 2}
    return out


# Açık model yayımlayan laboratuvarların Hugging Face hesapları -> AA'daki şirket adı (bayrak ve etiket için)
HF_LABS = {
    "Qwen": "Alibaba", "Wan-AI": "Alibaba", "deepseek-ai": "DeepSeek", "zai-org": "Z AI", "moonshotai": "Kimi", "MiniMaxAI": "MiniMax",
    "tencent": "Tencent", "ByteDance-Seed": "ByteDance Seed", "baidu": "Baidu", "stepfun-ai": "StepFun", "inclusionAI": "InclusionAI",
    "XiaomiMiMo": "Xiaomi", "sand-ai": "Sand.ai", "jdopensource": "Joy Future Academy", "meta-llama": "Meta", "meta-models": "Meta",
    "google": "Google", "mistralai": "Mistral", "nvidia": "NVIDIA", "openai": "OpenAI", "black-forest-labs": "Black Forest Labs",
    "Lightricks": "Lightricks", "LGAI-EXAONE": "LG AI Research", "skt": "SK Telecom", "LiquidAI": "Liquid AI",
    "thinkingmachines": "Thinking Machines", "reflection": "Reflection", "allenai": "Allen AI", "microsoft": "Microsoft",
    "ibm-granite": "IBM", "CohereLabs": "Cohere", "SakanaAI": "Sakana AI", "kyutai": "Kyutai", "stabilityai": "Stability AI",
    "MBZUAI": "Institute of Foundation Models", "LLM360": "Institute of Foundation Models", "Kwai-Kolors": "KlingAI",
    "ResembleAI": "Resemble AI", "hexgrad": "Hexgrad", "nari-labs": "Nari Labs", "ace-step": "ACE Studio",
}
# Hugging Face görev etiketi -> panel kategorisi
HF_TASK = {"text-generation": "dil", "image-text-to-text": "dil", "text-to-image": "t2i", "image-to-image": "ied",
           "text-to-video": "t2v", "image-text-to-video": "t2v", "image-to-video": "i2v", "text-to-speech": "tts",
           "automatic-speech-recognition": "stt", "audio-text-to-text": "s2s", "any-to-any": "s2s", "text-to-audio": "tts"}
HF_VARIANT = re.compile(r"[-_](fp8|bf16|fp16|int4|int8|gptq|awq|mlx|gguf|nvfp4|mxfp8|mxfp4|diffusers|distilled|base|instruct|"
                        r"pe|pe-t2i|pe-i2i|preview-int4|turbo|rl|mopd|sft|sante)$", re.I)
HF_SKIP = re.compile(r"research|draft|eagle|sae|comfy|pup|probe|-exp|vision-exp|test|demo|dory|qwen.*qwen", re.I)


def hf_releases(now, days=90):
    """Açık model laboratuvarlarının son `days` gündeki önemli çıkışları (Hugging Face'teki kendi hesaplarından).

    Kopya ve biçim varyantları (FP8, BF16, GPTQ, Diffusers...) ile araştırma deneyleri (az ilgi gören) elenir;
    aynı ailenin varyantları tek satıra iner.
    """
    out = {}
    for author, org in HF_LABS.items():
        try:
            req = urllib.request.Request("https://huggingface.co/api/models?author=%s&sort=createdAt&direction=-1&limit=40" % author,
                                         headers={"User-Agent": "finans-paneli/1.0"})
            with urllib.request.urlopen(req, timeout=20) as resp:
                rows = json.loads(resp.read(3 * 1024 * 1024).decode("utf-8"))
        except Exception as exc:
            print("HATA HF", author, repr(exc)[:100], file=sys.stderr)
            continue
        for m in rows:
            created = m.get("createdAt") or ""
            try:
                ts = int(time.mktime(time.strptime(created[:10], "%Y-%m-%d")))
            except ValueError:
                continue
            if now - ts > days * 86400:
                break  # liste yeniden eskiye sıralı
            cat = HF_TASK.get(m.get("pipeline_tag") or "")
            repo = (m.get("id") or "").split("/", 1)[-1]
            if not cat or HF_COPY.search(repo) or HF_SKIP.search(repo):
                continue
            if re.search(r"music", repo, re.I):
                cat = "musv"
            elif cat == "t2i" and re.search(r"edit|i2i", repo, re.I):
                cat = "ied"
            likes, dl = m.get("likes") or 0, m.get("downloads") or 0
            if likes < 80:
                continue  # ilgi görmemiş araştırma/deneme deposu
            fam = repo
            for _ in range(3):
                fam = HF_VARIANT.sub("", fam)
            name = fam.replace("_", " ")
            key = re.sub(r"[^a-z0-9]+", "", name.lower())
            cur = out.get(key)
            if not cur or likes > cur["likes"]:
                out[key] = {"name": name, "org": org, "cat": cat, "ts": min(ts, cur["ts"]) if cur else ts, "likes": likes,
                            "url": "https://huggingface.co/" + m.get("id", "")}
            else:
                cur["ts"] = min(cur["ts"], ts)
    return sorted(out.values(), key=lambda r: -r["ts"])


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


def media(path, cid=""):
    rows = get(path).get("data") or []
    field, higher = METRIC.get(cid, ("elo", True))
    out = []
    for m in rows:
        v = m.get(field)
        if not isinstance(v, (int, float)):
            continue
        out.append({"slug": m.get("slug") or (m.get("name") or "").lower().replace(" ", "-"), "name": m.get("name"), "org": creator(m),
                    "elo": round(v) if field == "elo" else round(v * 100 if v <= 1.5 else v, 2),
                    "ci": round(m["ci_95"]) if m.get("ci_95") is not None else None})
    out.sort(key=lambda r: -r["elo"] if higher else r["elo"])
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
        # Sonradan eklenen kategori: ilk taraması taban sayılır (içindeki eski modeller "yeni" görünmesin)
        tracked = set(prev.get("tracked_cats") or (["t2v", "t2va", "i2v", "i2va", "t2i"] if prev.get("full_tracked") else []))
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
                full[cid] = media(path, cid)
                cats[cid] = full[cid][:TOP]
            except Exception as exc:
                errors.append(cid)
                print("HATA AA", cid, repr(exc)[:160], file=sys.stderr)
        old = prev.get("cats") or {}
        for cid in [c for c in ["llm"] + [m[0] for m in MEDIA] if c not in cats and c in old]:
            cats[cid] = old[cid]  # çekilemeyen kategori önceki haliyle kalır
        for cid, rows in list(cats.items()) + [(c, r) for c, r in full.items()]:
            first = baseline or (full_baseline and cid in full) or (cid != "llm" and cid not in tracked)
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
        # Açık/kapalı: son 120 günde çıkan dil modelleri ve yeni medya modelleri için Hugging Face kontrolü (AA kotasını kullanmaz)
        names = {}
        for r in (llm_all or prev.get("llm_all") or []):
            rel = r.get("release") or ""
            if rel and time.mktime(time.strptime(rel[:10], "%Y-%m-%d")) > now - 120 * 86400:
                names[base_name(r["name"])] = r.get("org", "")
        for m in media_new.values():
            names[base_name(m["name"])] = m.get("org", "")
        hf = check_open(names, prev.get("hf_open"), now)
        try:
            hf_new = hf_releases(now)
        except Exception as exc:
            hf_new = prev.get("hf_new") or []
            print("HATA HF çıkışları", repr(exc)[:160], file=sys.stderr)
        out = {"v": VERSION, "updated": now if len(errors) < 1 + len(MEDIA) else prev.get("updated", 0), "status": "ok",
               "cats": cats, "llm_all": llm_all if llm_all is not None else prev.get("llm_all") or [],
               "media_new": sorted(media_new.values(), key=lambda m: -m["ts"]) if full else prev.get("media_new") or [],
               "seen": seen, "full_tracked": bool(full) or bool(prev.get("full_tracked")),
               "tracked_cats": sorted(tracked | set(full)), "hf_open": hf, "hf_new": hf_new, "errors": errors}
    os.makedirs(os.path.dirname(OUT) or ".", exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as fh:
        json.dump(out, fh, ensure_ascii=False, separators=(",", ":"))
    print("AA:", out.get("status"), {k: len(v) for k, v in (out.get("cats") or {}).items()}, "hata:", out.get("errors"))


if __name__ == "__main__":
    main()
