"""Haber ve ekonomik takvim toplayıcı.

RSS kaynaklarından başlıkları çeker, varlık ve tema etiketleri ekler,
önceki çıktıyla birleştirip data/news.json dosyasına yazar.
Yalnızca standart kütüphaneyi kullanır.

Kullanım: python scripts/fetch_news.py [çıktı_yolu]
Ortam değişkeni PREV_URL verilirse önceki haberler oradan alınır.
"""
import hashlib
import html
import json
import os
import re
import sys
import time
import urllib.request
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime

import impact
import notify
import signals

OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join("data", "news.json")
PREV_URL = os.environ.get("PREV_URL", "")
MAX_AGE_HOURS = 72
MAX_ITEMS = 400
UA = "Mozilla/5.0 (compatible; finans-paneli/1.0; +https://github.com/)"

# (kaynak adı, adres, kategori, dil, seviye, yayın kuruluşu)
# Seviye A: editoryal süreci olan büyük, küresel haber odası ya da resmi kurum. B: sektör yayını; haber verir ama
# görüş, tanıtım ve sponsorlu içerik de yayımlayabilir. Seviyesi bilinmeyen kaynak eklenmez.
# Yayın kuruluşu teyit sayımında kullanılır: aynı kuruluşun iki akışı tek kaynak sayılır.
FEEDS = [
    # Resmi kurum (birincil kaynak)
    ("Fed (resmi)", "https://www.federalreserve.gov/feeds/press_monetary.xml", "makro", "en", "A", "Fed"),
    # Küresel finans haber odaları
    ("Bloomberg Piyasalar", "https://feeds.bloomberg.com/markets/news.rss", "makro", "en", "A", "Bloomberg"),
    ("Bloomberg Ekonomi", "https://feeds.bloomberg.com/economics/news.rss", "makro", "en", "A", "Bloomberg"),
    ("Bloomberg Teknoloji", "https://feeds.bloomberg.com/technology/news.rss", "teknoloji", "en", "A", "Bloomberg"),
    ("Bloomberg Kripto", "https://feeds.bloomberg.com/crypto/news.rss", "kripto", "en", "A", "Bloomberg"),
    ("WSJ Piyasalar", "https://feeds.content.dowjones.io/public/rss/RSSMarketsMain", "makro", "en", "A", "WSJ"),
    ("WSJ Ekonomi", "https://feeds.content.dowjones.io/public/rss/socialeconomyfeed", "makro", "en", "A", "WSJ"),
    ("WSJ Teknoloji", "https://feeds.content.dowjones.io/public/rss/RSSWSJD", "teknoloji", "en", "A", "WSJ"),
    ("Financial Times Piyasalar", "https://www.ft.com/markets?format=rss", "makro", "en", "A", "FT"),
    ("Financial Times Teknoloji", "https://www.ft.com/technology?format=rss", "teknoloji", "en", "A", "FT"),
    ("Financial Times", "https://www.ft.com/cryptofinance?format=rss", "kripto", "en", "A", "FT"),
    ("CNBC", "https://www.cnbc.com/id/100003114/device/rss/rss.html", "makro", "en", "A", "CNBC"),
    ("CNBC Piyasalar", "https://www.cnbc.com/id/20910258/device/rss/rss.html", "makro", "en", "A", "CNBC"),
    ("CNBC Teknoloji", "https://www.cnbc.com/id/19854910/device/rss/rss.html", "teknoloji", "en", "A", "CNBC"),
    ("New York Times", "https://rss.nytimes.com/services/xml/rss/nyt/Business.xml", "makro", "en", "A", "NYT"),
    ("New York Times Teknoloji", "https://rss.nytimes.com/services/xml/rss/nyt/Technology.xml", "teknoloji", "en", "A", "NYT"),
    ("BBC", "https://feeds.bbci.co.uk/news/business/rss.xml", "makro", "en", "A", "BBC"),
    ("The Guardian", "https://www.theguardian.com/business/rss", "makro", "en", "A", "Guardian"),
    ("Investing.com", "https://www.investing.com/rss/news_14.rss", "makro", "en", "B", "Investing"),
    ("Investing.com Borsa", "https://www.investing.com/rss/news_25.rss", "makro", "en", "B", "Investing"),
    # Kripto
    ("CoinDesk", "https://www.coindesk.com/arc/outboundfeeds/rss", "kripto", "en", "A", "CoinDesk"),
    ("The Block", "https://www.theblock.co/rss.xml", "kripto", "en", "A", "The Block"),
    ("Cointelegraph", "https://cointelegraph.com/rss", "kripto", "en", "B", "Cointelegraph"),
    ("Decrypt", "https://decrypt.co/feed", "kripto", "en", "B", "Decrypt"),
    ("Bitcoin Magazine", "https://bitcoinmagazine.com/feed", "kripto", "en", "B", "Bitcoin Magazine"),
    # Teknoloji
    ("TechCrunch", "https://techcrunch.com/feed/", "teknoloji", "en", "A", "TechCrunch"),
    ("The Verge", "https://www.theverge.com/rss/index.xml", "teknoloji", "en", "A", "The Verge"),
    ("Ars Technica", "https://feeds.arstechnica.com/arstechnica/index", "teknoloji", "en", "A", "Ars Technica"),
    # Türkiye'den büyük ajans ve kanal
    ("Bloomberg HT", "https://www.bloomberght.com/rss", "makro", "tr", "A", "Bloomberg HT"),
    ("Anadolu Ajansı", "https://www.aa.com.tr/tr/rss/default?cat=ekonomi", "makro", "tr", "A", "AA"),
]
OUTLET = {f[0]: f[5] for f in FEEDS}
OFFICIAL = {"Fed"}

CALENDAR_URL = "https://nfs.faireconomy.media/ff_calendar_thisweek.json"

# etiket -> başlıkta aranan kalıplar (küçük harf, kelime sınırıyla)
TAGS = {
    "BTC": [r"bitcoin", r"btc"],
    "ETH": [r"ethereum", r"ether", r"eth"],
    "SOL": [r"solana", r"sol"],
    "RENDER": [r"render network", r"render token", r"rndr", r"\$render"],
    "XRP": [r"xrp", r"ripple"],
    "BNB": [r"bnb", r"binance"],
    "DOGE": [r"dogecoin", r"doge"],
    "AI": [r"ai", r"a\.i\.", r"artificial intelligence", r"yapay zek[aâ]", r"openai", r"anthropic",
           r"chatgpt", r"nvidia", r"gpu", r"gpus", r"llm", r"bittensor", r"deepmind", r"gemini", r"claude"],
    "Makro": [r"fed", r"fomc", r"federal reserve", r"federal open market committee", r"inflation", r"enflasyon", r"cpi", r"interest rates?",
              r"rate cut", r"rate hike", r"faiz", r"treasury", r"tariffs?", r"recession", r"jobs report",
              r"payrolls", r"gdp", r"dollar", r"dolar", r"merkez bankası\w*", r"tcmb", r"borsa\w*", r"bist",
              r"altın\w*", r"petrol\w*", r"gold", r"oil", r"nasdaq", r"s&p 500", r"wall street", r"stocks"],
    "Teknoloji": [r"apple", r"microsoft", r"google", r"alphabet", r"meta", r"amazon", r"tesla", r"tsmc", r"amd",
                  r"intel", r"semiconductors?", r"chips?", r"chipmakers?", r"çip\w*", r"earnings", r"ipo",
                  r"data centers?", r"veri merkez\w+", r"spacex", r"palantir", r"samsung"],
    "Regülasyon": [r"sec", r"cftc", r"regulat\w+", r"lawsuit", r"etf", r"etfs", r"congress", r"senate",
                   r"ban", r"bans", r"banned", r"sanctions?", r"düzenleme", r"spk", r"yasak\w*"],
}

HOT = [r"fed", r"fomc", r"rate cut", r"rate hike", r"etf", r"sec", r"hack\w*", r"exploit\w*", r"all-time high",
       r"record high", r"crash\w*", r"plunge\w*", r"liquidat\w+", r"approv\w+", r"ban", r"banned", r"bankrupt\w*",
       r"breaking", r"tariffs?", r"cpi", r"inflation", r"son dakika", r"rekor", r"çök\w+"]

POSITIVE = [r"surg\w+", r"rall\w+", r"soar\w*", r"jump\w*", r"gain\w*", r"climb\w*", r"record high", r"all-time high",
            r"bullish", r"approv\w+", r"adopt\w+", r"inflows?", r"beats?", r"upgrade\w*", r"rebound\w*", r"recover\w*",
            r"breakout", r"tops", r"rises?", r"rose", r"boost\w*", r"yüksel\w+", r"rekor", r"artış", r"ralli"]
NEGATIVE = [r"crash\w*", r"plung\w+", r"drop\w*", r"falls?", r"fell", r"slump\w*", r"slid\w*", r"tumbl\w+", r"hack\w*",
            r"exploit\w*", r"lawsuit", r"sued", r"bearish", r"outflows?", r"liquidat\w+", r"sell-?off", r"fraud",
            r"collaps\w+", r"warn\w*", r"downgrade\w*", r"bankrupt\w*", r"scam\w*", r"losses", r"fear\w*", r"dips?",
            r"düş\w+", r"çök\w+", r"geril\w+", r"kayıp", r"dolandırıcı\w*"]

CAL_TR = {
    "Federal Funds Rate": "Fed faiz kararı",
    "FOMC Statement": "Fed karar metni",
    "FOMC Press Conference": "Fed basın toplantısı",
    "FOMC Meeting Minutes": "Fed toplantı tutanakları",
    "FOMC Economic Projections": "Fed ekonomik tahminleri",
    "CPI m/m": "Enflasyon (TÜFE), aylık",
    "CPI y/y": "Enflasyon (TÜFE), yıllık",
    "Core CPI m/m": "Çekirdek enflasyon, aylık",
    "PPI m/m": "Üretici fiyatları (ÜFE), aylık",
    "Core PPI m/m": "Çekirdek ÜFE, aylık",
    "Core PCE Price Index m/m": "Çekirdek PCE enflasyonu, aylık",
    "Non-Farm Employment Change": "Tarım dışı istihdam",
    "ADP Non-Farm Employment Change": "ADP özel sektör istihdamı",
    "Unemployment Rate": "İşsizlik oranı",
    "Unemployment Claims": "Haftalık işsizlik başvuruları",
    "Average Hourly Earnings m/m": "Ortalama saatlik kazanç, aylık",
    "Retail Sales m/m": "Perakende satışlar, aylık",
    "Core Retail Sales m/m": "Çekirdek perakende satışlar, aylık",
    "Advance GDP q/q": "Büyüme (GSYH), öncü",
    "Prelim GDP q/q": "Büyüme (GSYH), ön veri",
    "Final GDP q/q": "Büyüme (GSYH), nihai",
    "ISM Manufacturing PMI": "ISM imalat PMI",
    "ISM Services PMI": "ISM hizmet PMI",
    "JOLTS Job Openings": "JOLTS açık iş sayısı",
    "CB Consumer Confidence": "Tüketici güveni (CB)",
    "Prelim UoM Consumer Sentiment": "Michigan tüketici güveni, ön veri",
    "Bank Holiday": "Resmi tatil",
}


SKIP = [r"price predictions?", r"price analysis", r"fiyat tahmin\w*", r"sponsored", r"press release", r"partner content",
        r"presale\w*", r"giveaways?", r"airdrops?", r"best crypto\w* to buy", r"top \d+ \w+ to (?:buy|watch)",
        r"could (?:hit|reach)", r"to the moon", r"\d+x", r"here.s what happened", r"how to buy", r"casinos?", r"bonus\w*"]

def compile_words(words):
    return re.compile(r"(?<![\w$])(?:" + "|".join(words) + r")(?!\w)", re.IGNORECASE)


TAG_RE = {tag: compile_words(words) for tag, words in TAGS.items()}
HOT_RE = compile_words(HOT)
POS_RE = compile_words(POSITIVE)
SKIP_RE = compile_words(SKIP)
NEG_RE = compile_words(NEGATIVE)


MAX_BYTES = 3 * 1024 * 1024


def fetch(url, timeout=20):
    """Yalnızca https; yanıt en fazla MAX_BYTES okunur."""
    if not url.startswith("https://"):
        raise ValueError("yalnızca https adresleri okunur")
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "*/*"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        if not resp.geturl().startswith("https://"):
            raise ValueError("https dışına yönlendirme")
        data = resp.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise ValueError("yanıt çok büyük")
    return data


def local(tag):
    return tag.rsplit("}", 1)[-1]


def clean(text):
    text = re.sub(r"<[^>]+>", "", text or "")
    return re.sub(r"\s+", " ", html.unescape(text)).strip()


def parse_date(text):
    if not text:
        return None
    text = text.strip()
    try:
        return parsedate_to_datetime(text).timestamp()
    except Exception:
        pass
    try:
        dt = datetime.fromisoformat(text.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.timestamp()
    except Exception:
        return None


EXCERPT_MAX = 180


def excerpt(text, title):
    """Yayincinin akista verdigi kisa aciklamadan en fazla bir iki cumle. Tam metin alinmaz."""
    text = re.sub(r"<[^>]+>", " ", str(text or ""))
    text = re.sub(r"\s+", " ", html.unescape(text)).strip()
    text = re.sub(r"\s*(The post .* appeared first on .*|Continue reading.*|Read more.*|\[…\]|\[\.\.\.\])\s*$", "", text).strip()
    if len(text) < 40 or text.lower().startswith(title.lower()[:60]):
        return ""
    if len(text) <= EXCERPT_MAX:
        return text
    cut = text[:EXCERPT_MAX]
    end = max(cut.rfind(". "), cut.rfind("! "), cut.rfind("? "))
    if end >= 80:
        return cut[:end + 1]
    return cut[:cut.rfind(" ")].rstrip(",;:- ") + "…"


def fetch_head(url, limit=400 * 1024, timeout=20):
    """Çok büyük akışın yalnızca başını okur (en yeni kayıtlar başta) ve son tam <item>'dan sonra XML'i kapatır."""
    if not url.startswith("https://"):
        raise ValueError("yalnızca https adresleri okunur")
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "*/*"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        if not resp.geturl().startswith("https://"):
            raise ValueError("https dışına yönlendirme")
        data = resp.read(limit)
    end = data.rfind(b"</item>")
    if end < 0:
        raise ValueError("akışta kayıt yok")
    return data[:end + len(b"</item>")] + b"</channel></rss>"


def parse_feed(raw):
    # Varlık tanımı içeren XML işlenmez (bellek şişirme saldırılarına karşı)
    if b"<!ENTITY" in raw or b"<!entity" in raw:
        raise ValueError("XML varlık tanımı reddedildi")
    root = ET.fromstring(raw)
    for node in root.iter():
        if local(node.tag) not in ("item", "entry"):
            continue
        title = link = date = desc = None
        for child in node:
            name = local(child.tag)
            if name == "title" and title is None:
                title = clean(child.text)
            elif name == "link" and link is None:
                href = child.attrib.get("href")
                if href and child.attrib.get("rel", "alternate") != "alternate":
                    continue
                link = (href or child.text or "").strip()
            elif name in ("pubDate", "published", "updated", "date") and date is None:
                date = parse_date(child.text)
            elif name in ("description", "summary") and desc is None:
                desc = (child.text or "")[:4000]  # "content" (tam metin) bilerek okunmaz
        if title and link and re.match(r"https?://[^\s\"'<>]+$", link):
            yield title, link, date, excerpt(desc, title)


def classify(title):
    tags = [tag for tag, rx in TAG_RE.items() if rx.search(title)]
    # Büyük harfle yazılmış RENDER token adıdır; küçük harfli "render" (görüntü işleme) sayılmaz
    if "RENDER" not in tags and re.search(r"(?<![\w$])RENDER(?!\w)", title):
        tags.append("RENDER")
    pos = len(POS_RE.findall(title))
    neg = len(NEG_RE.findall(title))
    sent = 1 if pos > neg else -1 if neg > pos else 0
    return tags, sent, bool(HOT_RE.search(title))


def read_feed(feed):
    name, url, cat, lang, tier, outlet = feed
    now = time.time()
    items = []
    for title, link, ts, desc in parse_feed(fetch(url)):
        ts = min(ts or now, now)
        if SKIP_RE.search(title):
            continue  # tahmin, tanıtım ve sponsorlu içerik haber sayılmaz
        tags, sent, hot = classify(title)
        if cat != "kripto" and not tags:
            continue  # piyasayla ilgisi olmayan genel haberleri ele
        items.append({
            "id": hashlib.sha1(link.encode("utf-8")).hexdigest()[:12],
            "title": title[:240],
            "url": link,
            "source": name,
            "outlet": outlet,
            "cat": cat,
            "lang": lang,
            "tier": tier,
            "conf": 1,
            "ts": int(ts),
            "tags": tags,
            "sent": sent,
            "hot": hot,
            "desc": desc,
        })
    return items


# --- AI gündemi (Teknoloji sekmesi). Piyasa puanlamasına ve bildirimlere girmez; yalnızca okumak içindir.
# (ad, adres, tür) tür: resmi = şirketin kendi duyurusu, haber = haber odası, blog = tanınmış kişisel blog
AI_FEEDS = [
    ("OpenAI", "https://openai.com/news/rss.xml", "resmi"),
    ("Google DeepMind", "https://deepmind.google/blog/rss.xml", "resmi"),
    ("Google", "https://blog.google/technology/ai/rss/", "resmi"),
    ("GitHub", "https://github.blog/ai-and-ml/feed/", "resmi"),
    ("The Verge", "https://www.theverge.com/rss/ai-artificial-intelligence/index.xml", "haber"),
    ("TechCrunch", "https://techcrunch.com/category/artificial-intelligence/feed/", "haber"),
    ("Ars Technica", "https://arstechnica.com/ai/feed/", "haber"),
    ("Wired", "https://www.wired.com/feed/tag/ai/latest/rss", "haber"),
    ("MIT Technology Review", "https://www.technologyreview.com/topic/artificial-intelligence/feed", "haber"),
    ("IEEE Spectrum", "https://spectrum.ieee.org/feeds/topic/artificial-intelligence.rss", "haber"),
    ("The Decoder", "https://the-decoder.com/feed/", "haber"),
    ("MarkTechPost", "https://www.marktechpost.com/feed/", "haber"),  # Çin ve açık kaynak model duyurularını iyi izliyor
    ("TechNode", "https://technode.com/feed/", "haber"),            # Çin teknoloji: Qwen, Doubao, Hunyuan, Kimi... (akış 12 MB; başı okunur)
    ("Pandaily", "https://pandaily.com/feed/", "haber"),            # Çin teknoloji ve AI
    ("Simon Willison", "https://simonwillison.net/atom/everything/", "blog"),
    ("Hugging Face", "https://huggingface.co/blog/feed.xml", "resmi"),
    ("Google Research", "https://research.google/blog/rss/", "resmi"),
    ("Microsoft Research", "https://www.microsoft.com/en-us/research/feed/", "resmi"),
    ("BAIR (Berkeley)", "https://bair.berkeley.edu/blog/feed.xml", "resmi"),
    ("Latent Space", "https://www.latent.space/feed", "blog"),
    ("Import AI", "https://jack-clark.net/feed/", "blog"),
    ("One Useful Thing", "https://www.oneusefulthing.org/feed", "blog"),
    ("Interconnects", "https://www.interconnects.ai/feed", "blog"),
    ("Ahead of AI", "https://magazine.sebastianraschka.com/feed", "blog"),
]
AI_KIND = {f[0]: f[2] for f in AI_FEEDS}
# Genel teknoloji yayınları: yalnızca AI ile ilgili başlıklar alınır (elektrikli araç, telefon vb. elenir)
AI_FILTERED = {"TechNode", "Pandaily"}
AI_HEAD_ONLY = {"TechNode"}
AI_MAX_AGE = 7 * 86400
AI_MAX = 220
AI_RELEASE = compile_words([r"launch\w*", r"releas\w*", r"introduc\w*", r"announc\w*", r"unveil\w*", r"debut\w*", r"rolls? out",
                            r"rolling out", r"ships?", r"shipping", r"open-?sourc\w*", r"previews?", r"now available", r"new", r"drops",
                            r"arriv\w*", r"is out", r"out now", r"lands?", r"meet", r"opens?"])
AI_MODEL = compile_words([r"models?", r"gpt[\w.-]*", r"claude", r"gemini", r"llama", r"mistral", r"grok", r"deepseek", r"qwen",
                          r"sora", r"veo", r"imagen", r"opus", r"sonnet", r"haiku", r"gemma", r"phi-?\d\w*", r"nemotron", r"llms?",
                          r"weights", r"o\d(?:-\w+)?"])
AI_RESEARCH = compile_words([r"research\w*", r"papers?", r"stud(?:y|ies)", r"benchmarks?", r"breakthrough", r"interpretab\w+",
                             r"alignment", r"safety", r"datasets?", r"arxiv", r"scientists?", r"proofs?", r"evals?", r"evaluation"])
AI_APP = compile_words([r"apps?", r"tools?", r"agents?", r"agentic", r"assistants?", r"copilot", r"features?", r"plugins?", r"built with",
                        r"demos?", r"workflows?", r"browser", r"coding", r"code", r"robots?", r"robotics", r"games?", r"video", r"images?",
                        r"voice", r"music", r"search", r"glasses", r"devices?", r"api", r"sdk", r"how to", r"using", r"build\w*"])


AI_NAMED = compile_words([r"gpt[\w.-]*", r"claude", r"gemini[\w.-]*", r"llama[\w.-]*", r"mistral", r"grok[\w.-]*", r"deepseek[\w.-]*",
                          r"qwen[\w.-]*", r"sora[\w.-]*", r"veo[\w.-]*", r"imagen", r"opus", r"sonnet", r"haiku", r"fable", r"gemma[\w.-]*",
                          r"nemotron", r"o\d(?:-\w+)?",
                          # Çin laboratuvarları ve açık model aileleri
                          r"kimi[\w.-]*", r"glm[\w.-]*", r"chatglm[\w.-]*", r"minimax[\w.-]*", r"hailuo[\w.-]*", r"ernie[\w.-]*",
                          r"hunyuan[\w.-]*", r"doubao[\w.-]*", r"seedance[\w.-]*", r"seedream[\w.-]*", r"kling[\w.-]*", r"magi-?\d[\w.-]*",
                          r"baichuan[\w.-]*", r"internlm[\w.-]*", r"intern-?vl[\w.-]*", r"mimo[\w.-]*", r"longcat[\w.-]*", r"ling-[\w.-]+",
                          r"ring-[\w.-]+", r"step-?\d[\w.-]*", r"wan-?\d[\w.-]*", r"wan \d[\w.]*", r"yi-[\w.-]+", r"cogvideo\w*", r"cogview\w*",
                          r"vidu[\w.-]*", r"olmo[\w.-]*", r"tülu[\w.-]*", r"tulu[\w.-]*", r"granite[\w.-]*", r"devstral[\w.-]*",
                          r"codestral[\w.-]*", r"magistral[\w.-]*", r"mixtral[\w.-]*", r"pixtral[\w.-]*", r"phi-?\d[\w.-]*", r"flux[\w.-]*",
                          r"hidream[\w.-]*", r"smollm[\w.-]*", r"jamba[\w.-]*", r"lfm-?\d[\w.-]*", r"namazu", r"sarvam[\w.-]*",
                          r"hy\d[\w.-]*", r"joyai[\w.-]*"])
# Aile adı hemen ardından sürüm/numara (ör. Qwen4, GLM-5.4, Kimi K3, DeepSeek V4): fiil olmasa da model haberidir
AI_NAMEDNUM = re.compile(r"(?<![\w$])(?:gpt|claude|gemini|llama|grok|deepseek|qwen|veo|sora|gemma|kimi|glm|minimax|ernie|hunyuan|"
                         r"doubao|seedance|seedream|kling|magi|mimo|longcat|olmo|granite|devstral|mistral|wan|step|phi|flux|hy)"
                         r"[- ]?(?:[a-z]{1,2}[- ]?)?\d", re.I)
AI_LABS_RE = compile_words([r"openai", r"anthropic", r"google", r"deepmind", r"meta", r"xai", r"mistral", r"deepseek", r"alibaba",
                            r"baidu", r"tencent", r"bytedance", r"moonshot(?: ai)?", r"zhipu", r"z\.ai", r"minimax", r"nvidia",
                            r"microsoft", r"apple", r"amazon", r"ant group", r"inclusionai", r"xiaomi", r"meituan", r"sakana(?: ai)?",
                            r"cohere", r"ai2", r"allen ai", r"stepfun", r"01\.ai", r"kuaishou", r"sand\.ai", r"thinking machines",
                            r"hugging ?face", r"stability ai", r"black forest labs", r"runway", r"luma"])
AI_PARAMS = re.compile(r"(?<![\w.])\d+(?:\.\d+)?\s?[bt](?!\w)", re.I)  # parametre büyüklüğü: 30B, 1.5T
AI_VERSION = re.compile(r"\d+(?:\.\d+)+|\b\d+(?:b|k)\b|-\d\b", re.I)
AI_BUSINESS = compile_words([r"ipo", r"raises?", r"raised", r"funding", r"valuation", r"lawsuits?", r"sues?", r"sued", r"acquir\w+",
                             r"acquisition", r"deals?", r"billion", r"million", r"trillion", r"stake", r"layoffs?", r"regulat\w+",
                             r"policy", r"pledge", r"court", r"antitrust", r"shares?", r"investors?", r"ceo", r"revenue",
                             r"resign\w*", r"ouster", r"oust\w*", r"scandal\w*", r"board", r"investigat\w+", r"petition", r"congress",
                             r"democrats?", r"republicans?", r"senat\w+", r"startups?", r"vcs?", r"rivals?", r"successor", r"fired",
                             r"moratoriums?", r"backlash", r"founders?", r"executives?", r"execs?", r"tycoons?", r"turmoil", r"exit",
                             r"reinstate\w*", r"affairs?", r"drama", r"lobby\w*", r"tariffs?", r"export\w*", r"merger", r"probe",
                             r"funds?", r"invest\w*", r"unioniz\w+", r"government", r"head of", r"replace\w*", r"shutdown"])
AI_APP2 = compile_words([r"hands-on", r"camera", r"drones?", r"dj", r"operating system", r"desktop", r"phones?", r"wearables?",
                         r"chatbots?", r"creative", r"photoshop", r"editor", r"review", r"tested", r"i tried", r"gets new", r"built for",
                         r"powered", r"playlist", r"shopping", r"translate\w*", r"notebook\w*", r"introducing", r"can now", r"chatgpt",
                         r"wallet", r"pets?", r"tamagotchi", r"smart ?home", r"homeview", r"products?", r"uses ai", r"used ai",
                         r"now calls", r"photos?"])
# Yalnizca ad ve surum numarasi iceren basliklar arac surum duyurusudur ("datasette-llm 0.1a11")
AI_RELTITLE = re.compile(r"^[\w.-]+ v?\d+(?:\.\d+)+[\w.-]*$")
# Musteri hikayeleri: "... with OpenAI" gibi
AI_CASE = re.compile(r"\bwith\s+(?:openai|claude|gemini|chatgpt|copilot)\b|\bhow\s+\w+\s+(?:ships|uses|built|scales|runs)\b", re.I)
AI_TECH = compile_words([r"embeddings?", r"transformers?", r"attention", r"training", r"trained", r"inference", r"reasoning",
                         r"tokens?", r"tokeniz\w+", r"architectur\w+", r"neural", r"diffusion", r"reinforcement", r"explained",
                         r"from scratch", r"deep dive", r"tutorial", r"understanding", r"context window", r"prompt\w*", r"rag",
                         r"distill\w+", r"scaling", r"compute", r"gpus?", r"chips?", r"hallucinat\w+"])
AI_RESEARCH2 = compile_words([r"percent", r"outperform\w*", r"scores?", r"completes", r"solves?", r"discover\w*", r"findings?"])


AI_BENCH = compile_words([r"benchmarks?", r"leaderboards?", r"arena", r"swe-bench", r"arc-agi", r"evals?", r"evaluations?",
                          r"outperform\w*", r"beats", r"tops", r"sota", r"state-of-the-art", r"world #?1", r"scores?", r"ranks?",
                          r"ranking\w*", r"record"])
AI_OPEN = compile_words([r"open-?sourc\w*", r"open[- ]weights?", r"open models?", r"github", r"repos?", r"hugging ?face", r"local\w*",
                         r"self-hosted", r"ollama", r"llama\.cpp", r"on-device", r"fine-?tun\w+", r"quantiz\w+", r"gguf", r"library",
                         r"framework", r"toolkit"])
AI_SERVICE = compile_words([r"apis?", r"pricing", r"priced", r"enterprise", r"subscriptions?", r"plans?", r"tiers?", r"cloud",
                            r"for business", r"for teams", r"workspace", r"availability", r"generally available", r"rate limits?",
                            r"credits", r"platform", r"sdk", r"developers?", r"customers?"])


AI_REL = compile_words([r"ai", r"a\.i\.", r"aigc", r"llms?", r"models?", r"chatbots?", r"agents?", r"agentic", r"genai",
                        r"generative", r"neural", r"gpus?", r"robots?", r"humanoids?", r"robotics", r"machine learning",
                        r"inference", r"training", r"reasoning", r"multimodal", r"open-?sourc\w*", r"open[- ]weights?"])


AI_MONEY = compile_words([r"ipo", r"raises?", r"raised", r"funding", r"valuation", r"lawsuits?", r"sues?", r"sued", r"acquir\w+",
                          r"acquisition", r"layoffs?", r"antitrust", r"settlement", r"investors?"])


def ai_relevant(title):
    return bool(AI_REL.search(title) or AI_NAMED.search(title) or AI_NAMEDNUM.search(title))


def ai_topic(title):
    """Başlıktaki kelimelere göre kaba konu etiketi; yanılabilir."""
    # Para ve hukuk haberleri her durumda şirket/sektör: "Claude 5 launch sonrası değerleme" model haberi değildir
    if AI_MONEY.search(title):
        return "sektor"
    # Adı ve sürümüyle geçen model (Qwen4, GLM-5.4, Seedance 2.5...) çıkış ya da sıralama haberi: "million-token" gibi
    # sözcükler yüzünden şirket haberine düşmesin
    if AI_NAMEDNUM.search(title) and (AI_RELEASE.search(title) or AI_BENCH.search(title) or AI_OPEN.search(title)):
        return "model"
    if AI_BUSINESS.search(title):
        return "sektor"
    if AI_BENCH.search(title):
        return "benchmark"
    # Yalnızca genel "model" sözcüğü + "release/new" yetmez (ör. "release model", "AI models using light"):
    # ayrıca adı bilinen bir model, bir AI laboratuvarı ya da parametre büyüklüğü (30B, 750B) gerekir
    if (AI_NAMED.search(title) and (AI_RELEASE.search(title) or AI_VERSION.search(title) or AI_NAMEDNUM.search(title))) or \
            (AI_MODEL.search(title) and AI_RELEASE.search(title) and
             (AI_NAMED.search(title) or AI_PARAMS.search(title) or AI_LABS_RE.search(title))):
        return "model"
    if AI_OPEN.search(title) or AI_RELTITLE.match(title.strip()):
        return "acik"
    if AI_RESEARCH.search(title) or AI_RESEARCH2.search(title):
        return "arastirma"
    if AI_SERVICE.search(title) or AI_CASE.search(title):
        return "hizmet"
    if AI_APP.search(title) or AI_APP2.search(title):
        return "urun"
    if AI_TECH.search(title):
        return "arastirma"
    return "genel"


def read_ai_feed(feed):
    name, url, kind = feed
    now = time.time()
    items = []
    for title, link, ts, desc in parse_feed(fetch_head(url) if name in AI_HEAD_ONLY else fetch(url)):
        ts = min(ts or now, now)
        if now - ts > AI_MAX_AGE or SKIP_RE.search(title):
            continue
        if name in AI_FILTERED and not ai_relevant(title):
            continue
        items.append({"id": hashlib.sha1(link.encode("utf-8")).hexdigest()[:12], "title": title[:240], "url": link,
                      "source": name, "kind": kind, "official": kind == "resmi", "ts": int(ts), "topic": ai_topic(title), "n": 1, "desc": desc})
    return items


# AI haberlerinde aynı olayı yayınlar farklı sözcüklerle yazar; ortak özel adlar (şirket, model, kişi) ile eşleştirilir
AI_GENERIC = {"ai", "the", "a", "an", "how", "why", "what", "new", "this", "it", "is", "in", "on", "for", "with", "and", "to",
              "its", "your", "you", "we", "i", "here", "after", "now", "can", "will", "says", "report", "ceo", "us", "inc",
              "more", "first", "at", "of", "by", "as", "from", "be", "are", "has", "our", "my", "up", "no", "all", "big", "ainews"}


def ai_entities(title):
    t = re.sub(r"[‐-―−]", "-", title)
    toks = re.findall(r"[A-Za-z][\w.\-]*\d[\w.\-]*|[A-Z][\w\-]+", t)
    return {w.lower().strip(".-") for w in toks if w.lower() not in AI_GENERIC and len(w) > 1}


def ai_clusters(items):
    ents = [ai_entities(i["title"]) for i in items]
    keys = [impact.keywords(re.sub(r"[‐-―−]", "-", i["title"])) for i in items]
    parent = list(range(len(items)))

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    for a in range(len(items)):
        for b in range(a + 1, len(items)):
            if items[a]["source"] == items[b]["source"] or abs(items[a]["ts"] - items[b]["ts"]) > 36 * 3600:
                continue
            ce, ck = len(ents[a] & ents[b]), len(keys[a] & keys[b])
            if (ce >= 2 and ck >= 3) or (ce >= 1 and ck >= 4):
                parent[find(a)] = find(b)
    groups = {}
    for idx, item in enumerate(items):
        groups.setdefault(find(idx), []).append(item)
    return list(groups.values())


def merge_ai(fresh, previous):
    """Aynı haberi yazan yayınları tek satırda toplar; resmi duyuru varsa o öne alınır."""
    cutoff = time.time() - AI_MAX_AGE
    seen, pool = {}, []
    for item in fresh + [dict(i) for i in previous]:
        if item.get("ts", 0) < cutoff or item["id"] in seen or item.get("source") not in AI_KIND:
            continue
        item["topic"] = ai_topic(item["title"])
        seen[item["id"]] = item
        pool.append(item)
    old_n = {i["id"]: i.get("n", 1) for i in previous}
    out = []
    for group in ai_clusters(pool):
        group.sort(key=lambda i: i["ts"])
        lead = ([i for i in group if i.get("official")] or group)[0]
        names = []
        for i in group:
            for name in [i["source"]] + i.get("also", []):
                if name not in names:
                    names.append(name)
        lead["n"] = max(len(names), old_n.get(lead["id"], 1))
        lead["also"] = [x for x in names if x != lead["source"]][:4]
        out.append(lead)
    out.sort(key=lambda i: i["ts"], reverse=True)
    return out[:AI_MAX]


def load_previous():
    try:
        if PREV_URL:
            return json.loads(fetch(PREV_URL + "?t=" + str(int(time.time()))).decode("utf-8"))
        with open(OUT, encoding="utf-8") as fh:
            return json.load(fh)
    except Exception:
        return {}


def translate_event(title):
    if title in CAL_TR:
        return CAL_TR[title]
    m = re.match(r"FOMC Member (.+) Speaks$", title)
    if m:
        return "Fed üyesi " + m.group(1) + " konuşuyor"
    m = re.match(r"Fed Chair (.+) (Speaks|Testifies)$", title)
    if m:
        return "Fed Başkanı " + m.group(1) + (" konuşuyor" if m.group(2) == "Speaks" else " ifade veriyor")
    return ""


def read_calendar():
    rows = json.loads(fetch(CALENDAR_URL).decode("utf-8"))
    events = []
    for row in rows:
        if row.get("country") != "USD" or row.get("impact") not in ("High", "Medium", "Holiday"):
            continue
        ts = parse_date(row.get("date"))
        if ts is None:
            continue
        title = (row.get("title") or "").strip()
        events.append({
            "ts": int(ts),
            "title": title,
            "title_tr": translate_event(title),
            "impact": row.get("impact"),
            "forecast": row.get("forecast") or "",
            "previous": row.get("previous") or "",
        })
    events.sort(key=lambda e: e["ts"])
    return events


def load_log():
    try:
        if PREV_URL:
            return json.loads(fetch(PREV_URL.replace("news.json", "events_log.json") + "?t=" + str(int(time.time()))).decode("utf-8"))
        with open(os.path.join(os.path.dirname(OUT) or ".", "events_log.json"), encoding="utf-8") as fh:
            return json.load(fh)
    except Exception:
        return []


STATE_DIR = os.environ.get("STATE_DIR", "")


def cached(name, default):
    """Önbellekteki kopya (yayından bağımsız yedek durum)."""
    if not STATE_DIR:
        return default
    try:
        with open(os.path.join(STATE_DIR, name), encoding="utf-8") as fh:
            return json.load(fh)
    except Exception:
        return default


def load_side(name, default):
    """news.json ile aynı yerde duran yardımcı dosyayı (önceki yayından ya da diskten) okur."""
    try:
        if PREV_URL:
            return json.loads(fetch(PREV_URL.replace("news.json", name) + "?t=" + str(int(time.time()))).decode("utf-8"))
        with open(os.path.join(os.path.dirname(OUT) or ".", name), encoding="utf-8") as fh:
            return json.load(fh)
    except Exception:
        return default


def main():
    prev = load_previous()
    prev_log = load_log()
    known_ids = {e.get("id") for e in prev_log}
    prev_log = prev_log + [e for e in cached("events_log.json", []) if isinstance(e, dict) and e.get("id") not in known_ids]
    errors = []
    fresh = []
    with ThreadPoolExecutor(max_workers=10) as pool:
        futures = [(feed, pool.submit(read_feed, feed)) for feed in FEEDS]
        for feed, fut in futures:
            try:
                fresh.extend(fut.result())
            except Exception as exc:
                errors.append(feed[0])
                print("HATA", feed[0], repr(exc)[:160], file=sys.stderr)

    ai_fresh = []
    with ThreadPoolExecutor(max_workers=8) as pool:
        for feed, fut in [(f, pool.submit(read_ai_feed, f)) for f in AI_FEEDS]:
            try:
                ai_fresh.extend(fut.result())
            except Exception as exc:
                errors.append("AI: " + feed[0])
                print("HATA AI", feed[0], repr(exc)[:160], file=sys.stderr)
    ai = merge_ai(ai_fresh, prev.get("ai", []))
    print("ai gündemi:", len(ai), "yeni çekilen:", len(ai_fresh))

    cutoff = time.time() - MAX_AGE_HOURS * 3600
    merged = {}
    seen_titles = set()
    # Yeni gelenler önce: aynı haber iki kez görünürse güncel etiketler kalır
    for item in fresh + list(prev.get("items", [])):
        key = re.sub(r"\W+", "", item.get("title", "").lower())[:80]
        if item.get("ts", 0) < cutoff or item["id"] in merged or key in seen_titles:
            continue
        merged[item["id"]] = item
        seen_titles.add(key)
    items = sorted(merged.values(), key=lambda i: i["ts"], reverse=True)[:MAX_ITEMS]
    items = [i for i in items if i["source"] in OUTLET and not SKIP_RE.search(i["title"])]
    for item in items:
        item["outlet"] = OUTLET[item["source"]]
        item["official"] = item["outlet"] in OFFICIAL
    markets_path = os.path.join(os.path.dirname(OUT) or ".", "markets.json")
    # Aynı hikâye turlar arasında aynı kimliği korur (kayıt ve bildirimde tekrar olmasın)
    now = time.time()
    prev_stories = {}
    for e in prev_log:
        if e.get("story") and now - e.get("ts", 0) < 72 * 3600:
            old = prev_stories.get(e["story"])
            if not old or e["ts"] > old[1]:
                prev_stories[e["story"]] = (e["id"], e["ts"])
    events = impact.analyze(items, markets_path, prev_stories)
    for item in items:
        # "Önemli" rozeti yalnızca A seviye kaynağa ya da birden çok kaynağın teyidine verilir
        item["hot"] = bool(HOT_RE.search(item["title"])) and (item.get("tier") == "A" or item["conf"] >= 2)
    now = time.time()
    # Panelde: orta ve yüksek önemli hikâyeler (son haberi 48 saat içinde), önem sırasıyla
    top = [e for e in events if e["score"] >= 45 and now - e["last"] <= 48 * 3600][:8]

    # Olay kaydı: hikâye başına tek kayıt; yeni haber gelince güncellenir (karne ve "sonra ne oldu" için)
    log = {e["id"]: e for e in prev_log}
    for e in events:
        if e["score"] < 45:
            continue
        rec = log.get(e["id"]) or {"id": e["id"], "ts": e["ts"]}
        rec.update({"story": e["story"], "type": e["type"], "title": e["title"], "assets": e["assets"], "cat": e["cat"],
                    "score": max(rec.get("score", 0), e["score"]), "n": max(rec.get("n", 0), e["n"]), "ts": min(rec["ts"], e["ts"])})
        rec["lvl"] = impact.level_of(rec["score"])[0]
        log[e["id"]] = rec
    log_out = sorted(log.values(), key=lambda e: e["ts"])[-3000:]
    try:
        karne = impact.karne(log_out, impact.Prices(markets_path).candles("BTC", "1h", 1000), now)
    except Exception as exc:
        karne = None
        print("HATA karne", repr(exc)[:160], file=sys.stderr)

    try:
        calendar = read_calendar()
    except Exception as exc:
        errors.append("Ekonomik takvim")
        print("HATA takvim", repr(exc)[:160], file=sys.stderr)
        calendar = prev.get("calendar", [])

    out = {"updated": int(time.time()), "items": items, "events": top, "calendar": calendar, "ai": ai, "errors": errors,
           "karne": karne}
    os.makedirs(os.path.dirname(OUT) or ".", exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as fh:
        json.dump(out, fh, ensure_ascii=False, separators=(",", ":"))
    with open(os.path.join(os.path.dirname(OUT) or ".", "events_log.json"), "w", encoding="utf-8") as fh:
        json.dump(log_out, fh, ensure_ascii=False, separators=(",", ":"))
    print("olay:", len(top), "kayıt:", len(log_out))

    # Telefona bildirim: gönderilenler tekrar gitmesin diye küçük bir durum dosyası tutulur
    state = load_side("notify_state.json", {})
    # Yayındaki durum ile önbellekteki durum birleştirilir; hangisi daha yeniyse o geçerli olur
    merged_sent = state.setdefault("sent", {})
    for key, when in (cached("notify_state.json", {}).get("sent") or {}).items():
        if isinstance(when, (int, float)) and when > merged_sent.get(key, 0):
            merged_sent[key] = int(when)
    # Turlar arasındaki fiyat izleyicisi bildirim gönderdiyse zamanı buradan gelir ("p:BTC=1731230000,...")
    for part in os.environ.get("PRICE_SENT", "").split(","):
        m = re.match(r"^([ptlm]:([A-Z]{2,10})(?::[a-z0-9]{1,12})?)=(\d{10})$", part.strip())
        if m and m.group(2) in notify.PRICE_RULES and int(m.group(3)) <= time.time() + 60:
            sent = state.setdefault("sent", {})
            sent[m.group(1)] = max(int(m.group(3)), sent.get(m.group(1), 0))
    try:  # RENDER sinyal pilotu: durum dosyasını yazar, durum değiştiyse bildirim gider
        signal = signals.build(os.path.join(os.path.dirname(OUT) or ".", "signals.json"))
    except Exception as exc:
        signal = None
        print("HATA sinyal", repr(exc)[:160], file=sys.stderr)
    state = notify.run(events, calendar, impact.Prices(markets_path), state, signal)
    with open(os.path.join(os.path.dirname(OUT) or ".", "notify_state.json"), "w", encoding="utf-8") as fh:
        json.dump(state, fh, separators=(",", ":"))
    print("haber:", len(items), "yeni çekilen:", len(fresh), "takvim:", len(calendar), "hata:", errors)
    if not items:
        sys.exit(1)


if __name__ == "__main__":
    main()
