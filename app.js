(() => {
  'use strict';

  // ---------- Sürüm uyumu ----------
  // Yayında BUILD ve sayfadaki fp-build etiketi aynı commit kimliğiyle damgalanır. Telefon önbelleğinden eski sayfa ile
  // yeni kod (ya da tersi) gelirse ikisi tutmaz: önbelleği atlayarak dosyaları yeniden indirip bir kez yeniler.
  const BUILD = 'dev';
  (function checkBuild() {
    const m = document.querySelector('meta[name="fp-build"]');
    const want = m && m.content;
    if (BUILD === 'dev' || !want || want === BUILD) return;
    try {
      if (sessionStorage.getItem('fp.rl') === want + BUILD) return; // aynı uyumsuzlukta ikinci kez yenileme
      sessionStorage.setItem('fp.rl', want + BUILD);
    } catch (err) { return; }
    Promise.all(['./', 'app.js', 'style.css'].map((u) => fetch(u, { cache: 'reload' }).catch(() => null)))
      .then(() => location.reload());
  })();
  // Ana ekran uygulaması eski HTML'i önbellekten açabilir: açılışta ve uygulamaya dönüldüğünde yayındaki sürüme bakılır.
  async function checkLatest() {
    if (BUILD === 'dev') return;
    try {
      const r = await fetch('./?nv=' + Date.now(), { cache: 'no-store' });
      const m = (await r.text()).match(/name="fp-build" content="([0-9a-f]+)"/);
      if (!m || m[1] === BUILD) return;
      if (sessionStorage.getItem('fp.nv') === m[1]) return;
      sessionStorage.setItem('fp.nv', m[1]);
      await Promise.all(['./', 'app.js?v=' + m[1], 'style.css?v=' + m[1]].map((u) => fetch(u, { cache: 'reload' }).catch(() => null)));
      location.replace(location.pathname + '?v=' + m[1] + location.hash);
    } catch (err) { /* çevrimdışıysa mevcut sürümle devam */ }
  }
  checkLatest();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkLatest(); });

  // ---------- Ayarlar ----------
  const REST_HOSTS = ['https://api.binance.com', 'https://data-api.binance.vision'];
  const WS_HOSTS = ['wss://stream.binance.com:9443', 'wss://data-stream.binance.vision'];

  const COINS = [
    { s: 'RENDER', name: 'Render', main: true, ai: true },
    { s: 'BTC', name: 'Bitcoin', main: true },
    { s: 'ETH', name: 'Ethereum', main: true },
    { s: 'SOL', name: 'Solana', main: true },
    { s: 'BNB', name: 'BNB' },
    { s: 'XRP', name: 'XRP' },
    { s: 'DOGE', name: 'Dogecoin' },
    { s: 'ADA', name: 'Cardano' },
    { s: 'AVAX', name: 'Avalanche' },
    { s: 'LINK', name: 'Chainlink' },
    { s: 'TAO', name: 'Bittensor', ai: true },
    { s: 'FET', name: 'Fetch.ai', ai: true },
    { s: 'NEAR', name: 'NEAR', ai: true },
    { s: 'WLD', name: 'Worldcoin', ai: true },
    { s: 'SUI', name: 'Sui' },
  ];
  const INTERVALS = [
    { id: '1m', label: '1dk' },
    { id: '15m', label: '15dk' },
    { id: '1h', label: '1sa' },
    { id: '4h', label: '4sa' },
    { id: '1d', label: '1G' },
  ];
  const COIN_NAMES = { btc: 'Bitcoin', eth: 'Ethereum', usdt: 'Tether', usdc: 'USD Coin', bnb: 'BNB', xrp: 'XRP', sol: 'Solana', doge: 'Dogecoin', steth: 'Lido stETH', ada: 'Cardano', trx: 'TRON' };

  const $ = (id) => document.getElementById(id);
  const bySym = Object.fromEntries(COINS.map((c) => [c.s, c]));
  const state = {}; // sembol -> { price, pct, high, low, qvol }
  COINS.forEach((c) => { state[c.s] = {}; });
  const els = {};   // sembol -> { card parçaları, tile parçaları }

  function load(key, fallback) {
    try { return localStorage.getItem(key) || fallback; } catch (e) { return fallback; }
  }
  function save(key, value) {
    try { localStorage.setItem(key, value); } catch (e) { /* önemli değil */ }
  }

  let selected = load('fp.symbol', 'RENDER');
  if (!bySym[selected]) selected = 'BTC';
  let interval = load('fp.interval', '1h');
  // Grafiğin karşılığı: USDT (dolar fiyatı) ya da BTC (varlığın BTC'ye göre performansı)
  let quote = load('fp.quote', 'USDT') === 'BTC' ? 'BTC' : 'USDT';
  const q = () => (quote === 'BTC' && selected !== 'BTC' ? 'BTC' : 'USDT');
  // BTC cinsinden fiyatlar çok küçük olduğu için grafik 10'un katıyla çarpılır (çoğu varlıkta satoshi: 1 BTC = 100 milyon sat)
  let qPow = 8;
  const fmtBtc = (p) => NF[Math.max(0, 8 - qPow)].format(p) + (qPow === 8 ? ' sat' : '');
  const qNote = () => (qPow === 8 ? 'satoshi' : '×' + NF[0].format(Math.pow(10, qPow))) + ' · hesaplanan oran';
  if (!INTERVALS.some((i) => i.id === interval)) interval = '1h';

  // Hisseler: veri GitHub zamanlayıcısının hazırladığı data/markets.json dosyasından gelir
  // idx: endeks (dolar işareti yok, ısı haritasında yer almaz)
  const STOCKS = [
    { s: 'NDX', name: 'Nasdaq 100', main: true, idx: true },
    { s: 'SPX', name: 'S&P 500', main: true, idx: true },
    { s: 'NVDA', name: 'Nvidia', main: true },
    { s: 'MSFT', name: 'Microsoft', main: true },
    { s: 'AAPL', name: 'Apple', main: true },
    { s: 'TSLA', name: 'Tesla', main: true },
    { s: 'GOOGL', name: 'Alphabet' },
    { s: 'AMZN', name: 'Amazon' },
    { s: 'META', name: 'Meta' },
    { s: 'AMD', name: 'AMD' },
    { s: 'TSM', name: 'TSMC' },
    { s: 'AVGO', name: 'Broadcom' },
    { s: 'ORCL', name: 'Oracle' },
    { s: 'NFLX', name: 'Netflix' },
    { s: 'PLTR', name: 'Palantir' },
    { s: 'MU', name: 'Micron' },
    { s: 'COIN', name: 'Coinbase' },
    { s: 'MSTR', name: 'Strategy' },
    { s: 'BRK.B', name: 'Berkshire' },
    { s: 'JPM', name: 'JPMorgan' },
    { s: 'LLY', name: 'Eli Lilly' },
  ];
  const STOCK_INTERVALS = [{ id: '30m', label: '30dk' }, { id: '1d', label: '1G' }];
  const stockBy = Object.fromEntries(STOCKS.map((c) => [c.s, c]));
  const sFmt = (sym, v) => (stockBy[sym] && stockBy[sym].idx ? NF[2].format(v) : '$' + NF[2].format(v));
  const sEls = {};
  let markets = null, marketsStamp = 0;
  let tab = load('fp.tab', 'kripto');
  if (!['kripto', 'tek'].includes(tab)) tab = 'kripto';
  let stock = load('fp.stock', 'NVDA');
  if (!stockBy[stock]) stock = 'NVDA';
  let stockInterval = load('fp.sint', '30m') === '1d' ? '1d' : '30m';

  // ---------- Biçimlendirme ----------
  const nf = (min, max) => new Intl.NumberFormat('tr-TR', { minimumFractionDigits: min, maximumFractionDigits: max });
  const NF = { 0: nf(0, 0), 1: nf(1, 1), 2: nf(2, 2), 3: nf(3, 3), 4: nf(4, 4), 5: nf(5, 5), 6: nf(6, 6) };

  function decimalsFor(p) {
    if (p >= 100) return 2;
    if (p >= 1) return 3;
    if (p >= 0.01) return 4;
    return 6;
  }
  function fmtPrice(p) {
    if (!isFinite(p)) return '—';
    return '$' + NF[decimalsFor(p)].format(p);
  }
  function fmtPct(p) {
    if (!isFinite(p)) return '—';
    return (p > 0 ? '+' : '') + NF[2].format(p) + '%';
  }
  function fmtBig(n) {
    if (!isFinite(n)) return '—';
    if (n >= 1e12) return '$' + NF[2].format(n / 1e12) + ' T';
    if (n >= 1e9) return '$' + NF[1].format(n / 1e9) + ' B';
    if (n >= 1e6) return '$' + NF[1].format(n / 1e6) + ' M';
    return '$' + NF[0].format(n);
  }
  const signClass = (v) => (v > 0 ? 'pos' : v < 0 ? 'neg' : '');
  function setSigned(el, base, v) {
    el.className = base + (signClass(v) ? ' ' + signClass(v) : '');
  }

  // ---------- Arayüz kurulumu ----------
  function buildUI() {
    const watch = $('watch');
    const heat = $('heat');
    COINS.forEach((c) => {
      const e = (els[c.s] = {});
      if (c.main) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'card';
        b.innerHTML =
          '<div class="card-top"><span><span class="sym">' + c.s + '</span>' +
          (c.ai ? '<span class="tag">AI</span>' : '') +
          '<span class="name">' + c.name + '</span></span><span class="chip">—</span></div>' +
          '<div class="price">—</div>' +
          '<svg class="spark" viewBox="0 0 100 34" preserveAspectRatio="none" aria-hidden="true"></svg>';
        b.addEventListener('click', () => selectSymbol(c.s));
        watch.appendChild(b);
        e.card = b;
        e.cardPrice = b.querySelector('.price');
        e.cardPct = b.querySelector('.chip');
        e.spark = b.querySelector('.spark');
      }
      const t = document.createElement('button');
      t.type = 'button';
      t.className = 'tile';
      t.title = c.name;
      t.innerHTML = '<b>' + c.s + (c.ai ? ' <span class="tag">AI</span>' : '') + '</b><span>—</span><small>—</small>';
      t.addEventListener('click', () => openCoin(c.s, t));
      heat.appendChild(t);
      e.tile = t;
      e.tilePct = t.querySelector(':scope > span');
      e.tilePrice = t.querySelector('small');
    });

    const watchTek = $('watch-tek');
    const heatTek = $('heat-tek');
    STOCKS.forEach((c) => {
      const e = (sEls[c.s] = {});
      if (c.main) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'card';
        b.innerHTML =
          '<div class="card-top"><span><span class="sym">' + c.s + '</span><span class="name">' + c.name +
          '</span></span><span class="chip">—</span></div><div class="price">—</div>' +
          '<svg class="spark" viewBox="0 0 100 34" preserveAspectRatio="none" aria-hidden="true"></svg>';
        b.addEventListener('click', () => selectStock(c.s));
        watchTek.appendChild(b);
        e.card = b;
        e.cardPrice = b.querySelector('.price');
        e.cardPct = b.querySelector('.chip');
        e.spark = b.querySelector('.spark');
      }
      if (c.idx) return;
      const t = document.createElement('button');
      t.type = 'button';
      t.className = 'tile';
      t.title = c.name;
      t.innerHTML = '<b>' + c.s + '</b><span>—</span><small>—</small>';
      t.addEventListener('click', () => {
        selectStock(c.s);
        document.querySelector('.chart-panel').scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
      heatTek.appendChild(t);
      e.tile = t;
      e.tilePct = t.querySelector(':scope > span');
      e.tilePrice = t.querySelector('small');
    });

    document.querySelectorAll('#maintabs button').forEach((b) => {
      b.addEventListener('click', () => {
        if (b.dataset.id === tab) return;
        tab = b.dataset.id;
        save('fp.tab', tab);
        applyTab();
      });
    });
  }

  function buildIntervals() {
    const box = $('intervals');
    box.textContent = '';
    (tab === 'tek' ? STOCK_INTERVALS : INTERVALS).forEach((i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.role = 'tab';
      b.textContent = i.label;
      b.dataset.id = i.id;
      b.addEventListener('click', () => (tab === 'tek' ? selectStockInterval(i.id) : selectInterval(i.id)));
      box.appendChild(b);
    });
  }

  function markSelection() {
    COINS.forEach((c) => {
      if (els[c.s].card) els[c.s].card.setAttribute('aria-pressed', String(c.s === selected));
    });
    STOCKS.forEach((c) => {
      if (sEls[c.s].card) sEls[c.s].card.setAttribute('aria-pressed', String(c.s === stock));
    });
    const tek = tab === 'tek';
    document.querySelectorAll('#intervals button').forEach((b) => {
      b.setAttribute('aria-selected', String(b.dataset.id === (tek ? stockInterval : interval)));
    });
    $('chart-name').textContent = tek ? stockBy[stock].name : bySym[selected].name;
    $('chart-pair').textContent = tek ? stock + (stockBy[stock].idx ? ' · ABD endeksi' : ' · ABD borsası') : selected + '/' + q() + (q() === 'BTC' ? ' · ' + qNote() : '');
    const tq = $('tg-q');
    tq.hidden = tek || selected === 'BTC';
    tq.setAttribute('aria-pressed', String(quote === 'BTC'));
    $('chart-l1').textContent = tek ? 'Seans en yüksek' : '24s en yüksek';
    $('chart-l2').textContent = tek ? 'Seans en düşük' : '24s en düşük';
    $('chart-l3').textContent = tek ? 'Seans hacmi (adet)' : '24s hacim';
  }

  // Sekme değişince görünür bölümleri, grafiği ve haber filtrelerini eşitle
  function applyTab() {
    applyPage();
    document.querySelectorAll('#maintabs button').forEach((b) => {
      b.setAttribute('aria-selected', String(b.dataset.id === tab));
    });
    buildIntervals();
    markSelection();
    if (tab === 'kripto') { state[selected].shown = null; markDirty(selected); } else renderStocks();
    buildFilters();
    renderNews();
    renderAi();
    loadChart();
  }

  // ---------- Çizim (kare başına en fazla bir kez) ----------
  const dirty = new Set();
  let frame = 0;
  function markDirty(sym) {
    dirty.add(sym);
    if (!frame) frame = requestAnimationFrame(flush);
  }
  function flush() {
    frame = 0;
    dirty.forEach(renderCoin);
    dirty.clear();
  }

  function flash(el, dir) {
    if (!dir) return;
    el.classList.remove('flash-up', 'flash-down');
    el.classList.add(dir > 0 ? 'flash-up' : 'flash-down');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove('flash-up', 'flash-down'), 350);
  }

  function renderCoin(sym) {
    const st = state[sym];
    const e = els[sym];
    if (!e || st.price == null) return;
    const dir = st.shown == null ? 0 : Math.sign(st.price - st.shown);
    st.shown = st.price;
    const priceText = fmtPrice(st.price);

    if (e.card) {
      e.cardPrice.textContent = priceText;
      flash(e.cardPrice, dir);
      e.cardPct.textContent = fmtPct(st.pct);
      setSigned(e.cardPct, 'chip', st.pct);
    }
    e.tilePct.textContent = fmtPct(st.pct);
    e.tilePrice.textContent = priceText;
    if (isFinite(st.pct)) {
      const mix = Math.min(70, 12 + (Math.abs(st.pct) / 8) * 58);
      e.tile.style.setProperty('--heat', st.pct >= 0 ? 'var(--up)' : 'var(--down)');
      e.tile.style.setProperty('--mix', mix.toFixed(0) + '%');
    }
    if (sym === 'ETH' || sym === 'BTC') {
      const ratio = state.ETH.price / state.BTC.price;
      if (isFinite(ratio)) $('g-ethbtc').textContent = NF[5].format(ratio);
    }
    if (sym === 'RENDER' || sym === 'BTC') renderOzet();
    if (sym === 'RENDER' || sym === 'BTC') renderOzRange(sym);
    if (sym === selected && tab === 'kripto') {
      const big = $('chart-price');
      big.textContent = priceText;
      flash(big, dir);
      $('chart-pct').textContent = fmtPct(st.pct);
      setSigned($('chart-pct'), 'chip', st.pct);
      $('chart-high').textContent = fmtPrice(st.high);
      $('chart-low').textContent = fmtPrice(st.low);
      $('chart-vol').textContent = fmtBig(st.qvol);
    }
  }

  setInterval(() => {
    if (tab === 'tek') {
      const m = markets && markets.symbols[stock];
      if (m) document.title = stock + ' ' + sFmt(stock, m.price) + ' · MK Finans Paneli';
      return;
    }
    const st = state[selected];
    if (st.price != null) document.title = selected + ' ' + fmtPrice(st.price) + ' · MK Finans Paneli';
  }, 1000);

  // ---------- Binance REST ----------
  async function binance(path) {
    let lastErr;
    for (const host of REST_HOSTS) {
      try {
        const r = await fetch(host + path);
        if (r.ok) return await r.json();
        lastErr = new Error('HTTP ' + r.status);
      } catch (err) { lastErr = err; }
    }
    throw lastErr;
  }

  function applyTicker(sym, t) {
    const st = state[sym];
    st.price = +t.price;
    st.pct = +t.pct;
    st.high = +t.high;
    st.low = +t.low;
    st.qvol = +t.qvol;
    markDirty(sym);
  }

  function renderTry(price, pct) {
    usdtTry = price;
    $('g-try').textContent = '₺' + NF[2].format(price);
    renderOzGold();
    const el = $('g-try-chg');
    el.textContent = '24s ' + fmtPct(pct);
    setSigned(el, 'sub', pct);
  }

  async function loadSnapshot() {
    const symbols = COINS.map((c) => c.s + 'USDT').concat('USDTTRY');
    const rows = await binance('/api/v3/ticker/24hr?symbols=' + encodeURIComponent(JSON.stringify(symbols)));
    rows.forEach((r) => {
      if (r.symbol === 'USDTTRY') { renderTry(+r.lastPrice, +r.priceChangePercent); return; }
      const sym = r.symbol.slice(0, -4);
      if (state[sym]) applyTicker(sym, { price: r.lastPrice, pct: r.priceChangePercent, high: r.highPrice, low: r.lowPrice, qvol: r.quoteVolume });
    });
  }

  async function loadSparks() {
    await Promise.all(COINS.filter((c) => c.main).map(async (c) => {
      try {
        const rows = await binance('/api/v3/klines?symbol=' + c.s + 'USDT&interval=1h&limit=24');
        drawSpark(els[c.s].spark, rows.map((r) => +r[4]));
      } catch (err) { /* kıvılcım grafiği isteğe bağlı */ }
    }));
  }

  // mode: true = renksiz, 1 / -1 = yönü dışarıdan ver, boş = ilk ve son değere göre
  function drawSpark(svg, values, mode) {
    const neutral = mode === true;
    if (values.length < 2) return;
    const min = Math.min.apply(null, values);
    const max = Math.max.apply(null, values);
    const span = max - min || 1;
    const pts = values.map((v, i) => [(i / (values.length - 1)) * 100, 31 - ((v - min) / span) * 28]);
    const line = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(2) + ' ' + p[1].toFixed(2)).join(' ');
    const up = mode === 1 || mode === -1 ? mode === 1 : values[values.length - 1] >= values[0];
    const color = neutral ? 'var(--muted)' : up ? 'var(--up)' : 'var(--down)';
    const soft = neutral ? 'var(--line)' : up ? 'var(--up-soft)' : 'var(--down-soft)';
    svg.innerHTML =
      '<path d="' + line + ' L100 34 L0 34 Z" fill="' + soft + '" opacity=".45"/>' +
      '<path d="' + line + '" fill="none" stroke="' + color + '" stroke-width="1.6" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>';
  }

  // ---------- Grafik ----------
  const tzShift = -new Date().getTimezoneOffset() * 60;
  let chart, candles, volume, chartToken = 0, haveData = false, chartMul = 1;
  const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

  function initChart() {
    if (!window.LightweightCharts) {
      $('chart-msg').textContent = 'Grafik kütüphanesi yüklenemedi. Sayfayı yenilemeyi dene.';
      return;
    }
    chart = LightweightCharts.createChart($('chart'), {
      autoSize: true,
      layout: { background: { type: 'solid', color: 'transparent' }, attributionLogo: false },
      rightPriceScale: { borderVisible: false },
      timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false },
      crosshair: { mode: 0 },
      localization: { locale: 'tr-TR' },
    });
    candles = chart.addCandlestickSeries({ borderVisible: false });
    volume = chart.addHistogramSeries({ priceFormat: { type: 'volume' }, priceScaleId: 'vol', lastValueVisible: false, priceLineVisible: false });
    chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.84, bottom: 0 } });
    candles.priceScale().applyOptions({ scaleMargins: { top: 0.08, bottom: 0.2 } });
    maSeries = MA_DEFS.map(() => chart.addLineSeries({
      lineWidth: 1.5, lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false,
    }));
    initLayers();
    themeChart();
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { themeChart(); loadChart(); });
  }

  function themeChart() {
    const up = cssVar('--up');
    const down = cssVar('--down');
    const line = cssVar('--line');
    chart.applyOptions({
      layout: { textColor: cssVar('--muted'), fontFamily: 'Inter, "Segoe UI", system-ui, sans-serif' },
      grid: { vertLines: { color: line }, horzLines: { color: line } },
    });
    candles.applyOptions({ upColor: up, downColor: down, wickUpColor: up, wickDownColor: down });
    maSeries.forEach((s, i) => s.applyOptions({ color: cssVar(MA_DEFS[i].v) }));
    levelKey = '';
  }

  const toCandle = (t, o, h, l, c) => ({ time: t / 1000 + tzShift, open: +o, high: +h, low: +l, close: +c });
  const toVolume = (t, o, c, v) => ({ time: t / 1000 + tzShift, value: +v, color: +c >= +o ? cssVar('--up-soft') : cssVar('--down-soft') });

  // 30 dakikalık mumları günlük mumlara toplar
  function dailyBars(rows) {
    const out = [];
    let day = null, cur = null;
    rows.forEach((r) => {
      const d = Math.floor(r[0] / 86400);
      if (d !== day) { cur = [d * 86400, r[1], r[2], r[3], r[4], r[5]]; out.push(cur); day = d; return; }
      cur[2] = Math.max(cur[2], r[2]);
      cur[3] = Math.min(cur[3], r[3]);
      cur[4] = r[4];
      cur[5] += r[5];
    });
    return out;
  }

  function loadStockChart() {
    ++chartToken;
    haveData = false;
    const msg = $('chart-msg');
    const m = markets && markets.symbols[stock];
    if (!m) {
      candles.setData([]);
      volume.setData([]);
      setTaBars([]);
      msg.hidden = false;
      msg.textContent = markets ? 'Bu hisse için veri alınamadı.' : 'Hisse verisi yükleniyor…';
      return;
    }
    let rows = m.bars;
    if (stockInterval === '1d') {
      // Geçmiş günler 1 yıllık günlük dosyadan, bugünün mumu 30 dakikalık veriden gelir
      rows = dailyBars(m.bars);
      const hist = daily && daily.symbols && daily.symbols[stock];
      if (hist && hist.length && rows.length) {
        const today = rows[rows.length - 1];
        const byDay = new Map();
        hist.forEach((r) => {
          const d = Math.floor(r[0] / 86400) * 86400;
          if (d < today[0]) byDay.set(d, [d, r[1], r[2], r[3], r[4], r[5]]);
        });
        rows = Array.from(byDay.values()).concat([today]);
      } else if (!daily) loadDaily();
    }
    candles.applyOptions({ priceFormat: { type: 'price', precision: 2, minMove: 0.01 } });
    const list = rows.map((r) => toCandle(r[0] * 1000, r[1], r[2], r[3], r[4]));
    candles.setData(list);
    volume.setData(rows.map((r) => toVolume(r[0] * 1000, r[1], r[4], r[5])));
    setTaBars(list);
    const bars = $('chart').clientWidth < 520 ? 60 : 130;
    if (rows.length <= bars) chart.timeScale().fitContent();
    else chart.timeScale().setVisibleLogicalRange({ from: rows.length - bars, to: rows.length + 2 });
    msg.hidden = true;
  }

  // SEMBOL/BTC oranı iki dolar paritesinden hesaplanır (Binance'te bazı BTC pariteleri artık işlem görmüyor).
  // Mumun yüksek/düşük değeri açılış ve kapanıştan türetilir; fitiller bu yüzden gerçekten kısadır.
  function ratioRows(a, b) {
    const byTime = new Map(b.map((r) => [r[0], r]));
    const out = [];
    a.forEach((r) => {
      const x = byTime.get(r[0]);
      if (!x) return;
      const o = r[1] / x[1], c = r[4] / x[4];
      out.push([r[0], o, Math.max(o, c), Math.min(o, c), c, r[5]]);
    });
    return out;
  }
  async function klinesFor(sym, quote, iv, extra) {
    const a = await binance('/api/v3/klines?symbol=' + sym + 'USDT&interval=' + iv + extra);
    if (quote !== 'BTC') return a;
    return ratioRows(a, await binance('/api/v3/klines?symbol=BTCUSDT&interval=' + iv + extra));
  }

  async function loadChart() {
    if (!chart) return;
    if (tab === 'tek') { loadStockChart(); return; }
    const token = ++chartToken;
    const sym = selected;
    const msg = $('chart-msg');
    haveData = false;
    try {
      const rows = await klinesFor(sym, q(), interval, '&limit=500');
      if (token !== chartToken) return;
      const last = +rows[rows.length - 1][4];
      const btcQ = q() === 'BTC';
      if (btcQ) qPow = Math.max(0, Math.min(8, 3 - Math.floor(Math.log10(last))));
      chartMul = btcQ ? Math.pow(10, qPow) : 1;
      const d = btcQ ? 8 - qPow : decimalsFor(last);
      candles.applyOptions({ priceFormat: { type: 'price', precision: d, minMove: 1 / Math.pow(10, d) } });
      if (btcQ) markSelection();
      const m = chartMul;
      const list = rows.map((r) => toCandle(r[0], r[1] * m, r[2] * m, r[3] * m, r[4] * m));
      candles.setData(list);
      volume.setData(rows.map((r) => toVolume(r[0], r[1], r[4], r[5])));
      setTaBars(list);
      const bars = $('chart').clientWidth < 520 ? 60 : 130;
      chart.timeScale().setVisibleLogicalRange({ from: rows.length - bars, to: rows.length + 2 });
      haveData = true;
      msg.hidden = true;
    } catch (err) {
      if (token !== chartToken) return;
      msg.hidden = false;
      msg.textContent = 'Grafik verisi alınamadı. Bağlantı gelince yeniden denenecek.';
    }
  }

  function onKline(d) {
    const k = d.k;
    if (tab !== 'kripto' || !haveData || d.s !== selected + 'USDT' || k.i !== interval) return;
    const m = chartMul;
    let c;
    if (q() === 'BTC') {
      // Canlı oran: iki canlı dolar fiyatının bölümü
      const r = state[selected].price / state.BTC.price * m;
      if (!isFinite(r) || r <= 0) return;
      const t = k.t / 1000 + tzShift, last = taBars[taBars.length - 1];
      if (last && t < last.time) return;
      c = last && last.time === t
        ? { time: t, open: last.open, high: Math.max(last.high, r), low: Math.min(last.low, r), close: r }
        : { time: t, open: r, high: r, low: r, close: r };
    } else c = toCandle(k.t, k.o * m, k.h * m, k.l * m, k.c * m);
    candles.update(c);
    volume.update(toVolume(k.t, k.o, k.c, k.v));
    taUpdate(c);
  }

  // ---------- Teknik analiz ----------
  // Hepsi grafikteki mumlardan tarayıcıda hesaplanır; yeni veri kaynağı yoktur.
  const MA_DEFS = [{ n: 20, v: '--ma1' }, { n: 50, v: '--ma2' }, { n: 200, v: '--ma3' }];
  let taBars = [], maSeries = [], levelLines = [], levelKey = '', taTimer = 0;
  let showMA = load('fp.ma', '1') !== '0';
  let showLevels = load('fp.lv', '1') !== '0';

  function emaArr(vals, n) {
    const out = new Array(vals.length).fill(null);
    if (vals.length < n) return out;
    let e = 0;
    for (let i = 0; i < n; i++) e += vals[i];
    e /= n;
    out[n - 1] = e;
    const k = 2 / (n + 1);
    for (let i = n; i < vals.length; i++) { e = vals[i] * k + e * (1 - k); out[i] = e; }
    return out;
  }

  function rsiArr(vals, n) {
    const out = new Array(vals.length).fill(null);
    if (vals.length <= n) return out;
    let g = 0, l = 0;
    for (let i = 1; i <= n; i++) { const d = vals[i] - vals[i - 1]; if (d > 0) g += d; else l -= d; }
    g /= n; l /= n;
    out[n] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
    for (let i = n + 1; i < vals.length; i++) {
      const d = vals[i] - vals[i - 1];
      g = (g * (n - 1) + Math.max(d, 0)) / n;
      l = (l * (n - 1) + Math.max(-d, 0)) / n;
      out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
    }
    return out;
  }

  // MACD histogramı (12, 26, 9); yeterli mum yoksa boş dizi
  function macdHist(vals) {
    const fast = emaArr(vals, 12), slow = emaArr(vals, 26);
    const line = [];
    for (let i = 0; i < vals.length; i++) if (slow[i] != null) line.push(fast[i] - slow[i]);
    const sig = emaArr(line, 9);
    const hist = [];
    for (let i = 0; i < line.length; i++) if (sig[i] != null) hist.push(line[i] - sig[i]);
    return hist;
  }

  // Ortalama gerçek aralık: mum başına tipik hareket
  function atrArr(bars, n) {
    const tr = [];
    for (let i = 1; i < bars.length; i++) {
      const b = bars[i], pc = bars[i - 1].close;
      tr.push(Math.max(b.high - b.low, Math.abs(b.high - pc), Math.abs(b.low - pc)));
    }
    const out = [];
    for (let i = n; i <= tr.length; i++) {
      let s = 0;
      for (let j = i - n; j < i; j++) s += tr[j];
      out.push(s / n);
    }
    return out;
  }

  // Destek / direnç: fiyatın döndüğü tepe ve dipler, birbirine yakın olanlar tek seviyede toplanır
  function findLevels(bars, atr) {
    const n = bars.length;
    const w = n >= 120 ? 4 : 2;
    const pivots = [];
    for (let i = Math.max(w, n - 300); i < n - w; i++) {
      let hi = true, lo = true;
      for (let j = i - w; j <= i + w; j++) {
        if (bars[j].high > bars[i].high) hi = false;
        if (bars[j].low < bars[i].low) lo = false;
      }
      if (hi) pivots.push(bars[i].high);
      if (lo) pivots.push(bars[i].low);
    }
    pivots.sort((a, b) => a - b);
    const price = bars[n - 1].close;
    const tol = atr ? atr * 0.6 : price * 0.003;
    const out = [];
    pivots.forEach((p) => {
      const last = out[out.length - 1];
      if (last && p - last.p <= tol) { last.p = (last.p * last.n + p) / (last.n + 1); last.n++; } else out.push({ p, n: 1 });
    });
    const pick = (list) => {
      const strong = list.filter((x) => x.n >= 2);
      return (strong.length ? strong : list).slice(0, 2);
    };
    return {
      res: pick(out.filter((x) => x.p > price * 1.0015)),
      sup: pick(out.filter((x) => x.p < price * 0.9985).reverse()),
    };
  }

  function computeTA(bars) {
    const closes = bars.map((b) => b.close);
    const n = closes.length;
    const price = closes[n - 1];
    const ema = MA_DEFS.map((d) => emaArr(closes, d.n));
    const rsi = rsiArr(closes, 14);
    const hist = macdHist(closes);
    const atrs = atrArr(bars, 14);
    const atr = atrs.length ? atrs[atrs.length - 1] : null;
    let cross = null;
    for (let i = hist.length - 1; i > 0; i--) {
      if ((hist[i] > 0) !== (hist[i - 1] > 0)) { cross = hist.length - 1 - i; break; }
    }
    const base = atrs.slice(-100).sort((a, b) => a - b);
    return {
      price, ema, atr,
      e20: ema[0][n - 1], e50: ema[1][n - 1], e200: ema[2][n - 1],
      rsi: rsi[n - 1],
      hist: hist.length ? hist[hist.length - 1] : null,
      histPrev: hist.length > 1 ? hist[hist.length - 2] : null,
      cross,
      atrMid: base.length >= 30 ? base[Math.floor(base.length / 2)] : null,
      levels: n >= 20 ? findLevels(bars, atr) : { res: [], sup: [] },
    };
  }

  function setTaBars(list) {
    taBars = list;
    clearTimeout(taTimer);
    taTimer = 0;
    refreshTA();
    // Veri değişince fiyat eksenini yeniden otomatik ölçeğe al: elle kaydırılmış eksen eski aralıkta kalmasın
    if (chart) candles.priceScale().applyOptions({ autoScale: true });
  }
  function taUpdate(c) {
    const last = taBars[taBars.length - 1];
    if (!last) return;
    if (last.time === c.time) taBars[taBars.length - 1] = c;
    else if (c.time > last.time) taBars.push(c);
    if (!taTimer) taTimer = setTimeout(() => { taTimer = 0; refreshTA(); }, 2500);
  }

  function taCard(id, value, verdict, tone) {
    $(id).textContent = value;
    setVerdict(id + '-v', verdict, tone);
  }

  function refreshTA() {
    if (!chart) return;
    const tek = tab === 'tek';
    const btcQ = !tek && q() === 'BTC';
    const fmt = (p) => (tek ? sFmt(stock, p) : btcQ ? fmtBtc(p) : fmtPrice(p));
    const iv = (tek ? STOCK_INTERVALS : INTERVALS).find((i) => i.id === (tek ? stockInterval : interval));
    $('ta-sym').textContent = (tek ? stock : btcQ ? selected + '/BTC' : selected) + ' · ' + (iv ? iv.label : '');
    const pips = $('ta-pips');
    pips.textContent = '';

    if (taBars.length < 30) {
      maSeries.forEach((s) => s.setData([]));
      levelLines.forEach((l) => candles.removePriceLine(l));
      levelLines = [];
      levelKey = '';
      $('ta-label').textContent = taBars.length ? 'Bu zaman diliminde yeterli mum yok' + (tek ? ' (hisselerde 30dk seç)' : '') : '—';
      $('ta-label').className = '';
      ['ta-trend', 'ta-rsi', 'ta-macd', 'ta-sup', 'ta-res', 'ta-atr'].forEach((id) => taCard(id, '—', taBars.length ? 'veri yetersiz' : ' '));
      $('ta-rsi-dot').hidden = true;
      return;
    }
    const t = computeTA(taBars);

    // Grafik katmanları
    maSeries.forEach((s, i) => {
      const data = [];
      if (showMA) t.ema[i].forEach((v, k) => { if (v != null) data.push({ time: taBars[k].time, value: v }); });
      s.setData(data);
    });
    const want = showLevels ? t.levels.res.map((x) => ['Direnç', x.p]).concat(t.levels.sup.map((x) => ['Destek', x.p])) : [];
    const key = want.map((x) => x[0] + x[1].toPrecision(6)).join('|');
    if (key !== levelKey) {
      levelLines.forEach((l) => candles.removePriceLine(l));
      levelLines = want.map((x) => candles.createPriceLine({
        price: x[1], color: cssVar(x[0] === 'Direnç' ? '--down' : '--up'), lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title: x[0],
      }));
      levelKey = key;
    }

    // Kartlar
    const signals = [];
    if (t.e50 == null) {
      taCard('ta-trend', '—', 'veri yetersiz');
    } else {
      const dir = t.price > t.e20 && t.e20 > t.e50 ? 1 : t.price < t.e20 && t.e20 < t.e50 ? -1 : 0;
      signals.push(['Trend', dir]);
      const d20 = (t.price / t.e20 - 1) * 100;
      taCard('ta-trend', dir > 0 ? 'Yukarı' : dir < 0 ? 'Aşağı' : 'Kararsız',
        'fiyat EMA 20\'nin %' + NF[2].format(Math.abs(d20)) + (d20 >= 0 ? ' üstünde' : ' altında') + ' · EMA 20, EMA 50\'nin ' + (t.e20 >= t.e50 ? 'üstünde' : 'altında'),
        dir > 0 ? 'pos' : dir < 0 ? 'neg' : '');
    }

    const dot = $('ta-rsi-dot');
    if (t.rsi == null) {
      taCard('ta-rsi', '—', 'veri yetersiz');
      dot.hidden = true;
    } else {
      signals.push(['RSI', t.rsi >= 55 ? 1 : t.rsi <= 45 ? -1 : 0]);
      const v = t.rsi >= 70 ? ['aşırı alım bölgesi', 'warn'] : t.rsi <= 30 ? ['aşırı satım bölgesi', 'warn']
        : t.rsi >= 55 ? ['alıcılar güçlü', 'pos'] : t.rsi <= 45 ? ['satıcılar güçlü', 'neg'] : ['dengeli', ''];
      taCard('ta-rsi', NF[0].format(t.rsi), v[0], v[1]);
      dot.hidden = false;
      dot.style.left = Math.max(0, Math.min(100, t.rsi)).toFixed(1) + '%';
    }

    if (t.hist == null) {
      taCard('ta-macd', '—', 'veri yetersiz');
    } else {
      signals.push(['MACD', t.hist > 0 ? 1 : t.hist < 0 ? -1 : 0]);
      let note = t.histPrev == null ? '' : (t.hist > 0 ? 'yukarı' : 'aşağı') + ' ivme ' + (Math.abs(t.hist) >= Math.abs(t.histPrev) ? 'güçleniyor' : 'zayıflıyor');
      if (t.cross != null && t.cross <= 5) {
        note = (t.cross === 0 ? 'bu mumda ' : t.cross + ' mum önce ') + (t.hist > 0 ? 'yukarı kesti' : 'aşağı kesti');
      }
      taCard('ta-macd', t.hist > 0 ? 'Pozitif' : 'Negatif', note, t.hist > 0 ? 'pos' : 'neg');
    }
    if (t.e200 != null) signals.push(['EMA 200', t.price > t.e200 ? 1 : -1]);

    const level = (id, list, word) => {
      if (!list.length) { taCard(id, '—', 'yakın geçmişte ' + word + ' seviye yok'); return; }
      const x = list[0];
      const dist = (x.p / t.price - 1) * 100;
      taCard(id, fmt(x.p), '%' + NF[2].format(Math.abs(dist)) + (dist >= 0 ? ' yukarıda · ' : ' aşağıda · ') + (x.n >= 2 ? x.n + ' kez dönüş' : 'tek dönüş, zayıf'));
    };
    level('ta-sup', t.levels.sup, 'altta');
    level('ta-res', t.levels.res, 'üstte');

    if (t.atr == null) {
      taCard('ta-atr', '—', 'veri yetersiz');
    } else {
      const ratio = t.atrMid ? t.atr / t.atrMid : 1;
      const v = ratio >= 1.5 ? ['normalden hareketli', 'warn'] : ratio <= 0.7 ? ['normalden sakin', ''] : ['normal', ''];
      taCard('ta-atr', '%' + NF[2].format(t.atr / t.price * 100), 'mum başına ≈ ' + fmt(t.atr) + ' · ' + v[0], v[1]);
    }

    // Özet: kaç işaret yukarı, kaç işaret aşağı
    const up = signals.filter((s) => s[1] > 0).length;
    const dn = signals.filter((s) => s[1] < 0).length;
    const lab = $('ta-label');
    let text = up - dn >= 2 ? 'Yukarı ağırlıklı' : dn - up >= 2 ? 'Aşağı ağırlıklı' : 'Karışık';
    lab.className = up - dn >= 2 ? 'pos' : dn - up >= 2 ? 'neg' : '';
    if (t.rsi != null && t.rsi >= 70) text += ' · RSI aşırı alımda';
    if (t.rsi != null && t.rsi <= 30) text += ' · RSI aşırı satımda';
    lab.textContent = text;
    signals.forEach((s) => {
      const pip = el('span', 'ta-pip ' + (s[1] > 0 ? 'up' : s[1] < 0 ? 'dn' : 'flat'), (s[1] > 0 ? '▲ ' : s[1] < 0 ? '▼ ' : '• ') + s[0]);
      pips.appendChild(pip);
    });
  }

  function initLayers() {
    const bind = (id, get, set, key) => {
      const b = $(id);
      b.setAttribute('aria-pressed', String(get()));
      b.addEventListener('click', () => {
        set(!get());
        save(key, get() ? '1' : '0');
        b.setAttribute('aria-pressed', String(get()));
        $('ma-legend').hidden = !showMA;
        refreshTA();
      });
    };
    bind('tg-ma', () => showMA, (v) => { showMA = v; }, 'fp.ma');
    bind('tg-lv', () => showLevels, (v) => { showLevels = v; }, 'fp.lv');
    $('tg-q').addEventListener('click', () => {
      quote = quote === 'BTC' ? 'USDT' : 'BTC';
      save('fp.quote', quote);
      markSelection();
      swapKline();
      loadChart();
      btMark();
    });
    $('ma-legend').hidden = !showMA;
  }

  // ---------- Canlı akış ----------
  let ws = null, wsHost = 0, retry = 0, lastMsg = 0, reqId = 1, everOpen = false, reconnectTimer = 0;
  const klineStream = () => (selected + 'USDT').toLowerCase() + '@kline_' + interval;
  let activeKline = klineStream();

  function baseStreams() {
    const list = COINS.map((c) => c.s.toLowerCase() + 'usdt@ticker');
    COINS.filter((c) => c.main).forEach((c) => list.push(c.s.toLowerCase() + 'usdt@aggTrade'));
    list.push('usdttry@ticker');
    return list;
  }

  // Durum göstergesi iki şeyi birlikte izler: canlı fiyat bağlantısı ve 3 dakikalık veri zinciri.
  // Zincir verisi 6 dakikadan eskiyse sarı, 12 dakikadan eskiyse kırmızı olur.
  const DATA_LATE = 6 * 60, DATA_DEAD = 12 * 60;
  let wsState = 'connecting';
  const pageStart = Date.now();
  function setStatus(s) {
    wsState = s;
    refreshStatus();
  }
  function refreshStatus() {
    const age = news && news.updated ? Date.now() / 1000 - news.updated : null;
    const mins = age == null ? null : Math.floor(age / 60);
    let state = wsState, text, detail = '';
    if (wsState === 'down') {
      text = 'Fiyat bağlantısı koptu';
      detail = 'yeniden deneniyor';
    } else if (age == null && Date.now() - pageStart > 20000) {
      state = 'down';
      text = 'Veri alınamıyor';
      detail = 'haber ve hisse verisi yüklenemedi';
    } else if (age != null && age > DATA_DEAD) {
      state = 'down';
      text = 'Veri zinciri durdu';
      detail = 'son güncelleme ' + (mins >= 120 ? Math.floor(mins / 60) + ' sa' : mins + ' dk') + ' önce';
    } else if (age != null && age > DATA_LATE) {
      state = 'late';
      text = 'Veri gecikiyor';
      detail = 'son güncelleme ' + mins + ' dk önce';
    } else if (wsState === 'live') {
      text = 'Canlı';
      detail = age == null ? '' : 'veri ' + (mins < 1 ? 'az önce' : mins + ' dk önce');
    } else {
      text = 'Bağlanıyor…';
    }
    $('status').dataset.state = state;
    $('topbar').dataset.state = state;
    $('tapebar').dataset.state = state;
    $('status-text').textContent = { live: 'Canlı', late: 'Gecikmeli', down: 'Kesinti' }[state] || 'Bağlanıyor';
    $('status-time').textContent = '';
    $('status').title = text + (detail ? ' · ' + detail : '');
    $('status').dataset.full = text + (detail ? ' · ' + detail : '');
    statusToast(state, text, detail);
  }

  function connect() {
    clearTimeout(reconnectTimer);
    setStatus('connecting');
    activeKline = klineStream();
    const sock = new WebSocket(WS_HOSTS[wsHost] + '/stream?streams=' + baseStreams().concat(activeKline).join('/'));
    ws = sock;
    sock.onopen = () => {
      if (ws !== sock) return;
      retry = 0;
      lastMsg = Date.now();
      setStatus('live');
      if (everOpen) { loadSnapshot().catch(() => {}); loadChart(); }
      everOpen = true;
    };
    sock.onmessage = (ev) => {
      if (ws !== sock) return;
      lastMsg = Date.now();
      const m = JSON.parse(ev.data);
      if (m.data) onStream(m.data);
    };
    sock.onerror = () => { try { sock.close(); } catch (e) { /* zaten kapalı */ } };
    sock.onclose = () => {
      if (ws !== sock) return;
      ws = null;
      setStatus('down');
      wsHost = (wsHost + 1) % WS_HOSTS.length;
      reconnectTimer = setTimeout(connect, Math.min(1000 * Math.pow(2, retry++), 15000));
    };
  }

  function onStream(d) {
    if (d.e === '24hrTicker') {
      if (d.s === 'USDTTRY') { renderTry(+d.c, +d.P); return; }
      const sym = d.s.slice(0, -4);
      if (state[sym]) applyTicker(sym, { price: d.c, pct: d.P, high: d.h, low: d.l, qvol: d.q });
    } else if (d.e === 'aggTrade') {
      const sym = d.s.slice(0, -4);
      if (state[sym]) { state[sym].price = +d.p; markDirty(sym); }
    } else if (d.e === 'kline') {
      onKline(d);
    }
  }

  function swapKline() {
    const next = klineStream();
    if (next === activeKline) return;
    if (ws && ws.readyState === 1) {
      ws.send(JSON.stringify({ method: 'UNSUBSCRIBE', params: [activeKline], id: reqId++ }));
      ws.send(JSON.stringify({ method: 'SUBSCRIBE', params: [next], id: reqId++ }));
    }
    activeKline = next;
  }

  // Sessiz kalan bağlantıyı yakala
  setInterval(() => {
    if (ws && ws.readyState === 1 && Date.now() - lastMsg > 15000) ws.close();
    refreshStatus();
  }, 1000);

  // Telefon sayfayı arka plana alınca bağlantı uyur; geri dönünce tazele
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    if (!ws || ws.readyState > 1 || Date.now() - lastMsg > 5000) {
      if (ws) { const old = ws; ws = null; try { old.close(); } catch (e) { /* yok say */ } }
      retry = 0;
      connect();
    }
  });
  window.addEventListener('online', () => { if (!ws) { retry = 0; connect(); } });

  // ---------- Seçimler ----------
  function selectSymbol(sym) {
    if (sym === selected) return;
    selected = sym;
    save('fp.symbol', sym);
    markSelection();
    state[sym].shown = null;
    markDirty(sym);
    swapKline();
    loadChart();
    loadFutures();
    loadMA();
    loadVsBtc();
    btMark();
  }
  function selectInterval(id) {
    if (id === interval) return;
    interval = id;
    save('fp.interval', id);
    markSelection();
    swapKline();
    loadChart();
  }

  // ---------- Kripto göstergeleri ----------
  const FAPI = 'https://fapi.binance.com';
  let indToken = 0;
  function setVerdict(id, text, tone) {
    const n = $(id);
    n.textContent = text;
    n.className = 'verdict' + (tone ? ' ' + tone : '');
  }
  async function getJson(url) {
    const r = await fetch(url);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }

  // ---------- Vadeli göstergelerin geçmişi (fonlama ve açık pozisyon, 30 gün) ----------
  let fhSym = '', fhLoaded = 0;
  async function loadFutHist() {
    const sym = selected;
    if (sym === fhSym && Date.now() - fhLoaded < 1800000) return;
    fhSym = sym;
    fhLoaded = Date.now();
    const pair = sym + 'USDT';
    const fresh = () => sym === selected;
    const fail = (id, tid) => { if (!fresh()) return; $(id).textContent = ''; $(tid).textContent = 'bu varlık için veri yok'; };

    getJson(FAPI + '/fapi/v1/fundingRate?symbol=' + pair + '&limit=90').then((rows) => {
      if (!fresh() || !Array.isArray(rows) || rows.length < 3) { fail('fh-fund', 'fh-fund-t'); return; }
      const v = rows.map((r) => +r.fundingRate * 100);
      const max = Math.max(1e-6, ...v.map(Math.abs));
      const w = 300 / v.length;
      let svg = '<line x1="0" x2="300" y1="35" y2="35" class="fh-zero" vector-effect="non-scaling-stroke"/>';
      v.forEach((x, i) => {
        const h = Math.max(0.6, Math.abs(x) / max * 32);
        svg += '<rect x="' + (i * w + 0.4).toFixed(1) + '" y="' + (x >= 0 ? 35 - h : 35).toFixed(1) + '" width="' + Math.max(0.6, w - 0.8).toFixed(1)
          + '" height="' + h.toFixed(1) + '" class="' + (x >= 0 ? 'fh-pos' : 'fh-neg') + '"/>';
      });
      $('fh-fund').innerHTML = svg; // yalnızca sayılardan üretilir
      const avg = v.reduce((s, x) => s + x, 0) / v.length;
      const pos = v.filter((x) => x > 0).length;
      $('fh-fund-t').textContent = 'ortalama %' + NF[4].format(avg) + ' · ' + v.length + ' dönemin ' + pos + "'inde artı · en yüksek %"
        + NF[4].format(Math.max(...v)) + ' · en düşük %' + NF[4].format(Math.min(...v));
    }).catch(() => fail('fh-fund', 'fh-fund-t'));

    getJson(FAPI + '/futures/data/openInterestHist?symbol=' + pair + '&period=4h&limit=180').then((rows) => {
      if (!fresh() || !Array.isArray(rows) || rows.length < 3) { fail('fh-oi', 'fh-oi-t'); return; }
      const v = rows.map((r) => +r.sumOpenInterestValue).filter((x) => x > 0);
      const lo = Math.min(...v), hi = Math.max(...v), span = hi - lo || 1;
      const d = v.map((x, i) => (i ? 'L' : 'M') + (i / (v.length - 1) * 300).toFixed(1) + ' ' + (66 - (x - lo) / span * 60).toFixed(1)).join('');
      $('fh-oi').innerHTML = '<path d="' + d + 'L300 70L0 70Z" class="fh-area"/><path d="' + d + '" class="fh-line" vector-effect="non-scaling-stroke"/>';
      const chg = (v[v.length - 1] / v[0] - 1) * 100;
      $('fh-oi-t').textContent = 'şimdi ' + fmtBig(v[v.length - 1]) + ' · 30 günde ' + fmtPct(chg) + ' · en yüksek ' + fmtBig(hi) + ' · en düşük ' + fmtBig(lo);
    }).catch(() => fail('fh-oi', 'fh-oi-t'));
  }

  async function loadFutures() {
    const token = ++indToken;
    const sym = selected;
    const pair = sym + 'USDT';
    $('ind-sym').textContent = sym;
    const fresh = () => token === indToken;
    loadFutHist();

    getJson(FAPI + '/fapi/v1/premiumIndex?symbol=' + pair).then((d) => {
      if (!fresh()) return;
      const rate = +d.lastFundingRate * 100;
      $('ind-fund').textContent = '%' + NF[4].format(rate);
      const v = rate >= 0.05 ? ['aşırı ısınmış, long kalabalık', 'warn'] : rate >= 0.02 ? ['long ağırlıklı', '']
        : rate <= -0.05 ? ['aşırı short, sıkışma riski', 'warn'] : rate <= -0.01 ? ['short ağırlıklı', ''] : ['nötr', ''];
      setVerdict('ind-fund-v', v[0], v[1]);
    }).catch(() => { if (fresh()) { $('ind-fund').textContent = '—'; setVerdict('ind-fund-v', 'bu varlık için veri yok'); } });

    getJson(FAPI + '/futures/data/openInterestHist?symbol=' + pair + '&period=1h&limit=25').then((rows) => {
      if (!fresh() || !rows.length) return;
      const now = +rows[rows.length - 1].sumOpenInterestValue;
      const chg = (now / +rows[0].sumOpenInterestValue - 1) * 100;
      $('ind-oi').textContent = fmtBig(now);
      const v = chg >= 5 ? ['kaldıraç artıyor', 'warn'] : chg <= -5 ? ['kaldıraç boşalıyor', ''] : ['yatay', ''];
      setVerdict('ind-oi-v', '24s ' + fmtPct(chg) + ' · ' + v[0], v[1]);
    }).catch(() => { if (fresh()) { $('ind-oi').textContent = '—'; setVerdict('ind-oi-v', 'bu varlık için veri yok'); } });

    getJson(FAPI + '/futures/data/globalLongShortAccountRatio?symbol=' + pair + '&period=1h&limit=1').then((rows) => {
      if (!fresh() || !rows.length) return;
      const long = +rows[0].longAccount * 100;
      $('ind-ls').textContent = '%' + NF[1].format(long) + ' long';
      $('ind-ls-bar').style.width = long.toFixed(1) + '%';
      const v = long >= 70 ? ['kalabalık long tarafta', 'warn'] : long <= 40 ? ['kalabalık short tarafta', 'warn'] : ['dengeli', ''];
      setVerdict('ind-ls-v', v[0], v[1]);
    }).catch(() => { if (fresh()) { $('ind-ls').textContent = '—'; setVerdict('ind-ls-v', 'bu varlık için veri yok'); } });
  }

  async function loadMA() {
    const sym = selected;
    try {
      const rows = await binance('/api/v3/klines?symbol=' + sym + 'USDT&interval=1d&limit=200');
      if (sym !== selected) return;
      const closes = rows.map((r) => +r[4]);
      const ma = closes.reduce((a, b) => a + b, 0) / closes.length;
      const dist = (closes[closes.length - 1] / ma - 1) * 100;
      $('ind-ma').textContent = fmtPrice(ma);
      const short = closes.length < 200 ? ' (' + closes.length + ' gün veri)' : '';
      setVerdict('ind-ma-v', 'fiyat ' + fmtPct(dist) + (dist >= 0 ? ' üstünde' : ' altında') + short, dist >= 0 ? 'pos' : 'neg');
    } catch (err) { $('ind-ma').textContent = '—'; setVerdict('ind-ma-v', 'veri alınamadı'); }
  }

  // Seçili varlığın BTC'ye göre performansı (SEMBOL/BTC paritesinin değişimi)
  async function loadVsBtc() {
    const sym = selected;
    $('ind-vs-label').textContent = sym === 'BTC' ? 'BTC\'ye göre performans' : sym + ' / BTC performansı (30 gün)';
    if (sym === 'BTC') { $('ind-vs').textContent = '—'; setVerdict('ind-vs-v', 'bir altcoin seçince görünür'); return; }
    try {
      const rows = await klinesFor(sym, 'BTC', '1d', '&limit=31');
      if (sym !== selected) return;
      const c = rows.map((r) => +r[4]);
      const n = c.length - 1;
      const chg = (back) => (c[n] / c[Math.max(0, n - back)] - 1) * 100;
      const m = chg(30);
      $('ind-vs').textContent = fmtPct(m);
      $('ind-vs').className = 'value ' + signClass(m);
      setVerdict('ind-vs-v', '7 gün ' + fmtPct(chg(7)) + ' · 24 sa ' + fmtPct(chg(1)) + ' · ' + (m >= 0 ? 'BTC\'den iyi' : 'BTC\'den zayıf'), m >= 0 ? 'pos' : 'neg');
    } catch (err) { $('ind-vs').textContent = '—'; setVerdict('ind-vs-v', 'veri alınamadı'); }
  }

  async function loadAltStrength() {
    try {
      const rets = await Promise.all(COINS.map(async (c) => {
        const rows = await binance('/api/v3/klines?symbol=' + c.s + 'USDT&interval=1d&limit=31');
        return { s: c.s, r: +rows[rows.length - 1][4] / +rows[0][1] - 1 };
      }));
      const btc = rets.find((x) => x.s === 'BTC').r;
      const alts = rets.filter((x) => x.s !== 'BTC');
      const better = alts.filter((x) => x.r > btc);
      $('ind-alt').textContent = better.length + ' / ' + alts.length;
      const share = better.length / alts.length;
      const label = share >= 0.75 ? 'altcoinler önde' : share <= 0.25 ? 'BTC önde' : 'karışık';
      const best = alts.slice().sort((a, b) => b.r - a.r)[0];
      setVerdict('ind-alt-v', label + ' · en iyi ' + best.s + ' ' + fmtPct(best.r * 100) + ', BTC ' + fmtPct(btc * 100));
    } catch (err) { setVerdict('ind-alt-v', 'veri alınamadı'); }
  }

  function selectStock(sym) {
    if (sym === stock) return;
    stock = sym;
    save('fp.stock', sym);
    markSelection();
    renderStocks();
    loadChart();
  }
  function selectStockInterval(id) {
    if (id === stockInterval) return;
    stockInterval = id;
    save('fp.sint', id);
    markSelection();
    loadChart();
  }

  // ---------- Strateji testi (geri test) ----------
  // Basit kuralları geçmiş mumlarda dener. Karar mum kapanışında verilir, işlem bir sonraki mumun açılışında yapılır.
  // Her alım ve satımda komisyon + kayma payı düşülür. Yalnızca alış yönlü, tüm bakiye ile.
  const BT_INTERVALS = [{ id: '1h', label: '1sa' }, { id: '4h', label: '4sa' }, { id: '1d', label: '1G' }];
  const BT_COST = 0.0015;   // işlem başına %0,15 (komisyon %0,10 + kayma %0,05)
  const BT_WARM = 200;      // göstergelerin oturması için atlanan ilk mumlar
  const BT_STRATS = [
    { id: 'ema', name: 'EMA 20 / 50 kesişimi', desc: 'Kısa ortalama uzunun üstündeyken içeride, altına inince dışarıda.',
      step: (d, i) => d.e20[i] > d.e50[i] },
    { id: 'trend', name: 'EMA 200 trend filtresi', desc: 'Kapanış EMA 200\'ün üstündeyken içeride, altındayken dışarıda.',
      step: (d, i) => d.c[i] > d.e200[i] },
    { id: 'macd', name: 'MACD kesişimi', desc: 'MACD pozitifken içeride, negatife dönünce dışarıda.',
      step: (d, i) => d.hist[i] > 0 },
    { id: 'rsi', name: 'RSI dipten dönüş', desc: 'RSI 30\'un altından yukarı dönünce girer, 65\'i geçince çıkar.',
      step: (d, i, inPos) => (inPos ? d.rsi[i] < 65 : d.rsi[i - 1] < 30 && d.rsi[i] >= 30) },
    { id: 'brk', name: '20 mumluk kırılım', desc: 'Son 20 mumun zirvesi aşılınca girer, son 10 mumun dibi kırılınca çıkar.',
      step: (d, i, inPos) => (inPos ? d.c[i] >= d.lo10[i] : d.c[i] > d.hi20[i]) },
  ];
  let btInterval = load('fp.bti', '4h');
  if (!BT_INTERVALS.some((x) => x.id === btInterval)) btInterval = '4h';
  let btSel = load('fp.bts', 'ema');
  const BT_STOPS = [{ v: 0, label: 'Zarar durdurma yok' }, { v: 0.05, label: '%5 zarar durdurma' }, { v: 0.1, label: '%10 zarar durdurma' }];
  let btSl = +load('fp.btsl', '0') || 0;
  if (!BT_STOPS.some((x) => x.v === btSl)) btSl = 0;
  let btToken = 0, btDirty = true, btVisible = false, btRes = null;

  async function btFetch(sym, quote, iv) {
    let rows = [];
    let end = '';
    for (let page = 0; page < 3; page++) {
      const part = await klinesFor(sym, quote, iv, '&limit=1000' + end);
      if (!part.length) break;
      rows = part.concat(rows);
      if (part.length < 990) break;
      end = '&endTime=' + (part[0][0] - 1);
    }
    return rows.slice(0, -1); // son mum henüz kapanmadı
  }

  function btPrepare(rows) {
    const o = rows.map((r) => +r[1]), h = rows.map((r) => +r[2]), l = rows.map((r) => +r[3]), c = rows.map((r) => +r[4]);
    const n = c.length;
    const raw = macdHist(c);
    const hist = new Array(n).fill(null);
    for (let i = 0; i < raw.length; i++) hist[n - raw.length + i] = raw[i];
    const hi20 = new Array(n).fill(null), lo10 = new Array(n).fill(null);
    for (let i = 20; i < n; i++) {
      let hi = -Infinity, lo = Infinity;
      for (let j = i - 20; j < i; j++) hi = Math.max(hi, h[j]);
      for (let j = i - 10; j < i; j++) lo = Math.min(lo, l[j]);
      hi20[i] = hi; lo10[i] = lo;
    }
    return { t: rows.map((r) => r[0]), o, l, c, n, e20: emaArr(c, 20), e50: emaArr(c, 50), e200: emaArr(c, 200), rsi: rsiArr(c, 14), hist, hi20, lo10 };
  }

  function maxDrawdown(curve) {
    let peak = curve[0], dd = 0;
    curve.forEach((v) => { if (v > peak) peak = v; dd = Math.min(dd, v / peak - 1); });
    return dd * 100;
  }

  // sl: zarar durdurma oranı (0 = yok). Durdurulunca kural "dışarıda" demeden yeniden girilmez.
  function btRun(d, strat, sl) {
    let cash = 1, units = 0, entry = 0, raw = 0, inPos = false, bars = 0, stopped = false;
    const trades = [], curve = [];
    for (let i = BT_WARM; i < d.n; i++) {
      const want = strat.step(d, i - 1, inPos);
      if (!want) stopped = false;
      if (want && !inPos && !stopped) {
        raw = d.o[i];
        entry = d.o[i] * (1 + BT_COST);
        units = cash / entry;
        inPos = true;
      } else if (!want && inPos) {
        const exit = d.o[i] * (1 - BT_COST);
        cash = units * exit;
        trades.push(exit / entry - 1);
        inPos = false;
      }
      if (inPos && sl && d.l[i] <= raw * (1 - sl)) {
        const exit = Math.min(d.o[i], raw * (1 - sl)) * (1 - BT_COST);
        cash = units * exit;
        trades.push(exit / entry - 1);
        inPos = false;
        stopped = true;
      }
      if (inPos) bars++;
      curve.push(inPos ? units * d.c[i] : cash);
    }
    const wins = trades.filter((x) => x > 0).length;
    return {
      curve, trades: trades.length, wins, open: inPos,
      ret: (curve[curve.length - 1] - 1) * 100,
      dd: maxDrawdown(curve),
      inMarket: bars / curve.length * 100,
    };
  }

  function btHold(d) {
    const entry = d.o[BT_WARM] * (1 + BT_COST);
    const curve = [];
    for (let i = BT_WARM; i < d.n; i++) curve.push(d.c[i] / entry);
    return { curve, ret: (curve[curve.length - 1] - 1) * 100, dd: maxDrawdown(curve) };
  }

  function btPath(curve, lo, hi, w, hgt) {
    const step = Math.max(1, Math.floor(curve.length / 300));
    let dstr = '';
    for (let i = 0; i < curve.length; i += step) {
      const x = i / (curve.length - 1) * w;
      const y = hgt - (curve[i] - lo) / (hi - lo || 1) * hgt;
      dstr += (dstr ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1);
    }
    return dstr;
  }

  function btDrawCurve() {
    const svg = $('bt-curve');
    svg.textContent = '';
    if (!btRes) return;
    const r = btRes.rows.find((x) => x.s.id === btSel) || btRes.rows[0];
    const all = r.res.curve.concat(btRes.hold.curve);
    const lo = Math.min.apply(null, all), hi = Math.max.apply(null, all);
    const NS = 'http://www.w3.org/2000/svg';
    const add = (dstr, cls) => {
      const p = document.createElementNS(NS, 'path');
      p.setAttribute('d', dstr);
      p.setAttribute('class', cls);
      p.setAttribute('vector-effect', 'non-scaling-stroke');
      svg.appendChild(p);
    };
    const base = 100 - (1 - lo) / (hi - lo || 1) * 100;
    if (base >= 0 && base <= 100) add('M0 ' + base.toFixed(1) + 'L300 ' + base.toFixed(1), 'bt-base');
    add(btPath(btRes.hold.curve, lo, hi, 300, 100), 'bt-hold');
    add(btPath(r.res.curve, lo, hi, 300, 100), 'bt-strat');
    $('bt-curve-name').textContent = r.s.name;
    // Tek dönem yanıltabilir: aynı sonucu üç eşit döneme bölerek göster
    const parts = $('bt-parts');
    parts.textContent = '';
    const n = r.res.curve.length;
    const chg = (c, a, b) => (c[b] / (a ? c[a - 1] : 1) - 1) * 100;
    for (let k = 0; k < 3; k++) {
      const a = Math.floor(n * k / 3), b = Math.floor(n * (k + 1) / 3) - 1;
      const sv = chg(r.res.curve, a, b), hv = chg(btRes.hold.curve, a, b);
      const cell = el('div', 'bt-part');
      cell.appendChild(el('span', 'label', (k + 1) + '. dönem'));
      cell.appendChild(el('strong', signClass(sv), fmtPct(sv)));
      cell.appendChild(el('span', 'bt-desc', 'tut ' + fmtPct(hv)));
      parts.appendChild(cell);
    }
  }

  function btRender() {
    const list = $('bt-list');
    list.textContent = '';
    if (!btRes) return;
    const hold = btRes.hold;
    const days = Math.round((btRes.to - btRes.from) / 86400000);
    $('bt-period').textContent = new Date(btRes.from).toLocaleDateString('tr-TR') + ' – ' + new Date(btRes.to).toLocaleDateString('tr-TR')
      + ' · ' + days + ' gün · ' + btRes.bars + ' mum';
    $('bt-hold').textContent = fmtPct(hold.ret);
    $('bt-hold').className = 'value ' + signClass(hold.ret);
    $('bt-hold-v').textContent = 'en büyük düşüş ' + fmtPct(hold.dd);
    btRes.rows.forEach((r) => {
      const res = r.res;
      const b = el('button', 'bt-row');
      b.type = 'button';
      b.setAttribute('aria-pressed', String(r.s.id === btSel));
      const left = el('span', 'bt-main');
      left.appendChild(el('strong', '', r.s.name));
      left.appendChild(el('span', 'bt-desc', r.s.desc));
      const few = res.trades < 10;
      left.appendChild(el('span', 'bt-stats', res.trades + ' işlem' + (res.trades ? ' · %' + NF[0].format(res.wins / res.trades * 100) + ' kazançlı' : '')
        + ' · en büyük düşüş ' + fmtPct(res.dd) + ' · içeride geçen süre %' + NF[0].format(res.inMarket) + (res.open ? ' · şu an içeride' : '')));
      if (few) left.appendChild(el('span', 'bt-warn', 'İşlem sayısı az; bu sonuç şansa bağlı olabilir.'));
      const right = el('span', 'bt-side');
      right.appendChild(el('span', 'bt-ret ' + signClass(res.ret), fmtPct(res.ret)));
      const diff = res.ret - hold.ret;
      right.appendChild(el('span', 'bt-vs ' + (diff >= 0 ? 'pos' : 'neg'), diff >= 0 ? (res.ret < 0 ? 'tutmaktan az zarar' : 'tutmaktan iyi') : 'tutmaktan kötü'));
      b.appendChild(left);
      b.appendChild(right);
      b.addEventListener('click', () => { btSel = r.s.id; save('fp.bts', btSel); btRender(); });
      list.appendChild(b);
    });
    btDrawCurve();
  }

  async function btLoad() {
    if (!btVisible || !btDirty) return;
    btDirty = false;
    const token = ++btToken;
    const sym = selected, iv = btInterval, quote = q();
    $('bt-sym').textContent = sym + (quote === 'BTC' ? '/BTC' : '') + ' · ' + BT_INTERVALS.find((x) => x.id === iv).label;
    $('bt-msg').hidden = false;
    $('bt-msg').textContent = 'Geçmiş veri yükleniyor…';
    try {
      const rows = await btFetch(sym, quote, iv);
      if (token !== btToken) return;
      if (rows.length < BT_WARM + 100) {
        btRes = null;
        btRender();
        $('bt-body').hidden = true;
        $('bt-msg').textContent = 'Bu varlık için bu zaman diliminde yeterli geçmiş yok. Daha kısa bir zaman dilimi seç.';
        return;
      }
      const d = btPrepare(rows);
      btRes = {
        from: d.t[BT_WARM], to: d.t[d.n - 1], bars: d.n - BT_WARM, hold: btHold(d),
        rows: BT_STRATS.map((s) => ({ s, res: btRun(d, s, btSl) })).sort((a, b) => b.res.ret - a.res.ret),
      };
      $('bt-msg').hidden = true;
      $('bt-body').hidden = false;
      btRender();
    } catch (err) {
      if (token !== btToken) return;
      btDirty = true;
      $('bt-msg').textContent = 'Geçmiş veri alınamadı. Birazdan yeniden denenecek.';
      setTimeout(btLoad, 15000);
    }
  }
  function btMark() { btDirty = true; btLoad(); }

  function initBt() {
    const box = $('bt-intervals');
    BT_INTERVALS.forEach((i) => {
      const b = el('button', '', i.label);
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(i.id === btInterval));
      b.addEventListener('click', () => {
        if (i.id === btInterval) return;
        btInterval = i.id;
        save('fp.bti', i.id);
        box.querySelectorAll('button').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
        btMark();
      });
      box.appendChild(b);
    });
    const stops = $('bt-stops');
    BT_STOPS.forEach((x) => {
      const b = el('button', '', x.label);
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(x.v === btSl));
      b.addEventListener('click', () => {
        if (x.v === btSl) return;
        btSl = x.v;
        save('fp.btsl', String(x.v));
        stops.querySelectorAll('button').forEach((y) => y.setAttribute('aria-selected', String(y === b)));
        btMark();
      });
      stops.appendChild(b);
    });
    // Panel ekrana gelene kadar veri çekilmez (telefon verisini boşa harcamamak için)
    if ('IntersectionObserver' in window) {
      new IntersectionObserver((entries) => {
        btVisible = entries.some((e) => e.isIntersecting);
        btLoad();
      }, { rootMargin: '200px' }).observe($('bt-panel'));
    } else { btVisible = true; btLoad(); }
  }

  // ---------- BtcTurk: RENDER/TL (canlı, yalnızca okuma) ----------
  // Herkese açık piyasa verisi akışı; hesap, anahtar ya da emir yoktur.
  const BTK_WS = 'wss://ws-feed-pro.btcturk.com/';
  const BTK_PAIR = 'RENDERTRY';
  let usdtTry = null, btk = null, btkTick = null, btkBook = null, btkSide = 'buy', btkTimer = 0, btkLast = 0;
  const tl = (v, d) => '₺' + NF[d == null ? 2 : d].format(v);
  const bookSide = (rows, dir) => (Array.isArray(rows) ? rows : []).map((r) => ({ p: +r.P, a: +r.A }))
    .filter((r) => r.p > 0 && r.a > 0).sort((x, y) => dir * (x.p - y.p));

  // ---------- BtcTurk derinlik grafiği ve son işlemler ----------
  const DP_RANGES = [2, 5, 10];
  const TR_FILTERS = [[0, 'Tümü'], [10000, '≥ ₺10 B'], [50000, '≥ ₺50 B'], [250000, '≥ ₺250 B']];
  let dpRange = +load('fp.dpr', '5'), trMin = +load('fp.trm', '10000'), btkTrades = [];
  if (!DP_RANGES.includes(dpRange)) dpRange = 5;
  if (!TR_FILTERS.some((f) => f[0] === trMin)) trMin = 10000;

  function btkAddTrades(items) {
    (Array.isArray(items) ? items : [items]).forEach((x) => {
      const p = +x.P, a = +x.A, t = +x.D;
      if (!(p > 0) || !(a > 0) || !(t > 0) || btkTrades.some((y) => y.i === String(x.I))) return;
      btkTrades.push({ i: String(x.I), t, p, a, buy: +x.S === 0 });
    });
    btkTrades.sort((x, y) => y.t - x.t);
    if (btkTrades.length > 300) btkTrades.length = 300;
  }

  function btkDepth() {
    const svg = $('dp-svg');
    if (!btkBook || !btkBook.bids.length || !btkBook.asks.length) return;
    const mid = (btkBook.bids[0].p + btkBook.asks[0].p) / 2;
    const lo = mid * (1 - dpRange / 100), hi = mid * (1 + dpRange / 100);
    const bids = btkBook.bids.filter((r) => r.p >= lo), asks = btkBook.asks.filter((r) => r.p <= hi);
    const sum = (rows) => rows.reduce((s, r) => s + r.a, 0);
    const sumTl = (rows) => rows.reduce((s, r) => s + r.a * r.p, 0);
    const max = Math.max(sum(bids), sum(asks), 1e-9);
    const x = (p) => ((p - lo) / (hi - lo) * 300).toFixed(1);
    const y = (v) => (116 - v / max * 108).toFixed(1);
    const area = (rows, edge) => {
      if (!rows.length) return '';
      let cum = 0, d = 'M' + x(rows[0].p) + ' 116';
      rows.forEach((r) => { d += 'L' + x(r.p) + ' ' + y(cum); cum += r.a; d += 'L' + x(r.p) + ' ' + y(cum); });
      return d + 'L' + x(edge) + ' ' + y(cum) + 'L' + x(edge) + ' 116Z';
    };
    svg.innerHTML = '<path d="' + area(bids, lo) + '" class="dp-bid"/><path d="' + area(asks, hi) + '" class="dp-ask"/>'
      + '<line x1="150" x2="150" y1="0" y2="116" class="dp-midline" vector-effect="non-scaling-stroke"/>'; // yalnızca sayılardan üretilir
    $('dp-lo').textContent = tl(lo);
    $('dp-hi').textContent = tl(hi);
    $('dp-mid').textContent = 'orta ' + tl(mid) + ' · ±%' + dpRange;
    $('dp-bid').textContent = NF[0].format(sum(bids)) + ' RENDER';
    $('dp-ask').textContent = NF[0].format(sum(asks)) + ' RENDER';
    $('dp-bid-tl').textContent = '≈ ' + tl(sumTl(bids), 0) + ' · ' + bids.length + ' kademe';
    $('dp-ask-tl').textContent = '≈ ' + tl(sumTl(asks), 0) + ' · ' + asks.length + ' kademe';
    [['dp-wall-bid', bids], ['dp-wall-ask', asks]].forEach((w) => {
      const box = $(w[0]);
      box.textContent = '';
      w[1].slice().sort((a, b) => b.a - a.a).slice(0, 3).forEach((r) => {
        const li = el('li');
        li.appendChild(el('strong', '', tl(r.p)));
        li.appendChild(el('span', '', NF[0].format(r.a) + ' RENDER · ' + tl(r.a * r.p, 0) + ' · %' + NF[1].format(Math.abs(r.p / mid - 1) * 100) + ' uzakta'));
        box.appendChild(li);
      });
    });
  }

  function btkTradesRender() {
    const list = $('tr-list');
    list.textContent = '';
    const rows = btkTrades.filter((r) => r.p * r.a >= trMin).slice(0, 25);
    if (!rows.length) { list.appendChild(el('li', 'empty', btkTrades.length ? 'Bu büyüklükte işlem yok; süzgeci küçült.' : 'İşlemler bekleniyor…')); return; }
    rows.forEach((r) => {
      const li = el('li', r.buy ? 'short' : 'long');
      li.appendChild(el('time', '', new Date(r.t).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })));
      li.appendChild(el('strong', '', tl(r.p)));
      li.appendChild(el('span', 'lq-side', (r.buy ? 'alış' : 'satış') + ' · ' + NF[r.a >= 100 ? 0 : 2].format(r.a)));
      li.appendChild(el('span', 'lq-usd', tl(r.p * r.a, 0)));
      list.appendChild(li);
    });
  }

  function initDepth() {
    const rb = $('dp-range');
    DP_RANGES.forEach((d) => {
      const b = el('button', '', '±%' + d);
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(d === dpRange));
      b.addEventListener('click', () => {
        dpRange = d;
        save('fp.dpr', String(d));
        rb.querySelectorAll('button').forEach((z) => z.setAttribute('aria-selected', String(z === b)));
        btkDepth();
      });
      rb.appendChild(b);
    });
    const fb = $('tr-filters');
    TR_FILTERS.forEach((f) => {
      const b = el('button', '', f[1]);
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(f[0] === trMin));
      b.addEventListener('click', () => {
        trMin = f[0];
        save('fp.trm', String(f[0]));
        fb.querySelectorAll('button').forEach((z) => z.setAttribute('aria-selected', String(z === b)));
        btkTradesRender();
      });
      fb.appendChild(b);
    });
  }

  function btkConnect() {
    if (btk || document.hidden) return;
    let sock;
    try { sock = new WebSocket(BTK_WS); } catch (err) { return; }
    btk = sock;
    sock.onopen = () => {
      ['ticker', 'orderbook', 'trade'].forEach((ch) => sock.send(JSON.stringify([151, { type: 151, channel: ch, event: BTK_PAIR, join: true }])));
    };
    sock.onmessage = (ev) => {
      let d;
      try { d = JSON.parse(ev.data); } catch (err) { return; }
      if (!Array.isArray(d) || !d[1]) return;
      if (d[0] === 421 && d[1].symbol === BTK_PAIR) btkAddTrades(d[1].items);
      else if (d[1].PS !== BTK_PAIR) return;
      else if (d[0] === 422) btkAddTrades(d[1]);
      else if (d[0] === 402) btkTick = d[1];
      else if (d[0] === 431) btkBook = { asks: bookSide(d[1].AO, 1), bids: bookSide(d[1].BO, -1) };
      else return;
      btkLast = Date.now();
      if (!btkTimer) btkTimer = setTimeout(() => { btkTimer = 0; btkRender(); }, 500);
    };
    sock.onclose = () => { if (btk === sock) { btk = null; setTimeout(btkConnect, 5000); } btkRender(); };
    sock.onerror = () => { try { sock.close(); } catch (err) { /* zaten kapalı */ } };
  }

  function btkRender() {
    const live = btk && btk.readyState === 1 && Date.now() - btkLast < 20000;
    $('btk-state').textContent = live ? 'canlı · yalnızca okuma' : 'bağlanıyor…';
    const t = btkTick;
    if (t) {
      const last = +t.LA, bid = +t.B, ask = +t.A, dp = (last / +t.O - 1) * 100;
      $('btk-last').textContent = tl(last);
      setVerdict('btk-last-v', '24 sa ' + fmtPct(dp), dp >= 0 ? 'pos' : 'neg');
      $('btk-ba').textContent = tl(bid) + ' / ' + tl(ask);
      setVerdict('btk-ba-v', 'fark %' + NF[2].format((ask / bid - 1) * 100) + ' · en iyi fiyatta ' + NF[0].format(+t.BA) + ' / ' + NF[0].format(+t.AA) + ' RENDER');
      const g = state.RENDER.price * usdtTry;
      if (isFinite(g) && g > 0) {
        const prem = ((bid + ask) / 2 / g - 1) * 100;
        $('btk-prem').textContent = fmtPct(prem);
        setVerdict('btk-prem-v', 'global ' + tl(g) + ' · ' + (Math.abs(prem) < 0.3 ? 'uyumlu' : prem > 0 ? 'BtcTurk pahalı' : 'BtcTurk ucuz'),
          Math.abs(prem) >= 0.5 ? 'warn' : '');
      }
      $('btk-vol').textContent = NF[0].format(+t.V) + ' RENDER';
      setVerdict('btk-vol-v', '≈ ' + tl(+t.V * +t.AV, 0));
    }
    btkCalc();
    renderOzet();
    if (page === 'sinyal') { btkDepth(); btkTradesRender(); }
  }

  // Yazılan tutar canlı emir defterinde yürütülseydi ortalama hangi fiyattan dolardı
  function btkCalc() {
    const out = $('btk-calc');
    const amt = parseFloat($('btk-amt').value);
    out.className = 'calc-out';
    if (!btkBook) { out.textContent = 'Emir defteri bekleniyor…'; return; }
    if (!(amt > 0)) { out.textContent = 'Bir tutar yaz.'; return; }
    const rows = btkSide === 'buy' ? btkBook.asks : btkBook.bids;
    if (!rows.length) { out.textContent = 'Defterin bu tarafı boş.'; return; }
    let left = amt, qty = 0, spent = 0, steps = 0;
    for (const r of rows) {
      const take = Math.min(left, r.p * r.a);
      qty += take / r.p;
      spent += take;
      left -= take;
      steps++;
      if (left <= 0.01) break;
    }
    const best = rows[0].p, avg = spent / qty;
    const slip = Math.abs(avg / best - 1) * 100;
    let text = 'Ortalama fiyat ' + tl(avg, 3) + ' (en iyi ' + tl(best) + ') · kayma %' + NF[2].format(slip)
      + ' ≈ ' + tl(spent * slip / 100, 0) + ' · ' + NF[0].format(qty) + ' RENDER · ' + steps + ' kademe';
    if (left > 0.01) {
      text = 'Görünen defter yetmiyor: en fazla ' + tl(spent, 0) + ' doluyor (' + steps + ' kademe, ortalama ' + tl(avg, 3) + ', kayma %'
        + NF[2].format(slip) + '). Kalan ' + tl(left, 0) + ' için fiyat daha da kayar.';
      out.className = 'calc-out warn';
    } else if (slip >= 0.5) out.className = 'calc-out warn';
    out.textContent = text;
  }

  function initBtk() {
    $('btk-side').querySelectorAll('button').forEach((b) => {
      b.addEventListener('click', () => {
        btkSide = b.dataset.id;
        $('btk-side').querySelectorAll('button').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
        btkCalc();
      });
    });
    $('btk-amt').addEventListener('input', btkCalc);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) btkConnect();
      else if (btk) { const s = btk; btk = null; s.close(); }
    });
    btkConnect();
  }

  // ---------- AI gündemi (Teknoloji sekmesi) ----------
  const AI_TOPICS = { model: 'Model', urun: 'Ürün', hizmet: 'Hizmet ve API', benchmark: 'Benchmark', arastirma: 'Araştırma',
    acik: 'Açık kaynak', sektor: 'Şirket ve sektör', genel: 'Genel' };
  const AI_FILTERS = [
    { id: 'all', label: 'Tümü', test: () => true },
    { id: '24h', label: 'Son 24 saat', test: (n) => Date.now() / 1000 - n.ts < 86400 },
    { id: 'saved', label: '★ Kaydedilenler', test: () => true },
    { id: 'model', label: 'Modeller', test: (n) => n.topic === 'model' },
    { id: 'urun', label: 'Ürünler', test: (n) => n.topic === 'urun' },
    { id: 'hizmet', label: 'Hizmet ve API', test: (n) => n.topic === 'hizmet' },
    { id: 'benchmark', label: 'Benchmark', test: (n) => n.topic === 'benchmark' },
    { id: 'arastirma', label: 'Araştırma', test: (n) => n.topic === 'arastirma' },
    { id: 'acik', label: 'Açık kaynak', test: (n) => n.topic === 'acik' },
    { id: 'blog', label: 'Uzman blogları', test: (n) => n.kind === 'blog' },
    { id: 'official', label: 'Resmi duyurular', test: (n) => n.official },
    { id: 'top', label: 'Çok konuşulan', test: (n) => n.n >= 2 },
    { id: 'sektor', label: 'Şirket ve sektör', test: (n) => n.topic === 'sektor' },
    { id: 'genel', label: 'Genel', test: (n) => n.topic === 'genel' },
  ];
  let aiFilter = load('fp.aif', 'all');
  // Kaydedilenler süzgeci açılışta hatırlanmaz: liste boşsa gündem boş görünürdü
  if (!AI_FILTERS.some((f) => f.id === aiFilter) || aiFilter === 'saved') aiFilter = 'all';
  let aiShown = 25;
  const aiSeen = +load('fp.aiSeen', '0') || 0;
  let aiSub = load('fp.aisub', 'gundem');
  if (!['gundem', 'modeller', 'kesfet', 'siteler'].includes(aiSub)) aiSub = 'gundem';
  let aiLab = '';
  const AI_LABS = [['OpenAI', /openai|chatgpt|\bgpt-?\d|\bsora\b|codex/i], ['Anthropic', /anthropic|claude/i],
    ['Google', /google|gemini|deepmind|\bveo\b|gemma/i], ['Meta', /\bmeta\b|\bllama\b/i], ['Microsoft', /microsoft|copilot/i],
    ['xAI', /\bxai\b|\bgrok\b/i], ['Nvidia', /nvidia/i], ['Apple', /\bapple\b/i], ['Amazon', /amazon|\baws\b|alexa/i],
    ['Mistral', /mistral|devstral|codestral|magistral/i], ['DeepSeek', /deepseek/i], ['Alibaba', /alibaba|qwen|\bwan[- ]?\d/i],
    ['Moonshot', /moonshot|\bkimi\b/i], ['Zhipu (GLM)', /zhipu|\bz\.ai\b|\bglm[-\d]/i], ['MiniMax', /minimax|hailuo/i],
    ['ByteDance', /bytedance|doubao|seedance|seedream/i], ['Baidu', /baidu|\bernie\b/i], ['Tencent', /tencent|hunyuan/i],
    ['Kuaishou', /kuaishou|\bkling\b/i], ['Xiaomi', /xiaomi|\bmimo\b/i]];
  // "Sonra oku": yalnızca bu tarayıcıda saklanır
  let saved = [];
  try { saved = JSON.parse(load('fp.saved', '[]')); } catch (err) { saved = []; }
  if (!Array.isArray(saved)) saved = [];
  const isSaved = (id) => saved.some((x) => x.id === id);
  function toggleSaved(n) {
    if (isSaved(n.id)) saved = saved.filter((x) => x.id !== n.id);
    else saved.unshift({ id: n.id, title: String(n.title).slice(0, 240), url: n.url, source: n.source, ts: n.ts, topic: n.topic, kind: n.kind, official: !!n.official, n: n.n || 1, desc: String(n.desc || '').slice(0, 200) });
    saved = saved.slice(0, 100);
    save('fp.saved', JSON.stringify(saved));
  }

  function initAi() {
    const box = $('ai-filters');
    AI_FILTERS.forEach((f) => {
      const b = el('button', '', f.label);
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.dataset.id = f.id;
      b.addEventListener('click', () => { aiFilter = f.id; aiShown = 25; save('fp.aif', f.id); renderAi(); });
      box.appendChild(b);
    });
    $('ai-more').addEventListener('click', () => { aiShown += 25; renderAi(); });
    document.querySelectorAll('[data-go-ai]').forEach((b) => b.addEventListener('click', () => {
      const go = b.dataset.goAi;
      aiFilter = go;
      aiLab = '';
      aiShown = 25;
      save('fp.aif', go);
      renderAi();
      $('ai-news-panel').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }));
  }

  // ---------- AI nabzı: sayılar, günlük sütunlar, konu çubukları, çok konuşulanlar ----------
  const AI_ORDER = ['model', 'urun', 'hizmet', 'benchmark', 'arastirma', 'acik', 'sektor', 'genel'];
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let aiKey = '', aiPulseKey = '';

  function countUp(node, to) {
    const from = +node.dataset.v || 0;
    node.dataset.v = to;
    if (calm || from === to) { node.textContent = NF[0].format(to); return; }
    const t0 = performance.now();
    const step = (t) => {
      const k = Math.min(1, (t - t0) / 700);
      node.textContent = NF[0].format(Math.round(from + (to - from) * (1 - Math.pow(1 - k, 3))));
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  function renderAiPulse(all) {
    document.querySelectorAll('#aip-topics button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.id === aiFilter)));
    document.querySelectorAll('#aip-labs button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.lab === aiLab)));
    if (aiPulseKey === news.updated + '|' + all.length) return;
    aiPulseKey = news.updated + '|' + all.length;
    const now = Date.now() / 1000;
    countUp($('aip-day'), all.filter((n) => now - n.ts < 86400).length);
    countUp($('aip-off'), all.filter((n) => n.official).length);
    countUp($('aip-models'), all.filter((n) => n.topic === 'model').length);  // gündemdeki "Modeller" süzgeciyle aynı

    // Günlük sütunlar: her sütun konulara göre bölünür
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const days = [];
    for (let k = 6; k >= 0; k--) {
      const t = start.getTime() / 1000 - k * 86400;
      days.push({ t, total: 0, by: {} });
    }
    const byTopic = {};
    all.forEach((n) => {
      byTopic[n.topic] = (byTopic[n.topic] || 0) + 1;
      const d = days.find((x) => n.ts >= x.t && n.ts < x.t + 86400);
      if (d) { d.total++; d.by[n.topic] = (d.by[n.topic] || 0) + 1; }
    });
    const maxDay = Math.max(1, ...days.map((d) => d.total));
    const box = $('aip-days');
    box.textContent = '';
    const tip = $('aip-tip');
    days.forEach((d, i) => {
      const date = new Date(d.t * 1000);
      const b = el('button', 'ai-day');
      b.type = 'button';
      b.style.setProperty('--i', i);
      b.appendChild(el('span', 'ai-n', d.total));
      const wrap = el('span', 'ai-colwrap');
      const stack = el('span', 'ai-stack');
      stack.style.height = (d.total / maxDay * 100).toFixed(1) + '%';
      AI_ORDER.forEach((tp) => {
        if (!d.by[tp]) return;
        const seg = el('i', 't-' + tp);
        seg.style.flexGrow = d.by[tp];
        stack.appendChild(seg);
      });
      wrap.appendChild(stack);
      b.appendChild(wrap);
      b.appendChild(el('span', 'ai-d', i === 6 ? 'bugün' : date.toLocaleDateString('tr-TR', { weekday: 'short' })));
      const text = date.toLocaleDateString('tr-TR', { weekday: 'long', day: 'numeric', month: 'long' }) + ': ' + d.total + ' haber'
        + AI_ORDER.filter((tp) => d.by[tp]).map((tp) => ' · ' + AI_TOPICS[tp] + ' ' + d.by[tp]).join('');
      b.setAttribute('aria-label', text);
      b.addEventListener('click', () => {
        box.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
        tip.textContent = text;
      });
      box.appendChild(b);
    });

    // Konu çubukları: aynı renkler sütunların da açıklamasıdır
    const tb = $('aip-topics');
    tb.textContent = '';
    const maxTopic = Math.max(1, ...AI_ORDER.map((tp) => byTopic[tp] || 0));
    AI_ORDER.forEach((tp, i) => {
      const c = byTopic[tp] || 0;
      if (!c) return;
      const b = el('button', 'ai-topic t-' + tp);
      b.type = 'button';
      b.dataset.id = tp;
      b.style.setProperty('--i', i);
      b.setAttribute('aria-pressed', String(aiFilter === tp));
      b.appendChild(el('span', 'ai-tname', AI_TOPICS[tp]));
      const bar = el('span', 'ai-tbar');
      const fill = el('i');
      fill.style.width = Math.max(2, c / maxTopic * 100).toFixed(1) + '%';
      bar.appendChild(fill);
      b.appendChild(bar);
      b.appendChild(el('span', 'ai-tcount', c));
      b.addEventListener('click', () => {
        aiFilter = aiFilter === tp ? 'all' : tp;
        aiShown = 25;
        save('fp.aif', aiFilter);
        renderAi();
        if (aiFilter !== 'all') $('ai-news-panel').scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' });
      });
      tb.appendChild(b);
    });

    // Laboratuvar çubukları: başlıkta adı ya da ürünü geçen haber sayısı
    const lb = $('aip-labs');
    lb.textContent = '';
    const labs = AI_LABS.map((l) => [l[0], all.filter((n) => l[1].test(n.title) || n.source === l[0]).length]).filter((l) => l[1])
      .sort((a, b) => b[1] - a[1]).slice(0, 8);
    labs.forEach((l, i) => {
      const b = barButton(l[0], l[1], labs[0][1], aiLab === l[0], i, () => {
        aiLab = aiLab === l[0] ? '' : l[0];
        aiShown = 25;
        renderAi();
        if (aiLab) $('ai-news-panel').scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' });
      });
      b.dataset.lab = l[0];
      lb.appendChild(b);
    });

    // Çok konuşulanlar: kaynak sayısına göre
    const hot = $('aip-hot');
    hot.textContent = '';
    const top = all.filter((n) => n.n >= 2 && now - n.ts < 172800).sort((a, b) => (b.n - a.n) || (b.ts - a.ts)).slice(0, 6);
    if (!top.length) hot.appendChild(el('p', 'empty', 'Son 48 saatte birden çok yayının yazdığı bir AI haberi yok.'));
    top.forEach((n, i) => {
      const a = el('a', 'ai-card t-' + n.topic);
      if (/^https?:\/\//.test(n.url)) a.href = n.url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.style.setProperty('--i', i);
      const head = el('span', 'ai-card-head');
      head.appendChild(el('strong', '', n.n));
      head.appendChild(el('span', '', 'kaynak'));
      head.appendChild(el('span', 'ai-card-topic', AI_TOPICS[n.topic] || 'AI'));
      a.appendChild(head);
      a.appendChild(el('span', 'ai-card-title', n.title));
      a.appendChild(el('span', 'n-meta', n.source + ' · ' + ago(n.ts)));
      hot.appendChild(a);
    });
  }

  // AA'ya son 7 günde giren dil modelleri: hiçbir yayın yazmasa da gündemin "Modeller" süzgecinde görünür.
  // Aynı modelin düşünme seviyeleri tek satır olur; adı zaten bir haber başlığında geçiyorsa eklenmez.
  function aaNewsItems(newsAi) {
    if (typeof aaLLM !== 'function' || !aa) return [];
    const now = Date.now() / 1000, titles = newsAi.map((n) => String(n.title).toLowerCase());
    const byBase = new Map();
    aaLLM().forEach((r) => {
      const ts = relTs(r);
      if (!ts || now - ts > 7 * 86400) return;
      const base = String(r.name).replace(/\s*\(.*?\)\s*/g, ' ').trim();
      const cur = byBase.get(base);
      if (!cur || r.score > cur.score) byBase.set(base, Object.assign({}, r, { base, ts }));
    });
    const mediaItems = mediaNew().filter((m) => now - m.ts < 7 * 86400 && !titles.some((t) => t.includes(String(m.name).toLowerCase())))
      .map((m) => ({
        id: 'aam-' + m.slug, title: m.name + ' Artificial Analysis video/görsel sıralamasına girdi · ' + mediaRanks(m),
        url: mediaUrl(m), source: 'Artificial Analysis', kind: 'haber', official: false, ts: Math.min(now, m.ts), topic: 'model', n: 1,
        cls: m.cats.map((c) => c.cat),
        desc: (m.org || '') + ' · insanların kör karşılaştırmasıyla oluşan arena sıralaması',
      }));
    return mediaItems.concat(Array.from(byBase.values()).filter((r) => !titles.some((t) => t.includes(r.base.toLowerCase()))).map((r) => ({
      id: 'aa-' + r.slug, title: r.base + ' Artificial Analysis sıralamasına girdi · zekâ ' + NF[1].format(r.score), cls: ['dil'],
      url: 'https://artificialanalysis.ai/models/' + encodeURIComponent(r.slug || ''), source: 'Artificial Analysis',
      kind: 'haber', official: false, ts: Math.min(now, r.ts + 12 * 3600), topic: 'model', n: 1,
      desc: r.org + ' · çıkış ' + new Date(r.ts * 1000).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long' }) +
        (r.pout != null ? ' · 1M token $' + NF[2].format(r.pin || 0) + ' / $' + NF[2].format(r.pout) : ''),
    })));
  }
  const aiAll = () => {
    const base = news && Array.isArray(news.ai) ? news.ai : [];
    return base.concat(aaNewsItems(base)).sort((a, b) => b.ts - a.ts);
  };

  function renderAi() {
    if (!news) return;
    const all = aiAll();
    if (page === 'ai' && all.length) setTimeout(() => save('fp.aiSeen', String(all[0].ts)), 8000);
    renderAiPulse(all);
    renderOzAi();
    // Veri ve süzgeç değişmediyse listeyi yeniden kurma: canlandırma her iki dakikada bir baştan oynamasın
    const key = news.updated + '|' + all.length + '|' + aiFilter + '|' + aiShown + '|' + aiLab + '|' + saved.length + '|' + aiQuery;
    if (key === aiKey) return;
    aiKey = key;
    document.querySelectorAll('#ai-filters button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.id === aiFilter)));
    const lab = AI_LABS.find((l) => l[0] === aiLab);
    const items = (aiFilter === 'saved' ? saved : all).filter(AI_FILTERS.find((f) => f.id === aiFilter).test)
      .filter((n) => !lab || lab[1].test(n.title) || n.source === lab[0])
      .filter(matcher(aiQuery) || (() => true));
    const list = $('ai-list');
    list.textContent = '';
    if (!items.length) list.appendChild(el('li', 'empty', aiQuery ? 'Aramana uyan haber yok.' : aiFilter === 'saved' ? 'Henüz kaydettiğin haber yok. Bir haberin yanındaki yıldıza dokun.' : all.length ? 'Son 7 günde bu filtreye uyan haber yok.' : 'AI gündemi henüz yüklenmedi.'));
    items.slice(0, aiShown).forEach((n, i) => {
      const li = el('li');
      li.style.setProperty('--i', Math.min(i, 14));
      const a = el('a');
      if (/^https?:\/\//.test(n.url)) a.href = n.url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.appendChild(el('span', 'n-dot ai-' + n.topic));
      const body = el('span');
      const meta = el('span', 'n-meta', ago(n.ts) + ' · ' + n.source + (n.official ? ' · resmi duyuru' : n.kind === 'blog' ? ' · kişisel blog' : ''));
      if (n.n >= 2) meta.appendChild(el('span', 'badge-conf', n.n + ' kaynak'));
      if (aiSeen && n.ts > aiSeen) meta.appendChild(el('span', 'badge-new', 'YENİ'));
      body.appendChild(meta);
      body.appendChild(el('span', 'n-title', n.title));
      if (n.desc) body.appendChild(el('span', 'n-desc', String(n.desc).slice(0, 200)));
      const tags = el('span', 'n-tags');
      tags.appendChild(el('span', n.topic === 'model' || n.topic === 'benchmark' ? 'hot' : '', AI_TOPICS[n.topic] || 'AI'));
      if (n.cls) classTags(n.cls).forEach((t) => tags.appendChild(t));
      (n.also || []).slice(0, 3).forEach((s) => tags.appendChild(el('span', '', 'ayrıca ' + s)));
      body.appendChild(tags);
      a.appendChild(body);
      li.appendChild(a);
      const star = el('button', 'n-save', isSaved(n.id) ? '★' : '☆');
      star.type = 'button';
      star.setAttribute('aria-label', 'Sonra oku listesine ekle ya da çıkar');
      star.setAttribute('aria-pressed', String(isSaved(n.id)));
      star.addEventListener('click', () => {
        toggleSaved(n);
        star.textContent = isSaved(n.id) ? '★' : '☆';
        star.setAttribute('aria-pressed', String(isSaved(n.id)));
        aiKey = news.updated + '|' + all.length + '|' + aiFilter + '|' + aiShown + '|' + aiLab + '|' + saved.length + '|' + aiQuery;
        if (aiFilter === 'saved') { aiKey = ''; renderAi(); }
      });
      li.appendChild(star);
      list.appendChild(li);
    });
    $('ai-more').hidden = items.length <= aiShown;
    $('ai-updated').textContent = all.length + ' haber · ' + ago(news.updated);
  }

  // ---------- AI sekmesi: modeller, demolar, makaleler, projeler ----------
  let aiData = null, aiBusy = false, aiLoaded = 0;
  const compact = (v) => (v >= 1e6 ? NF[1].format(v / 1e6) + ' M' : v >= 1e3 ? NF[1].format(v / 1e3) + ' K' : String(v));
  const safeUrl = (u, host) => (typeof u === 'string' && u.indexOf('https://' + host + '/') === 0 ? u : '');
  const priceText = (r) => (!r.in && !r.out ? 'ücretsiz' : '$' + NF[2].format(r.in) + ' / $' + NF[2].format(r.out) + ' (1M token giriş/çıkış)');

  function aiRows(id, rows, host, title, meta, val, extra) {
    const list = $(id);
    list.textContent = '';
    if (!Array.isArray(rows) || !rows.length) { list.appendChild(el('li', 'empty', 'Veri henüz yok.')); return; }
    // Çubuk: satırın değeri listedeki en büyük değere oranlanır
    const max = Math.max(1, ...rows.map((r) => +val(r) || 0));
    let rank = 0;
    rows.forEach((r) => {
      const url = safeUrl(r.url, host);
      if (!url) return;
      const li = el('li');
      li.style.setProperty('--i', Math.min(rank, 14));
      const a = el('a');
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.className = 'ranked';
      a.appendChild(el('span', 'ai-rank', ++rank));
      const body = el('span');
      body.appendChild(el('span', 'n-title', title(r)));
      body.appendChild(el('span', 'n-meta', meta(r)));
      const bar = el('span', 'ai-bar');
      const fill = el('i');
      fill.style.width = Math.max(2, (+val(r) || 0) / max * 100).toFixed(1) + '%';
      bar.appendChild(fill);
      if (extra) extra(r, body);
      body.appendChild(bar);
      a.appendChild(body);
      li.appendChild(a);
      list.appendChild(li);
    });
  }

  // ---------- Model sıralaması: Artificial Analysis (zekâ, hız, fiyat, video, görsel) + LMArena WebDev (kodlama) ----------
  // AA'nın ücretsiz API'sinde kodlama puanı yok (Kodlama Endeksi kaldırıldı, Coding Agent Index ücretli); kodlama LMArena'dan
  // LMArena kuruluş adları küçük harf ve kısa gelir (ör. "anthropic", "google"): kökeni bulmak için AA adına çevrilir
  const WEBDEV_ORG = { anthropic: 'Anthropic', openai: 'OpenAI', google: 'Google', xai: 'xAI', deepseek: 'DeepSeek', alibaba: 'Alibaba',
    meta: 'Meta', mistral: 'Mistral', moonshot: 'Kimi', 'moonshot ai': 'Kimi', zhipu: 'Z AI', 'z.ai': 'Z AI', minimax: 'MiniMax',
    tencent: 'Tencent', xiaomi: 'Xiaomi', bytedance: 'ByteDance' };
  const MS_TABS = [
    ['zeka', 'Zekâ'], ['kod', 'Kodlama'], ['hiz', 'Hız'], ['ucuz', 'Fiyat / zekâ'],
    ['t2va', 'Video (sesli)'], ['t2v', 'Video'], ['i2va', 'Görsel→Video (sesli)'], ['i2v', 'Görsel→Video'], ['t2i', 'Görsel'],
    ['ied', 'Görsel düzenleme'], ['tts', 'Seslendirme'], ['s2s', 'Sesli asistan'], ['stt', 'Konuşmayı yazıya'],
    ['musv', 'Müzik (sözlü)'], ['musi', 'Müzik (enstrümantal)'],
  ];
  let aa = null, msTab = load('fp.ms', 'zeka');
  if (!MS_TABS.some((t) => t[0] === msTab)) msTab = 'zeka';
  const MEDIA_LABEL = { t2v: 'Video', t2va: 'Video (sesli)', i2v: 'Görsel→Video', i2va: 'Görsel→Video (sesli)', t2i: 'Görsel',
    ied: 'Görsel düzenleme', tts: 'Seslendirme', s2s: 'Sesli asistan', stt: 'Konuşmayı yazıya', musv: 'Müzik (sözlü)', musi: 'Müzik (enstrümantal)' };
  // AA'daki sayfa adresleri (kategori -> yol)
  const MEDIA_PAGE = { t2v: 'video/leaderboard/text-to-video', t2va: 'video/leaderboard/text-to-video', i2v: 'video/leaderboard/image-to-video',
    i2va: 'video/leaderboard/image-to-video', t2i: 'text-to-image/leaderboard/text-to-image', ied: 'text-to-image',
    tts: 'text-to-speech/leaderboard/provider-voice', s2s: 'speech-to-speech', stt: 'speech-to-text/non-streaming',
    musv: 'music/leaderboard/vocals', musi: 'music/leaderboard/vocals' };
  const MCLASS = { dil: 'Dil', t2v: 'Video', t2va: 'Video', i2v: 'Görsel→Video', i2va: 'Görsel→Video', t2i: 'Görsel',
    ied: 'Görsel düzenleme', tts: 'Ses', s2s: 'Ses', stt: 'Ses', musv: 'Müzik', musi: 'Müzik' };
  const MCLASS_CSS = { dil: 'dil', t2v: 'vid', t2va: 'vid', i2v: 'i2v', i2va: 'i2v', t2i: 'img', ied: 'edt', tts: 'aud', s2s: 'aud', stt: 'aud',
    musv: 'mus', musi: 'mus' };
  const SOUND_CATS = new Set(['t2va', 'i2va', 'musv']);  // ♪: sesli/sözlü sürüm
  // Sesli kategoride ♪ işareti; aynı sınıf birden çok kez yazılmaz
  // Kısaltmalar: LLM dil modeli, T2V metinden video, I2V görselden video, T2I metinden görsel, I2I görsel düzenleme,
  // TTS seslendirme, STT konuşmayı yazıya, S2S sesli asistan, Music müzik; ♪ sesli/sözlü sürüm
  const MABBR = { dil: 'LLM', t2v: 'T2V', t2va: 'T2V', i2v: 'I2V', i2va: 'I2V', t2i: 'T2I', ied: 'I2I', tts: 'TTS', s2s: 'S2S',
    stt: 'STT', musv: 'Music', musi: 'Music' };
  const MABBR_TITLE = { LLM: 'Dil modeli', T2V: 'Metinden video', I2V: 'Görselden video', T2I: 'Metinden görsel', I2I: 'Görsel düzenleme',
    TTS: 'Seslendirme (metinden sese)', STT: 'Konuşmayı yazıya', S2S: 'Sesli asistan (konuşmadan konuşmaya)', Music: 'Müzik' };
  function classTags(cats) {
    const order = Object.keys(MABBR);
    const seen = new Map();  // kısaltma -> [css sınıfı, sesli mi]
    cats.slice().sort((a, b) => order.indexOf(a) - order.indexOf(b)).forEach((c) => {
      const ab = MABBR[c];
      if (!ab) return;
      const cur = seen.get(ab);
      seen.set(ab, [MCLASS_CSS[c], (cur && cur[1]) || SOUND_CATS.has(c)]);
    });
    return Array.from(seen.entries()).map(([ab, [css, snd]]) => {
      const t = el('span', 'mtag mt-' + css, ab + (snd ? ' ♪' : ''));
      t.title = MABBR_TITLE[ab] + (snd ? ' (sesli)' : '');
      return t;
    });
  }
  // ---------- Model kökeni: geliştiren şirketin ülkesi (bayrak) ve açık/kapalı ağırlık ----------
  // Artificial Analysis'in ücretsiz verisi ikisini de vermiyor: şirket -> ülke tablosu ve model ailesi kuralları elle tutulur.
  // Emin olunmayan şirket ya da modelde etiket konmaz (yanlış etiket yerine boş).
  const COUNTRY_TR = { US: 'ABD', CN: 'Çin', FR: 'Fransa', CA: 'Kanada', KR: 'Güney Kore', JP: 'Japonya', AE: 'BAE', DE: 'Almanya',
    GB: 'Birleşik Krallık', ES: 'İspanya', AU: 'Avustralya', IL: 'İsrail', IN: 'Hindistan', SG: 'Singapur' };
  const ORG_COUNTRY = {
    'openai': 'US', 'anthropic': 'US', 'google': 'US', 'meta': 'US', 'spacexai': 'US', 'xai': 'US', 'nvidia': 'US',
    'thinking machines': 'US', 'reflection': 'US', 'liquid ai': 'US', 'heygen': 'US', 'fal': 'US', 'pika art': 'US',
    'microsoft ai': 'US', 'microsoft': 'US', 'amazon': 'US', 'creatify': 'US', 'utopai studios': 'US', 'runway': 'US',
    'luma ai': 'US', 'luma': 'US', 'midjourney': 'US', 'ideogram': 'CA', 'recraft': 'US', 'allen ai': 'US', 'ai2': 'US', 'ibm': 'US',
    'perplexity': 'US', 'apple': 'US', 'adobe': 'US', 'elevenlabs': 'US', 'suno': 'US',
    'deepseek': 'CN', 'alibaba': 'CN', 'qwen': 'CN', 'z ai': 'CN', 'zhipu': 'CN', 'kimi': 'CN', 'moonshot ai': 'CN', 'xiaomi': 'CN',
    'inclusionai': 'CN', 'ant group': 'CN', 'tencent': 'CN', 'baidu': 'CN', 'stepfun': 'CN', 'joy future academy': 'CN',
    'nanbeige': 'CN', 'china mobile': 'CN', 'minimax': 'CN', 'bytedance seed': 'CN', 'bytedance': 'CN', 'klingai': 'CN',
    'kuaishou': 'CN', 'sand.ai': 'CN', 'skywork ai': 'CN', 'vidu': 'CN', 'shengshu': 'CN', 'meituan': 'CN', '01.ai': 'CN',
    'mistral': 'FR', 'cohere': 'CA', 'upstage': 'KR', 'sk telecom': 'KR', 'lg ai research': 'KR', 'naver': 'KR',
    'sakana ai': 'JP', 'institute of foundation models': 'AE', 'mbzuai': 'AE', 'tii': 'AE', 'g42': 'AE',
    'black forest labs': 'DE', 'pruna ai': 'DE', 'multiverse computing': 'ES', 'canva': 'AU', 'stability ai': 'GB',
    'ai21 labs': 'IL', 'sarvam ai': 'IN',
    'cartesia': 'US', 'hume ai': 'US', 'hume': 'US', 'deepgram': 'US', 'assemblyai': 'US', 'sesame': 'US', 'udio': 'US',
    'inworld': 'US', 'inworld ai': 'US', 'rime': 'US', 'rime ai': 'US', 'resemble ai': 'US', 'play.ht': 'US', 'playht': 'US',
    'murf ai': 'US', 'lmnt': 'US', 'speechmatics': 'GB', 'gladia': 'FR', 'kyutai': 'FR', 'hexgrad': 'US',
    'resemble': 'US', 'canopy labs': 'US', 'nari labs': 'KR', 'zyphra': 'US', 'soniox': 'US', 'rev': 'US', 'riffusion': 'US',
    'stability': 'GB', 'producer ai': 'US', 'mureka': 'CN', 'tencent hunyuan': 'CN', 'step-audio': 'CN', 'boson ai': 'CA',
    'ideogram ai': 'CA', 'reve': 'US', 'recraft ai': 'US', 'bria': 'IL', 'bria ai': 'IL', 'krea': 'US', 'leonardo ai': 'AU',
    'ace studio': 'CN', 'china telecom ai': 'CN', 'china telecom': 'CN', 'migu': 'CN', 'phonic': 'US', 'salesforce': 'US',
    'sonauto': 'US', 'speechifyai': 'US', 'speechify': 'US', 'stability.ai': 'GB', 'zoom': 'US',
  };
  // Açık ağırlık (indirilebilir) aileleri; önce açık kurallarına bakılır, sonra kapalı
  const OPEN_RULES = [/\binkling 2\b/i, /\bstep \d+ preview\b/i, /\bbeam \d/i, /\bagnes \d/i, /\bjoyai\b/i, /\bgpt-oss/i, /\bgemma\b/i, /\bllama\b/i, /\bopen\b/i, /\bdeepseek\b/i, /\bglm-/i, /\bkimi k\d/i, /\bminimax-m/i,
    /\bling[- ]/i, /\bring[- ]/i, /\bmimo-/i, /\bnemotron\b/i, /\blfm\d/i, /\bk2 horizon\b/i, /\bolmo\b/i, /\bdevstral\b/i,
    /\bmistral small\b/i, /\bnanbeige/i, /\bexaone\b/i, /\bqwen[\d.]*\s?\d+(\.\d+)?b\b/i, /\bqwen[\d.]*-?(coder|vl)\b/i,
    /\bhy\d/i, /\bhunyuan/i, /\bernie 5\.5 flash preview\b/i, /\bwan[- ]?\d/i, /\bflux\.?\d? ?\[?(dev|schnell)/i, /\bltx/i,
    /\bphi-?\d/i, /\bgranite\b/i,
    // ses ve müzik: açık ağırlıklı aileler
    /\bwhisper\b/i, /\bparakeet\b/i, /\bcanary\b/i, /\bvoxtral\b/i, /\bkokoro\b/i, /\bchatterbox\b/i, /\bcsm\b/i, /\borpheus\b/i,
    /\bdia\b/i, /\bf5-tts\b/i, /\bxtts\b/i, /\bmoshi\b/i, /\bhiggs\b/i, /\bace-step\b/i, /\byue\b/i, /\bmusicgen\b/i,
    /\bstable audio open\b/i, /\bqwen[\d.]*-?(omni|image|tts)\b/i, /\bflux\.?\d? ?(kontext )?\[?dev/i];
  const CLOSED_ORGS = new Set(['openai', 'anthropic', 'google', 'spacexai', 'xai', 'meta', 'bytedance seed', 'klingai', 'heygen',
    'pika art', 'microsoft ai', 'runway', 'luma ai', 'midjourney', 'upstage', 'utopai studios', 'creatify', 'canva',
    'elevenlabs', 'cartesia', 'hume ai', 'hume', 'deepgram', 'assemblyai', 'speechmatics', 'suno', 'udio', 'inworld', 'inworld ai',
    'rime', 'rime ai', 'murf ai', 'lmnt', 'soniox', 'ideogram', 'ideogram ai', 'recraft', 'recraft ai', 'reve',
    'mureka', 'phonic', 'speechifyai', 'speechify', 'zoom', 'sonauto', 'krea', 'salesforce']);
  const CLOSED_RULES = [/\bqwen[\d.]* ?[ -](max|plus|turbo)\b/i, /\bmistral medium\b/i, /\bhailuo\b/i, /\bernie\b/i];
  // Önizleme sürümü açık, tam sürümün ağırlıkları henüz yayımlanmamış modeller: [kalıp, açıklama]
  const PARTIAL_OPEN = [[/^magi-2$/i, 'MAGI-2-preview (114B) Hugging Face\'te açık; sıralamadaki tam MAGI-2\'nin ağırlıkları henüz yayımlanmadı (Sand.ai açacağını duyurdu)']];
  const partialOf = (name) => PARTIAL_OPEN.find((p) => p[0].test(String(name || '').trim()));
  // Elle doğrulanmış (28.11.2026): Hugging Face'te asıl yayıncının ağırlığı yok
  const CLOSED_NAMES = [[/^jt-4\.1/i, 'Hugging Face\'te ağırlığı bulunamadı; China Mobile platformu üzerinden'],
    [/^quasar 1\.2/i, 'Hugging Face\'te ağırlığı bulunamadı; Multiverse Computing API\'si üzerinden'],
    [/^mistral large 4 preview/i, 'Önizleme yalnız API\'de yayımlandı; ağırlıkları açılan sürüm Mistral Large 4']];
  const hfOpen = (name) => {
    const m = aa && aa.hf_open && aa.hf_open[String(name || '').replace(/\s*\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim()];
    return m && m.open;
  };
  function openState(org, name) {
    const o = String(org || '').toLowerCase(), n = String(name || '');
    if (partialOf(n)) return 'partial';
    if (OPEN_RULES.some((rx) => rx.test(n))) return 'open';
    if (CLOSED_RULES.some((rx) => rx.test(n)) || CLOSED_NAMES.some((c) => c[0].test(n))) return 'closed';
    if (hfOpen(n)) return 'open';  // şirketin kendi Hugging Face hesabında ağırlık var
    if (CLOSED_ORGS.has(o)) return 'closed';
    return '';
  }
  const flagOf = (cc) => String.fromCodePoint(...[...cc].map((c) => 0x1F1E6 + c.charCodeAt(0) - 65));
  function originTags(org, name, forceOpen) {
    const out = [];
    const st = forceOpen ? 'open' : openState(org, name);
    if (st) {
      const t = el('span', 'mopen ' + st, st === 'open' ? 'Open' : st === 'partial' ? 'Open preview' : 'Closed');
      t.title = st === 'open' ? 'Açık ağırlık: model indirilebilir, kendi sunucunda çalıştırılabilir'
        : st === 'partial' ? partialOf(name)[1]
        : ((CLOSED_NAMES.find((c) => c[0].test(String(name || ''))) || [])[1] || 'Kapalı: yalnızca şirketin uygulaması ya da API\'si üzerinden');
      out.push(t);
    }
    const cc = ORG_COUNTRY[String(org || '').toLowerCase()];
    if (cc) {
      const f = el('span', 'mflag', flagOf(cc));
      f.title = (COUNTRY_TR[cc] || cc) + ' · ' + org;
      f.setAttribute('aria-label', COUNTRY_TR[cc] || cc);
      out.push(f);
    }
    return out;
  }
  const originText = (org, name) => {
    const cc = ORG_COUNTRY[String(org || '').toLowerCase()];
    const st = openState(org, name);
    return (st === 'open' ? '· Open ' : st === 'partial' ? '· Open preview ' : st === 'closed' ? '· Closed ' : '') + (cc ? flagOf(cc) : '');
  };

  const mediaNew = () => (aa && Array.isArray(aa.media_new) ? aa.media_new : []);
  const mediaRanks = (m) => m.cats.slice().sort((x, y) => x.rank - y.rank).map((c) => MEDIA_LABEL[c.cat] + ' ' + c.rank + '.').join(' · ');
  const mediaUrl = (m) => {
    const best = m.cats.slice().sort((x, y) => x.rank - y.rank)[0];
    return 'https://artificialanalysis.ai/' + (MEDIA_PAGE[best.cat] || '');
  };
  const aaLLM = () => (aa && Array.isArray(aa.llm_all) && aa.llm_all.length ? aa.llm_all : (aa && aa.cats && aa.cats.llm) || []);
  const webdev = () => (aiData && Array.isArray(aiData.arena) ? aiData.arena.find((x) => x.id === 'webdev') : null);
  const usd2 = (v) => (v == null ? '—' : v === 0 ? 'ücretsiz' : '$' + NF[2].format(v));

  async function loadAa() {
    try {
      const r = await fetch('data/aa.json?t=' + Math.floor(Date.now() / 600000), { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      aa = await r.json();
      renderModels();
    } catch (err) { /* bir sonraki açılışta yeniden denenir */ }
  }
  function renderModels() {
    if (news) renderAi();
    renderRanking();
    renderTimeline();
    renderCompare();
  }

  // Şirket renkleri (Artificial Analysis grafiklerindeki marka renklerine yakın); siyah markalar temaya göre ön plan rengi
  const ORG_COLOR = {
    openai: 'var(--fg)', anthropic: '#d97757', google: '#4285f4', meta: '#0668e1', spacexai: '#8b8f98', xai: '#8b8f98',
    deepseek: '#4d6bfe', alibaba: '#615ced', kimi: '#2bb3a3', 'z ai': '#3d5afe', minimax: '#e5326b', tencent: '#0052d9',
    baidu: '#2932e1', 'thinking machines': '#a78bfa', mistral: '#fa520f', nvidia: '#76b900', microsoft: '#00a4ef',
    'microsoft ai': '#00a4ef', amazon: '#ff9900', 'bytedance seed': '#3c8cff', klingai: '#19c37d', elevenlabs: '#9ca3af',
    stepfun: '#0ea5e9', suno: '#f472b6', 'black forest labs': 'var(--fg)', fal: '#8b5cf6', 'sand.ai': '#f97316',
    'ant group': '#1677ff', inclusionai: '#1677ff', xiaomi: '#ff6900', cohere: '#39a37a', 'ibm': '#0f62fe', 'liquid ai': '#7c3aed',
    'stability.ai': '#a855f7', 'stability ai': '#a855f7', heygen: '#7559ff', 'video rebirth': '#ef4444', 'utopai studios': '#14b8a6',
    'pruna ai': '#eab308', 'skywork ai': '#06b6d4', 'pika art': '#ec4899', runway: 'var(--fg)', lightricks: '#6366f1',
    cartesia: '#64748b', speechifyai: '#3b82f6', mureka: '#22c55e', 'fish audio': '#0891b2', inworld: '#f59e0b',
    'ace studio': '#d946ef', phonic: '#84cc16', 'china telecom ai': '#0284c7', zoom: '#0b5cff', salesforce: '#00a1e0',
    assemblyai: '#2563eb', canva: '#00c4cc', krea: 'var(--fg)', creatify: '#f43f5e', 'sapiens ai': '#10b981', perplexity: '#20b8cd',
  };
  const FALLBACK_COLORS = ['#6366f1', '#14b8a6', '#f59e0b', '#ec4899', '#0ea5e9', '#84cc16', '#a855f7', '#ef4444'];
  function orgColor(org) {
    const o = String(org || '').toLowerCase().trim();
    if (ORG_COLOR[o]) return ORG_COLOR[o];
    let h = 0;
    for (const ch of o) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return FALLBACK_COLORS[h % FALLBACK_COLORS.length];
  }
  // Aynı modelin güç/düşünme seviyeleri tek ada iner: "GPT-6.2 Astra (Max)", "GPT-Realtime-2 High", "... - High"
  const levelBase = (n) => String(n || '').replace(/\s*\([^)]*\)/g, ' ')
    .replace(/\s*-?\s*\b(x-?high|high|medium|low|minimal|max|min)\s*$/i, '').replace(/\s+/g, ' ').trim();
  const levelOfName = (n) => {
    const m = String(n || '').match(/\(([^)]*)\)/) || String(n || '').match(/\b(x-?high|high|medium|low|minimal|max)\s*$/i);
    return m ? m[1].split(',')[0].trim() : '';
  };
  // Sıralı listeden her modelin ilk (en iyi) satırı
  function bestPerModel(list) {
    const seen = new Set();
    return list.filter((r) => {
      const k = levelBase(r.name).toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }

  // Satırlar: { name, org, v, lo, hi, sub, new } — şirket renginde çubuk ve (varsa) güven aralığı
  // zero: çubuk 0'dan başlar (endeks, hız, fiyat); değilse (Elo) en düşük değerin biraz altından
  function drawRows(box, rows, digits, zero) {
    const lo0 = Math.min(...rows.map((r) => r.lo)), hi = Math.max(...rows.map((r) => r.hi));
    const lo = zero ? 0 : lo0 - Math.max(1, (hi - lo0) * 0.25);
    const span = Math.max(1e-6, hi - lo);
    const pos = (v) => (Math.max(0, (v - lo) / span) * 100).toFixed(1) + '%';
    rows.forEach((r, i) => {
      const row = el('div', 'ar-row');
      row.style.setProperty('--i', i);
      row.style.setProperty('--b', orgColor(r.org !== undefined ? r.org : r.orgRaw));
      row.appendChild(el('span', 'ai-rank', i + 1));
      const name = el('span', 'ar-name');
      const nm = el('strong', 'mrow');
      nm.appendChild(el('span', 'mname', r.name));
      if (r.new) nm.appendChild(el('span', 'tag tag-ok', 'YENİ'));
      if (r.org !== undefined) originTags(r.org, r.name).forEach((t) => nm.appendChild(t));
      name.appendChild(nm);
      name.appendChild(el('small', '', r.sub));
      row.appendChild(name);
      row.appendChild(el('span', 'ar-val', r.label || NF[digits].format(r.v)));
      const track = el('span', 'ar-track');
      const bar = el('i', 'ar-bar');
      bar.style.width = pos(r.v);
      track.appendChild(bar);
      if (r.hi > r.lo) {
        const ci = el('i', 'ar-ci');
        ci.style.left = pos(r.lo);
        ci.style.width = ((r.hi - r.lo) / span * 100).toFixed(1) + '%';
        track.appendChild(ci);
      }
      row.appendChild(track);
      box.appendChild(row);
    });
  }

  function renderRanking() {
    const llm = aaLLM(), wd = webdev();
    const tabs = $('ms-tabs'), box = $('ms-list'), hero = $('ms-hero');
    const llmBest = bestPerModel(llm);
    tabs.textContent = '';
    box.textContent = '';
    hero.textContent = '';
    if (!llm.length && !wd) {
      $('ms-date').textContent = aa && aa.status === 'nokey' ? 'anahtar bekleniyor' : 'yükleniyor…';
      box.appendChild(el('p', 'empty', 'Sıralama yükleniyor…'));
      return;
    }
    const fresh = [];
    const now7 = Date.now() / 1000 - 7 * 86400;
    mediaNew().filter((m) => m.ts > now7).forEach((m) => {
      const best = m.cats.slice().sort((x, y) => x.rank - y.rank)[0];
      fresh.push({ ts: m.ts, name: m.name, org: m.org, sub: MEDIA_LABEL[best.cat] + ' ' + best.rank + '.', tab: best.cat, cats: m.cats.map((c) => c.cat) });
    });
    const seenBase = new Set();
    llm.filter((r) => relTs(r) > now7).sort((x, y) => y.score - x.score).forEach((r) => {
      const base = String(r.name).replace(/\s*\(.*?\)\s*/g, ' ').trim();
      if (seenBase.has(base)) return;
      seenBase.add(base);
      fresh.push({ ts: relTs(r), name: base, org: r.org, sub: 'zekâ ' + NF[1].format(r.score), tab: 'zeka', cats: ['dil'] });
    });
    if (fresh.length) {
      const strip = el('div', 'ms-new');
      strip.appendChild(el('span', 'label', 'Son 7 günde giren'));
      fresh.sort((x, y) => y.ts - x.ts).slice(0, 6).forEach((f) => {
        const b = el('button', 'ms-new-item mc-' + (MCLASS_CSS[f.cats[0]] || 'dil'));
        b.type = 'button';
        const nmf = el('strong', 'mrow');
        nmf.appendChild(el('span', 'mname', f.name));
        classTags(f.cats).concat(originTags(f.org, f.name)).forEach((t) => nmf.appendChild(t));
        b.appendChild(nmf);
        b.appendChild(el('small', '', f.sub));
        b.addEventListener('click', () => { msTab = f.tab; save('fp.ms', f.tab); renderRanking(); });
        strip.appendChild(b);
      });
      hero.appendChild(strip);
    }
    const avail = MS_TABS.filter((t) => {
      if (t[0] === 'kod') return !!wd;
      if (['zeka', 'hiz', 'ucuz'].includes(t[0])) return llm.length > 0;
      return aa && aa.cats && Array.isArray(aa.cats[t[0]]) && aa.cats[t[0]].length;
    });
    const cur = avail.find((t) => t[0] === msTab) || avail[0];
    avail.forEach((t) => {
      const b = el('button', '', t[1]);
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(t === cur));
      b.addEventListener('click', () => { msTab = t[0]; save('fp.ms', t[0]); renderRanking(); });
      tabs.appendChild(b);
    });
    const id = cur[0];
    const rel = (r) => (r.release ? ' · ' + new Date(r.release).toLocaleDateString('tr-TR', { month: 'short', year: 'numeric' }) : '');
    let rows, digits = 0, note = '', zero = true;
    const lvl = (n) => (levelOfName(n) ? ' · en iyi: ' + levelOfName(n) : '');
    if (id === 'zeka') {
      rows = llmBest.slice(0, 15).map((r) => ({ org: r.org, name: levelBase(r.name), v: r.score, lo: r.score, hi: r.score, new: r.new,
        sub: r.org + rel(r) + lvl(r.name) + (r.pout != null ? ' · çıkış ' + usd2(r.pout) : '') }));
      digits = 1;
      note = 'Zekâ endeksi: Artificial Analysis\'in kendi yürüttüğü bilgi, akıl yürütme, matematik, bilim, kodlama ve ajan testlerinin bileşik puanı (0-100). İlk 15 model; her model en iyi düşünme seviyesiyle tek satır. Çubuk rengi şirketi gösterir.';
    } else if (id === 'kod') {
      zero = false;
      const wrows = wd.rows.slice().sort((a, b) => b.rating - a.rating);
      const wOrg = (r) => WEBDEV_ORG[String(r.org || '').toLowerCase()] || r.org;
      rows = bestPerModel(wrows).map((r) => ({ org: wOrg(r), name: levelBase(r.name), v: r.rating, lo: r.lo, hi: r.hi,
        sub: (r.org ? wOrg(r) + ' · ' : '') + compact(r.votes) + ' oy' + lvl(r.name) }));
      note = 'Kodlama: LMArena WebDev — insanlar iki modelin yazdığı web uygulamasını kör karşılaştırıp oylar; puan Elo benzeri. Artificial Analysis\'in ücretsiz verisinde ayrı kodlama puanı olmadığı için bu tablo LMArena\'dan gelir. İlk 8 model.';
    } else if (id === 'hiz') {
      const strong = llm.slice(0, 60).filter((r) => r.tps);
      rows = bestPerModel(strong.sort((a, b) => b.tps - a.tps)).slice(0, 15).map((r) => ({ org: r.org, name: levelBase(r.name), v: r.tps, lo: r.tps, hi: r.tps,
        sub: r.org + ' · zekâ ' + NF[1].format(r.score) + lvl(r.name) + (r.ttft != null ? ' · ilk token ' + NF[1].format(r.ttft) + ' sn' : '') }));
      note = 'Hız: saniyede üretilen çıkış token sayısı (sağlayıcıların ortalaması). Yalnızca zekâ endeksinde ilk 60\'taki modeller arasından; çok hızlı ama zayıf modeller dışarıda.';
    } else if (id === 'ucuz') {
      const bar = (llm[0] ? llm[0].score : 0) * 0.75;
      const ok = llm.filter((r) => r.score >= bar && r.pout != null && r.pin != null);
      rows = bestPerModel(ok.map((r) => Object.assign({}, r, { mix: (3 * r.pin + r.pout) / 4 })).sort((a, b) => a.mix - b.mix || b.score - a.score)).slice(0, 15)
        .map((r) => ({ org: r.org, name: levelBase(r.name), v: r.mix, lo: r.mix, hi: r.mix, label: usd2(r.mix),
          sub: r.org + ' · zekâ ' + NF[1].format(r.score) + lvl(r.name) + ' · giriş ' + usd2(r.pin) + ' / çıkış ' + usd2(r.pout) }));
      note = 'Fiyat / zekâ: zekâ endeksi lider modelin en az %75\'i olan modeller, 1 milyon token başına karma fiyata göre en ucuzdan (3 birim giriş + 1 birim çıkış). En güçlü modele yakın işi en ucuza yapanlar üstte.';
    } else {
      zero = id === 'stt' || id === 's2s';
      rows = bestPerModel(aa.cats[id]).map((r) => ({ org: r.org, name: levelBase(r.name) || r.name, v: r.elo, lo: r.elo - (r.ci || 0), hi: r.elo + (r.ci || 0), new: r.new,
        label: id === 'stt' ? '%' + NF[2].format(r.elo) : id === 's2s' ? NF[1].format(r.elo) : null,
        sub: (r.org || '') + (r.ci != null ? ' · ±' + r.ci : '') }));
      if (id === 'stt') {
        digits = 1;
        note = 'Konuşmayı yazıya: Artificial Analysis\'in kelime hata oranı endeksi (WER); düşük olan daha doğru yazıya döker, en iyisi üstte. "YENİ": son 7 günde listeye girdi.';
      } else if (id === 's2s') {
        digits = 1;
        note = 'Sesli asistan (konuşmadan konuşmaya): Big Bench Audio puanı; modelin sesli soruları ne kadar doğru yanıtladığı (0-100), yüksek iyi. "YENİ": son 7 günde listeye girdi.';
      } else {
        note = 'Puan: insanların iki modelin çıktısını kör karşılaştırıp oyladığı Artificial Analysis arenasından hesaplanan Elo; ± güven aralığı, aralıklar örtüşüyorsa fark kesin değil. ' +
          'Yalnız en az 500 karşılaştırmaya girmiş güncel modeller alınır; yeni bir model birkaç gün sonra görünür. "YENİ": son 7 günde listeye girdi.';
      }
    }
    drawRows(box, rows, digits, zero);
    box.className = 'ar-list mc-' + (MCLASS_CSS[id] || (id === 'kod' ? 'kod' : 'dil'));
    $('ms-note').textContent = note;
    $('ms-date').textContent = id === 'kod' ? 'LMArena' + (wd.date ? ' · ' + new Date(wd.date + 'T00:00:00').toLocaleDateString('tr-TR', { day: 'numeric', month: 'long' }) : '')
      : 'Artificial Analysis' + (aa && aa.updated ? ' · ' + ago(aa.updated) : '');
  }

  // ---------- Model zaman çizelgesi, karşılaştırma, proje sürümleri ----------
  const orgOf = (r) => (r.name.indexOf(':') > 0 ? r.name.split(':')[0] : r.id.split('/')[0]).trim();
  const shortName = (r) => (r.name.indexOf(':') > 0 ? r.name.slice(r.name.indexOf(':') + 1).trim() : r.name);
  const catalog = () => (aiData && Array.isArray(aiData.catalog) ? aiData.catalog.filter((r) => r && r.name && safeUrl(r.url, 'openrouter.ai')) : []);
  let tlOrg = '', tlShown = 15, topShown = 10;
  const TOP_FILTERS = [['', 'Tümü'], ['ai-agents', 'Ajanlar'], ['mcp', 'MCP'], ['llm', 'LLM'], ['rag', 'RAG'], ['local-llm', 'Yerel modeller'], ['machine-learning', 'Makine öğrenmesi']];
  let topFilter = load('fp.topf', '');
  if (!TOP_FILTERS.some((f) => f[0] === topFilter)) topFilter = '';

  function barButton(label, count, max, pressed, i, onClick) {
    const b = el('button', 'ai-topic lab');
    b.type = 'button';
    b.style.setProperty('--i', i);
    b.setAttribute('aria-pressed', String(pressed));
    b.appendChild(el('span', 'ai-tname', label));
    const bar = el('span', 'ai-tbar');
    const fill = el('i');
    fill.style.width = Math.max(2, count / max * 100).toFixed(1) + '%';
    bar.appendChild(fill);
    b.appendChild(bar);
    b.appendChild(el('span', 'ai-tcount', count));
    b.addEventListener('click', onClick);
    return b;
  }

  const llmOrg = (r) => r.org || '—';
  const relTs = (r) => (r.release ? Date.parse(r.release + (r.release.length === 10 ? 'T00:00:00Z' : '')) / 1000 : 0);
  const TL_CLASSES = [['', 'Tümü'], ['dil', 'LLM'], ['vid', 'T2V'], ['i2v', 'I2V'], ['img', 'T2I'], ['edt', 'I2I'],
    ['aud', 'Audio'], ['mus', 'Music']];
  let tlClass = load('fp.tlc', '');
  if (!TL_CLASSES.some((c) => c[0] === tlClass)) tlClass = '';
  const baseName = (n) => String(n).replace(/\s*\((?:[^()]*?(?:max|xhigh|high|medium|low|minimal|reasoning|non-reasoning|default fallback)[^()]*)\)\s*/gi, ' ').replace(/\s+/g, ' ').trim();
  function renderTimeline() {
    const now = Date.now() / 1000;
    const media = mediaNew().map((m) => ({ media: true, name: m.name, org: m.org, slug: m.slug, ts: m.ts, ranks: mediaRanks(m), url: mediaUrl(m),
      cats: m.cats.map((c) => c.cat), cls: MCLASS_CSS[m.cats.map((c) => c.cat).sort()[0]] || 'vid',
      clsAll: new Set(m.cats.map((c) => MCLASS_CSS[c.cat])) }));
    // Aynı model, farklı düşünme seviyesi: tek satır; en yüksek zekâ puanı ve seviye sayısı
    const byBase = new Map();
    aaLLM().filter((r) => relTs(r) && now - relTs(r) < 90 * 86400).forEach((r) => {
      const base = baseName(r.name);
      const cur = byBase.get(base);
      if (!cur) byBase.set(base, Object.assign({ ts: relTs(r), cls: 'dil', clsAll: new Set(['dil']), levels: 1 }, r, { name: base }));
      else {
        cur.levels += 1;
        if (r.score > cur.score) Object.assign(cur, { score: r.score, slug: r.slug, pin: r.pin, pout: r.pout });
        cur.ts = Math.min(cur.ts, relTs(r));
      }
    });
    // Hugging Face: açık laboratuvarların kendi hesaplarındaki çıkışlar (AA'da olmayan ya da tarihsiz olanlar)
    const keyOf = (n) => String(n).toLowerCase().replace(/[^a-z0-9]+/g, '');
    const known = new Set(Array.from(byBase.keys()).map(keyOf).concat(media.map((m) => keyOf(m.name))));
    const hf = (aa && Array.isArray(aa.hf_new) ? aa.hf_new : []).filter((h) => now - h.ts < 90 * 86400 && !known.has(keyOf(h.name)) &&
      !Array.from(known).some((k) => k.length >= 6 && (keyOf(h.name).startsWith(k) || k.startsWith(keyOf(h.name)))))
      .map((h) => ({ hf: true, name: h.name.replace(/-/g, ' ').replace(/\s+/g, ' '), org: h.org, ts: h.ts, url: h.url, likes: h.likes, cats: [h.cat],
        cls: MCLASS_CSS[h.cat] || 'dil', clsAll: new Set([MCLASS_CSS[h.cat] || 'dil']) }));
    const rows = Array.from(byBase.values()).concat(media, hf).sort((a, b) => b.ts - a.ts || (b.score || 0) - (a.score || 0));
    // Tür süzgeci (sayılarıyla)
    const cb = $('tl-class');
    if (cb) {
      cb.textContent = '';
      TL_CLASSES.forEach(([id, label]) => {
        const n = rows.filter((r) => !id || r.clsAll.has(id)).length;
        const b = el('button', id ? 'mc-' + id : '', label + ' ' + n);
        b.type = 'button';
        b.setAttribute('role', 'tab');
        b.setAttribute('aria-selected', String(id === tlClass));
        b.addEventListener('click', () => { tlClass = id; tlShown = 15; save('fp.tlc', id); renderTimeline(); });
        cb.appendChild(b);
      });
    }
    const byClass = rows.filter((r) => !tlClass || r.clsAll.has(tlClass));
    const orgs = {};
    byClass.forEach((r) => { orgs[llmOrg(r)] = (orgs[llmOrg(r)] || 0) + 1; });
    const top = Object.entries(orgs).sort((a, b) => b[1] - a[1]).slice(0, 8);
    if (tlOrg && !orgs[tlOrg]) tlOrg = '';
    const ob = $('tl-orgs');
    ob.textContent = '';
    top.forEach((o, i) => ob.appendChild(barButton(o[0], o[1], top[0][1], tlOrg === o[0], i, () => {
      tlOrg = tlOrg === o[0] ? '' : o[0];
      tlShown = 15;
      renderTimeline();
    })));
    const list = $('tl-list');
    list.textContent = '';
    const shown = byClass.filter((r) => !tlOrg || llmOrg(r) === tlOrg);
    if (!shown.length) {
      list.appendChild(el('li', 'empty', !aa ? 'Yükleniyor…' : tlClass && tlClass !== 'dil'
        ? 'Bu türde henüz yeni model kaydı yok. Video ve görsel modelleri, Artificial Analysis sıralamasına girdikleri gün buraya eklenir (takip 28 Kasım 2026\'da başladı).'
        : 'Son 90 günde kayıtlı model yok.'));
    }
    let lastDay = '';
    shown.slice(0, tlShown).forEach((r, i) => {
      const day = new Date(r.ts * 1000).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' });
      const li = el('li');
      li.style.setProperty('--i', Math.min(i, 14));
      li.appendChild(el('time', '', day === lastDay ? '' : day));
      lastDay = day;
      li.className = 'mc-' + r.cls;
      li.appendChild(el('i', 'tl-dot'));
      const a = el('a');
      a.href = r.media || r.hf ? r.url : 'https://artificialanalysis.ai/models/' + encodeURIComponent(r.slug || '');
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      const nm = el('strong', 'mrow');
      nm.appendChild(el('span', 'mname', r.name));
      (r.media || r.hf ? classTags(r.cats) : classTags(['dil'])).concat(originTags(r.org, r.name, r.hf)).forEach((t) => nm.appendChild(t));
      a.appendChild(nm);
      a.appendChild(el('span', 'n-meta', r.hf ? llmOrg(r) + ' · Hugging Face\'te yayımlandı · ♥ ' + compact(r.likes)
        : r.media ? llmOrg(r) + ' · ' + r.ranks + ' (AA sıralamasına girdiği gün)'
        : llmOrg(r) + ' · zekâ ' + NF[1].format(r.score) + (r.levels > 1 ? ' (' + r.levels + ' düşünme seviyesinin en yükseği)' : '') +
          (r.pout != null ? ' · $' + NF[2].format(r.pin || 0) + ' / $' + NF[2].format(r.pout) : '')));
      li.appendChild(a);
      list.appendChild(li);
    });
    $('tl-more').hidden = shown.length <= tlShown;
  }

  let cmpA = load('fp.cmpa2', ''), cmpB = load('fp.cmpb2', '');
  function renderCompare() {
    const cat = aaLLM();
    const out = $('cmp-out');
    out.textContent = '';
    if (cat.length < 2) { out.appendChild(el('p', 'empty', 'Model listesi henüz yok.')); return; }
    const key = (r) => r.slug + '|' + r.name;
    if (!cat.some((r) => key(r) === cmpA)) cmpA = key(cat[0]);
    if (!cat.some((r) => key(r) === cmpB) || cmpB === cmpA) cmpB = key(cat.find((r) => key(r) !== cmpA && r.org !== cat[0].org) || cat[1]);
    [['cmp-a', cmpA], ['cmp-b', cmpB]].forEach((pair) => {
      const sel = $(pair[0]);
      sel.textContent = '';
      cat.forEach((r) => {
        const o = el('option', '', r.name + ' · ' + NF[1].format(r.score) + '  ' + originText(r.org, r.name));
        o.value = key(r);
        o.selected = key(r) === pair[1];
        sel.appendChild(o);
      });
    });
    const a = cat.find((r) => key(r) === cmpA), b = cat.find((r) => key(r) === cmpB);
    // (etiket, değer, biçim, küçük olan mı iyi)
    [['Zekâ endeksi', (r) => r.score, (v) => (v == null ? '—' : NF[1].format(v)), false],
      ['Hız (token / sn)', (r) => r.tps, (v) => (v == null ? '—' : NF[0].format(v)), false],
      ['İlk token süresi (sn)', (r) => r.ttft, (v) => (v == null ? '—' : NF[2].format(v)), true],
      ['Giriş fiyatı (1M token)', (r) => r.pin, usd2, true],
      ['Çıkış fiyatı (1M token)', (r) => r.pout, usd2, true],
      ['Zekâ testinin maliyeti', (r) => r.cost, (v) => (v == null ? '—' : '$' + NF[0].format(v)), true]].forEach((m, i) => {
      const box = el('div', 'cmp-row');
      box.appendChild(el('div', 'label', m[0] + (m[3] ? ' · düşük iyi' : '')));
      const max = Math.max(m[1](a) || 0, m[1](b) || 0, 1e-9);
      [[a, 'cmp-a'], [b, 'cmp-b']].forEach((x) => {
        const line = el('div', 'cmp-line');
        const bar = el('span', 'cmp-bar');
        const fill = el('i', x[1]);
        fill.style.width = Math.max(1, (m[1](x[0]) || 0) / max * 100).toFixed(1) + '%';
        fill.style.setProperty('--i', i);
        bar.appendChild(fill);
        line.appendChild(bar);
        line.appendChild(el('strong', '', m[2](m[1](x[0]))));
        box.appendChild(line);
      });
      out.appendChild(box);
    });
    const meta = el('div', 'cmp-row');
    meta.appendChild(el('div', 'label', 'Çıkış tarihi'));
    [[a, 'cmp-a'], [b, 'cmp-b']].forEach((x) => {
      const line = el('div', 'cmp-date');
      line.appendChild(el('i', x[1]));
      line.appendChild(el('span', '', x[0].name + ' · ' + x[0].org + ' · ' +
        (x[0].release ? new Date(relTs(x[0]) * 1000).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' }) : '—')));
      meta.appendChild(line);
    });
    out.appendChild(meta);
  }

  function renderReleases() {
    const list = $('ai-releases');
    list.textContent = '';
    const rows = aiData && Array.isArray(aiData.releases) ? aiData.releases : [];
    if (!rows.length) { list.appendChild(el('li', 'empty', 'Sürüm verisi henüz yok.')); return; }
    rows.forEach((r, i) => {
      const url = safeUrl(r.url, 'github.com');
      if (!url) return;
      const li = el('li');
      li.style.setProperty('--i', Math.min(i, 14));
      const a = el('a');
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.appendChild(el('span', 'n-dot'));
      const body = el('span');
      body.appendChild(el('span', 'n-title', String(r.id).split('/')[1] + ' ' + r.tag));
      body.appendChild(el('span', 'n-meta', (r.ts ? ago(r.ts) + ' · ' : '') + r.id));
      a.appendChild(body);
      li.appendChild(a);
      list.appendChild(li);
    });
  }

  function initModels() {
    $('tl-more').addEventListener('click', () => { tlShown += 15; renderTimeline(); });
    $('ai-toprepos-more').addEventListener('click', () => { topShown += 15; renderAiData(); });
    const tf = $('top-filters');
    TOP_FILTERS.forEach((f) => {
      const b = el('button', '', f[1]);
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(f[0] === topFilter));
      b.addEventListener('click', () => {
        topFilter = f[0];
        topShown = 10;
        save('fp.topf', f[0]);
        tf.querySelectorAll('button').forEach((z) => z.setAttribute('aria-selected', String(z === b)));
        renderAiData();
      });
      tf.appendChild(b);
    });
    $('cmp-a').addEventListener('change', (e) => { cmpA = e.target.value; save('fp.cmpa2', cmpA); renderCompare(); });
    $('cmp-b').addEventListener('change', (e) => { cmpB = e.target.value; save('fp.cmpb2', cmpB); renderCompare(); });
    document.querySelectorAll('#ai-subs button').forEach((b) => {
      b.addEventListener('click', () => { aiSub = b.dataset.id; save('fp.aisub', aiSub); applyPage(); window.scrollTo(0, 0); });
    });
  }

  // ---------- AI coin sepeti: dönem başına göre getiri ----------
  const BASKET = [['RENDER', '--c1'], ['TAO', '--c2'], ['FET', '--c3'], ['NEAR', '--c4'], ['WLD', '--c5'], ['BTC', '--c6']];
  const BK_RANGES = [7, 30, 90];
  let bkDays = +load('fp.bk', '30'), bkRaw = null, bkLoaded = 0, bkSeries = null;
  if (!BK_RANGES.includes(bkDays)) bkDays = 30;

  function bkLegend(at) {
    if (!bkSeries) return;
    const n = bkSeries[0].length;
    const i = at == null ? n - 1 : Math.max(0, Math.min(n - 1, at));
    const box = $('bk-legend');
    box.textContent = '';
    BASKET.map((b, k) => ({ name: b[0], color: b[1], v: bkSeries[k][i][1] })).sort((x, y) => y.v - x.v).forEach((x) => {
      const li = el('li', x.name === 'RENDER' ? 'main' : '');
      const sw = el('i');
      sw.style.background = 'var(' + x.color + ')';
      li.appendChild(sw);
      li.appendChild(el('span', '', x.name));
      li.appendChild(el('strong', '', fmtPct(x.v)));
      box.appendChild(li);
    });
    const d = new Date(bkSeries[0][i][0]).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long' });
    $('bk-tip').textContent = at == null ? 'Son ' + bkDays + ' gün · grafiğe dokun, günü seç' : d + ' itibarıyla';
    const cur = document.getElementById('bk-cur');
    if (cur) {
      const x = (i / (n - 1) * 300).toFixed(1);
      cur.setAttribute('x1', x);
      cur.setAttribute('x2', x);
      cur.style.display = at == null ? 'none' : '';
    }
  }

  function drawBasket() {
    if (!bkRaw) return;
    const n = Math.min(bkDays + 1, ...bkRaw.map((r) => r.length));
    if (n < 3) return;
    bkSeries = bkRaw.map((rows) => {
      const cut = rows.slice(-n);
      return cut.map((r) => [r[0], (r[1] / cut[0][1] - 1) * 100]);
    });
    const all = bkSeries.reduce((acc, sr) => acc.concat(sr.map((p) => p[1])), []);
    const lo = Math.min(0, ...all), hi = Math.max(0, ...all), span = hi - lo || 1;
    const y = (v) => (6 + (hi - v) / span * 138).toFixed(1);
    let svg = '<line x1="0" x2="300" y1="' + y(0) + '" y2="' + y(0) + '" class="bk-zero" vector-effect="non-scaling-stroke"/>';
    // RENDER en üstte çizilsin diye sondan başa
    BASKET.map((b, k) => k).reverse().forEach((k) => {
      const d = bkSeries[k].map((p, i) => (i ? 'L' : 'M') + (i / (n - 1) * 300).toFixed(1) + ' ' + y(p[1])).join('');
      svg += '<path d="' + d + '" class="bk-line' + (k === 0 ? ' main' : '') + (BASKET[k][0] === 'BTC' ? ' ref' : '')
        + '" style="stroke: var(' + BASKET[k][1] + ')" vector-effect="non-scaling-stroke"/>';
    });
    svg += '<line id="bk-cur" y1="0" y2="150" class="bk-cur" vector-effect="non-scaling-stroke" style="display:none"/>';
    $('bk-svg').innerHTML = svg; // yalnızca bu dosyada üretilen sayılar ve sabit sınıf adları
    const node = $('bk-svg');
    node.classList.remove('draw');
    void node.getBoundingClientRect();
    node.classList.add('draw');
    bkLegend(null);
  }

  async function loadBasket() {
    if (Date.now() - bkLoaded < 1800000) return;
    bkLoaded = Date.now();
    try {
      const res = await Promise.all(BASKET.map((b) => binance('/api/v3/klines?symbol=' + b[0] + 'USDT&interval=1d&limit=91')));
      bkRaw = res.map((rows) => rows.map((r) => [r[0], +r[4]]));
      drawBasket();
    } catch (err) {
      bkLoaded = 0;
      $('bk-tip').textContent = 'Veri alınamadı, yeniden denenecek.';
    }
  }

  function initBasket() {
    const box = $('bk-range');
    BK_RANGES.forEach((d) => {
      const b = el('button', '', d + 'G');
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(d === bkDays));
      b.addEventListener('click', () => {
        bkDays = d;
        save('fp.bk', String(d));
        box.querySelectorAll('button').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
        drawBasket();
      });
      box.appendChild(b);
    });
    const svg = $('bk-svg');
    const pick = (e) => {
      if (!bkSeries) return;
      const r = svg.getBoundingClientRect();
      bkLegend(Math.round((e.clientX - r.left) / r.width * (bkSeries[0].length - 1)));
    };
    svg.addEventListener('pointerdown', pick);
    svg.addEventListener('pointermove', pick);
    svg.addEventListener('pointerleave', () => bkLegend(null));
  }

  // ---------- Canlı fiyat şeridi (her sayfada üstte) ----------
  const TAPE = [['RENDER', 'c'], ['BTC', 'c'], ['ETH', 'c'], ['SOL', 'c'], ['NDX', 'm', 'Nasdaq'], ['DXY', 'm', 'Dolar endeksi'], ['GOLD', 'm', 'Altın ons'], ['TRY', 't', 'USD/TRY']];
  const tapeEls = {};
  function initTape() {
    const box = $('tape');
    TAPE.forEach((t) => {
      const item = el('span', 'tape-item');
      item.appendChild(el('span', 'tape-name', t[2] || t[0]));
      const v = el('strong', '', '—');
      const p = el('span', 'tape-pct', '');
      item.appendChild(v);
      item.appendChild(p);
      box.appendChild(item);
      tapeEls[t[0]] = { v, p };
    });
  }
  // Şerit kendi kendine yavaşça döner (iOS: yavaş, dokununca durur, "Hareketi Azalt" açıksa durur).
  // Baştaki öğe tamamen çıkınca sona taşınır; böylece kesintisiz döner ve öğelerin canlı güncellemesi bozulmaz.
  function initTapeAuto() {
    const box = $('tape');
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const SPEED = 28; // px/sn
    let pos = box.scrollLeft, last = 0, holdUntil = 0, held = false;
    const hold = () => { held = true; };
    const release = () => { held = false; holdUntil = performance.now() + 4000; };
    box.addEventListener('touchstart', hold, { passive: true });
    box.addEventListener('touchend', release, { passive: true });
    box.addEventListener('touchcancel', release, { passive: true });
    box.addEventListener('pointerdown', (e) => { if (e.pointerType === 'mouse') hold(); });
    box.addEventListener('pointerup', (e) => { if (e.pointerType === 'mouse') release(); });
    box.addEventListener('mouseleave', () => { if (held) release(); });
    const step = (t) => {
      const dt = last ? Math.min(0.1, (t - last) / 1000) : 0;
      last = t;
      if (held || t < holdUntil || document.hidden) {
        pos = box.scrollLeft;
      } else if (box.scrollWidth > box.clientWidth + 4) {
        pos += SPEED * dt;
        const first = box.firstElementChild;
        if (first) {
          const w = first.getBoundingClientRect().width + parseFloat(getComputedStyle(box).columnGap || 16);
          if (pos >= w) { box.appendChild(first); pos -= w; }
        }
        box.scrollLeft = pos;
      }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  function renderTape() {
    TAPE.forEach((t) => {
      const e = tapeEls[t[0]];
      let price = null, pct = null;
      if (t[1] === 'c') { price = state[t[0]].price; pct = state[t[0]].pct; if (price != null) e.v.textContent = fmtPrice(price); }
      else if (t[1] === 'm') {
        const m = markets && markets.symbols[t[0]];
        if (m) { price = m.price; pct = m.pct; e.v.textContent = NF[t[0] === 'NDX' ? 0 : 2].format(price); }
      } else if (usdtTry) { price = usdtTry; e.v.textContent = '₺' + NF[2].format(usdtTry); }
      if (price != null && pct != null && isFinite(pct)) { e.p.textContent = fmtPct(+pct); e.p.className = 'tape-pct ' + signClass(+pct); }
    });
  }

  // ---------- Özet: gün aralığı ve dönem getirileri (RENDER, BTC; altın ayrı) ----------
  const HERO = { RENDER: 'oz', BTC: 'ob' };
  function heroRange(px, price, lo, hi, fmt) {
    if (!(price > 0) || !isFinite(hi) || !isFinite(lo) || hi <= lo) return;
    $(px + '-lo').textContent = fmt(lo);
    $(px + '-hi').textContent = fmt(hi);
    $(px + '-range-dot').style.left = Math.max(0, Math.min(100, (price - lo) / (hi - lo) * 100)).toFixed(1) + '%';
  }
  function heroPerf(px, cells) {
    const box = $(px + '-perf');
    box.textContent = '';
    cells.forEach((x) => {
      if (!isFinite(x[1])) return;
      const cell = el('span', 'oz-perf-cell');
      cell.appendChild(el('span', '', x[0]));
      cell.appendChild(el('strong', signClass(x[1]), fmtPct(x[1])));
      box.appendChild(cell);
    });
  }
  function renderOzRange(sym) {
    const key = sym || 'RENDER';
    const r = state[key], px = HERO[key];
    if (r && px) heroRange(px, r.price, r.low, r.high, fmtPrice);
  }
  async function loadOzPerf() {
    for (const sym of Object.keys(HERO)) {
      try {
        const px = HERO[sym];
        const [h, d] = await Promise.all([
          binance('/api/v3/klines?symbol=' + sym + 'USDT&interval=1h&limit=25'),
          binance('/api/v3/klines?symbol=' + sym + 'USDT&interval=1d&limit=91'),
        ]);
        drawSpark($(px + '-spark'), h.map((r) => +r[4]));
        const last = +h[h.length - 1][4];
        const back = (rows, n) => (rows.length > n ? (last / +rows[rows.length - 1 - n][4] - 1) * 100 : NaN);
        heroPerf(px, [['1 sa', back(h, 1)], ['24 sa', back(h, 24)], ['7 g', back(d, 7)], ['30 g', back(d, 30)], ['90 g', back(d, 90)]]);
      } catch (err) { /* bir sonraki turda yeniden denenir */ }
    }
  }

  // ---------- Likidasyon akışı (Binance vadeli, herkese açık akış) ----------
  const LQ_FILTERS = [['all', 'Tümü'], ['RENDER', 'RENDER'], ['BTC', 'BTC'], ['big', '≥ 100 B $']];
  const lq = { sock: null, rows: [], long: 0, short: 0, nLong: 0, nShort: 0, rLong: 0, rShort: 0, since: Date.now(), last: 0, beat: 0, opened: 0, filter: 'all', dirty: false };
  function lqConnect() {
    let sock;
    // Likidasyonlar seyrek gelir; akışın gerçekten çalıştığını anlamak için yanına sürekli akan bir nabız kanalı eklenir
    try { sock = new WebSocket('wss://fstream.binance.com/market/stream?streams=!forceOrder@arr/btcusdt@markPrice'); } catch (err) { setTimeout(lqConnect, 15000); return; }
    lq.sock = sock;
    sock.onopen = () => { lq.opened = Date.now(); lq.dirty = true; };
    sock.onmessage = (ev) => {
      let d;
      try { d = JSON.parse(ev.data); } catch (err) { return; }
      if (d && d.data) d = d.data;
      lq.beat = Date.now();
      if (d && d.e === 'markPriceUpdate') return;
      lq.last = Date.now();
      (Array.isArray(d) ? d : [d]).forEach((m) => {
        const o = m && m.o;
        if (!o || typeof o.s !== 'string' || !/^[A-Z0-9]{2,20}USDT$/.test(o.s)) return;
        const price = +(o.ap > 0 ? o.ap : o.p), qty = +(o.z > 0 ? o.z : o.q);
        const usd = price * qty;
        if (!(usd > 0)) return;
        const long = o.S === 'SELL'; // satış emri = long pozisyon kapatıldı
        const sym = o.s.slice(0, -4);
        if (long) { lq.long += usd; lq.nLong++; } else { lq.short += usd; lq.nShort++; }
        if (sym === 'RENDER') { if (long) lq.rLong += usd; else lq.rShort += usd; }
        if (usd >= 1000 || sym === 'RENDER') {
          lq.rows.unshift({ t: +o.T || Date.now(), sym, long, price, usd });
          if (lq.rows.length > 300) lq.rows.length = 300;
        }
        lq.dirty = true;
      });
    };
    sock.onclose = () => { if (lq.sock === sock) { lq.sock = null; lq.dirty = true; setTimeout(lqConnect, 8000); } };
    sock.onerror = () => { try { sock.close(); } catch (err) { /* zaten kapalı */ } };
  }
  function lqRender() {
    const open = lq.sock && lq.sock.readyState === 1;
    const live = open && Date.now() - lq.beat < 20000;
    // Bağlı görünüp veri göndermeyen bağlantıyı kapat, yeniden bağlansın
    if (open && !live && Date.now() - lq.opened > 30000) { try { lq.sock.close(); } catch (err) { /* zaten kapalı */ } }
    const stateText = live ? 'canlı · Binance vadeli' : open ? 'bağlı, veri bekleniyor…' : 'bağlanıyor…';
    if (!lq.dirty && $('lq-state').textContent === stateText) return;
    lq.dirty = false;
    $('lq-state').textContent = stateText;
    $('lq-long').textContent = fmtBig(lq.long);
    $('lq-short').textContent = fmtBig(lq.short);
    $('lq-long-n').textContent = lq.nLong + ' işlem';
    $('lq-short-n').textContent = lq.nShort + ' işlem';
    const total = lq.long + lq.short;
    $('lq-bar').style.width = (total ? lq.long / total * 100 : 50).toFixed(1) + '%';
    const mins = Math.max(1, Math.round((Date.now() - lq.since) / 60000));
    $('lq-since').textContent = 'Son ' + (mins >= 120 ? Math.round(mins / 60) + ' saat' : mins + ' dakika') + ' (panel açıldığından beri) · tüm vadeli piyasa';
    $('lq-render').textContent = lq.rLong || lq.rShort
      ? 'RENDER: long ' + fmtBig(lq.rLong) + ' · short ' + fmtBig(lq.rShort) : 'RENDER: henüz likidasyon görülmedi';
    const list = $('lq-list');
    list.textContent = '';
    const rows = lq.rows.filter((r) => (lq.filter === 'all' ? true : lq.filter === 'big' ? r.usd >= 100000 : r.sym === lq.filter)).slice(0, 30);
    if (!rows.length) { list.appendChild(el('li', 'empty', live ? 'Bu süzgeçte henüz likidasyon yok.' : 'Likidasyon bekleniyor…')); return; }
    rows.forEach((r) => {
      const li = el('li', r.long ? 'long' : 'short');
      li.appendChild(el('time', '', new Date(r.t).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })));
      li.appendChild(el('strong', '', r.sym));
      li.appendChild(el('span', 'lq-side', r.long ? 'long kapatıldı' : 'short kapatıldı'));
      li.appendChild(el('span', 'lq-usd', fmtBig(r.usd)));
      list.appendChild(li);
    });
  }
  function initLq() {
    const box = $('lq-filters');
    LQ_FILTERS.forEach((f) => {
      const b = el('button', '', f[1]);
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(f[0] === lq.filter));
      b.addEventListener('click', () => {
        lq.filter = f[0];
        box.querySelectorAll('button').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
        lq.dirty = true;
        lqRender();
      });
      box.appendChild(b);
    });
    lqConnect();
    setInterval(() => { if (page === 'grafik' && !document.hidden) lqRender(); }, 1500);
  }

  // ---------- Takip tablosu (sıralanabilir) ----------
  const WT_COLS = [['s', 'Varlık'], ['price', 'Fiyat'], ['pct', '24 sa'], ['qvol', 'Hacim']];
  let wtSort = load('fp.wts', 'pct'), wtDir = load('fp.wtd', '-1') === '1' ? 1 : -1;
  if (!WT_COLS.some((c) => c[0] === wtSort)) wtSort = 'pct';
  function renderWatchTable() {
    const box = $('wt');
    box.textContent = '';
    const head = el('div', 'wt-row wt-head');
    head.setAttribute('role', 'row');
    WT_COLS.forEach((c) => {
      const b = el('button', '', c[1] + (wtSort === c[0] ? (wtDir > 0 ? ' ▲' : ' ▼') : ''));
      b.type = 'button';
      b.setAttribute('aria-pressed', String(wtSort === c[0]));
      b.addEventListener('click', () => {
        if (wtSort === c[0]) wtDir = -wtDir; else { wtSort = c[0]; wtDir = c[0] === 's' ? 1 : -1; }
        save('fp.wts', wtSort);
        save('fp.wtd', String(wtDir));
        renderWatchTable();
      });
      head.appendChild(b);
    });
    box.appendChild(head);
    const rows = COINS.map((c) => ({ s: c.s, ai: c.ai, price: +state[c.s].price, pct: +state[c.s].pct, qvol: +state[c.s].qvol }));
    rows.sort((a, b) => (wtSort === 's' ? a.s.localeCompare(b.s) * wtDir
      : ((isFinite(a[wtSort]) ? a[wtSort] : -Infinity) - (isFinite(b[wtSort]) ? b[wtSort] : -Infinity)) * wtDir));
    rows.forEach((r) => {
      const row = el('button', 'wt-row' + (r.s === selected ? ' sel' : ''));
      row.type = 'button';
      row.setAttribute('role', 'row');
      const name = el('span', 'wt-name', r.s);
      if (r.ai) name.appendChild(el('span', 'tag', 'AI'));
      row.appendChild(name);
      row.appendChild(el('span', '', isFinite(r.price) && r.price ? fmtPrice(r.price) : '—'));
      row.appendChild(el('strong', signClass(r.pct), isFinite(r.pct) ? fmtPct(r.pct) : '—'));
      row.appendChild(el('span', 'wt-vol', isFinite(r.qvol) && r.qvol ? fmtBig(r.qvol) : '—'));
      row.addEventListener('click', () => openCoin(r.s, row));
      box.appendChild(row);
    });
  }

  // ---------- Arama: yazılan her kelime başlık, açıklama ya da kaynakta geçmeli ----------
  let aiQuery = '', newsQuery = '';
  const fold = (t) => String(t || '').toLocaleLowerCase('tr');
  function matcher(q) {
    const words = fold(q).split(' ').filter(Boolean).slice(0, 6);
    if (!words.length) return null;
    return (n) => {
      const hay = fold(n.title) + ' ' + fold(n.desc) + ' ' + fold(n.source);
      return words.every((w) => hay.indexOf(w) >= 0);
    };
  }
  function initSearch() {
    let t1 = 0, t2 = 0;
    $('ai-search').addEventListener('input', (e) => {
      clearTimeout(t1);
      t1 = setTimeout(() => { aiQuery = e.target.value.trim().slice(0, 60); aiShown = 25; renderAi(); }, 200);
    });
    $('news-search').addEventListener('input', (e) => {
      clearTimeout(t2);
      t2 = setTimeout(() => { newsQuery = e.target.value.trim().slice(0, 60); newsShown = NEWS_STEP; renderNews(); }, 200);
    });
  }

  // ---------- Özet: "AI'da bugün" ----------
  // Özet "AI'da bugün": günün öne çıkan gelişmesi kısa özetiyle (sayfa değiştirmeden okunur) + iki başlık + model bilgisi
  function ozAiScore(n, now) {
    const age = (now - n.ts) / 3600;
    return (n.n || 1) * 3 + (n.official ? 2 : 0) + (n.topic === 'model' ? 3 : n.topic === 'benchmark' || n.topic === 'urun' ? 1 : 0) +
      (n.desc ? 1 : 0) - age / 8;
  }
  // Özet "AI'da bugün": sade tek kart. Günün önemli AI gelişmelerinden (ilk 8) rastgele biri;
  // kart dokununca haberi açar, zar başka birini seçer. Seçim veri yenilendiğinde değişmez.
  let ozLuckyId = '';
  function ozLuckyPool() {
    const all = typeof aiAll === 'function' ? aiAll() : (news && Array.isArray(news.ai) ? news.ai : []);
    const now = Date.now() / 1000;
    // Önemli sayılanlar: yeni model, sıralama, araştırma, açık kaynak, resmi duyuru ya da birden çok yayının yazdığı haber
    const important = (n) => /^https?:\/\//.test(n.url) && (n.n >= 2 || n.official ||
      ['model', 'benchmark', 'arastirma', 'acik'].includes(n.topic));
    let pool = all.filter((n) => now - n.ts < 86400 && important(n));
    if (pool.length < 4) pool = all.filter((n) => now - n.ts < 172800 && important(n));
    if (pool.length < 2) pool = all.filter((n) => now - n.ts < 172800 && /^https?:\/\//.test(n.url));
    return pool.sort((x, y) => ozAiScore(y, now) - ozAiScore(x, now)).slice(0, 8);
  }
  function renderOzAi(reroll) {
    const box = $('oz-ai');
    const pool = ozLuckyPool();
    box.textContent = '';
    if (!pool.length) { box.appendChild(el('p', 'empty', 'AI gündemi henüz yüklenmedi.')); return; }
    let pick = pool.find((n) => n.id === ozLuckyId);
    if (!pick || reroll) {
      const others = pool.filter((n) => n.id !== ozLuckyId);
      pick = (others.length ? others : pool)[Math.floor(Math.random() * (others.length || pool.length))];
      ozLuckyId = pick.id;
    }
    const a = el('a', 'oz-lucky-card');
    a.href = pick.url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.appendChild(el('span', 'oz-lucky-t', pick.title));
    a.appendChild(el('span', 'n-meta', pick.source + ' · ' + ago(pick.ts) + ' · aç ›'));
    box.appendChild(a);
    const dice = el('button', 'oz-lucky-dice', '🎲');
    dice.type = 'button';
    dice.title = 'Başka bir gelişme';
    dice.setAttribute('aria-label', 'Günün önemli AI gelişmelerinden başka birini göster');
    dice.addEventListener('click', () => { renderOzAi(true); dice.blur(); });
    box.appendChild(dice);
  }

  function renderAiData() {
    const d = aiData;
    if (!d) return;
    const when = (r) => (r.ts ? ago(r.ts) + ' · ' : '');
    aiRows('ai-hfmodels', d.hf_models, 'huggingface.co', (r) => r.id,
      (r) => (r.task ? r.task + ' · ' : '') + '♥ ' + compact(r.likes) + ' · ' + compact(r.downloads) + ' indirme', (r) => r.likes);
    aiRows('ai-spaces', d.spaces, 'huggingface.co', (r) => r.id, (r) => when(r) + '♥ ' + compact(r.likes) + (r.task ? ' · ' + r.task : ''), (r) => r.likes);
    aiRows('ai-showhn', d.showhn, 'news.ycombinator.com', (r) => r.title.replace(/^Show HN:\s*/i, ''),
      (r) => when(r) + r.points + ' puan · ' + r.comments + ' yorum', (r) => r.points);
    aiRows('ai-papers', d.papers, 'huggingface.co', (r) => r.title, (r) => when(r) + '▲ ' + r.votes + ' oy · arXiv ' + r.id, (r) => r.votes);
    aiRows('ai-repos', d.repos, 'github.com', (r) => r.id + (r.desc ? ' — ' + r.desc : ''),
      (r) => '★ ' + compact(r.stars) + (r.lang ? ' · ' + r.lang : '') + (r.ts ? ' · ' + ago(r.ts) + ' açıldı' : ''), (r) => r.stars);
    const trAll = Array.isArray(d.top_repos) ? d.top_repos : [];
    // Eski veri (groups/top alanı yok) gelirse hepsi "Tümü" sayılır
    const tr = topFilter ? trAll.filter((r) => Array.isArray(r.groups) && r.groups.includes(topFilter))
      : trAll.filter((r) => r.top !== false);
    aiRows('ai-toprepos', tr.slice(0, topShown), 'github.com', (r) => r.id,
      (r) => '★ ' + compact(r.stars) + (r.lang ? ' · ' + r.lang : '') + (r.ts ? ' · son güncelleme ' + ago(r.ts) : ''), (r) => r.stars,
      (r, body) => {
        if (r.desc) body.appendChild(el('span', 'n-desc', r.desc));
        if (Array.isArray(r.topics) && r.topics.length) {
          const tags = el('span', 'n-tags');
          r.topics.slice(0, 4).forEach((t) => tags.appendChild(el('span', '', t)));
          body.appendChild(tags);
        }
      });
    $('ai-toprepos-more').hidden = tr.length <= topShown;
    renderOzAi();
    renderQuote();
    renderModels();
    renderReleases();
  }

  async function loadAiData() {
    if (aiBusy || Date.now() - aiLoaded < 600000) return;
    aiBusy = true;
    try {
      const r = await fetch('data/ai.json?t=' + Math.floor(Date.now() / 600000), { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      aiData = await r.json();
      aiLoaded = Date.now();
      renderAiData();
    } catch (err) { /* bir sonraki açılışta yeniden denenir */ }
    aiBusy = false;
  }

  // ---------- BTC halving geri sayımı (mempool.space; her 210.000 blokta bir) ----------
  const btcAmt = (v) => v.toLocaleString('tr-TR', { maximumFractionDigits: 8 });
  async function loadHalving() {
    try {
      const [hr, dr] = await Promise.all([
        fetch('https://mempool.space/api/blocks/tip/height', { cache: 'no-store' }),
        fetch('https://mempool.space/api/v1/difficulty-adjustment', { cache: 'no-store' }),
      ]);
      if (!hr.ok) throw new Error('HTTP ' + hr.status);
      const height = +(await hr.text());
      const adj = dr.ok ? await dr.json() : {};
      if (!(height > 0)) return;
      const next = (Math.floor(height / 210000) + 1) * 210000;
      const left = next - height;
      // Uzun vadede blok süresi 10 dakikaya döner; bu dönemin ortalaması makul aralıktaysa onu kullan
      const sec = Math.min(660, Math.max(540, (adj.timeAvg || 600000) / 1000));
      const when = new Date(Date.now() + left * sec * 1000);
      const days = Math.round(left * sec / 86400);
      $('hv-val').textContent = NF[0].format(days) + ' gün';
      $('hv-sub').textContent = 'tahmini ' + when.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' });
      $('hv-bar').style.width = ((1 - left / 210000) * 100).toFixed(1) + '%';
      $('hv-note').textContent = NF[0].format(left) + ' blok kaldı · blok ' + NF[0].format(next) + ' · ödül ' +
        btcAmt(50 / Math.pow(2, next / 210000 - 1)) + ' → ' + btcAmt(50 / Math.pow(2, next / 210000)) + ' BTC';
    } catch (err) { /* bir sonraki turda yeniden denenir */ }
  }

  // ---------- RENDER sinyal pilotu ----------
  let sig = null;
  const dt = (ts) => new Date(ts * 1000).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

  const fx = (v) => 'x' + NF[v < 10 ? 2 : 1].format(v);
  const day = (ts) => new Date(ts * 1000).toLocaleDateString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const yr = (ts) => new Date(ts * 1000).getFullYear();
  const tlFmt = (v) => NF[0].format(v) + ' TL';

  function drawCurve(svg, curve) {
    svg.textContent = '';
    if (!curve || curve.length < 2) { svg.hidden = true; return; }
    svg.hidden = false;
    const vals = curve.flatMap((c) => [c[1], c[2]]);
    const lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals), span = hi - lo || 1;
    const path = (k) => curve.map((c, i) => (i ? 'L' : 'M') + (i / (curve.length - 1) * 300).toFixed(1) + ' ' + (66 - (c[k] - lo) / span * 62).toFixed(1)).join(' ');
    svg.innerHTML = '<path class="hold" d="' + path(2) + '"/><path class="pilot" d="' + path(1) + '"/>';
  }

  function renderSignals() {
    if (!sig || sig.v !== 2 || !Array.isArray(sig.rules)) return;
    const rule = sig.rules.find((r) => r.id === sig.pilot_rule) || sig.rules[0];
    const p = sig.pilot || {};
    const st = $('sig-state');
    st.textContent = p.in ? 'İÇERİDE' : 'DIŞARIDA';
    st.className = 'sig-big ' + (p.in ? 'pos' : '');
    $('sig-line').textContent = rule.name + ' · günlük kapanış (03:00) · ' + rule.desc;
    const s = p.signal;
    $('sig-now').hidden = !s;
    if (s) {
      $('sig-now').textContent = 'Yeni sinyal: ' + s.side + ' · ' + day(s.t - 86400) + ' kapanışı ' + fmtPrice(s.price) +
        (s.price_tl ? ' (₺' + NF[2].format(s.price_tl) + ')' : '') + ' · işlem bugünkü açılıştan sayılır';
    }
    $('sig-risk').textContent = p.size
      ? (p.in ? 'Açık pozisyon için' : '"AL" gelirse') + ' zarar-durdur ' + fmtPrice(p.stop) + ' (−%' + NF[1].format(p.stop_dist) +
        ') · sermayenin en fazla %' + Math.round(sig.risk * 100) + ' riske girsin diye önerilen pozisyon payı: %' + p.size
      : '';

    // Kâğıt portföy
    const cap = p.capital || 10000;
    const pv = p.value || cap, hv = p.hold || cap;
    const pr = (pv / cap - 1) * 100, hr = (hv / cap - 1) * 100;
    $('sig-pv').textContent = tlFmt(pv);
    $('sig-pv-sub').textContent = fmtPct(pr);
    $('sig-pv-sub').className = 'sub ' + signClass(pr);
    $('sig-hv').textContent = tlFmt(hv);
    $('sig-hv-sub').textContent = fmtPct(hr);
    $('sig-hv-sub').className = 'sub ' + signClass(hr);
    drawCurve($('sig-curve'), p.curve);
    const started = p.curve && p.curve.length;
    $('sig-paper-note').textContent = NF[0].format(cap) + ' TL sanal sermaye, ' + day(p.start) + ' tarihinde başladı' +
      (started ? '' : '; ilk günlük kapanış bekleniyor') + '. İçerideyken RENDER (USDT fiyatı × USD/TRY), ' +
      'dışarıdayken 1 aylık TL vadeli faiz işler. Her sinyal ilk görüldüğü an kaydedilir.';
    const tr = $('sig-trades');
    tr.textContent = '';
    (p.trades || []).slice().reverse().forEach((t) => {
      const li = el('li');
      li.appendChild(el('span', '', day(t.in_t) + ' al ₺' + NF[2].format(t.in_tl) +
        (t.out_t ? ' → ' + day(t.out_t) + ' sat ₺' + NF[2].format(t.out_tl) : ' → açık')));
      if (t.ret != null) li.appendChild(el('strong', signClass(t.ret), fmtPct(t.ret)));
      tr.appendChild(li);
    });
    if (!tr.children.length) tr.appendChild(el('li', 'empty', 'Pilotta henüz işlem yok.'));

    // Kurallar
    const h = sig.hold;
    const p1 = yr(sig.from) + '–' + yr(sig.split), p2 = yr(sig.split) + '–' + yr(sig.to);
    const p1s = yr(sig.from) + '–' + String(yr(sig.split)).slice(2), p2s = yr(sig.split) + '–' + String(yr(sig.to)).slice(2);
    $('sig-hold').textContent = 'Hiç satmadan tutmak: ' + p1 + ' ' + fx(h.p1) + ' · ' + p2 + ' ' + fx(h.p2) + ' · tümü ' + fx(h.all) +
      ' (en büyük düşüş −%' + NF[0].format(-h.dd) + ') · TL olarak ' + fx(h.tl) + '. "x2" paranın iki katı, "x0,5" yarısı demek.';
    const list = $('sig-rules');
    list.textContent = '';
    sig.rules.slice().sort((a, b) => (b.ok - a.ok) || (b.dd - a.dd)).forEach((r) => {
      const row = el('div', 'bt-row sig-row' + (r.ok ? '' : ' sig-weak'));
      const left = el('span', 'bt-main');
      const head = el('strong', '', r.name);
      if (r.id === sig.pilot_rule) head.appendChild(el('span', 'tag', 'PİLOT'));
      else if (r.ok) head.appendChild(el('span', 'tag tag-ok', 'AYAKTA'));
      head.appendChild(el('span', 'sig-chip ' + (r.in ? 'in' : 'out'), r.in ? 'içeride' + (r.open ? ' ' + fmtPct(r.open.ret) : '') : 'dışarıda'));
      left.appendChild(head);
      left.appendChild(el('span', 'bt-desc', r.desc));
      const nums = el('span', 'sig-nums');
      [[p1s, fx(r.p1), r.p1 >= h.p1], [p2s + ' sınama', fx(r.p2), r.p2 >= h.p2], ['En büyük düşüş', '−%' + NF[0].format(-r.dd), r.dd >= h.dd]].forEach((c) => {
        const b = el('span', 'sig-num');
        b.appendChild(el('span', '', c[0]));
        b.appendChild(el('b', c[2] ? 'pos' : 'neg', c[1]));
        nums.appendChild(b);
      });
      left.appendChild(nums);
      left.appendChild(el('span', 'bt-stats', r.trades + ' işlem, ' + r.wins + ' kazançlı · içeride geçen süre %' + r.exposure +
        (r.near ? ' · komşu ayarlar sınamada ' + fx(r.near[0]) + '–' + fx(r.near[1]) : '') +
        ' · TL olarak ' + fx(r.tl_dep) + ' (dışarıda vadeli), ' + fx(r.tl_usdt) + ' (dışarıda USDT)'));
      row.appendChild(left);
      list.appendChild(row);
    });
    $('sig-method').textContent = 'Karar günlük mum kapanınca (03:00) verilir, işlem ertesi açılıştan sayılır; her alım ve satımda %' +
      NF[2].format(sig.cost * 100) + ' maliyet düşülür. Ayarlar ' + p1 + ' döneminde seçilmiş sayılır, ' + p2 +
      ' dönemi dokunulmadan sınamadır. "Ayakta" ölçütü: tüm dönemde tutmaktan iyi, sınamada paranın en az yarısını korumuş ' +
      've komşu ayarları da korumuş. Pilot, ayakta kalanlardan en büyük düşüşü en küçük olandır ve sonradan değiştirilmez. ' +
      'Bu kuralların hiçbiri yükselişte tutmayı geçmedi; işe yaradıkları yer düşüşte zararı sınırlamak. ' +
      "RENDER'ın Temmuz 2024 öncesi geçmişi eski RNDR paritesinden gelir; 2024 öncesi mevduat faizleri yaklaşıktır. " +
      'Kâğıt üstünde denemedir; emir vermez, tavsiye değildir.';
    $('sig-updated').textContent = 'son kapanış: ' + day(sig.candle - 86400);
  }

  async function loadSignals() {
    try {
      const r = await fetch('data/signals.json?t=' + Math.floor(Date.now() / 60000), { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      sig = await r.json();
      renderSignals();
    } catch (err) { /* bir sonraki turda yeniden denenir */ }
  }

  // ---------- Sayfalar (alt çubuk) ----------
  const PAGES = ['ozet', 'grafik', 'sinyal', 'haber', 'ai'];
  let page = PAGES.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'ozet';

  function applyPage() {
    const nm = (document.querySelector('#nav [data-go="' + page + '"] span') || {}).textContent || '';
    $('lt').textContent = nm;
    $('tb-title').textContent = nm;
    const tt = $('tape-title-t'); if (tt) tt.textContent = nm;
    document.querySelectorAll('[data-page]').forEach((n) => {
      n.hidden = n.dataset.page !== page || (!!n.dataset.tab && n.dataset.tab !== tab) || (!!n.dataset.sub && n.dataset.sub !== aiSub);
    });
    document.querySelectorAll('#ai-subs button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.id === aiSub)));
    document.querySelectorAll('#nav button').forEach((b) => {
      if (b.dataset.go === page) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
  }
  function setPage(p) {
    if (!PAGES.includes(p)) return;
    page = p;
    try { history.replaceState(null, '', p === 'ozet' ? location.pathname : '#' + p); } catch (err) { /* adres çubuğu güncellenemezse sorun değil */ }
    applyPage();
    window.scrollTo(0, 0);
    segPlacers.forEach((f) => f());
    if (p === 'ai') { renderAi(); loadAiData(); }
    if (p === 'grafik') { loadBasket(); renderWatchTable(); lq.dirty = true; lqRender(); }
    if (p === 'sinyal') { btkDepth(); btkTradesRender(); }
  }
  function scrollTop() {
    const y0 = window.scrollY, t0 = performance.now(), D = Math.min(600, 250 + y0 / 10);
    if (y0 <= 0) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { window.scrollTo(0, 0); return; }
    const step = (t) => {
      const k = Math.min(1, (t - t0) / D), e = 1 - Math.pow(1 - k, 3);
      window.scrollTo(0, Math.round(y0 * (1 - e)));
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  function initNav() {
    // iOS büyük başlık: başlık üst çubuğun altına kayınca ortada küçük başlıklı cam çubuk belirir
    // Başlık ve fiyat şeridi tek çubukta: şerit yapışınca solunda sayfa adı belirir (toplam 44 pt)
    const tapeBox = $('tapebar');
    const syncTitle = () => {
      const stuck = tapeBox.getBoundingClientRect().top <= (parseFloat(getComputedStyle(tapeBox).top) || 0) + 0.5 && window.scrollY > 0;
      tapeBox.classList.toggle('stuck', stuck);
      document.documentElement.classList.toggle('head-stuck', stuck);
    };
    window.addEventListener('scroll', syncTitle, { passive: true });
    syncTitle();
    // iOS 26: sekme çubuğu aşağı kaydırınca küçülür, yukarı kaydırınca ya da en üstte büyür
    const nav = $('nav');
    let lastY = window.scrollY, acc = 0;
    window.addEventListener('scroll', () => {
      const y = window.scrollY, d = y - lastY;
      lastY = y;
      acc = Math.sign(d) === Math.sign(acc) ? acc + d : d;
      if (y < 40) nav.classList.remove('min');
      else if (acc > 24) nav.classList.add('min');
      else if (acc < -24) nav.classList.remove('min');
    }, { passive: true });
    document.querySelectorAll('[data-go]').forEach((b) => {
      b.addEventListener('click', () => {
        // iOS sekme çubuğu: seçili sekmeye yeniden dokununca sayfa yumuşakça en üste kayar
        if (b.closest('#nav') && b.dataset.go === page) { scrollTop(); return; }
        const sym = b.dataset.sym;
        if (sym && bySym[sym]) {
          if (tab !== 'kripto') { tab = 'kripto'; save('fp.tab', tab); applyTab(); }
          if (sym !== selected) selectSymbol(sym);
        }
        setPage(b.dataset.go);
      });
    });
  }

  // ---------- Özet sayfası ----------
  function renderOzet() {
    const r = state.RENDER, b = state.BTC;
    if (r.price != null) {
      $('oz-price').textContent = fmtPrice(r.price);
      $('oz-pct').textContent = fmtPct(r.pct);
      setSigned($('oz-pct'), 'chip', r.pct);
      if (btkTick) $('oz-tl').textContent = 'BtcTurk ' + tl(+btkTick.LA);
      else if (usdtTry) $('oz-tl').textContent = '≈ ' + tl(r.price * usdtTry);
    }
    if (b.price != null) {
      $('ob-price').textContent = fmtPrice(b.price);
      $('ob-pct').textContent = fmtPct(b.pct);
      setSigned($('ob-pct'), 'chip', b.pct);
      const e = state.ETH && state.ETH.price / b.price;
      if (isFinite(e)) $('ob-vs').textContent = 'ETH/BTC ' + NF[5].format(e);
    }
    if (isFinite(r.pct) && isFinite(b.pct)) {
      const rel = ((1 + r.pct / 100) / (1 + b.pct / 100) - 1) * 100;
      const vs = $('oz-vs');
      vs.textContent = "BTC'ye göre " + fmtPct(rel) + ' (24 sa)';
      vs.className = signClass(rel);
    }
  }

  // RENDER'ın son 30 gündeki konumu: tahmin değil, durumu anlatır (zirveye/dibe uzaklık, BTC'ye göre, hacim, oynaklık)
  async function loadOzPos() {
    try {
      const [rd, bd, rh] = await Promise.all([
        binance('/api/v3/klines?symbol=RENDERUSDT&interval=1d&limit=31'),
        binance('/api/v3/klines?symbol=BTCUSDT&interval=1d&limit=31'),
        binance('/api/v3/klines?symbol=RENDERUSDT&interval=1h&limit=24'),
      ]);
      if (rd.length < 31 || bd.length < 31) return;
      const price = +rh[rh.length - 1][4];
      const hi = Math.max.apply(null, rd.map((r) => +r[2]));
      const lo = Math.min.apply(null, rd.map((r) => +r[3]));
      heroRange('op', price, lo, hi, fmtPrice);
      const fromHi = (price / hi - 1) * 100, fromLo = (price / lo - 1) * 100;
      const at = (price - lo) / (hi - lo);
      const v = $('oz-pos');
      v.textContent = at >= 0.8 ? 'Zirveye yakın' : at <= 0.2 ? 'Dibe yakın' : 'Aralığın ortasında';
      v.className = 'value ' + (at >= 0.8 ? 'pos' : at <= 0.2 ? 'neg' : '');
      $('oz-pos-sub').textContent = 'zirveden ' + fmtPct(fromHi) + ' · dipten ' + fmtPct(fromLo);
      // BTC'ye göre: aynı dönemde RENDER'ın BTC'den ne kadar iyi/kötü gittiği
      const btc = +bd[bd.length - 1][4];
      const rel = (n) => ((price / +rd[rd.length - 1 - n][4]) / (btc / +bd[bd.length - 1 - n][4]) - 1) * 100;
      // Hacim: son 24 saat, tamamlanmış 30 günün ortalamasına göre (dolar cinsinden)
      const vol24 = rh.reduce((t, r) => t + +r[7], 0);
      const done = rd.slice(0, -1);
      const volAvg = done.reduce((t, r) => t + +r[7], 0) / done.length;
      // Oynaklık: son 7 günün ortalama gün içi aralığı, 30 günün ortalamasına göre
      const span = (r) => (+r[2] - +r[3]) / +r[4];
      const avg = (a) => a.reduce((t, x) => t + x, 0) / a.length;
      const volat = avg(done.slice(-7).map(span)) / avg(done.map(span));
      const box = $('op-perf');
      box.textContent = '';
      const cell = (label, text, cls) => {
        const c = el('span', 'oz-perf-cell');
        c.appendChild(el('span', '', label));
        c.appendChild(el('strong', cls || '', text));
        box.appendChild(c);
      };
      const r7 = rel(7), r30 = rel(30);
      cell("BTC'ye göre 7 g", fmtPct(r7), signClass(r7));
      cell("BTC'ye göre 30 g", fmtPct(r30), signClass(r30));
      cell('Hacim', NF[1].format(vol24 / volAvg) + '×', '');
      cell('Oynaklık', volat >= 1.3 ? 'yüksek' : volat <= 0.75 ? 'düşük' : 'normal', '');
      box.title = 'Hacim: son 24 saat / 30 günlük ortalama. Oynaklık: son 7 günün gün içi aralığı, 30 günlük ortalamaya göre.';
    } catch (err) { /* bir sonraki turda yeniden denenir */ }
  }

  const r0 = (fx) => fx.every((r) => r.full);
  function renderOzEvents() {
    const box = $('oz-events');
    box.textContent = '';
    const now = Date.now() / 1000;
    const isR = (e) => (e.assets || []).includes('RENDER') || (e.tags || []).includes('RENDER');
    // ABD dışı veri ve ön izleme yazıları kripto/ABD piyasası için önemsiz sayılır
    const pool = (news.events || []).filter((e) => !e.foreign && !e.preview);
    const pick = (sec) => pool.filter((e) => now - (e.last || e.ts) < sec)
      .sort((a, b) => (isR(b) - isR(a)) || (b.score - a.score)).slice(0, 3);
    let list = pick(86400);
    const older = !list.length;
    if (older) list = pick(2 * 86400);  // son 24 saat boşsa (ör. hafta sonu) son 2 günün önemlileri (haber verisi 48 saatlik)
    $('oz-ev-title').textContent = older && list.length ? 'Son 2 günün önemlileri' : 'Bugünün önemlileri';
    if (!list.length) { box.appendChild(el('li', 'empty', 'Son 2 günde büyük bir olay yok.')); return; }
    list.forEach((e) => {
      const li = el('li');
      const a = el('a');
      if (/^https?:\/\//.test(e.url)) a.href = e.url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      const lvo = levelOf(e.score, e.level);
      a.appendChild(el('span', 'oz-score lvl ' + lvo[1], lvo[2]));
      const body = el('span');
      body.appendChild(el('span', 'oz-title', e.title));
      body.appendChild(el('span', 'n-meta', (isR(e) ? 'RENDER · ' : '') + e.type_label + ' · ' + e.n + ' yayın · ' + ago(e.last || e.ts)));
      // Kriptonun haberden sonraki ilk tepkisi (7/24 işlem gördüğü için ölçüm doğrudan habere aittir)
      const fx = (e.react || []).filter((r) => r.k !== 'Nasdaq' && isFinite(r.pct));
      if (fx.length) {
        const re = el('span', 'oz-react');
        re.appendChild(el('span', '', r0(fx) ? 'ilk 3 saatte' : 'şu ana kadar'));
        fx.forEach((r) => re.appendChild(el('b', signClass(r.pct), reactText(r))));
        body.appendChild(re);
      }
      a.appendChild(body);
      li.appendChild(a);
      box.appendChild(li);
    });
  }

  // ---------- Açıklamalar: "?" düğmesinin arkasında ----------
  function initHelp() {
    document.querySelectorAll('.panel').forEach((panel) => {
      const head = panel.querySelector(':scope > .panel-head');
      if (!head || !panel.querySelector('.events-note, .ind > p')) return;
      const b = el('button', 'info-btn');
      b.type = 'button';
      b.setAttribute('aria-label', 'Açıklama');
      b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9.25"/><path d="M12 11v5.5"/><circle class="dot" cx="12" cy="7.6" r="1.1"/></svg>';
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        const h = head.querySelector('h2');
        const notes = Array.from(panel.querySelectorAll('.events-note, .ind > p')).map((n) => {
          const c = n.cloneNode(true);
          c.removeAttribute('id');
          c.querySelectorAll('[id]').forEach((x) => x.removeAttribute('id'));
          c.className = 'info-p';
          return c;
        });
        openInfo(h ? h.textContent.replace(/[▾▸]/g, '').trim() : 'Açıklama', notes, b);
      });
      head.appendChild(b);
    });
  }

  // ---------- Kaynaklar: sayfa sonunda liste satırı, içerik sheet'te ----------
  function initRefs() {
    document.querySelectorAll('details.refs').forEach((d) => {
      const row = el('button', 'list-row refs-row');
      row.type = 'button';
      row.dataset.page = d.dataset.page;
      row.appendChild(el('span', '', 'Bu sayfadaki verilerin kaynakları'));
      row.insertAdjacentHTML('beforeend', '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>');
      row.addEventListener('click', () => {
        const ul = d.querySelector('ul');
        openInfo('Kaynaklar', ul ? [ul.cloneNode(true)] : [], row);
      });
      d.parentNode.insertBefore(row, d);
      delete d.dataset.page;
      d.classList.add('refs-src');
    });
    applyPage();
  }

  // ---------- Katlanır bölümler ----------
  function initFold() {
    document.querySelectorAll('.panel > .panel-head > h2').forEach((h) => {
      const panel = h.closest('.panel');
      const key = 'fp.fold.' + (panel.getAttribute('aria-label') || h.textContent);
      const set = (folded) => {
        panel.classList.toggle('folded', folded);
        h.setAttribute('aria-expanded', String(!folded));
      };
      h.setAttribute('role', 'button');
      h.tabIndex = 0;
      set(load(key, '0') === '1');
      const toggle = () => { const f = !panel.classList.contains('folded'); set(f); save(key, f ? '1' : '0'); };
      h.addEventListener('click', toggle);
      h.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } });
    });
  }

  // ---------- Hisseler, endeksler ve piyasa nabzı ----------
  const usd = (v) => '$' + NF[2].format(v);
  const plain = (v) => NF[2].format(v);
  function vixMood(v) {
    return v < 15 ? 'sakin' : v < 20 ? 'normal' : v < 30 ? 'gergin' : 'korku';
  }
  // neutral: yön iyi/kötü anlamı taşımaz, renk verilmez
  const INDEX_CELLS = [
    { id: 'pulse-VIX', k: 'VIX', label: 'VIX · hisse korkusu', fmt: plain, neutral: true, note: (m) => vixMood(m.price) },
    { id: 'pulse-DXY', k: 'DXY', label: 'Dolar endeksi (DXY)', fmt: plain, neutral: true },
    { id: 'pulse-US10Y', k: 'US10Y', label: 'ABD 10 yıllık faiz', fmt: (v) => '%' + NF[2].format(v), neutral: true, bp: true },
    { id: 'pulse-NDX', k: 'NDX', label: 'Nasdaq 100', fmt: (v) => NF[0].format(v) },
    { id: 'tek-SOX', k: 'SOX', label: 'Yarı iletken endeksi (SOX)', fmt: (v) => NF[0].format(v) },
    { id: 'tek-SPX', k: 'SPX', label: 'S&P 500', fmt: (v) => NF[0].format(v) },
  ];

  function buildIndexCells() {
    INDEX_CELLS.forEach((c) => {
      const box = $(c.id);
      box.innerHTML = '<div class="label"></div><div class="value">—</div><div class="sub">&nbsp;</div>' +
        '<svg class="spark wide" viewBox="0 0 100 34" preserveAspectRatio="none" aria-hidden="true"></svg>';
      box.querySelector('.label').textContent = c.label;
    });
  }

  function renderIndexCells() {
    INDEX_CELLS.forEach((c) => {
      const m = markets.symbols[c.k];
      if (!m) return;
      const box = $(c.id);
      box.querySelector('.value').textContent = c.fmt(m.price);
      const sub = box.querySelector('.sub');
      let text;
      if (c.bp) {
        const bp = (m.price - m.prev) * 100;
        text = (bp > 0 ? '▲ ' : bp < 0 ? '▼ ' : '') + NF[1].format(Math.abs(bp)) + ' baz puan';
      } else if (c.neutral) {
        text = (m.pct > 0 ? '▲ ' : m.pct < 0 ? '▼ ' : '') + NF[2].format(Math.abs(m.pct)) + '%';
      } else {
        text = fmtPct(m.pct);
      }
      if (c.note) text += ' · ' + c.note(m);
      sub.textContent = text;
      sub.className = 'sub' + (c.neutral ? '' : ' ' + signClass(m.pct));
      drawSpark(box.querySelector('.spark'), m.bars.slice(-70).map((r) => r[4]), c.neutral ? true : m.pct >= 0 ? 1 : -1);
    });
  }

  function renderStocks() {
    if (!markets) return;
    STOCKS.forEach((c) => {
      const m = markets.symbols[c.s];
      const e = sEls[c.s];
      if (!m) return;
      if (e.card) {
        e.cardPrice.textContent = sFmt(c.s, m.price);
        e.cardPct.textContent = fmtPct(m.pct);
        setSigned(e.cardPct, 'chip', m.pct);
        drawSpark(e.spark, m.bars.slice(-70).map((r) => r[4]), m.pct >= 0 ? 1 : -1);
      }
      if (!e.tile) return;
      e.tilePct.textContent = fmtPct(m.pct);
      e.tilePrice.textContent = usd(m.price);
      const mix = Math.min(70, 12 + (Math.abs(m.pct) / 5) * 58);
      e.tile.style.setProperty('--heat', m.pct >= 0 ? 'var(--up)' : 'var(--down)');
      e.tile.style.setProperty('--mix', mix.toFixed(0) + '%');
    });

    const any = markets.symbols.NVDA || markets.symbols.NDX;
    if (any) {
      $('t-state').textContent = any.open ? 'Açık' : 'Kapalı';
      $('t-time').textContent = 'son işlem: ' + new Date(any.time * 1000).toLocaleString('tr-TR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    }

    if (tab !== 'tek') return;
    const m = markets.symbols[stock];
    if (!m) return;
    $('chart-price').textContent = sFmt(stock, m.price);
    $('chart-pct').textContent = fmtPct(m.pct);
    setSigned($('chart-pct'), 'chip', m.pct);
    const lastDay = Math.floor(m.bars[m.bars.length - 1][0] / 86400);
    const session = m.bars.filter((r) => Math.floor(r[0] / 86400) === lastDay);
    $('chart-high').textContent = sFmt(stock, Math.max.apply(null, session.map((r) => r[2])));
    $('chart-low').textContent = sFmt(stock, Math.min.apply(null, session.map((r) => r[3])));
    const vol = session.reduce((s, r) => s + r[5], 0);
    $('chart-vol').textContent = vol >= 1e6 ? NF[1].format(vol / 1e6) + ' M' : NF[0].format(vol);
  }

  // 1 yıllık günlük hisse mumları: yalnızca günlük grafik açılınca bir kez yüklenir
  let daily = null, dailyBusy = false;
  async function loadDaily() {
    if (dailyBusy) return;
    dailyBusy = true;
    try {
      const r = await fetch('data/daily.json?t=' + Math.floor(Date.now() / 3600000), { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      daily = await r.json();
      if (tab === 'tek' && stockInterval === '1d') loadChart();
    } catch (err) { setTimeout(() => { dailyBusy = false; }, 60000); }
  }

  // ---------- Özet: altın (COMEX vadeli ons, Yahoo; gram TL canlı USDT/TRY ile hesaplanır) ----------
  const OZ_GRAM = 31.1034768;
  let goldDaily = null;
  function renderOzGold() {
    const g = markets && markets.symbols && markets.symbols.GOLD;
    if (!g || !(g.price > 0)) return;
    $('og-price').textContent = '$' + NF[0].format(g.price);
    if (Number.isFinite(g.pct)) { $('og-pct').textContent = fmtPct(g.pct); setSigned($('og-pct'), 'chip', g.pct); }
    if (usdtTry > 0) $('og-gr').textContent = 'gram ≈ ₺' + NF[0].format(g.price * usdtTry / OZ_GRAM) + ' (hesaplama, kuyumcu fiyatı değil)';
    $('og-note').textContent = 'COMEX vadeli · ' + (g.open ? 'piyasa açık' : 'piyasa kapalı') + (g.time ? ' · ' + ago(g.time) + ' fiyatı' : '');
    const bars = Array.isArray(g.bars) ? g.bars.filter((x) => Array.isArray(x) && x[4] > 0) : [];
    if (bars.length > 2) {
      const lastT = bars[bars.length - 1][0];
      const day = bars.filter((x) => x[0] > lastT - 86400);
      drawSpark($('og-spark'), day.map((x) => x[4]));
      heroRange('og', g.price, Math.min(...day.map((x) => x[3])), Math.max(...day.map((x) => x[2])), (v) => '$' + NF[0].format(v));
      $('og-range-t').textContent = 'son 24 saatlik işlem aralığı';
    }
    const at = (rows, sec) => {
      if (!rows.length) return NaN;
      const t = rows[rows.length - 1][0] - sec;
      const r = rows.filter((x) => x[0] <= t).pop();
      return r ? (g.price / r[4] - 1) * 100 : NaN;
    };
    const dly = goldDaily || [];
    heroPerf('og', [['1 sa', at(bars, 3600)], ['24 sa', g.pct], ['7 g', at(dly.length ? dly : bars, 7 * 86400)], ['30 g', at(dly, 30 * 86400)], ['90 g', at(dly, 90 * 86400)]]);
  }
  async function loadGoldDaily() {
    try {
      const r = await fetch('data/daily.json?t=' + Math.floor(Date.now() / 3600000), { cache: 'no-store' });
      const d = await r.json();
      if (d && d.symbols && Array.isArray(d.symbols.GOLD)) { goldDaily = d.symbols.GOLD; renderOzGold(); }
      if (d && d.symbols && Array.isArray(d.symbols.NDX)) { ndxDaily = d.symbols.NDX; renderOzNdx(); }
    } catch (err) { /* yalnızca 30/90 gün eksik kalır */ }
  }

  // Özet: Nasdaq 100 (altın kartıyla aynı düzen); dokununca Grafik > Teknoloji'de Nasdaq 100 grafiği açılır
  let ndxDaily = null;
  function renderOzNdx() {
    const m = markets && markets.symbols && markets.symbols.NDX;
    if (!m || !(m.price > 0)) return;
    $('on-price').textContent = NF[0].format(m.price);
    if (Number.isFinite(m.pct)) { $('on-pct').textContent = fmtPct(m.pct); setSigned($('on-pct'), 'chip', m.pct); }
    const spx = markets.symbols.SPX;
    if (spx && Number.isFinite(spx.pct)) {
      $('on-spx').textContent = 'S&P 500 ' + NF[0].format(spx.price) + ' · ' + fmtPct(spx.pct);
      $('on-spx').className = signClass(spx.pct);
    }
    $('on-note').textContent = 'ABD borsası ' + (m.open ? 'açık' : 'kapalı') + (m.time ? ' · son işlem ' + ago(m.time) : '') + ' · ≈15 dk gecikmeli';
    const bars = Array.isArray(m.bars) ? m.bars.filter((x) => Array.isArray(x) && x[4] > 0) : [];
    if (bars.length > 2) {
      // Son seans: son mumun günündeki mumlar
      const lastDay = Math.floor(bars[bars.length - 1][0] / 86400);
      const day = bars.filter((x) => Math.floor(x[0] / 86400) === lastDay);
      drawSpark($('on-spark'), day.map((x) => x[4]));
      heroRange('on', m.price, Math.min(...day.map((x) => x[3])), Math.max(...day.map((x) => x[2])), (v) => NF[0].format(v));
    }
    const back = (rows, sec) => {
      if (!rows || !rows.length) return NaN;
      const t = rows[rows.length - 1][0] - sec;
      const r = rows.filter((x) => x[0] <= t).pop();
      return r ? (m.price / r[4] - 1) * 100 : NaN;
    };
    const dly = ndxDaily || [];
    heroPerf('on', [['1 g', m.pct], ['7 g', back(dly.length ? dly : bars, 7 * 86400)], ['30 g', back(dly, 30 * 86400)],
      ['90 g', back(dly, 90 * 86400)], ['1 yıl', back(dly, 360 * 86400)]]);
  }

  // Tokenize fonlar ve hisseler: zincir üstünde 7/24 işlem görür; fark borsadaki son fiyata göre
  let tkKind = load('fp.tk', 'fon') === 'hisse' ? 'hisse' : 'fon';
  function initTokens() {
    const nav = $('tk-kind');
    [['fon', 'Borsa fonları'], ['hisse', 'Hisseler']].forEach(([id, label]) => {
      const b = el('button', '', label);
      b.type = 'button';
      b.dataset.id = id;
      b.setAttribute('role', 'tab');
      b.addEventListener('click', () => { tkKind = id; save('fp.tk', id); renderTokens(); });
      nav.appendChild(b);
    });
    renderTokens();
  }
  function renderTokens() {
    document.querySelectorAll('#tk-kind button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.id === tkKind)));
    const tb = $('tk-body');
    const list = ((markets && markets.tokens) || []).filter((t) => t.kind === tkKind);
    tb.textContent = '';
    if (!list.length) {
      const tr = el('tr');
      const td = el('td', 'hint', markets ? 'Veri alınamadı, biraz sonra yeniden dene.' : 'Yükleniyor…');
      td.colSpan = 4;
      tr.appendChild(td);
      tb.appendChild(tr);
      return;
    }
    list.forEach((t) => {
      const tr = el('tr');
      const c = el('td', 'rk-c');
      c.appendChild(el('b', '', t.sym));
      c.appendChild(el('span', '', t.name));
      c.title = t.name + (t.issuer ? ' · gösterilen: ' + t.issuer : '') + (t.issuers > 1 ? ' · ' + t.issuers + ' ihraççı' : '');
      tr.appendChild(c);
      tr.appendChild(el('td', '', '$' + NF[t.price >= 10 ? 2 : 3].format(t.price)));
      const p = el('td', 'rk-d', t.pct == null ? '—' : fmtPct(t.pct));
      if (t.pct != null) p.className += ' ' + signClass(t.pct);
      tr.appendChild(p);
      // Ondo tokenleri temettüyü fiyata ekler; borsa fiyatıyla doğrudan karşılaştırılamaz
      const ondo = t.issuer === 'Ondo';
      const b = ondo ? null : (t.base && markets.symbols[t.base]) || (t.ref ? { price: t.ref } : null);
      const diff = b ? (t.price / b.price - 1) * 100 : null;
      const d = el('td', 'rk-d', diff == null ? '—' : fmtPct(diff));
      if (ondo) d.title = 'Ondo tokeni temettüyü fiyata ekler, borsa fiyatıyla karşılaştırılmaz';
      if (diff != null && Math.abs(diff) >= 0.3) d.className += ' ' + signClass(diff);
      if (b) d.title = (t.base || t.sym) + ' borsada: $' + NF[2].format(b.price);
      tr.appendChild(d);
      tb.appendChild(tr);
    });
    const at = markets.tokens_at;
    $('tk-note').textContent = (at ? 'CoinGecko · ' + ago(at) + ' güncellendi. ' : '') +
      'Aynı varlığı birden çok ihraççı çıkarıyorsa en çok işlem göreni gösterilir. Son sütun tokenin ' +
      'borsadaki son fiyattan (≈15 dk gecikmeli) farkıdır; borsa kapalıyken gece ve hafta sonu beklentisini gösterir. ' +
      'Ondo tokenleri temettüyü fiyata eklediği için farkı gösterilmez. Tokenler dayanak varlığı birebir izlemeyebilir.';
  }

  async function loadMarkets() {
    try {
      const r = await fetch('data/markets.json?t=' + Math.floor(Date.now() / 60000), { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      markets = await r.json();
      renderIndexCells();
      renderStocks();
      renderTokens();
      renderOzGold();
      renderOzNdx();
      rankFallback();
      if (markets.updated !== marketsStamp) {
        marketsStamp = markets.updated;
        if (tab === 'tek') loadChart();
      }
    } catch (err) { /* bir sonraki turda yeniden denenir */ }
  }

  function renderNextEvent() {
    if (!news) return;
    const now = Date.now() / 1000;
    const upcoming = (news.calendar || []).filter((e) => e.ts > now && e.impact !== 'Holiday');
    const ev = upcoming.find((e) => e.impact === 'High') || upcoming[0];
    $('oz-ev').textContent = ev ? (ev.title_tr || ev.title) + ' · ' + untilText(ev.ts) : 'bu hafta kalan önemli veri yok';
    if (!ev) { $('ev-val').textContent = 'Yok'; $('ev-sub').textContent = 'bu hafta kalan önemli veri yok'; return; }
    $('ev-val').textContent = untilText(ev.ts).replace(' sonra', '');
    $('ev-sub').textContent = (ev.title_tr || ev.title) + ' · ' +
      new Date(ev.ts * 1000).toLocaleString('tr-TR', { weekday: 'short', hour: '2-digit', minute: '2-digit' });
  }

  // ---------- İlk 100: sıra değişimi ----------
  // Kaydırıcı: en sağ "Dün" → CoinGecko'nun 24 saatlik piyasa değeri değişimi (canlı).
  // Diğer adımlar → son 4 yılın her ayının başındaki CoinMarketCap ilk 100'ü (Internet Archive kopyaları,
  // bir kez çekildi: data/cmc_monthly.json). Karşılaştırma tutarlı olsun diye "bugün" de aynı kaynaktan
  // (data/ranks.json, günde bir arşiv kopyası); coinler CMC kimliğiyle eşleşir.
  const MON_TR = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
  const rk = { rows: null, bySym: null, now: null, months: [], sort: 'rank', idx: -1, at: 0 };
  const rkLive = () => rk.idx < 0 || rk.idx >= rk.months.length;
  async function loadRk() {
    if (rk.rows && Date.now() - rk.at < 5 * 60000) return renderRk();
    try {
      const [r, h, m] = await Promise.all([
        fetch('https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=1&price_change_percentage=24h').catch(() => null),
        fetch('data/ranks.json?t=' + Math.floor(Date.now() / 3600000), { cache: 'no-store' }).then((x) => (x.ok ? x.json() : null)).catch(() => null),
        rk.months.length ? null : fetch('data/cmc_monthly.json').then((x) => (x.ok ? x.json() : null)).catch(() => null),
      ]);
      if (h && h.now && h.now.coins) rk.now = h.now;
      if (m && Array.isArray(m.months)) {
        rk.months = m.months; rk.syms = m.syms || {};
        const sl = $('rk-slider');
        sl.max = String(rk.months.length);
        if (rk.idx < 0) rk.idx = rk.months.length;
        sl.value = String(rk.idx);
      }
      if (!r || !r.ok) { rk.cgFail = true; return renderRk(); } // arşiv adımları CoinGecko'suz da çalışır
      rk.cgFail = false;
      const list = (await r.json()).filter((c) => c && +c.market_cap > 0);
      list.sort((a, b) => b.market_cap - a.market_cap);
      list.forEach((c, i) => { c._r = i + 1; });
      const ys = list.map((c) => ({ c, v: +c.market_cap - (+c.market_cap_change_24h || 0) })).sort((a, b) => b.v - a.v);
      ys.forEach((x, i) => { x.c._d1 = i + 1 - x.c._r; });
      rk.bySym = {};
      list.forEach((c) => { const k = String(c.symbol || '').toUpperCase(); if (!rk.bySym[k]) rk.bySym[k] = c; });
      rk.rows = list.slice(0, 100);
      rk.at = Date.now();
      renderRk();
    } catch (err) {
      if (!rk.rows) { const tb = $('rk-body'); tb.textContent = ''; const tr = el('tr'); const td = el('td', 'hint', 'Veri alınamadı, biraz sonra yeniden dene.'); td.colSpan = 5; tr.appendChild(td); tb.appendChild(tr); }
    }
  }
  const tsMonth = (t) => MON_TR[+t.slice(4, 6) - 1] + ' ' + t.slice(0, 4);
  function rkAgo(t) {
    const n = (new Date().getUTCFullYear() - +t.slice(0, 4)) * 12 + new Date().getUTCMonth() - (+t.slice(4, 6) - 1);
    if (n <= 0) return 'bu ay';
    const y = Math.floor(n / 12), mo = n % 12;
    return (y ? y + ' yıl ' : '') + (mo ? mo + ' ay ' : '') + 'önce';
  }
  function renderRkWhen() {
    if (rkLive()) { $('rk-when').textContent = 'Dün'; $('rk-when-s').textContent = '24 saatlik değişim · CoinGecko'; return; }
    const t = rk.months[rk.idx].ts;
    $('rk-when').textContent = tsMonth(t);
    $('rk-when-s').textContent = rkAgo(t) + ' · ' + tsDate(t);
  }
  function renderRk() {
    renderRkWhen();
    const live = rkLive();
    if (!rk.bySym) rk.bySym = {};
    if (live && !rk.rows) {
      const tb = $('rk-body'); tb.textContent = ''; $('rk-gone').hidden = true;
      const tr = el('tr'); const td = el('td', 'hint', rk.cgFail ? 'CoinGecko şu an yanıt vermiyor; biraz sonra yeniden dene. Geçmiş aylar kaydırıcıyla görülebilir.' : 'Yükleniyor…'); td.colSpan = 5; tr.appendChild(td); tb.appendChild(tr);
      return;
    }
    const mo = live ? null : rk.months[rk.idx];
    $('rk-pct-h').textContent = live ? '24 sa' : 'Fiyat';
    let rows;
    if (live) {
      rows = rk.rows.map((c) => {
        const v = +c.price_change_percentage_24h_in_currency;
        return { c, sym: String(c.symbol || '').toUpperCase(), rank: c._r, d: c._d1, ap: isFinite(v) ? v : +c.price_change_percentage_24h, tp: +c.current_price }; // Dün: altta anlık fiyat
      });
    } else if (rk.now) {
      rows = Object.entries(rk.now.coins).map(([sym, v]) => {
        const then = mo.c[String(v[0])];
        const tp = then ? +then[1] : NaN, np = +v[2];
        return { c: rk.bySym[sym] || null, sym, rank: v[1], d: then ? then[0] - v[1] : 'new', tp, ap: tp > 0 && np > 0 ? (np / tp - 1) * 100 : NaN };
      }).sort((a, b) => a.rank - b.rank);
    } else {
      rows = [];
    }
    const key = (x) => x.ap;
    if (rk.sort === 'up') rows.sort((a, b) => (isFinite(key(b)) ? key(b) : -Infinity) - (isFinite(key(a)) ? key(a) : -Infinity) || a.rank - b.rank);
    if (rk.sort === 'down') rows.sort((a, b) => (isFinite(key(a)) ? key(a) : Infinity) - (isFinite(key(b)) ? key(b) : Infinity) || a.rank - b.rank);
    const tb = $('rk-body');
    tb.textContent = '';
    if (!rows.length) {
      const tr = el('tr'); const td = el('td', 'hint', 'Bugünkü arşiv sırası henüz yok; sunucu günde bir kez alır.'); td.colSpan = 5; tr.appendChild(td); tb.appendChild(tr);
    }
    rows.forEach((x) => {
      const c = x.c;
      const tr = el('tr', (c && c.id === 'render-token') || x.sym === 'RENDER' ? 'rk-me' : '');
      tr.appendChild(el('td', 'rk-n', String(x.rank)));
      const nm = el('td', 'rk-c');
      nm.appendChild(el('b', '', x.sym));
      nm.appendChild(el('span', '', c ? String(c.name || '') : ''));
      tr.appendChild(nm);
      tr.appendChild(el('td', 'rk-m', c ? fmtBig(+c.market_cap).replace(' ', '') : '—'));
      const p = x.ap;
      const pc = el('td', 'rk-p ' + signClass(p), !isFinite(p) ? '—' : Math.abs(p) >= 1000 ? (p > 0 ? '+' : '') + NF[0].format(p) + '%' : fmtPct(p));
      pc.appendChild(el('small', 'rk-tp', x.tp > 0 ? rkPrice(x.tp) : ' ')); // geçmişte o tarihteki, Dün'de anlık fiyat
      tr.appendChild(pc);
      const d = x.d;
      const txt = d === 'new' ? 'yeni' : !isFinite(d) ? '—' : d > 0 ? '▲' + d : d < 0 ? '▼' + -d : '–';
      tr.appendChild(el('td', 'rk-d ' + (d === 'new' || d > 0 ? 'pos' : d < 0 ? 'neg' : ''), txt));
      tb.appendChild(tr);
    });
    // O tarihte ilk 100'deydi, bugün yok
    const gone = $('rk-gone'), gl = $('rk-gone-list');
    gl.textContent = '';
    if (!live && rk.now) {
      const nowIds = new Set(Object.values(rk.now.coins).map((v) => String(v[0])));
      const g = Object.entries(mo.c).filter(([id]) => !nowIds.has(id)).sort((a, b) => a[1][0] - b[1][0]);
      g.forEach(([id, v]) => {
        const sym = (rk.syms && rk.syms[id]) || '?';
        const cg = rk.bySym[sym];
        const row = el('div', 'rk-g');
        row.appendChild(el('span', 'rk-g-r', '#' + v[0]));
        row.appendChild(el('b', '', sym));
        const np = cg ? +cg.current_price : NaN;
        const pct = v[1] > 0 && np > 0 ? (np / v[1] - 1) * 100 : NaN;
        row.appendChild(el('span', 'rk-g-p', (v[1] > 0 ? rkPrice(+v[1]) : '—') + (isFinite(pct) ? ' → ' : '')));
        if (isFinite(pct)) row.appendChild(el('span', 'rk-g-c ' + signClass(pct), fmtPct(pct)));
        if (rk.rows) row.appendChild(el('span', 'rk-g-n', cg && cg._r ? 'bugün #' + cg._r + ' (CG)' : 'bugün ilk 250 dışında')); // CoinGecko yoksa bilinmiyor
        gl.appendChild(row);
      });
      $('rk-gone-h').textContent = tsMonth(mo.ts) + ' ilk 100\'ündeydi, bugün yok · ' + g.length;
      gone.hidden = !g.length;
    } else {
      gone.hidden = true;
    }
    const t = new Date(rk.at).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
    $('rk-note').textContent = live
      ? 'Sıra ve dünkü sıra CoinGecko\'dan (24 saatlik piyasa değeri değişimiyle); yüzdenin altındaki fiyat anlık fiyattır. Stablecoinler dahildir · ' + t
      : rk.now
        ? 'Sıralar ve fiyatlar CoinMarketCap\'in Internet Archive\'daki kopyalarından: bugün ' + tsDate(rk.now.ts) + ', karşılaştırılan ' + tsDate(mo.ts) + '. Yüzde, iki tarih arasındaki fiyat değişimi; altındaki fiyat o tarihteki fiyat. "yeni": o tarihte ilk 100\'de değildi. Değer CoinGecko\'dan.'
        : 'Bugünkü arşiv sırası henüz yok.';
  }
  // dar sütun için kısa fiyat: ≥1000 kuruşsuz, ≥1 iki hane, altı iki anlamlı basamak (0,0000012 → $0,0000012)
  const rkPrice = (p) => '$' + (p >= 1000 ? NF[0].format(p) : p >= 0.1 ? NF[2].format(p) : p.toPrecision(2).replace('.', ','));
  const tsDate = (t) => (t ? t.slice(6, 8) + '.' + t.slice(4, 6) + '.' + t.slice(0, 4) : '');
  // iOS tarzı alttan açılan sayfalar (sheet): tutamaktan/başlıktan aşağı çekince, arkaya dokununca ya da Bitti ile kapanır
  const SHEETS = [];
  const SHEET_EASE = 'cubic-bezier(.32,.72,0,1)';
  const anySheet = () => SHEETS.some((x) => x.open);
  function makeSheet(root, scrollSel, onOpen) {
    const sh = { el: root, card: root.querySelector('.sheet-card'), open: false, opener: null };
    const card = sh.card;
    sh.show = (opener) => {
      sh.opener = opener || null;
      root.hidden = false;
      document.documentElement.classList.add('sheet-on');
      card.style.transition = 'none';
      card.style.transform = 'translateY(100%)';
      root.classList.remove('show');
      card.offsetHeight;
      card.style.transition = 'transform .45s ' + SHEET_EASE;
      card.style.transform = '';
      root.classList.add('show');
      sh.open = true;
      const sc = root.querySelector(scrollSel);
      if (sc) sc.scrollTop = 0;
      if (onOpen) onOpen();
    };
    sh.hide = (after) => {
      if (!sh.open) return;
      sh.open = false;
      card.style.transition = 'transform .35s ' + SHEET_EASE;
      card.style.transform = 'translateY(100%)';
      root.classList.remove('show');
      setTimeout(() => {
        if (sh.open) return;
        root.hidden = true;
        card.style.transform = '';
        if (!anySheet()) document.documentElement.classList.remove('sheet-on');
        if (typeof after === 'function') after();
        else if (sh.opener && sh.opener.focus) sh.opener.focus({ preventScroll: true });
      }, 360);
    };
    root.querySelectorAll('[data-close]').forEach((x) => x.addEventListener('click', () => sh.hide()));
    // Aşağı çekme: başlıktan her zaman; içerik en üstteyken içerikten de
    let y0 = 0, t0 = 0, dragging = false, cand = false;
    card.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1) return;
      const sc = root.querySelector(scrollSel);
      const inHead = !!e.target.closest('.sheet-head');
      cand = inHead || !sc || !sc.contains(e.target) || sc.scrollTop <= 0;
      if (e.target.closest('.chips, .seg, .rk-when')) cand = false; // kaydırıcı sürüklemesi pencereyi taşımasın
      dragging = false; y0 = e.touches[0].clientY; t0 = Date.now();
    }, { passive: true });
    card.addEventListener('touchmove', (e) => {
      if (!cand) return;
      const dy = e.touches[0].clientY - y0;
      if (!dragging) {
        if (dy < 6) { if (dy < -4) cand = false; return; }
        dragging = true;
        card.style.transition = 'none';
      }
      if (e.cancelable) e.preventDefault();
      card.style.transform = 'translateY(' + Math.max(0, dy) + 'px)';
      root.style.setProperty('--dim', String(Math.max(0, 1 - dy / card.offsetHeight)));
    }, { passive: false });
    const end = (e) => {
      if (!dragging) { cand = false; return; }
      dragging = cand = false;
      const dy = e.changedTouches[0].clientY - y0, h = card.offsetHeight;
      const fast = dy > 60 && Date.now() - t0 < 300;
      root.style.removeProperty('--dim');
      if (dy > h * 0.5 || fast) sh.hide();
      else { card.style.transition = 'transform .35s ' + SHEET_EASE; card.style.transform = ''; }
    };
    card.addEventListener('touchend', end, { passive: true });
    card.addEventListener('touchcancel', end, { passive: true });
    SHEETS.push(sh);
    return sh;
  }
  let rkSheet = null, genSheet = null, coinSheet = null;
  function openInfo(title, nodes, opener) {
    $('gs-title').textContent = title;
    const body = $('gs-body');
    body.textContent = '';
    nodes.forEach((n) => body.appendChild(n));
    genSheet.show(opener);
  }
  function initSheet() {
    rkSheet = makeSheet($('rk-sheet'), '.rk-wrap', loadRk);
    genSheet = makeSheet($('gen-sheet'), '.sheet-body');
    coinSheet = makeSheet($('coin-sheet'), '.sheet-body');
    $('rk-open').addEventListener('click', () => rkSheet.show($('rk-open')));
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') SHEETS.forEach((x) => x.hide()); });
    // Sheet içindeki sayfa bağlantıları (kaynaklardaki "Haber", "AI" düğmeleri)
    $('gs-body').addEventListener('click', (e) => {
      const g = e.target.closest('[data-go]');
      if (!g) return;
      const go = g.dataset.go;
      genSheet.hide(() => setPage(go));
    });
    $('cs-go').addEventListener('click', () => {
      const sym = coin.sym;
      coinSheet.hide(() => {
        if (tab !== 'kripto') { tab = 'kripto'; save('fp.tab', tab); applyTab(); }
        if (sym !== selected) selectSymbol(sym);
        if (page !== 'grafik') setPage('grafik');
        renderWatchTable();
        document.querySelector('.chart-panel').scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });
  }

  // ---------- Coin ayrıntı sheet'i (ısı haritası ve takip tablosundan; bulunduğun yer korunur) ----------
  const coin = { sym: null, seq: 0 };
  function fact(dl, k, v) {
    if (v == null || v === '') return;
    dl.appendChild(el('dt', '', k));
    dl.appendChild(el('dd', '', v));
  }
  function openCoin(sym, opener) {
    const c = bySym[sym], st = state[sym];
    if (!c || !st) return;
    coin.sym = sym;
    const seq = ++coin.seq;
    $('cs-title').textContent = c.name;
    $('cs-sym').textContent = sym + '/USDT' + (c.ai ? ' · AI' : '');
    $('cs-price').textContent = st.price != null ? fmtPrice(st.price) : '—';
    $('cs-pct').textContent = isFinite(st.pct) ? fmtPct(st.pct) : '—';
    setSigned($('cs-pct'), 'chip', st.pct);
    $('cs-sub').textContent = sym === 'RENDER' && btkTick ? 'BtcTurk ' + tl(+btkTick.LA)
      : usdtTry > 0 && st.price != null ? '≈ ' + tl(st.price * usdtTry) : '';
    $('cs-spark').textContent = '';
    $('cs-perf').textContent = '';
    $('cs-lo').textContent = '—'; $('cs-hi').textContent = '—';
    heroRange('cs', st.price, st.low, st.high, fmtPrice);
    const dl = $('cs-facts');
    dl.textContent = '';
    fact(dl, '24 sa hacim', isFinite(st.qvol) && st.qvol ? fmtBig(st.qvol) : '');
    fact(dl, '24 sa en yüksek', isFinite(st.high) ? fmtPrice(st.high) : '');
    fact(dl, '24 sa en düşük', isFinite(st.low) ? fmtPrice(st.low) : '');
    $('cs-go').textContent = sym + ' grafiğini aç';
    coinSheet.show(opener);
    Promise.all([
      binance('/api/v3/klines?symbol=' + sym + 'USDT&interval=1h&limit=25'),
      binance('/api/v3/klines?symbol=' + sym + 'USDT&interval=1d&limit=91'),
    ]).then(([hh, d]) => {
      if (seq !== coin.seq) return;
      drawSpark($('cs-spark'), hh.map((r) => +r[4]));
      const last = +hh[hh.length - 1][4];
      const back = (rows, n) => (rows.length > n ? (last / +rows[rows.length - 1 - n][4] - 1) * 100 : NaN);
      heroPerf('cs', [['1 sa', back(hh, 1)], ['24 sa', back(hh, 24)], ['7 g', back(d, 7)], ['30 g', back(d, 30)], ['90 g', back(d, 90)]]);
    }).catch(() => { /* getiriler boş kalır */ });
  }

  // ---------- Aşağı çekip yenileme (iOS: sayfanın en üstündeyken) ----------
  function initPullRefresh() {
    // iOS UIRefreshControl gibi: sayfa parmakla aşağı iner (direnciyle), açılan boşlukta etkinlik göstergesi
    // çizgileri çektikçe tek tek belirir; eşik geçilince gösterge dönmeye başlar ve yenileme tetiklenir.
    const ptr = $('ptr'), svg = ptr.querySelector('svg'), pg = document.querySelector('.page');
    for (let i = 0; i < 8; i++) {
      const r = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      // UIActivityIndicatorView ölçüsü: 8 kol, kol iç yarıçapı ≈ dış yarıçapın yarısı, uçlar yuvarlak
      r.setAttribute('x', '10.85'); r.setAttribute('y', '1.5'); r.setAttribute('width', '2.3'); r.setAttribute('height', '5.6'); r.setAttribute('rx', '1.15');
      r.setAttribute('transform', 'rotate(' + i * 45 + ' 12 12)');
      svg.appendChild(r);
    }
    const ticks = Array.from(svg.children);
    const TH = 130, HOLD = 56; // eşik ve yenileme sırasında sayfanın bekleyeceği boşluk (px)
    let y0 = 0, x0 = 0, on = false, pulling = false, off = 0, busy = false;
    const setOff = (v, ms) => {
      off = v;
      const tr = ms ? 'transform ' + ms + 'ms cubic-bezier(.32,.72,0,1)' : 'none';
      pg.style.transition = tr; ptr.style.transition = ms ? tr + ', opacity ' + ms + 'ms' : 'none';
      pg.style.transform = v ? 'translateY(' + v + 'px)' : '';
      ptr.style.transform = 'translate(-50%,' + Math.round(v / 2 - 17) + 'px)';
      ptr.style.opacity = String(Math.min(1, v / 30));
    };
    const ticksFor = (p) => ticks.forEach((t, i) => { t.style.opacity = i < Math.ceil(p * 8) ? '1' : '0'; });
    // çektikçe kollar dolar ve halka çekmeyle birlikte döner; eşikte tam halka olarak durur (dönme yalnız yenilemede)
    const pose = (p) => { p = Math.min(1, Math.max(0, p)); ticksFor(p); svg.style.transform = 'rotate(' + Math.round(p * 270) + 'deg)'; };
    const refresh = () => {
      busy = true; pulling = false; on = false;
      // iOS: saat yönünde dönerken öndeki kol en koyu, arkadakiler kademeli soluk
      ticks.forEach((t, i) => { t.style.opacity = String(0.3 + 0.7 * (i / 7)); });
      svg.style.transform = '';
      ptr.classList.add('spin');
      setOff(HOLD, 300);
      setTimeout(() => location.reload(), 650);
    };
    document.addEventListener('touchstart', (e) => {
      on = pulling = false;
      if (busy || anySheet() || e.touches.length !== 1 || window.scrollY > 0) return;
      const t = e.touches[0];
      if (t.clientX < 28 || t.clientX > window.innerWidth - 28) return; // kenar şeridi sayfa geçişine ait
      if (e.target.closest('.chart-panel, .tapebar, .nav, .rk-wrap')) return;
      on = true; y0 = t.clientY; x0 = t.clientX;
    }, { passive: true });
    document.addEventListener('touchmove', (e) => {
      if (!on || busy) return;
      const t = e.touches[0], dy = t.clientY - y0, dx = t.clientX - x0;
      if (!pulling) {
        if (Math.abs(dx) > Math.abs(dy) || dy < 0 || window.scrollY > 0) { if (Math.abs(dx) > 8 || dy < -4) on = false; return; }
        if (dy < 6) return;
        pulling = true;
        ptr.classList.add('on');
        y0 = t.clientY;
      }
      if (e.cancelable) e.preventDefault();
      const raw = Math.max(0, t.clientY - y0);
      const v = raw < TH ? raw * 0.9 : TH * 0.9 + (raw - TH) * 0.35; // iOS lastik direnci
      setOff(v);
      pose(v / (TH * 0.9)); // yenileme parmak bırakılınca (geri çekilirse iptal)
    }, { passive: false });
    const end = () => {
      if (!on && !pulling) return;
      on = false;
      if (busy || !pulling) return;
      pulling = false;
      if (off >= TH * 0.9) { refresh(); return; }
      ptr.classList.remove('spin');
      setOff(0, 350);
      setTimeout(() => { if (!busy) { ptr.classList.remove('on'); pose(0); } }, 360);
    };
    document.addEventListener('touchend', end, { passive: true });
    document.addEventListener('touchcancel', end, { passive: true });
    // Sayfa biraz aşağıdayken başlayan çekme: Safari kaydırmayı kendisi yürütür ve en üstte sayfayı esnetir
    // (scrollY eksiye iner). Bu esnemeyi ölçüp göstergeyi ona bağlarız; eşik aşılmışsa bırakınca yenilenir.
    let touching = false, bounce = 0;
    document.addEventListener('touchstart', () => { touching = true; bounce = 0; }, { passive: true });
    window.addEventListener('scroll', () => {
      if (busy || pulling || anySheet()) return;
      const y = window.scrollY;
      if (y < 0 && touching) {
        bounce = Math.max(bounce, -y);
        ptr.classList.add('on');
        ptr.style.transition = 'none';
        ptr.style.transform = 'translate(-50%,' + Math.round(-y / 2 - 17) + 'px)';
        ptr.style.opacity = String(Math.min(1, -y / 30));
        pose(-y / (TH * 0.9));
      } else if (y >= 0 && !touching && ptr.classList.contains('on') && !busy) {
        ptr.classList.remove('on', 'spin'); ptr.style.opacity = ''; pose(0);
      }
    }, { passive: true });
    const bounceEnd = () => {
      touching = false;
      if (busy || pulling) return;
      if (window.scrollY < 0 && -window.scrollY >= TH * 0.9) { refresh(); return; }
      if (window.scrollY >= 0) { ptr.classList.remove('on', 'spin'); ptr.style.opacity = ''; pose(0); }
    };
    document.addEventListener('touchend', bounceEnd, { passive: true });
    document.addEventListener('touchcancel', bounceEnd, { passive: true });
  }


  // ---------- Bağlantı uyarısı: iOS tarzı kısa bildirim şeridi ----------
  let toastTimer = 0, lastStatus = '';
  function toast(state, text, detail, ms) {
    const t = $('toast');
    t.dataset.state = state;
    $('toast-t').textContent = text;
    $('toast-d').textContent = detail || '';
    t.hidden = false;
    requestAnimationFrame(() => t.classList.add('on'));
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.classList.remove('on'); setTimeout(() => { if (!t.classList.contains('on')) t.hidden = true; }, 400); }, ms || 4500);
  }
  function statusToast(state, text, detail) {
    const prev = lastStatus;
    lastStatus = state;
    if (!prev || prev === state) return;
    if (state === 'down' || state === 'late') toast(state, text, detail, 5000);
    else if (state === 'live' && (prev === 'down' || prev === 'late')) toast('live', 'Bağlantı yeniden kuruldu', '', 2500);
  }

  function initRk() {
    const sl = $('rk-slider');
    sl.addEventListener('input', () => {
      const i = +sl.value;
      if (i === rk.idx) return;
      rk.idx = i;
      renderRk();
    });
    $('rk-sort').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
      rk.sort = b.dataset.k;
      $('rk-sort').querySelectorAll('button').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
      renderRk();
    }));
  }

  // ---------- iOS segmented control: az seçenekli gruplar tek kutu, seçili parçada kayan "başparmak" ----------
  const SEG_IDS = ['maintabs', 'ai-subs', 'intervals', 'btk-side', 'dp-range', 'tr-filters', 'bk-range', 'lq-filters', 'bt-intervals', 'rk-sort'];
  const segPlacers = [];
  function initSeg() {
    SEG_IDS.forEach((id) => {
      const box = $(id);
      if (!box) return;
      box.classList.add('seg');
      const thumb = el('i', 'seg-thumb');
      thumb.setAttribute('aria-hidden', 'true');
      box.insertBefore(thumb, box.firstChild);
      let first = true;
      const place = () => {
        const b = box.querySelector('button[aria-selected="true"]');
        if (!b || !box.offsetWidth) { thumb.style.opacity = '0'; return; }
        if (first) thumb.style.transition = 'none';
        thumb.style.opacity = '1';
        thumb.style.transform = 'translateX(' + b.offsetLeft + 'px)';
        thumb.style.width = b.offsetWidth + 'px';
        if (first) { thumb.offsetWidth; thumb.style.transition = ''; first = false; }
      };
      // seçim değişince kalın yazı genişliği değiştirebilir: hemen ve yerleşim oturduktan sonra yeniden ölç
      const later = () => { place(); setTimeout(place, 60); setTimeout(place, 400); };
      new MutationObserver(later).observe(box, { subtree: true, attributes: true, attributeFilter: ['aria-selected'] });
      if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { first = true; place(); });
      if (window.ResizeObserver) {
        // kutu ya da herhangi bir düğme boyut değiştirince (sayfa açılınca, yazı yüklenince) yeniden ölç
        const ro = new ResizeObserver(() => { first = true; place(); });
        ro.observe(box);
        box.querySelectorAll('button').forEach((b) => ro.observe(b));
      }
      window.addEventListener('resize', place);
      segPlacers.push(place);
      place();
    });
  }

  // ---------- Kenardan çekerek sayfa geçişi (parmağı izleyen animasyonla) ----------
  function initSwipe() {
    const EDGE = 24;
    const name = (p) => { const b = document.querySelector('#nav [data-go="' + p + '"] span'); return b ? b.textContent : p; };
    const parts = () => Array.from(document.querySelectorAll('.page > :not(.top):not(.tapebar)')).filter((n) => !n.hidden && n.offsetParent !== null);
    // Geçiş işareti (tasarım 3): fiyat şeridinin altında ince çizgi ve hedef sayfa adı; çizgi çektikçe çekilen yandan dolar
    const pill = el('div', 'swipe-line');
    pill.setAttribute('aria-hidden', 'true');
    const bar = el('b'), lab = el('span');
    pill.appendChild(bar); pill.appendChild(lab);
    document.body.appendChild(pill);
    function dots(p) {
      if (p === 0) {
        const tape = document.querySelector('.tapebar');
        pill.style.top = (tape ? Math.max(0, tape.getBoundingClientRect().bottom) : 0) + 'px';
        pill.classList.toggle('l', dir < 0);
        lab.textContent = dir > 0 ? name(target) + ' ›' : '‹ ' + name(target);
      }
      bar.style.transform = 'scaleX(' + p.toFixed(3) + ')';
      pill.style.setProperty('--p', p.toFixed(3));
    }
    let decided = false, sx = 0, sy = 0, st = 0, on = false, drag = false, dir = 0, target = null, busy = false, nodes = [], ghost = null;
    // Hedef sayfanın görünür parçalarını bir anlığına açıp kopyalar (boyama olmadan geri döner); kopya parmakla birlikte gelir.
    function makeGhost() {
      const keep = page, y = window.scrollY;
      page = target; applyPage();
      const src = parts();
      const clones = src.map((n) => {
        const c = n.cloneNode(true);
        const a = n.querySelectorAll('canvas'), b = c.querySelectorAll('canvas');
        b.forEach((cv, i) => { try { cv.getContext('2d').drawImage(a[i], 0, 0); } catch (err) { /* boş kalır */ } });
        c.removeAttribute('id');
        c.querySelectorAll('[id]').forEach((x) => x.removeAttribute('id'));
        return c;
      });
      page = keep; applyPage();
      window.scrollTo(0, y); // gizle/göster sırasında sayfa boyu değişip kaydırma kaymasın
      const tape = document.querySelector('.tapebar');
      const top = tape ? Math.max(0, tape.getBoundingClientRect().bottom) : 0;
      const g = el('div', 'swipe-ghost');
      g.setAttribute('aria-hidden', 'true');
      g.inert = true;
      g.style.top = top + 'px';
      const inner = el('div', 'page');
      clones.forEach((c) => inner.appendChild(c));
      g.appendChild(inner);
      document.body.appendChild(g);
      return g;
    }
    const w = () => window.innerWidth;
    function move(x) {
      const W = w(), f = Math.min(1, Math.abs(x) / (W * 0.6));
      nodes.forEach((n) => { n.style.transform = 'translateX(' + x + 'px)'; n.style.opacity = String(1 - f * 0.75); });
      if (ghost) { ghost.style.transform = 'translateX(' + (dir * W + x) + 'px)'; ghost.style.opacity = String(0.1 + f * 0.9); }
    }
    function trans(ms) {
      const t = ms ? 'transform ' + ms + 'ms cubic-bezier(.2,.7,.2,1), opacity ' + ms + 'ms' : 'none';
      nodes.forEach((n) => { n.style.transition = t; });
      if (ghost) ghost.style.transition = t;
    }
    const anim = (x, ms) => new Promise((res) => { trans(ms); requestAnimationFrame(() => move(x)); setTimeout(res, ms + 20); });
    function clearAll() {
      nodes.forEach((n) => { n.style.transition = ''; n.style.transform = ''; n.style.opacity = ''; n.style.willChange = ''; });
      if (ghost) ghost.remove();
      ghost = null; nodes = [];
      document.body.classList.remove('swiping');
      pill.classList.remove('on');
      pill.style.setProperty('--p', '0');
    }
    document.addEventListener('touchstart', (e) => {
      on = drag = decided = false;
      if (busy || anySheet() || e.touches.length !== 1) return;
      const t = e.touches[0];
      if (t.clientX > EDGE && t.clientX < w() - EDGE) return;
      dir = t.clientX <= EDGE ? -1 : 1; // -1: önceki sayfa (soldan çek), 1: sonraki
      const i = PAGES.indexOf(page) + dir;
      if (i < 0 || i >= PAGES.length) return;
      target = PAGES[i];
      on = true; sx = t.clientX; sy = t.clientY; st = Date.now();
    }, { passive: true });
    document.addEventListener('touchmove', (e) => {
      if (!on) return;
      const t = e.touches[0], dx = t.clientX - sx, dy = t.clientY - sy;
      // iOS kaydırmaya ilk harekette karar verir: ilk hareket dikeyse sayfa normal kayar, yataysa kaydırma kilitlenir
      if (!drag && !decided) {
        if (Math.abs(dx) < 2 && Math.abs(dy) < 2) return;
        decided = true;
        if (Math.abs(dy) >= Math.abs(dx)) { on = false; return; }
      }
      if (e.cancelable) e.preventDefault();
      if (!drag) {
        if (Math.abs(dx) < 10 || Math.sign(dx) !== -dir) return;
        drag = true;
        document.body.classList.add('swiping');
        nodes = parts();
        nodes.forEach((n) => { n.style.willChange = 'transform'; });
        ghost = makeGhost();
        trans(0);
        dots(0);
        pill.classList.add('on');
      }
      if (e.cancelable) e.preventDefault(); // çekme sürerken sayfa dikey kaymasın
      const x = Math.sign(dx) === -dir ? dx : 0;
      move(x);
      dots(Math.min(1, Math.abs(x) / (w() * 0.5)));
    }, { passive: false });
    const end = async (e) => {
      if (!on) return;
      on = false;
      if (!drag) return;
      const dx = e.changedTouches[0].clientX - sx;
      const fast = Math.abs(dx) > 50 && Date.now() - st < 300;
      busy = true;
      pill.classList.remove('on');
      if (Math.sign(dx) === -dir && (Math.abs(dx) > w() * 0.5 || fast)) {
        await anim(-dir * w(), 220);
        clearAll();
        setPage(target);
      } else {
        await anim(0, 200);
        clearAll();
      }
      busy = false;
    };
    document.addEventListener('touchend', end, { passive: true });
    document.addEventListener('touchcancel', end, { passive: true });
  }

  // ---------- RENDER'ın piyasa değeri sırası (CoinGecko) ----------
  // Önce tarayıcıdan canlı; CoinGecko reddederse (sık istek sınırı, mobil ağ) sunucunun 10 dakikalık kaydı
  let rankLive = 0;
  function showRank(rank, mcap, live) {
    if (!(rank > 0 && rank < 100000)) return;
    const b = $('oz-rank');
    b.textContent = '#' + rank;
    b.title = 'Kripto piyasa değeri sırası (CoinGecko' + (live ? '' : ', son 10 dk') + ')' + (mcap > 0 ? ' · piyasa değeri ' + fmtBig(+mcap) : '');
    b.setAttribute('aria-label', 'Piyasa değeri sırası ' + rank);
    b.hidden = false;
  }
  function rankFallback() {
    const s = markets && markets.render_rank;
    if (s && Date.now() - rankLive > 900000) showRank(+s.rank, s.mcap, false);
  }
  async function loadRank() {
    try {
      const r = await fetch('https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&ids=render-token');
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const c = (await r.json())[0];
      if (!(c && +c.market_cap_rank > 0)) throw new Error('boş');
      rankLive = Date.now();
      showRank(+c.market_cap_rank, c.market_cap, true);
    } catch (err) { rankFallback(); }
  }

  // ---------- Piyasa özeti ----------
  async function loadGlobal() {
    try {
      const r = await fetch('https://api.coingecko.com/api/v3/global');
      if (!r.ok) return;
      const d = (await r.json()).data;
      $('g-mcap').textContent = fmtBig(d.total_market_cap.usd);
      const chg = d.market_cap_change_percentage_24h_usd;
      const chgEl = $('g-mcap-chg');
      chgEl.textContent = '24s ' + fmtPct(chg);
      setSigned(chgEl, 'sub', chg);
      $('g-dom').textContent = '%' + NF[1].format(d.market_cap_percentage.btc);
      $('g-vol').textContent = '24s hacim ' + fmtBig(d.total_volume.usd);
      drawDonut(d.market_cap_percentage);
    } catch (err) { /* bir sonraki turda yeniden denenir */ }
  }

  function drawDonut(pcts) {
    const top = Object.entries(pcts).sort((a, b) => b[1] - a[1]).slice(0, 5);
    const rest = Math.max(0, 100 - top.reduce((s, x) => s + x[1], 0));
    const parts = top.map((x) => ({ label: COIN_NAMES[x[0]] || x[0].toUpperCase(), v: x[1] }));
    parts.push({ label: 'Diğer', v: rest });
    let acc = 0;
    let svg = '';
    const legend = $('legend');
    legend.textContent = '';
    parts.forEach((p, i) => {
      const color = 'var(--c' + (i + 1) + ')';
      const len = Math.max(0, p.v - 0.6); // dilimler arasında ince boşluk
      svg += '<circle cx="21" cy="21" r="15.915" fill="none" stroke="' + color + '" stroke-width="5.5" ' +
        'stroke-dasharray="' + len.toFixed(2) + ' ' + (100 - len).toFixed(2) + '" stroke-dashoffset="' + (-acc).toFixed(2) + '"/>';
      const li = document.createElement('li');
      const dot = document.createElement('i');
      dot.style.background = color;
      const pct = document.createElement('em');
      pct.textContent = '%' + NF[1].format(p.v);
      li.appendChild(dot);
      li.appendChild(document.createTextNode(String(p.label).slice(0, 24)));
      li.appendChild(pct);
      legend.appendChild(li);
      acc += p.v;
    });
    $('donut').innerHTML = svg;
    $('donut-main').textContent = '%' + NF[1].format(pcts.btc);
  }

  const FNG_TR = { 'Extreme Fear': 'Aşırı korku', 'Fear': 'Korku', 'Neutral': 'Nötr', 'Greed': 'Açgözlülük', 'Extreme Greed': 'Aşırı açgözlülük' };
  async function loadFng() {
    try {
      const r = await fetch('https://api.alternative.me/fng/?limit=30');
      if (!r.ok) return;
      const rows = (await r.json()).data;
      const v = +rows[0].value;
      const diff = rows[1] ? v - +rows[1].value : 0;
      $('fng-val').textContent = v;
      $('oz-fng').textContent = v;
      $('oz-fng-sub').textContent = FNG_TR[rows[0].value_classification] || rows[0].value_classification;
      $('fng-label').textContent = (FNG_TR[rows[0].value_classification] || rows[0].value_classification) +
        (diff ? ' · dün ' + (diff > 0 ? '+' : '') + diff : '');
      $('fng-needle').style.transform = 'rotate(' + (-90 + v * 1.8) + 'deg)';
      drawSpark($('fng-spark'), rows.map((x) => +x.value).reverse(), true);
    } catch (err) { /* isteğe bağlı gösterge */ }
  }

  // ---------- Gündem ve takvim ----------
  const FILTERS = [
    { id: 'all', label: 'Tümü', test: () => true },
    { id: 'conf', label: 'Teyitli', test: (n) => n.conf >= 2 },
    { id: 'hot', label: 'Önemli', test: (n) => n.hot },
    { id: 'BTC', label: 'BTC', test: (n) => n.tags.includes('BTC') },
    { id: 'RENDER', label: 'RENDER', test: (n) => n.tags.includes('RENDER') },
    { id: 'AI', label: 'AI', test: (n) => n.tags.includes('AI') },
    { id: 'Teknoloji', label: 'Şirketler', test: (n) => n.tags.includes('Teknoloji') },
    { id: 'Makro', label: 'Makro', test: (n) => n.tags.includes('Makro') },
    { id: 'Regülasyon', label: 'Regülasyon', test: (n) => n.tags.includes('Regülasyon') },
    { id: 'tr', label: 'Türkçe', test: (n) => n.lang === 'tr' },
  ];
  const NEWS_STEP = 20;
  let news = null, newsFilter = 'all', newsShown = NEWS_STEP;
  const seenBefore = +load('fp.newsSeen', '0');

  function ago(ts) {
    const s = Math.max(0, Date.now() / 1000 - ts);
    if (s < 90) return 'az önce';
    if (s < 3600) return Math.round(s / 60) + ' dk önce';
    if (s < 86400) return Math.round(s / 3600) + ' sa önce';
    return Math.round(s / 86400) + ' gün önce';
  }
  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function buildFilters() {
    const box = $('news-filters');
    box.textContent = '';
    newsFilter = 'all';
    newsShown = NEWS_STEP;
    FILTERS.forEach((f) => {
      const b = el('button', '', f.label);
      b.type = 'button';
      b.role = 'tab';
      b.dataset.id = f.id;
      b.setAttribute('aria-selected', String(f.id === newsFilter));
      b.addEventListener('click', () => {
        newsFilter = f.id;
        newsShown = NEWS_STEP;
        box.querySelectorAll('button').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
        renderNews();
      });
      box.appendChild(b);
    });
  }
  $('news-more').addEventListener('click', () => { newsShown += NEWS_STEP; renderNews(); });

  function renderNews() {
    if (!news) return;
    renderEvents();
    const list = $('news');
    const filter = FILTERS.find((f) => f.id === newsFilter);
    const items = news.items.filter(filter.test).filter(matcher(newsQuery) || (() => true));
    list.textContent = '';
    if (!items.length) list.appendChild(el('li', 'empty', newsQuery ? 'Aramana uyan haber yok.' : 'Son 3 günde bu filtreye uyan haber yok.'));
    items.slice(0, newsShown).forEach((n) => {
      const li = el('li');
      const a = el('a');
      if (/^https?:\/\//.test(n.url)) a.href = n.url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.appendChild(el('span', 'n-dot' + (n.sent > 0 ? ' pos' : n.sent < 0 ? ' neg' : '')));
      const body = el('span');
      const meta = el('span', 'n-meta', ago(n.ts) + ' · ' + n.source + (n.tier === 'B' ? ' · sektör yayını' : ''));
      if (n.conf >= 2) meta.appendChild(el('span', 'badge-conf', n.conf + ' kaynak'));
      if (n.score >= 40) meta.appendChild(el('span', 'badge-score', 'etki ' + n.score));
      if (seenBefore && n.ts > seenBefore) meta.appendChild(el('span', 'badge-new', 'YENİ'));
      body.appendChild(meta);
      body.appendChild(el('span', 'n-title', n.title));
      if (n.desc) body.appendChild(el('span', 'n-desc', String(n.desc).slice(0, 200)));
      if (n.hot || n.tags.length) {
        const tags = el('span', 'n-tags');
        if (n.hot) tags.appendChild(el('span', 'hot', 'Önemli'));
        n.tags.forEach((t) => tags.appendChild(el('span', '', t)));
        body.appendChild(tags);
      }
      a.appendChild(body);
      li.appendChild(a);
      list.appendChild(li);
    });
    $('news-more').hidden = items.length <= newsShown;
    $('news-updated').textContent = 'güncellendi: ' + ago(news.updated);

    const dayAgo = Date.now() / 1000 - 86400;
    const recent = news.items.filter((n) => n.ts >= dayAgo);
    const pos = recent.filter((n) => n.sent > 0).length;
    const neg = recent.filter((n) => n.sent < 0).length;
    const neu = recent.length - pos - neg;
    $('mood').hidden = !recent.length;
    $('mood-pos').style.flexGrow = pos;
    $('mood-neu').style.flexGrow = neu;
    $('mood-neg').style.flexGrow = neg;
    $('mood-text').textContent = 'Son 24 saatte ' + recent.length + ' haber: ' + pos + ' olumlu, ' + neg + ' olumsuz, ' + neu + ' nötr';
  }

  const LEVEL_UI = { yuksek: ['Yüksek önem', 'l4', 'Yüksek'], orta: ['Orta önem', 'l3', 'Orta'], dusuk: ['Düşük önem', 'l2', 'Düşük'] };
  function levelOf(score, level) {
    if (level && LEVEL_UI[level]) return LEVEL_UI[level];
    return score >= 65 ? LEVEL_UI.yuksek : score >= 45 ? LEVEL_UI.orta : LEVEL_UI.dusuk;
  }
  // Tepki: yüzde ve olağan hareketin kaç katı; 2 kat ve üstü "güçlü"
  const reactText = (r) => r.k + ' ' + fmtPct(r.pct) + (r.x ? ' · normalin ' + NF[1].format(r.x) + ' katı' : '');

  // Büyük olay kartları: puan, tipik etki ve ölçülen ilk tepki
  function renderEvents() {
    if (!news) return;
    const box = $('events');
    box.textContent = '';
    renderOzEvents();
    const list = (news.events || []).slice(0, 5);
    if (!list.length) {
      box.appendChild(el('p', 'empty', 'Son 48 saatte yüksek etkili bir olay yok.'));
      return;
    }
    list.forEach((e) => {
      const lv = levelOf(e.score, e.level);
      const card = el('article', 'event ' + lv[1]);
      const head = el('div', 'event-head');
      const badge = el('span', 'event-score lvl', lv[2]);
      badge.title = 'Önem puanı ' + e.score + '/100';
      head.appendChild(badge);
      const headText = el('div');
      headText.appendChild(el('strong', '', lv[0]));
      headText.appendChild(el('span', 'hint', (e.why_level || (e.type_label + ' · ' + e.n + ' kaynak')) + ' · ' +
        (e.last && e.last - e.ts > 1800 ? 'başladı ' + ago(e.ts) + ', son haber ' + ago(e.last) : ago(e.ts))));
      head.appendChild(headText);
      card.appendChild(head);

      const a = el('a', 'event-title', e.title);
      if (/^https?:\/\//.test(e.url)) a.href = e.url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      card.appendChild(a);

      const fx = el('div', 'event-fx');
      fx.appendChild(el('span', 'fx-label', 'Tipik etki'));
      if (e.up.length || e.down.length) {
        const chips = el('div', 'fx-chips');
        e.up.forEach((x) => chips.appendChild(el('span', 'fx up', '▲ ' + x)));
        e.down.forEach((x) => chips.appendChild(el('span', 'fx down', '▼ ' + x)));
        fx.appendChild(chips);
      }
      fx.appendChild(el('p', 'fx-why', e.why));
      card.appendChild(fx);

      if (e.react && e.react.length) {
        const re = el('div', 'event-react');
        re.appendChild(el('span', 'fx-label', e.react.every((r) => r.full) ? 'İlk 3 saatte' : 'Şu ana kadar'));
        e.react.forEach((r) => {
          const s = el('span', 'react ' + signClass(r.pct) + (r.x >= 2 ? ' strong' : ''), reactText(r));
          re.appendChild(s);
        });
        card.appendChild(re);
      }
      box.appendChild(card);
    });
    renderKarne();
  }

  // Etki karnesi: önem seviyesine göre sonraki 24 saatte BTC'nin ortalama hareketi, sıradan bir güne karşı
  function renderKarne() {
    const box = $('karne');
    if (!box) return;
    box.textContent = '';
    const k = news && news.karne;
    if (!k || !k.levels) { box.hidden = true; return; }
    box.hidden = false;
    box.appendChild(el('div', 'label', 'Etki karnesi · son 60 gün'));
    const rows = el('div', 'karne-rows');
    [['yuksek', 'Yüksek önem'], ['orta', 'Orta önem']].forEach(([id, label]) => {
      const v = k.levels[id] || {};
      const r = el('div', 'karne-row');
      r.appendChild(el('span', '', label));
      r.appendChild(el('span', 'n-meta', v.n ? v.n + ' olay' : 'henüz olay yok'));
      r.appendChild(el('strong', v.avg != null && v.avg > k.base * 1.15 ? 'pos' : '', v.avg != null ? '%' + NF[2].format(v.avg) : '—'));
      rows.appendChild(r);
    });
    const b = el('div', 'karne-row base');
    b.appendChild(el('span', '', 'Sıradan bir gün'));
    b.appendChild(el('span', 'n-meta', 'karşılaştırma'));
    b.appendChild(el('strong', '', '%' + NF[2].format(k.base)));
    rows.appendChild(b);
    box.appendChild(rows);
    const total = (k.levels.yuksek || {}).n + (k.levels.orta || {}).n || 0;
    box.appendChild(el('p', 'hint', 'Olaydan sonraki 24 saatte BTC\'nin ortalama mutlak hareketi. Önem sistemi işe yarıyorsa yüksek önemli ' +
      'olaylardan sonraki hareket sıradan günden belirgin büyük olmalı.' + (total < 20 ? ' Veri birikiyor; anlamlı karşılaştırma için birkaç hafta gerekir.' : '')));
  }

  function untilText(ts) {
    const m = Math.round((ts - Date.now() / 1000) / 60);
    if (m < 60) return m + ' dk sonra';
    if (m < 1440) return Math.floor(m / 60) + ' sa ' + (m % 60) + ' dk sonra';
    return Math.round(m / 1440) + ' gün sonra';
  }

  function renderCalendar() {
    if (!news) return;
    const box = $('cal');
    box.textContent = '';
    const events = news.calendar || [];
    if (!events.length) { box.appendChild(el('li', 'empty', 'Bu hafta için kayıtlı önemli veri yok.')); return; }
    const now = Date.now() / 1000;
    const nextTs = (events.find((e) => e.ts > now) || {}).ts;
    let lastDay = '';
    events.forEach((e) => {
      const d = new Date(e.ts * 1000);
      const day = d.toLocaleDateString('tr-TR', { weekday: 'long', day: 'numeric', month: 'long' });
      if (day !== lastDay) { box.appendChild(el('li', 'day', day)); lastDay = day; }
      const li = el('li', 'ev' + (e.ts < now ? ' past' : '') + (e.ts === nextTs ? ' next' : ''));
      const holiday = e.impact === 'Holiday';
      li.appendChild(el('time', '', holiday ? '—' : d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })));
      const imp = el('span', 'imp ' + e.impact);
      imp.title = e.impact === 'High' ? 'Yüksek etki' : e.impact === 'Medium' ? 'Orta etki' : 'Tatil';
      li.appendChild(imp);
      const body = el('span');
      body.appendChild(el('span', 'ev-title', e.title_tr || e.title));
      const sub = [];
      if (e.title_tr) sub.push(e.title);
      if (e.forecast) sub.push('beklenti ' + e.forecast);
      if (e.previous) sub.push('önceki ' + e.previous);
      if (sub.length) body.appendChild(el('span', 'ev-sub', sub.join(' · ')));
      if (e.ts === nextTs) body.appendChild(el('span', 'ev-sub soon', untilText(e.ts)));
      li.appendChild(body);
      box.appendChild(li);
    });
  }

  async function loadNews() {
    try {
      const r = await fetch('data/news.json?t=' + Math.floor(Date.now() / 60000), { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      news = await r.json();
      renderNews();
      renderAi();
      renderCalendar();
      renderNextEvent();
      if (news.items.length) setTimeout(() => save('fp.newsSeen', String(news.items[0].ts)), 8000);
    } catch (err) {
      if (!news) {
        $('news-updated').textContent = 'Haberler alınamadı, yeniden denenecek';
        $('cal').textContent = '';
        $('cal').appendChild(el('li', 'empty', 'Takvim alınamadı.'));
      }
    }
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { loadNews(); loadMarkets(); } });

  // ---------- Günün sözü: sabit, kaynağı belli liste; her gün sıradaki ----------
  const QUOTES = [
    ["Öğrenip de düşünmeyen boşa çalışır; düşünüp de öğrenmeyen tehlikededir.", "Konfüçyüs · Analektler 2.15 · Çin"],
    ["Bin millik yolculuk tek bir adımla başlar.", "Laozi · Tao Te Ching 64 · Çin"],
    ["Her şey başkasınındır; yalnızca zaman bizimdir.", "Seneca · Lucilius'a Mektuplar 1 · Roma"],
    ["İşe engel olan, işi ilerletir; yolda duran, yol olur.", "Marcus Aurelius · Kendime Düşünceler 5.20 · Roma"],
    ["Bazı şeyler bizim elimizdedir, bazıları değildir.", "Epiktetos · Enkheiridion 1 · Yunan"],
    ["Aynı ırmağa iki kez girilmez.", "Herakleitos · Platon'un aktarımıyla · Yunan"],
    ["Sorgulanmamış bir hayat yaşanmaya değmez.", "Sokrates · Platon, Sokrates'in Savunması 38a · Yunan"],
    ["Gelin tanış olalım, işi kolay kılalım; sevelim sevilelim, dünya kimseye kalmaz.", "Yunus Emre · Anadolu"],
    ["Düşmanını ve kendini tanırsan, yüz savaşta bile tehlikeye düşmezsin.", "Sun Tzu · Savaş Sanatı 3 · Çin"],
    ["Yedi kez düş, sekiz kez kalk.", "Japon atasözü"],
    ["Damlaya damlaya göl olur.", "Türk atasözü"],
    ["Bir kırlangıçla bahar gelmez.", "Aristoteles · Nikomakhos'a Etik I.7 · Yunan"],
    ["Günü yakala, yarına olabildiğince az güven.", "Horatius · Odlar I.11 · Roma"],
    ["Hayat kısa, sanat uzun.", "Hipokrat · Aforizmalar 1.1 · Yunan"],
    ["Bize kısa bir ömür verilmedi; biz onu kısaltıyoruz.", "Seneca · Hayatın Kısalığı Üzerine 1 · Roma"],
    ["Kendine yapılmasını istemediğini başkasına yapma.", "Konfüçyüs · Analektler 15.24 · Çin"],
    ["Başkalarını bilen bilgedir; kendini bilen aydınlanmıştır.", "Laozi · Tao Te Ching 33 · Çin"],
    ["Kalbin, aklın bilmediği sebepleri vardır.", "Blaise Pascal · Düşünceler · Fransa"],
    ["Bütün yüce şeyler, zor oldukları kadar nadirdir.", "Baruch Spinoza · Etika V · Hollanda"],
    ["Yalnızca eyleme hakkın var, meyvelerine asla.", "Bhagavad Gita 2.47 · Hindistan"],
    ["Âdemoğulları birbirinin uzuvlarıdır; çünkü yaratılışta aynı özdendirler.", "Sadi Şirazi · Gülistan · İran"],
    ["Sapere aude: kendi aklını kullanma cesaretini göster.", "Immanuel Kant · Aydınlanma Nedir? · Almanya"],
    ["Sakla samanı, gelir zamanı.", "Türk atasözü"],
    ["Maymun bile ağaçtan düşer.", "Japon atasözü"],
    ["Yavaş yavaş acele et.", "Augustus · Suetonius'un aktarımıyla · Roma"],
    ["Hayatta en hakiki mürşit ilimdir.", "Mustafa Kemal Atatürk · Samsun konuşması, 1924"],
    ["İnsanın karakteri, onun kaderidir.", "Herakleitos · Fragman B119 · Yunan"],
  ];
  function renderQuote() {
    const w = aiData && aiData.quote;
    if (w && typeof w.text === 'string' && w.text && typeof w.by === 'string') {
      $('oz-quote').textContent = '“' + w.text.slice(0, 420) + '”';
      const by = $('oz-quote-by');
      by.textContent = w.by.slice(0, 80) + ' · ';
      const a = el('a', '', 'Vikisöz');
      const u = safeUrl(w.url, 'tr.wikiquote.org');
      if (u) { a.href = u; a.target = '_blank'; a.rel = 'noopener noreferrer'; by.appendChild(a); } else by.appendChild(el('span', '', 'Vikisöz'));
      return;
    }
    // Veri gelmezse yedek liste
    const d = new Date();
    const day = Math.floor((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(2026, 0, 1)) / 86400000);
    const q = QUOTES[((day % QUOTES.length) + QUOTES.length) % QUOTES.length];
    $('oz-quote').textContent = '“' + q[0] + '”';
    $('oz-quote-by').textContent = q[1];
  }

  // ---------- Başlat ----------
  // Her adım ayrı çalışır: bir bölüm hata verirse (ör. eksik öğe) geri kalan panel yine açılır
  const safe = (fn) => { try { fn(); } catch (err) { if (window.console) console.error('Başlatma hatası:', fn.name, err); } };
  safe(buildUI);
  safe(buildIndexCells);
  safe(initTokens);
  safe(() => $('on-hero').addEventListener('click', () => {
    if (tab !== 'tek') { tab = 'tek'; save('fp.tab', tab); applyTab(); }
    if (stock !== 'NDX') selectStock('NDX');
    setPage('grafik');
  }));
  safe(initChart);
  safe(applyTab);
  safe(loadNews);
  safe(loadMarkets);
  setInterval(loadNews, 120000);
  safe(loadSignals);
  safe(loadAa);
  safe(loadHalving);
  setInterval(() => { if (page === 'haber' && !document.hidden) loadHalving(); }, 600000);
  setInterval(loadSignals, 120000);
  setInterval(() => { if (page === 'ai' && !document.hidden) loadAiData(); }, 300000);
  safe(loadOzPos);
  safe(loadOzPerf);
  setInterval(() => { if (!document.hidden) loadOzPerf(); }, 300000);
  safe(initTape);
  safe(initSearch);
  safe(initDepth);
  safe(initLq);
  safe(renderTape);
  setInterval(renderTape, 2000);
  safe(renderWatchTable);
  setInterval(() => { if (page === 'grafik' && tab === 'kripto' && !document.hidden) renderWatchTable(); }, 4000);
  setInterval(() => { if (!document.hidden) loadOzPos(); }, 300000);
  setInterval(loadMarkets, 120000);
  setInterval(() => { renderNews(); renderCalendar(); renderNextEvent(); }, 60000);
  loadSnapshot().catch(() => {});
  safe(loadSparks);
  safe(loadFutures);
  safe(loadMA);
  safe(loadAltStrength);
  setInterval(() => { if (!document.hidden && tab === 'kripto') loadFutures(); }, 60000);
  setInterval(loadMA, 1800000);
  safe(loadVsBtc);
  setInterval(loadVsBtc, 600000);
  safe(initBt);
  safe(initBtk);
  safe(initAi);
  safe(initFold);
  safe(initHelp);
  safe(initSheet);
  safe(initRefs);
  safe(initPullRefresh);
  safe(initNav);
  safe(renderQuote);
  safe(initModels);
  safe(initBasket);
  safe(loadAiData);
  setInterval(() => { if (page === 'ozet' && !document.hidden) loadAiData(); }, 900000);
  if (page === 'grafik') loadBasket();
  setInterval(() => { if (page === 'grafik' && !document.hidden) loadBasket(); }, 600000);
  setInterval(loadAltStrength, 3600000);
  safe(connect);
  safe(loadGlobal);
  safe(loadRank);
  safe(initTapeAuto);
  safe(initSeg);
  safe(initRk);
  safe(initSwipe);
  safe(loadGoldDaily);
  setInterval(() => { if (!document.hidden) loadRank(); }, 600000);
  safe(loadFng);
  setInterval(loadGlobal, 120000);
  setInterval(loadSparks, 300000);
  setInterval(loadFng, 1800000);
})();
