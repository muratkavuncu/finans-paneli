"""Haber kümeleme, etki puanı ve "tipik etki" kural kitabı.

Puan (0-100) beş parçadan oluşur:
  olay türü (0-40) + teyit (0-25) + yayılma hızı (0-10) + kapsam (0-10) + ölçülen piyasa tepkisi (0-15)

"Tipik etki" listeleri, olay türlerinin geçmişte çoğunlukla nasıl fiyatlandığına dair genel
kabullerdir; tahmin ya da tavsiye değildir. Piyasa beklentiyi önceden fiyatladıysa tersi görülebilir.
"""
import hashlib
import json
import re
import urllib.request
from collections import defaultdict

UA = "Mozilla/5.0 (compatible; finans-paneli/1.0)"
BINANCE = "https://data-api.binance.vision/api/v3/klines?symbol=%sUSDT&interval=5m&limit=1000"

STOP = set("""the a an and or of to in on for with from at by as is are was be its it this that after over into amid
new says say will has have had not more than up down out about what why how when who you your their his her our
bir ve ile için bu da de mi den dan olarak göre daha çok""".split())

COIN_TAGS = ["BTC", "ETH", "SOL", "RENDER", "XRP", "BNB", "DOGE"]
COMPANIES = {  # görünen ad -> (kalıp, hisse kodu)
    "Nvidia": (r"nvidia", "NVDA"), "Apple": (r"apple", "AAPL"), "Microsoft": (r"microsoft", "MSFT"),
    "Alphabet": (r"google|alphabet", "GOOGL"), "Amazon": (r"amazon", "AMZN"), "Meta": (r"meta", "META"),
    "Tesla": (r"tesla", "TSLA"), "AMD": (r"amd", "AMD"), "TSMC": (r"tsmc|taiwan semiconductor", "TSM"),
    "OpenAI": (r"openai", None), "Coinbase": (r"coinbase", None), "Binance": (r"binance", None),
    "Strategy": (r"microstrategy|mstr|saylor", None),
}
COMPANY_RE = {name: re.compile(r"(?<![\w$])(?:" + pat + r")(?!\w)", re.I) for name, (pat, _) in COMPANIES.items()}

V = "{varlık}"


def words(*alts):
    return re.compile(r"(?<![\w$])(?:" + "|".join(alts) + r")(?!\w)", re.I)


def both(first, second):
    """Başlıkta iki grubun da geçmesini ister (sıra önemsiz)."""
    a = r"(?<![\w$])(?:" + "|".join(first) + r")(?!\w)"
    b = r"(?<![\w$])(?:" + "|".join(second) + r")(?!\w)"
    return re.compile(r"(?=.*" + a + r")(?=.*" + b + r")", re.I | re.S)


INFL = [r"cpi", r"inflation", r"enflasyon\w*", r"tüfe", r"pce"]
FED = [r"fed", r"fomc", r"federal reserve", r"federal open market committee", r"powell"]
ETF = [r"etfs?"]
EARN = [r"earnings", r"results", r"revenue", r"profit", r"guidance", r"bilanço\w*", r"q[1-4]"]
REGULATOR = [r"sec", r"cftc", r"doj", r"regulators?", r"justice department", r"spk", r"masak"]

# Sıra önemli: özel olanlar önce. w = olay türü ağırlığı (0-40), wide = tüm piyasayı etkiler
PLAYBOOK = [
    dict(id="fed_cut", label="Faiz indirimi sinyali", w=38, wide=True,
         rx=words(r"rate cuts?", r"cuts? (?:interest )?rates", r"cut rates", r"dovish", r"faiz indirim\w*", r"faiz indir\w+"),
         up=["Teknoloji", "Kripto", "Altın"], down=["Dolar"],
         why="Düşük faiz riskli varlıklara ilgiyi artırır ve doları zayıflatır."),
    dict(id="fed_hike", label="Faiz artışı sinyali", w=38, wide=True,
         rx=words(r"rate hikes?", r"hikes? rates", r"raises? rates", r"hawkish", r"faiz art[ıi]r\w+", r"faiz artış\w*"),
         up=["Dolar"], down=["Teknoloji", "Kripto", "Altın"],
         why="Yüksek faiz parayı riskli varlıklardan tahvile ve dolara çeker."),
    dict(id="infl_hot", label="Enflasyon beklentinin üstünde", w=36, wide=True,
         rx=both(INFL, [r"hotter", r"higher than expected", r"above expectations?", r"accelerat\w+", r"jumps?", r"surges?",
                        r"beklenti\w* üzerinde", r"beklenti\w* üstünde", r"hızlan\w+"]),
         up=["Dolar"], down=["Teknoloji", "Kripto"],
         why="Yüksek enflasyon faiz indirimi beklentisini erteler."),
    dict(id="infl_cool", label="Enflasyon beklentinin altında", w=36, wide=True,
         rx=both(INFL, [r"cools?", r"cooled", r"eases?", r"slows?", r"lower than expected", r"below expectations?",
                        r"beklenti\w* altında", r"yavaşla\w+", r"geriled\w+"]),
         up=["Teknoloji", "Kripto", "Altın"], down=["Dolar"],
         why="Düşen enflasyon faiz indirimi beklentisini güçlendirir."),
    dict(id="fed", label="Fed gündemi", w=28, wide=True, rx=words(*FED),
         up=[], down=[], why="Yön, mesajın beklentiye göre şahin mi güvercin mi olduğuna bağlı."),
    dict(id="infl", label="Enflasyon verisi", w=28, wide=True, rx=words(*INFL),
         up=[], down=[], why="Yön, verinin beklentinin üstünde mi altında mı geldiğine bağlı."),
    dict(id="jobs", label="İstihdam verisi", w=24, wide=True,
         rx=words(r"jobs report", r"payrolls", r"unemployment", r"jobless claims", r"istihdam", r"işsizlik"),
         up=[], down=[], why="Güçlü istihdam faiz indirimini erteleyebilir; yön beklentiye bağlı."),
    dict(id="geo", label="Jeopolitik gerilim", w=32, wide=True,
         rx=words(r"declares? war", r"war (?:in|on|with|against) (?!drugs|talent|inflation|crypto|cash)\w+", r"invasion", r"invades?",
                  r"invaded", r"missile (?:strikes?|attacks?)", r"airstrikes?", r"military (?:strikes?|action|operation)s?",
                  r"savaş ilan\w*", r"füze saldırı\w*", r"hava saldırı\w*", r"askeri operasyon\w*", r"işgal et\w+"),
         up=["Altın", "Petrol", "Dolar"], down=["Teknoloji", "Kripto"],
         why="Belirsizlik parayı güvenli limanlara iter."),
    dict(id="tariff", label="Gümrük vergisi / ticaret savaşı", w=30, wide=True,
         rx=words(r"tariffs?", r"trade war", r"gümrük vergi\w*", r"ticaret savaş\w*"),
         up=["Altın"], down=["Teknoloji", "Yarı iletkenler", "Kripto"],
         why="Ticaret engelleri maliyeti artırır, risk iştahını düşürür."),
    dict(id="chip_export", label="Çip ihracat kısıtlaması", w=32, wide=False,
         rx=both([r"export", r"sanctions?", r"ban", r"bans", r"curbs?", r"restrictions?", r"ihracat", r"yasak\w*"],
                 [r"chips?", r"semiconductors?", r"nvidia", r"gpus?", r"çip\w*"]),
         up=[], down=["Yarı iletkenler", "Nvidia", "AMD"],
         why="Satış yapılabilecek pazar daralır."),
    dict(id="hack", label="Hack / güvenlik açığı", w=32, wide=False,
         rx=words(r"hack\w*", r"exploit\w*", r"stolen", r"drained", r"breach\w*", r"heist", r"çalın\w+", r"siber saldırı\w*"),
         up=[], down=[V, "Kripto (kısa vade)"],
         why="Güven sarsılır; çalınan varlıklar satış baskısı yaratabilir."),
    dict(id="collapse", label="İflas / çekim durdurma", w=36, wide=False,
         rx=words(r"bankrupt\w*", r"insolven\w+", r"collaps\w+", r"halts? withdrawals?", r"chapter 11", r"iflas\w*"),
         up=[], down=[V, "Kripto"],
         why="Bulaşma korkusu sektör geneline yayılabilir."),
    dict(id="etf_no", label="ETF reddi / ertelemesi", w=28, wide=False,
         rx=both(ETF, [r"reject\w*", r"delay\w*", r"den(?:y|ies|ied)", r"postpon\w+", r"ertele\w+", r"redded\w+"]),
         up=[], down=[V], why="Beklenen kurumsal talep ertelenir."),
    dict(id="etf_yes", label="ETF onayı / başlangıcı", w=30, wide=False,
         rx=both(ETF, [r"approv\w+", r"launch\w*", r"green ?lights?", r"debuts?", r"wins?", r"onay\w*"]),
         up=[V, "Kripto"], down=[], why="Kurumsal yatırımcının erişimi kolaylaşır."),
    dict(id="etf_flow", label="ETF para akışı", w=18, wide=False, rx=both(ETF, [r"inflows?", r"outflows?", r"giriş\w*", r"çıkış\w*"]),
         up=[], down=[], why="Giriş alım baskısı, çıkış satış baskısı demektir; yön habere bağlı."),
    dict(id="reg_bad", label="Düzenleyici baskı", w=28, wide=False,
         rx=both(REGULATOR + [r"court", r"judge", r"senate", r"congress"],
                 [r"sues?", r"sued", r"charges?", r"lawsuit", r"crackdown", r"fines?", r"probes?", r"investigat\w+", r"subpoena\w*",
                  r"bans?", r"ceza\w*", r"dava\w*", r"soruşturma\w*"]),
         up=[], down=[V], why="Hukuki risk ve belirsizlik değerlemeyi baskılar."),
    dict(id="reg_good", label="Olumlu düzenleme adımı", w=26, wide=False,
         rx=words(r"trust charter", r"wins? approval", r"regulatory approval", r"gets? license", r"granted license", r"legal tender",
                  r"strategic reserve", r"bill passes", r"signs? (?:\w+ )?bill", r"clarity act", r"lisans ald\w+"),
         up=[V, "Kripto"], down=[], why="Hukuki belirsizlik azalır, kurumsal katılım kolaylaşır."),
    dict(id="ai_capex", label="Büyük AI / veri merkezi yatırımı", w=26, wide=False,
         rx=both([r"data cent(?:er|re)s?", r"ai", r"chips?", r"gpus?", r"compute", r"veri merkez\w+"],
                 [r"\$\d[\d.,]* ?(?:billion|bn|trillion)", r"capex", r"invest(?:s|ing|ment)?", r"spending", r"yatırım\w*"]),
         up=["Yarı iletkenler", "Veri merkezi ve enerji", "AI tokenları (dolaylı)"], down=[],
         why="AI harcaması çip, sunucu ve enerji talebine doğrudan yansır."),
    dict(id="ceo", label="Yönetim krizi", w=24, wide=False,
         rx=both([r"ceo", r"chief executive", r"founder", r"board"],
                 [r"resigns?", r"steps? down", r"ousted", r"fired", r"investigat\w+", r"probes?", r"scandal", r"affair", r"arrest\w*"]),
         up=[], down=[V], why="Liderlik belirsizliği yatırımcı güvenini zedeler."),
    dict(id="earn_bad", label="Zayıf bilanço / beklenti", w=24, wide=False,
         rx=both(EARN, [r"miss\w*", r"falls? short", r"disappoint\w*", r"warns?", r"cuts? (?:guidance|forecast|outlook)", r"slump\w*", r"plung\w+"]),
         up=[], down=[V, "Sektördeki benzer şirketler"], why="Kazanç beklentisi aşağı çekilir."),
    dict(id="earn_good", label="Güçlü bilanço / beklenti", w=24, wide=False,
         rx=both(EARN, [r"beats?", r"tops?", r"record", r"raises? (?:guidance|forecast|outlook)", r"surg\w+", r"soar\w*", r"jumps?"]),
         up=[V, "Sektördeki benzer şirketler"], down=[], why="Kazanç beklentisi yukarı çekilir."),
    dict(id="earn", label="Bilanço", w=18, wide=False, rx=words(r"earnings", r"quarterly results", r"bilanço\w*"),
         up=[], down=[], why="Yön, sonuçların beklentiyi aşıp aşmadığına bağlı."),
    dict(id="etf", label="ETF gündemi", w=18, wide=False, rx=words(*ETF),
         up=[], down=[], why="Yön, haberin onay mı, ret mi, para girişi mi olduğuna bağlı."),
    dict(id="selloff", label="Sert satış / likidasyon", w=24, wide=False,
         rx=words(r"crash\w*", r"plung\w+", r"sell-?off", r"liquidat\w+", r"tumbl\w+", r"çök\w+", r"sert düş\w+"),
         up=[], down=[], why="Olayın kendisi bir fiyat hareketi; devamı kaldıracın ne kadar temizlendiğine bağlı."),
    dict(id="ath", label="Rekor seviye", w=20, wide=False,
         rx=words(r"all-time high", r"record high", r"new high", r"rekor kır\w+", r"tüm zamanların en yükseğ\w+"),
         up=[], down=[], why="Olayın kendisi bir fiyat hareketi; momentum sürebilir ya da kâr satışı gelebilir."),
    dict(id="treasury", label="Kurumsal alım", w=14, wide=False,
         rx=both([r"buys?", r"bought", r"acquires?", r"adds?", r"purchas\w+", r"satın al\w+"], [r"bitcoin", r"btc", r"ether(?:eum)?", r"eth"]),
         up=[V], down=[], why="Kurumsal talep arzı sıkıştırır; tek başına etkisi genelde sınırlıdır."),
]
PLAY = {p["id"]: p for p in PLAYBOOK}
RENDER_PLAY = dict(id="render", label="RENDER haberi", w=8, wide=False, up=[], down=[],
                   why="RENDER ile doğrudan ilgili haber; etkisinin yönü içeriğe bağlı.")

# Aynı olayda zıt yönlü iki kalıp birden tutuyorsa yön verilmez, genel türe düşülür
OPPOSITES = {"infl_hot": ("infl_cool", "infl"), "infl_cool": ("infl_hot", "infl"),
             "fed_cut": ("fed_hike", "fed"), "fed_hike": ("fed_cut", "fed"),
             "earn_good": ("earn_bad", "earn"), "earn_bad": ("earn_good", "earn"),
             "etf_yes": ("etf_no", "etf"), "etf_no": ("etf_yes", "etf")}
# Kural kitabı ABD verisine göre yazıldı; başka ülke verisinde yön verilmez ve ağırlık yarıya iner
US_ONLY = {"infl_hot", "infl_cool", "infl", "fed_cut", "fed_hike", "jobs"}
FOREIGN = words(r"china\w*", r"chinese", r"japan\w*", r"euro(?:zone|pe\w*)?", r"ecb", r"uk", r"u\.k\.", r"brit\w+", r"german\w*",
                r"india\w*", r"turkey", r"turkish", r"türkiye\w*", r"tcmb", r"korea\w*", r"canad\w+", r"australia\w*", r"brazil\w*",
                r"çin\w*", r"boj", r"boe", r"bank of (?:england|japan|canada|korea|israel|russia|mexico)", r"rba", r"rbnz", r"pboc",
                r"snb", r"riksbank", r"norges", r"norw\w+", r"swed\w+", r"swiss", r"switzerland", r"denmark", r"danish", r"franc\w+",
                r"french", r"ital\w+", r"spain", r"spanish", r"poland", r"polish", r"russia\w*", r"mexic\w+", r"argentin\w+",
                r"indonesia\w*", r"new zealand", r"south africa\w*", r"nigeria\w*", r"egypt\w*", r"israel\w*", r"hong kong",
                r"singapore", r"thai\w*", r"vietnam\w*", r"philippin\w+", r"malaysia\w*", r"pakistan\w*", r"saudi", r"hungar\w+",
                r"czech", r"romania\w*", r"chile\w*", r"colombia\w*", r"peru\w*", r"ireland", r"irish", r"dutch", r"netherlands",
                r"belgi\w+", r"austria\w*", r"portug\w+", r"gree(?:ce|k)", r"almanya\w*", r"japonya\w*", r"ingiltere\w*",
                r"avrupa\w*", r"rusya\w*", r"hindistan\w*", r"amb", r"lagarde",
                # Küçük ve gelişmekte olan ekonomiler, Avrupa merkez bankacıları, Türkçe ülke adları
                r"zambia\w*", r"zambiya\w*", r"kenya\w*", r"ghana\w*", r"ethiopia\w*", r"uganda\w*", r"tanzania\w*",
                r"angola\w*", r"morocc\w+", r"kazakh\w*", r"ukrain\w+", r"sri lanka\w*", r"bangladesh\w*", r"kuwait\w*",
                r"qatar\w*", r"uae", r"emirat\w+", r"iceland\w*", r"turkiye", r"nagel", r"bundesbank", r"villeroy",
                r"schnabel", r"fransa\w*", r"ispanya\w*", r"italya\w*", r"kanada\w*", r"avustralya\w*",
                r"kore\w*", r"brezilya\w*", r"meksika\w*", r"arjantin\w*", r"isviçre\w*", r"isveç\w*", r"norveç\w*",
                r"polonya\w*", r"macaristan\w*", r"mısır\w*", r"endonezya\w*", r"güney afrika\w*", r"hollanda\w*",
                r"belçika\w*", r"avusturya\w*", r"portekiz\w*", r"yunanistan\w*", r"nijerya\w*", r"israil\w*",
                r"suudi\w*", r"ukrayna\w*", r"euro bölgesi\w*")
# Olayın kendisi değil, yorumu ya da ön izlemesi olan başlıklar
PREVIEW = words(r"ahead of", r"await\w*", r"braces?", r"bracing", r"markets wrap", r"öncesi\w*", r"odaklan\w+",
                r"bekleniyor", r"bekliyor", r"week ahead", r"what to watch", r"what to expect", r"here.s what", r"what (?:do )?we know", r"explained",
                r"preview", r"things to know", r"should you", r"opinion", r"analysis", r"haftaya bakış", r"neler bekleniyor")
REACT_HOURS = 3


def keywords(title):
    return {w for w in re.findall(r"[\w$]+", title.lower()) if len(w) > 2 and w not in STOP}


def clusters(items):
    """Aynı olayı anlatan haberleri gruplar (36 saat içinde, ortak anahtar kelimelere göre)."""
    keys = [keywords(i["title"]) for i in items]
    parent = list(range(len(items)))

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    for a in range(len(items)):
        for b in range(a + 1, len(items)):
            if abs(items[a]["ts"] - items[b]["ts"]) > 36 * 3600 or not keys[a] or not keys[b]:
                continue
            common = len(keys[a] & keys[b])
            if common >= 4 and common / min(len(keys[a]), len(keys[b])) >= 0.6:
                parent[find(a)] = find(b)
    groups = defaultdict(list)
    for idx, item in enumerate(items):
        groups[find(idx)].append(item)
    return list(groups.values())


def fetch_json(url, timeout=20):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read(5 * 1024 * 1024).decode("utf-8"))


class Prices:
    """Tepki ölçümü için fiyat serileri: kripto Binance'ten, hisse/endeks markets.json'dan."""

    def __init__(self, markets_path):
        self.cache = {}
        try:
            with open(markets_path, encoding="utf-8") as fh:
                self.markets = json.load(fh).get("symbols", {})
        except Exception:
            self.markets = {}

    def series(self, key):
        if key not in self.cache:
            try:
                if key in self.markets:
                    self.cache[key] = [(b[0], b[4]) for b in self.markets[key]["bars"]]
                else:
                    self.cache[key] = [(int(r[0] / 1000), float(r[4])) for r in fetch_json(BINANCE % key)]
            except Exception:
                self.cache[key] = []
        return self.cache[key]

    def candles(self, key, interval="1h", limit=1000):
        """Kripto için mum listesi: (zaman, açılış, yüksek, düşük, kapanış). Alınamazsa boş."""
        ckey = key + ":" + interval
        if ckey not in self.cache:
            try:
                url = BINANCE.replace("interval=5m&limit=1000", "interval=%s&limit=%d" % (interval, limit)) % key
                self.cache[ckey] = [(int(r[0] / 1000), float(r[1]), float(r[2]), float(r[3]), float(r[4])) for r in fetch_json(url)]
            except Exception:
                self.cache[ckey] = []
        return self.cache[ckey]

    def react(self, key, ts):
        """Olaydan sonraki REACT_HOURS saatteki hareket ve bunun olağan hareketin kaç katı olduğu.

        Dönüş: (yüzde, pencere doldu mu, kat) ya da None. Kat: aynı süredeki tipik (medyan) mutlak hareketin katı.
        Kripto 7/24 ölçülür. Hisse ve endekste yalnızca olay seans içindeyse ölçülür; gece ve hafta sonu boşluğu
        habere yazılmaz.
        """
        data = self.series(key)
        if len(data) < 20:
            return None
        step = min(data[i + 1][0] - data[i][0] for i in range(len(data) - 1)) or 300
        span = max(1, int(REACT_HOURS * 3600 / step))
        base = None
        for idx, (t, _) in enumerate(data):
            if t > ts:
                break
            base = idx
        if base is None:
            return None
        stock = key in self.markets
        if stock and ts - data[base][0] > step:
            return None  # olay anında seans kapalıydı
        end = min(base + span, len(data) - 1)
        if end == base:
            return None
        if stock and data[end][0] - data[base][0] > span * step + 3600:
            end = base + next((k for k in range(1, end - base + 1) if data[base + k][0] - data[base + k - 1][0] > step * 2), end - base + 1) - 1
            if end <= base:
                return None
        pct = (data[end][1] / data[base][1] - 1) * 100
        moves = []
        for i in range(0, len(data) - span):
            if stock and data[i + span][0] - data[i][0] > span * step + 60:
                continue  # seans arası boşluk içeren pencere taban hesabına girmez
            moves.append(abs(data[i + span][1] / data[i][1] - 1) * 100)
        moves.sort()
        typical = moves[len(moves) // 2] if moves else 0
        x = round(abs(pct) / typical, 1) if typical > 0 else None
        return round(pct, 2), end - base >= span, x

    def move(self, key, ts):
        """Olaydan sonraki ilk REACT_HOURS saatteki yüzde değişim: (yüzde, pencere doldu mu) ya da None.

        Piyasa kapalıyken gelen haberde ölçüm, açılıştan sonraki ilk mumlarla yapılır.
        """
        data = self.series(key)
        base = None
        for idx, (t, _) in enumerate(data):
            if t > ts:
                break
            base = idx
        if base is None or len(data) < 3:
            return None
        step = min(data[i + 1][0] - data[i][0] for i in range(len(data) - 1)) or 300
        span = max(1, int(REACT_HOURS * 3600 / step))
        end = min(base + span, len(data) - 1)
        if end == base:
            return None
        return round((data[end][1] / data[base][1] - 1) * 100, 2), end - base >= span


# ---------------- Etki sistemi (sürüm 2) ----------------
# Olay = hikâye: aynı tür ailesi ve aynı ana özne 48 saat boyunca tek olaydır; yeni haber gelince olay güncellenir.
# Önem (0-100 ve Yüksek/Orta/Düşük): olay türü + bağımsız yayın sayısı + büyük yayın teyidi + resmi kaynak + hız.
# Piyasa tepkisi önemden ayrıdır: olaydan sonraki hareketin olağan hareketin kaç katı olduğu.
FAMILY = {"fed_cut": "fed", "fed_hike": "fed", "fed": "fed", "infl_hot": "infl", "infl_cool": "infl", "infl": "infl",
          "earn_good": "earn", "earn_bad": "earn", "earn": "earn", "etf_yes": "etf", "etf_no": "etf", "etf": "etf",
          "etf_flow": "etf", "reg_bad": "reg", "reg_good": "reg"}
US_TERMS = words(r"fed", r"fomc", r"powell", r"federal reserve", r"american", r"america", r"abd", r"treasury", r"waller",
                 r"williams", r"jefferson", r"bowman", r"barr", r"goolsbee", r"kashkari", r"logan", r"hammack", r"daly", r"musalem",
                 r"schmid", r"bostic", r"harker", r"collins", r"barkin", r"miran", r"warsh", r"hassett", r"bls", r"wall street",
                 r"nasdaq", r"s&p", r"dow", r"white house", r"trump")
US_CS = re.compile(r"(?<![\w$])(?:US|U\.S\.|USA|U\.S)(?![\w])")
GLOBAL_RATES = dict(id="global_rates", label="Küresel faiz gündemi", w=16, wide=True, up=[], down=[],
                    why="Kaynağı belli bir merkez bankası değil; tek başına piyasaya etkisi genelde sınırlıdır.")
EXPLAINER = words(r"what to know", r"everything (?:we|you) (?:know|need to know)", r"what we know", r"what do we know",
                  r"explainer", r"explained", r"the big picture", r"how .{1,40} could", r"why .{1,40} matters", r"q&a",
                  r"bilmeniz gereken\w*", r"neler biliniyor", r"why", r"neden", r"could", r"might", r"podcast", r"newsletter")
NOUN_STOP = set("""The A An And Or Of To In On For With From At By As After Before Over Into Amid Why How What When Who Is Are
Was Be It This That New Says Say Will Has Have Its Than Up Down Out About More Report Reports Breaking Update Live Analysis
Opinion Exclusive Watch Video Podcast Daily Weekly Today Here December November October January February March April May
June July August September Monday Tuesday Wednesday Thursday Friday Saturday Sunday US U.S. AI CEO""".split())
LEVELS = [(65, "yuksek", "Yüksek önem"), (45, "orta", "Orta önem"), (0, "dusuk", "Düşük önem")]


def level_of(score):
    return next((k, label) for floor, k, label in LEVELS if score >= floor)


def proper_noun(titles):
    """Başlıklarda en sık geçen özel ad (cümle başı hariç): hikâyenin öznesi."""
    count = defaultdict(int)
    for t in titles:
        for idx, w in enumerate(re.findall(r"[A-Za-zÇĞİÖŞÜçğıöşü][\w.&-]+", t)):
            if idx == 0 or not w[0].isupper() or w in NOUN_STOP or len(w) < 3:
                continue
            count[w.strip(".").lower()] += 1
    if not count:
        return ""
    best = max(count.items(), key=lambda kv: kv[1])
    return best[0] if best[1] >= 1 else ""


def classify(group):
    """Bir haber grubunun türünü, öznesini ve hikâye anahtarını çıkarır."""
    titles = [i["title"] for i in group]
    best, best_hits = None, 0
    for play in PLAYBOOK:
        hits = sum(1 for t in titles if play["rx"].search(t))
        if hits > best_hits:
            best, best_hits = play, hits
    if best and best["id"] in OPPOSITES:
        other, generic = OPPOSITES[best["id"]]
        if any(PLAY[other]["rx"].search(t) for t in titles):
            best = PLAY[generic]
    foreign = bool(best and best["id"] in US_ONLY and any(FOREIGN.search(t) for t in titles))
    # Fed/enflasyon/istihdam türü yalnızca ABD bağlamı varsa: "merkez bankaları faiz artırıyor" küresel gündemdir
    if best and best["id"] in US_ONLY and not foreign and not any(US_TERMS.search(t) or US_CS.search(t) for t in titles):
        best = GLOBAL_RATES
    need = max(1, (len(group) + 1) // 2)
    counts = {}
    for coin in COIN_TAGS:
        counts[coin] = sum(1 for i in group if coin in i["tags"])
    for name, rx in COMPANY_RE.items():
        counts[name] = sum(1 for t in titles if rx.search(t))
    assets = sorted([k for k, v in counts.items() if v >= need], key=lambda k: -counts[k])
    if best is None:
        key = None
    else:
        fam = FAMILY.get(best["id"], best["id"])
        if foreign:
            key = fam + "|abd-disi"
        elif best is GLOBAL_RATES:
            key = None  # kaynağı belirsiz faiz/enflasyon haberleri tek torbada birleştirilmez
        elif best["wide"] and not assets:
            key = fam + "|" + ("abd" if best["id"] in US_ONLY or fam == "fed" else "genel")
        elif assets:
            key = fam + "|" + assets[0].lower()
        else:
            key = None  # öznesi belirsiz şirket/kripto haberi: başka kümeyle birleştirilmez
    return {"best": best, "foreign": foreign, "assets": assets, "key": key, "size": len(group)}


def loose_key(best, titles):
    """Birleştirilmeyen kümenin turlar arası kararlı anahtarı: tür + en sık iki anahtar kelime."""
    count = defaultdict(int)
    for t in titles:
        for w in keywords(t):
            count[w] += 1
    top = sorted(count.items(), key=lambda kv: (-kv[1], kv[0]))[:2]
    return (best["id"] if best else "x") + "|" + "-".join(w for w, _ in top)


def analyze(items, markets_path, prev_stories=None):
    """Haberlere conf ve score ekler; hikâye bazında büyük olayların listesini döndürür.

    prev_stories: {hikâye anahtarı: (olay kimliği, ilk zaman)} — önceki turlardan; aynı hikâye aynı kimliği korur.
    """
    prices = Prices(markets_path)
    prev_stories = prev_stories or {}
    # 1) Başlık benzerliğiyle küme, 2) aynı hikâye anahtarlı kümeleri birleştir
    merged = {}
    loose = []
    for group in clusters(items):
        meta = classify(group)
        if meta["key"]:
            merged.setdefault(meta["key"], []).append((group, meta))
        else:
            loose.append((group, meta))
    units = []
    for key, parts in merged.items():
        group = [i for g, _ in parts for i in g]
        # Tür: en büyük kümenin türü (eşitse ağırlığı yüksek olan); özne ve ABD dışı bilgisi anahtardan gelir
        lead_meta = max((m for _, m in parts), key=lambda m: (m["size"], m["best"]["w"]))
        assets = sorted({a for _, m in parts for a in m["assets"]}, key=lambda a: -sum(a in m["assets"] for _, m in parts))
        units.append((group, lead_meta["best"], key.endswith("|abd-disi"), assets, key))
    for group, meta in loose:
        units.append((group, meta["best"], meta["foreign"], meta["assets"], loose_key(meta["best"], [i["title"] for i in group])))

    events = []
    for group, best, foreign, assets, key in units:
        group.sort(key=lambda i: i["ts"])
        titles = [i["title"] for i in group]
        first_ts, last_ts = group[0]["ts"], group[-1]["ts"]
        sources, a_sources = [], set()
        for item in group:
            name = item.get("outlet") or item["source"]
            if name not in sources:
                sources.append(name)
            if item.get("tier") == "A":
                a_sources.add(name)
        is_prev = lambda t: bool(PREVIEW.search(t) or EXPLAINER.search(t))
        news_items = [i for i in group if not is_prev(i["title"])]
        preview = not news_items  # grubun tamamı yorum/ön izleme
        cand = news_items or group
        # Başlık: hikâyeyi en iyi özetleyen haber (grubun ortak kelimelerini en çok taşıyan), büyük yayın önde
        common = defaultdict(int)
        for i in group:
            for w in keywords(i["title"]):
                common[w] += 1
        lead = max(cand, key=lambda i: (i.get("tier") == "A", sum(common[w] for w in keywords(i["title"])), -i["ts"]))
        tags = sorted({t for i in group for t in i["tags"]})
        coins = [x for x in assets if x in COIN_TAGS]
        companies = [x for x in assets if x in COMPANIES]
        tickers = [COMPANIES[n][1] for n in companies if COMPANIES[n][1]]
        is_crypto = bool(coins) or lead["cat"] == "kripto"
        is_tech = bool(tickers) or lead["cat"] == "teknoloji"
        wide = bool(best and best["wide"] and not foreign)

        # Önem: fiyat hareketi girmez
        pts_type = best["w"] if best else 8
        if foreign or preview:
            pts_type //= 2
        n = len(sources)
        pts_conf = 0 if n == 1 else 12 if n == 2 else 18 if n == 3 else 24 if n <= 5 else 30
        pts_a = 6 if len(a_sources) >= 2 else 3 if a_sources else 0
        official = any(i.get("official") for i in group)
        pts_off = 8 if official else 0
        early = {i.get("outlet") or i["source"] for i in group if i["ts"] - first_ts <= 3600}
        pts_speed = 6 if len(early) >= 3 else 3 if len(early) == 2 else 0
        score = min(100, pts_type + pts_conf + pts_a + pts_off + pts_speed)
        level, level_label = level_of(score)
        for item in group:
            item["conf"] = n
            item["score"] = score

        if not best:
            if "RENDER" not in tags:
                continue
            best = RENDER_PLAY  # kural kitabında karşılığı olmasa da RENDER haberi olay sayılır (bildirim için)
            key = "render|" + key.split("|", 1)[-1]

        # Piyasa tepkisi: yalnızca olayla doğrudan ilgili göstergede, olağan hareketle karşılaştırmalı
        if wide:
            watch = ["BTC", "NDX"]
        elif coins or tickers:
            watch = (coins + tickers)[:2]
        elif is_crypto:
            watch = ["BTC"]
        elif is_tech:
            watch = ["NDX"]
        else:
            watch = []
        react = []
        if score >= 40:  # fiyat sorgusunu yalnızca aday olaylar için yap
            for k in watch:
                got = prices.react(k, first_ts)
                if got is not None:
                    react.append({"k": "Nasdaq" if k == "NDX" else k, "pct": got[0], "full": got[1], "x": got[2]})

        label = ", ".join(assets[:2]) or "İlgili varlık"
        up, down, why = best["up"], best["down"], best["why"]
        if foreign:
            up, down, why = [], [], "ABD dışı veri; küresel piyasaya etkisi genelde sınırlı kalır."
        prev = prev_stories.get(key)
        if prev and abs(prev[1] - first_ts) < 72 * 3600:
            eid, first_ts = prev[0], min(prev[1], first_ts)
        else:
            eid = hashlib.sha1(("%s|%d" % (key, first_ts // 86400)).encode("utf-8")).hexdigest()[:12]
        why_level = (best["label"] + " · " + ("%d bağımsız yayın" % n if n > 1 else "tek kaynak") +
                     (" · %d büyük yayın" % len(a_sources) if a_sources else "") + (" · resmi açıklama" if official else "") +
                     (" · yorum/ön izleme" if preview else "") + (" · ABD dışı" if foreign else ""))
        events.append({
            "id": eid, "story": key, "score": score, "level": level, "level_label": level_label, "why_level": why_level,
            "ts": first_ts, "last": last_ts, "title": lead["title"], "url": lead["url"],
            "source": lead["source"], "n": n, "sources": sources[:6], "type": best["id"], "type_label": best["label"],
            "up": [x.replace(V, label) for x in up], "down": [x.replace(V, label) for x in down],
            "why": why, "react": react, "preview": preview, "foreign": foreign, "tier": lead.get("tier", "B"), "lang": lead.get("lang", ""),
            "official": official, "cat": "makro" if wide else lead["cat"], "tags": tags, "assets": assets,
            "parts": {"tur": pts_type, "teyit": pts_conf, "buyuk": pts_a, "resmi": pts_off, "hiz": pts_speed},
        })
    events.sort(key=lambda e: (e["score"], e["last"]), reverse=True)
    return events


def karne(log, candles, now):
    """Etki karnesi: her önem seviyesindeki olaylardan sonraki 24 saatte BTC'nin ortalama mutlak hareketi.

    log kayıtlarına m24 (24 saatlik BTC % hareketi) yazar; yalnızca yeni sistemle kaydedilmiş ('lvl' alanı olan) olaylar sayılır.
    """
    if len(candles) < 48:
        return None
    ts = [c[0] for c in candles]
    close = [c[4] for c in candles]

    def at(t):
        lo, hi = 0, len(ts) - 1
        if t < ts[0] or t > ts[-1]:
            return None
        while lo < hi:
            mid = (lo + hi + 1) // 2
            if ts[mid] <= t:
                lo = mid
            else:
                hi = mid - 1
        return lo

    for e in log:
        # BTC yalnızca makro ve kripto olaylarında anlamlı (Nvidia CEO haberi BTC'yi oynatmaz)
        if "lvl" not in e or "m24" in e or now - e["ts"] < 24 * 3600 or e.get("cat") not in ("makro", "kripto"):
            continue
        i, j = at(e["ts"]), at(e["ts"] + 24 * 3600)
        if i is not None and j is not None and j > i:
            e["m24"] = round((close[j] / close[i] - 1) * 100, 2)
    base = [abs(close[k + 24] / close[k] - 1) * 100 for k in range(len(close) - 24)]
    out = {"base": round(sum(base) / len(base), 2), "levels": {}}
    for lvl in ("yuksek", "orta", "dusuk"):
        vals = [abs(e["m24"]) for e in log if e.get("lvl") == lvl and "m24" in e and now - e["ts"] < 60 * 86400]
        out["levels"][lvl] = {"n": len(vals), "avg": round(sum(vals) / len(vals), 2) if vals else None}
    return out
