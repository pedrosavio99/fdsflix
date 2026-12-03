/*
 * fdsFlix · aba "Novelas"
 *
 * Catálogo de novelas (busca + grade), temporadas, episódios e player HLS.
 * Os dados vêm de /api/novelas/*; o vídeo chega como URL pronta (pelo nó do
 * adproxy, ou pelo Render quando liberado) — esta tela só toca o que o servidor
 * devolve.
 *
 * A aba aparece no menu quando o admin liga. O interruptor fica AQUI, no cabeçalho
 * (e também em Site → "Aba Novelas"); o admin vê a aba mesmo desligada, para testar.
 * Os logs da resolução (passo a passo, 429 do site, erros do player) ficam no
 * "Logs" no pé do painel, só para o admin.
 */
(function () {
  'use strict';

  var CONFIG = window.__FDSFLIX_CONFIG__ || {};
  var API_BASE = String(CONFIG.apiBase || '').replace(/\/+$/, '');

  function adminKey() { try { return localStorage.getItem('fdsflix.adminKey') || ''; } catch (e) { return ''; } }
  function isAdmin() { return document.documentElement.classList.contains('is-admin') || !!adminKey(); }

  function api(path, options) {
    options = options || {};
    var headers = Object.assign({}, options.headers || {});
    if (CONFIG.apiKey) headers['x-api-key'] = CONFIG.apiKey;
    var key = adminKey();
    if (key) headers['x-stats-key'] = key;
    if (options.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
    return fetch(API_BASE + path, {
      method: options.method || 'GET',
      headers: headers,
      body: options.body,
      cache: 'no-store'
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (!r.ok) {
          var err = new Error(d.error || ('HTTP ' + r.status));
          err.status = r.status;
          err.reason = d.reason || '';
          err.retryAfter = d.retryAfter || 0;
          throw err;
        }
        return d;
      });
    }).catch(function (err) {
      // Falha de rede (servidor reiniciando, internet caiu) não vira texto técnico na tela.
      if (err && !err.status && (err.name === 'TypeError' || /networkerror|failed to fetch/i.test(err.message || ''))) {
        var friendly = new Error('Falha de conexão. Verifique a internet e tente de novo.');
        friendly.network = true;
        throw friendly;
      }
      throw err;
    });
  }

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }

  function img(url, alt) {
    var node = el('img');
    node.loading = 'lazy';
    node.decoding = 'async';
    node.alt = alt || '';
    node.src = url || '';
    node.addEventListener('error', function () { node.classList.add('nvd-noimg'); node.removeAttribute('src'); });
    return node;
  }

  var CSS = [
    '#novelasDialog{width:min(1120px,calc(100vw - 1.5rem));max-width:1120px;padding:0;border-radius:16px;overflow:hidden}',
    '#novelasDialog .nvd-wrap{display:flex;flex-direction:column;max-height:min(92vh,920px)}',
    '#novelasDialog .nvd-head{display:flex;align-items:center;gap:12px;padding:14px 16px;border-bottom:1px solid var(--line);background:linear-gradient(180deg,rgba(255,255,255,.03),transparent)}',
    '#novelasDialog .nvd-head h3{margin:0;font-size:1.15rem;letter-spacing:.2px}',
    '#novelasDialog .nvd-sub{font-size:.76rem;color:var(--muted);margin-top:1px}',
    '#novelasDialog .nvd-head-actions{margin-left:auto;display:flex;align-items:center;gap:10px}',
    '#novelasDialog .nvd-pub{display:flex;align-items:center;gap:8px;font-size:.78rem;color:var(--muted);cursor:pointer;user-select:none;padding:5px 10px;border:1px solid var(--line);border-radius:999px;background:var(--panel-2)}',
    '#novelasDialog .nvd-pub input{position:absolute;opacity:0;width:1px;height:1px}',
    '#novelasDialog .nvd-pub i{width:30px;height:16px;border-radius:999px;background:#3a3a4c;position:relative;transition:background .18s}',
    '#novelasDialog .nvd-pub i:after{content:"";position:absolute;top:2px;left:2px;width:12px;height:12px;border-radius:50%;background:#fff;transition:transform .18s}',
    '#novelasDialog .nvd-pub input:checked + i{background:var(--ok)}',
    '#novelasDialog .nvd-pub input:checked + i:after{transform:translateX(14px)}',
    '#novelasDialog .nvd-pub b{color:var(--text);font-weight:600}',
    '#novelasDialog .nvd-search{display:flex;align-items:center;gap:8px;padding:12px 16px;border-bottom:1px solid var(--line);background:var(--bg-2);position:sticky;top:0;z-index:2}',
    '#novelasDialog .nvd-search svg{width:17px;height:17px;fill:var(--muted);flex:0 0 auto}',
    '#novelasDialog .nvd-search input{flex:1;min-width:0;background:var(--panel);border:1px solid var(--line);border-radius:999px;color:var(--text);padding:9px 14px;font-size:.9rem;outline:none}',
    '#novelasDialog .nvd-search input:focus{border-color:var(--brand)}',
    '#novelasDialog .nvd-search button{border:0;background:transparent;color:var(--muted);cursor:pointer;font-size:1rem;padding:4px 6px}',
    '#novelasDialog .nvd-body{overflow:auto;padding:14px 16px 18px;flex:1}',
    '#novelasDialog .nvd-note{min-height:1.15em;margin:0 0 8px;font-size:.82rem;color:var(--muted)}',
    '#novelasDialog .nvd-note.err{color:var(--err)}',
    '#novelasDialog .nvd-note.ok{color:var(--ok)}',
    '#novelasDialog .nvd-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(124px,1fr));gap:12px}',
    '#novelasDialog .nvd-card{position:relative;background:var(--panel-2);border:1px solid var(--line);border-radius:12px;overflow:hidden;cursor:pointer;transition:transform .16s var(--ease),border-color .16s,box-shadow .16s}',
    '#novelasDialog .nvd-card:hover{transform:translateY(-3px);border-color:var(--brand);box-shadow:0 10px 24px rgba(0,0,0,.35)}',
    '#novelasDialog .nvd-card .nvd-poster{position:relative;aspect-ratio:2/3;background:#0a0a10}',
    '#novelasDialog .nvd-card img{width:100%;height:100%;object-fit:cover;display:block}',
    '#novelasDialog .nvd-card img.nvd-noimg{opacity:.15}',
    '#novelasDialog .nvd-card .nvd-play{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;opacity:0;transition:opacity .16s;background:linear-gradient(180deg,rgba(0,0,0,.05),rgba(0,0,0,.55))}',
    '#novelasDialog .nvd-card:hover .nvd-play{opacity:1}',
    '#novelasDialog .nvd-play span{width:42px;height:42px;border-radius:50%;background:var(--brand);display:grid;place-items:center;color:#fff;font-size:.9rem}',
    '#novelasDialog .nvd-card b{display:block;font-size:.78rem;line-height:1.25;padding:7px 8px;font-weight:600;color:var(--text);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;min-height:2.6em}',
    '#novelasDialog .nvd-more{display:block;margin:14px auto 2px;padding:9px 18px;border-radius:999px;border:1px solid var(--line);background:var(--panel-2);color:var(--text);cursor:pointer;font-size:.84rem}',
    '#novelasDialog .nvd-more:hover{border-color:var(--brand)}',
    '#novelasDialog .nvd-more[hidden]{display:none !important}',
    '#novelasDialog .nvd-back{display:inline-flex;align-items:center;gap:6px;background:transparent;border:0;color:var(--muted);cursor:pointer;font-size:.85rem;padding:2px 0;margin-bottom:10px}',
    '#novelasDialog .nvd-back:hover{color:var(--text)}',
    '#novelasDialog .nvd-hero{display:flex;gap:16px;align-items:flex-start}',
    '#novelasDialog .nvd-hero .nvd-hposter{flex:0 0 118px;width:118px;aspect-ratio:2/3;border-radius:12px;object-fit:cover;border:1px solid var(--line);background:#0a0a10}',
    '#novelasDialog .nvd-hero h4{margin:0 0 6px;font-size:1.12rem;line-height:1.25}',
    '#novelasDialog .nvd-chips{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px}',
    '#novelasDialog .nvd-chip{font-size:.72rem;padding:3px 9px;border-radius:999px;background:var(--panel-2);border:1px solid var(--line);color:var(--muted)}',
    '#novelasDialog .nvd-chip.hot{color:#fff;background:rgba(229,9,20,.16);border-color:rgba(229,9,20,.5)}',
    '#novelasDialog .nvd-syn{margin:0;color:var(--muted);font-size:.84rem;line-height:1.5;max-height:5.2em;overflow:auto;padding-right:4px}',
    '#novelasDialog .nvd-seasons{display:flex;flex-wrap:wrap;gap:6px;margin:14px 0 10px}',
    '#novelasDialog .nvd-seasons button{padding:5px 12px;border-radius:999px;border:1px solid var(--line);background:var(--panel-2);color:var(--text);cursor:pointer;font-size:.8rem}',
    '#novelasDialog .nvd-seasons button.on{background:var(--brand);border-color:var(--brand);color:#fff}',
    '#novelasDialog .nvd-eps{display:grid;grid-template-columns:repeat(auto-fill,minmax(64px,1fr));gap:7px;max-height:26vh;overflow:auto;padding:2px}',
    '#novelasDialog .nvd-eps button{padding:9px 4px;border-radius:9px;border:1px solid var(--line);background:var(--panel-2);color:var(--text);cursor:pointer;font-size:.83rem;font-variant-numeric:tabular-nums}',
    '#novelasDialog .nvd-eps button:hover{border-color:var(--brand)}',
    '#novelasDialog .nvd-eps button.on{background:var(--brand);border-color:var(--brand);color:#fff;font-weight:700}',
    '#novelasDialog .nvd-player{margin-top:14px;border:1px solid var(--line);border-radius:12px;overflow:hidden;background:#000}',
    '#novelasDialog .nvd-player[hidden]{display:none !important}',
    '#novelasDialog .nvd-pl-top{display:flex;align-items:center;gap:10px;padding:8px 12px;background:var(--panel);border-bottom:1px solid var(--line);font-size:.82rem}',
    '#novelasDialog .nvd-pl-top b{font-weight:600}',
    '#novelasDialog .nvd-pl-top .nvd-audios{margin-left:auto;display:flex;gap:6px}',
    '#novelasDialog .nvd-audios button{padding:3px 10px;border-radius:999px;border:1px solid var(--line);background:var(--panel-2);color:var(--muted);font-size:.74rem;cursor:pointer}',
    '#novelasDialog .nvd-audios button.on{background:var(--brand);border-color:var(--brand);color:#fff}',
    '#novelasDialog .nvd-stage{position:relative;height:clamp(200px,46vh,520px);background:#000}',
    '#novelasDialog .nvd-stage video{width:100%;height:100%;display:block;background:#000;object-fit:contain}',
    '#novelasDialog .nvd-spin{position:absolute;inset:0;display:grid;place-items:center;background:rgba(0,0,0,.55);color:var(--text);font-size:.85rem;gap:10px;text-align:center;padding:16px}',
    '#novelasDialog .nvd-spin[hidden]{display:none !important}',
    '#novelasDialog .nvd-spin i{width:26px;height:26px;border-radius:50%;border:3px solid rgba(255,255,255,.2);border-top-color:var(--brand);animation:nvdspin .9s linear infinite;display:block;margin:0 auto 8px}',
    '#novelasDialog .nvd-errbox{max-width:440px;padding:14px 16px;border:1px solid rgba(255,92,92,.45);border-radius:12px;background:rgba(20,10,12,.9);color:var(--text);font-size:.86rem;line-height:1.45;text-align:center}',
    '#novelasDialog .nvd-errbox small{display:block;margin-top:6px;color:var(--muted);font-size:.76rem}',
    '#novelasDialog .nvd-errbox button{margin-top:10px}',
    '#novelasDialog .nvd-pl-info{margin:0;padding:8px 12px;color:var(--muted);font-size:.78rem;background:var(--panel)}',
    '#novelasDialog .nvd-banner{display:flex;align-items:center;gap:10px;justify-content:space-between;margin:0 0 10px;padding:8px 12px;border:1px dashed rgba(255,176,32,.55);border-radius:10px;background:rgba(255,176,32,.08);color:var(--warn);font-size:.8rem}',
    '#novelasDialog .nvd-banner[hidden]{display:none !important}',
    '#novelasDialog .nvd-skel{aspect-ratio:2/3;border-radius:12px;background:linear-gradient(100deg,var(--panel-2) 30%,#22222f 50%,var(--panel-2) 70%);background-size:200% 100%;animation:nvdshimmer 1.2s infinite}',
    '#novelasDialog .diag{margin-top:16px}',
    '#novelasDialog .diag-log{max-height:220px}',
    '@keyframes nvdspin{to{transform:rotate(360deg)}}',
    '@keyframes nvdshimmer{to{background-position:-200% 0}}',
    '@media (max-width:640px){',
    '  #novelasDialog{width:100vw;max-width:100vw;height:100dvh;max-height:100dvh;border-radius:0;margin:0}',
    '  #novelasDialog .nvd-wrap{max-height:100dvh}',
    '  #novelasDialog .nvd-grid{grid-template-columns:repeat(auto-fill,minmax(104px,1fr));gap:9px}',
    '  #novelasDialog .nvd-hero .nvd-hposter{flex-basis:92px;width:92px}',
    '  #novelasDialog .nvd-eps{grid-template-columns:repeat(auto-fill,minmax(54px,1fr));max-height:30vh}',
    '  #novelasDialog .nvd-head{padding:10px 12px}',
    '  #novelasDialog .nvd-search{padding:10px 12px}',
    '  #novelasDialog .nvd-body{padding:12px}',
    '}'
  ].join('\n');

  var dlg, bodyEl, gridEl, detailEl, playerEl, noteEl, moreEl, searchInput, subEl, pubInput, diagEl, diagLogEl, bannerEl;
  var hls = null;
  var state = {
    view: 'grid',
    page: 1,
    hasMore: false,
    busy: false,
    query: '',
    novel: null,
    season: 1,
    episode: null,
    audio: 'dub',
    audios: [],
    playing: false,
    site: null,
    cfg: null,
    logTimer: 0,
    lastError: ''
  };

  function setNote(text, kind) {
    if (!noteEl) return;
    noteEl.textContent = text || '';
    noteEl.className = 'nvd-note' + (kind ? ' ' + kind : '');
  }

  function build() {
    if (dlg) return;

    var style = el('style');
    style.textContent = CSS;
    document.head.appendChild(style);

    dlg = el('dialog', 'cfg');
    dlg.id = 'novelasDialog';

    var wrap = el('div', 'nvd-wrap');

    // cabeçalho
    var head = el('div', 'nvd-head');
    var titleBox = el('div');
    titleBox.appendChild(el('h3', '', 'Novelas'));
    subEl = el('div', 'nvd-sub', 'Catálogo de novelas e episódios');
    titleBox.appendChild(subEl);
    head.appendChild(titleBox);

    var actions = el('div', 'nvd-head-actions');
    var pub = el('label', 'nvd-pub admin-only');
    pub.title = 'Mostrar a aba Novelas para os visitantes';
    pubInput = el('input');
    pubInput.type = 'checkbox';
    pub.appendChild(pubInput);
    pub.appendChild(el('i'));
    pub.appendChild(el('b', '', 'Pública'));
    pub.addEventListener('change', togglePublic);
    actions.appendChild(pub);

    var close = el('button', 'ghost', '✕');
    close.type = 'button';
    close.setAttribute('aria-label', 'Fechar');
    close.addEventListener('click', function () { dlg.close(); });
    actions.appendChild(close);
    head.appendChild(actions);

    // busca
    var search = el('div', 'nvd-search');
    search.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15.5 14h-.79l-.28-.27A6.47 6.47 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14"/></svg>';
    searchInput = el('input');
    searchInput.type = 'search';
    searchInput.placeholder = 'Buscar novela…';
    searchInput.setAttribute('aria-label', 'Buscar novela');
    search.appendChild(searchInput);
    var clear = el('button', '', '✕');
    clear.type = 'button';
    clear.setAttribute('aria-label', 'Limpar busca');
    clear.addEventListener('click', function () { searchInput.value = ''; searchInput.focus(); loadList(1); });
    search.appendChild(clear);

    // corpo
    bodyEl = el('div', 'nvd-body');
    noteEl = el('p', 'nvd-note');
    noteEl.setAttribute('role', 'status');
    gridEl = el('div', 'nvd-grid');
    moreEl = el('button', 'nvd-more', 'Carregar mais');
    moreEl.type = 'button';
    moreEl.hidden = true;
    detailEl = el('div', 'nvd-detail');
    detailEl.hidden = true;

    bannerEl = el('div', 'nvd-banner admin-only');
    bannerEl.hidden = true;
    bodyEl.appendChild(bannerEl);
    bodyEl.appendChild(noteEl);
    bodyEl.appendChild(gridEl);
    bodyEl.appendChild(moreEl);
    bodyEl.appendChild(detailEl);

    // logs (admin)
    diagEl = el('details', 'diag admin-only');
    var sum = el('summary', '', '🧾 Logs da aba Novelas (admin)');
    var sumActions = el('span', 'diag-actions');
    var refresh = el('button', 'ghost', '⟳ Atualizar');
    refresh.type = 'button';
    var clearLog = el('button', 'ghost', 'Limpar');
    clearLog.type = 'button';
    sumActions.appendChild(refresh);
    sumActions.appendChild(clearLog);
    sum.appendChild(sumActions);
    diagEl.appendChild(sum);
    diagLogEl = el('div', 'diag-log');
    diagLogEl.textContent = 'Abra para carregar os últimos eventos.';
    diagEl.appendChild(diagLogEl);
    diagEl.addEventListener('toggle', function () { if (diagEl.open) { loadLog(); startLogTimer(); } else stopLogTimer(); });
    refresh.addEventListener('click', loadLog);
    clearLog.addEventListener('click', function () {
      api('/api/admin/novelas/log/clear', { method: 'POST' }).then(function () { loadLog(); });
    });

    wrap.appendChild(head);
    wrap.appendChild(search);
    wrap.appendChild(bodyEl);
    wrap.appendChild(diagEl);
    dlg.appendChild(wrap);
    document.body.appendChild(dlg);

    dlg.addEventListener('click', function (e) { if (e.target === dlg) dlg.close(); });
    dlg.addEventListener('close', function () { stopPlayback(); stopLogTimer(); });

    var timer = null;
    searchInput.addEventListener('input', function () {
      clearTimeout(timer);
      var q = searchInput.value.trim();
      timer = setTimeout(function () {
        if (q) runSearch(q); else loadList(1);
      }, 350);
    });
    searchInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        clearTimeout(timer);
        var q = searchInput.value.trim();
        if (q) runSearch(q); else loadList(1);
      }
    });
    moreEl.addEventListener('click', function () { loadList(state.page + 1); });

    if (isAdmin()) loadSiteState();
  }

  function paintBanner() {
    if (!bannerEl) return;
    var off = state.site && state.site.novelas && !state.site.novelas.on;
    var noNode = state.cfg && state.cfg.admin && !state.cfg.node && !state.cfg.renderAllowed;
    bannerEl.hidden = !off && !noNode;
    bannerEl.textContent = '';
    if (off) {
      bannerEl.appendChild(el('span', '', '👀 Esta aba está visível só para você.'));
      var b = el('button', 'ghost', 'Tornar pública');
      b.type = 'button';
      b.addEventListener('click', function () { pubInput.checked = true; togglePublic(); });
      bannerEl.appendChild(b);
      return;
    }
    if (noNode && !off) {
      bannerEl.appendChild(el('span', '', '⚠ Sem nó do AdFallback: os visitantes não conseguem tocar (só você, pelo Render).'));
    }
  }

  /* ---------------- catálogo ---------------- */

  function skeletons(n) {
    gridEl.textContent = '';
    for (var i = 0; i < n; i++) gridEl.appendChild(el('div', 'nvd-skel'));
  }

  function cards(items, append) {
    if (!append) gridEl.textContent = '';
    items.forEach(function (item) {
      var card = el('div', 'nvd-card');
      card.tabIndex = 0;
      card.setAttribute('role', 'button');
      card.setAttribute('aria-label', item.title || item.slug);
      var box = el('div', 'nvd-poster');
      box.appendChild(img(item.poster, item.title));
      var play = el('div', 'nvd-play');
      play.appendChild(el('span', '', '▶'));
      box.appendChild(play);
      card.appendChild(box);
      card.appendChild(el('b', '', item.title || item.slug));
      card.addEventListener('click', function () { openNovel(item.slug); });
      card.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openNovel(item.slug); } });
      gridEl.appendChild(card);
    });
  }

  function loadList(page) {
    state.query = '';
    state.view = 'grid';
    state.page = page || 1;
    state.hasMore = false;
    showGrid();
    moreEl.hidden = true;
    setNote('Carregando novelas…');
    if (state.page === 1) skeletons(12);
    api('/api/novelas/list?page=' + state.page).then(function (d) {
      state.page = d.page || state.page;
      state.hasMore = !!d.hasMore;
      cards(d.items || [], state.page > 1);
      moreEl.hidden = !state.hasMore;
      setNote((d.items || []).length ? '' : 'Nenhuma novela encontrada.');
      if (subEl) subEl.textContent = 'Catálogo · ' + (d.items || []).length + ' nesta página';
    }).catch(function (err) {
      gridEl.textContent = '';
      setNote(err.message, 'err');
    });
  }

  function runSearch(q) {
    state.query = q;
    state.view = 'grid';
    state.hasMore = false;
    showGrid();
    moreEl.hidden = true;
    skeletons(8);
    setNote('Buscando…');
    api('/api/novelas/search?q=' + encodeURIComponent(q)).then(function (d) {
      var items = d.items || [];
      cards(items, false);
      setNote(items.length ? '' : 'Nada encontrado com "' + q + '".');
      if (subEl) subEl.textContent = 'Busca · ' + items.length + ' resultado(s)';
    }).catch(function (err) { gridEl.textContent = ''; setNote(err.message, 'err'); });
  }

  function showGrid() {
    detailEl.hidden = true;
    detailEl.textContent = '';
    gridEl.hidden = false;
    moreEl.hidden = !state.hasMore;
    state.view = 'grid';
  }

  /* ---------------- novela ---------------- */

  function openNovel(slug) {
    setNote('Abrindo novela…');
    api('/api/novelas/novela?slug=' + encodeURIComponent(slug)).then(function (d) {
      state.novel = d;
      state.season = d.seasons && d.seasons.length ? d.seasons[0].season : 1;
      state.episode = null;
      state.audios = [];
      state.audio = 'dub';
      stopPlayback();
      renderDetail();
      setNote('');
      bodyEl.scrollTop = 0;
      if (subEl) subEl.textContent = d.title;
    }).catch(function (err) { setNote(err.message, 'err'); });
  }

  function renderDetail() {
    var d = state.novel;
    if (!d) return;
    gridEl.hidden = true;
    moreEl.hidden = true;
    detailEl.hidden = false;
    detailEl.textContent = '';

    var back = el('button', 'nvd-back', '← Voltar para as novelas');
    back.type = 'button';
    back.addEventListener('click', function () {
      stopPlayback();
      detailEl.hidden = true;
      detailEl.textContent = '';
      gridEl.hidden = false;
      moreEl.hidden = !state.hasMore;
      if (subEl) subEl.textContent = state.query ? 'Busca · ' + state.query : 'Catálogo de novelas e episódios';
    });
    detailEl.appendChild(back);

    var hero = el('div', 'nvd-hero');
    var hposter = img(d.poster, d.title);
    hposter.className = 'nvd-hposter';
    hero.appendChild(hposter);
    var info = el('div');
    info.appendChild(el('h4', '', d.title));
    var chips = el('div', 'nvd-chips');
    chips.appendChild(el('span', 'nvd-chip', (d.totalEpisodes || 0) + ' episódio(s)'));
    chips.appendChild(el('span', 'nvd-chip', (d.seasons || []).length + ' temporada(s)'));
    if (d.sinopse) chips.appendChild(el('span', 'nvd-chip', 'Sinopse'));
    info.appendChild(chips);
    if (d.sinopse) info.appendChild(el('p', 'nvd-syn', d.sinopse));
    hero.appendChild(info);
    detailEl.appendChild(hero);

    if ((d.seasons || []).length > 1) {
      var seasons = el('div', 'nvd-seasons');
      d.seasons.forEach(function (s) {
        var b = el('button', state.season === s.season ? 'on' : '', 'Temporada ' + s.season);
        b.type = 'button';
        b.addEventListener('click', function () { stopPlayback(); state.episode = null; state.season = s.season; renderDetail(); });
        seasons.appendChild(b);
      });
      detailEl.appendChild(seasons);
    }

    var eps = el('div', 'nvd-eps');
    var season = (d.seasons || []).filter(function (s) { return s.season === state.season; })[0];
    var list = (season && season.episodes) || [];
    if (!list.length) eps.appendChild(el('p', 'nvd-note', 'Nenhum episódio nesta temporada.'));
    list.forEach(function (ep) {
      var b = el('button', state.episode === ep.episode ? 'on' : '', String(ep.episode));
      b.type = 'button';
      b.title = ep.title || ('Episódio ' + ep.episode);
      b.addEventListener('click', function () { play(ep.episode); });
      eps.appendChild(b);
    });
    detailEl.appendChild(eps);

    playerEl = el('div', 'nvd-player');
    playerEl.hidden = true;
    var top = el('div', 'nvd-pl-top');
    var plTitle = el('b', '', '');
    plTitle.id = 'nvdPlTitle';
    top.appendChild(plTitle);
    var audios = el('div', 'nvd-audios');
    audios.id = 'nvdAudios';
    top.appendChild(audios);
    playerEl.appendChild(top);

    var stage = el('div', 'nvd-stage');
    var video = el('video');
    video.id = 'nvdVideo';
    video.controls = true;
    video.playsInline = true;
    video.setAttribute('crossorigin', 'anonymous');
    stage.appendChild(video);
    var spin = el('div', 'nvd-spin');
    spin.id = 'nvdSpin';
    spin.hidden = true;
    stage.appendChild(spin);
    playerEl.appendChild(stage);

    var plInfo = el('p', 'nvd-pl-info', '');
    plInfo.id = 'nvdPlInfo';
    playerEl.appendChild(plInfo);
    detailEl.appendChild(playerEl);
  }

  /* ---------------- player ---------------- */

  function videoEl() { return document.getElementById('nvdVideo'); }
  function spinEl() { return document.getElementById('nvdSpin'); }

  function setSpin(on, text) {
    var spin = spinEl();
    if (!spin) return;
    spin.hidden = !on;
    if (on) {
      spin.textContent = '';
      spin.appendChild(el('i'));
      spin.appendChild(el('div', '', text || 'Abrindo episódio…'));
    }
  }

  function showError(text, detail, retry) {
    var spin = spinEl();
    if (!spin) return;
    spin.hidden = false;
    spin.textContent = '';
    var box = el('div', 'nvd-errbox', text);
    if (detail) box.appendChild(el('small', '', detail));
    if (retry) {
      var b = el('button', 'ghost', 'Tentar de novo');
      b.type = 'button';
      b.addEventListener('click', retry);
      box.appendChild(b);
    }
    spin.appendChild(box);
  }

  function paintAudios() {
    var box = document.getElementById('nvdAudios');
    if (!box) return;
    box.textContent = '';
    if (state.audios.length < 2) return;
    state.audios.forEach(function (a) {
      var b = el('button', a.type === (state.audio === 'orig' ? 2 : 1) ? 'on' : '', a.label);
      b.type = 'button';
      b.addEventListener('click', function () {
        state.audio = a.type === 2 ? 'orig' : 'dub';
        if (state.episode) play(state.episode);
      });
      box.appendChild(b);
    });
  }

  function play(episode) {
    stopPlayback();
    state.episode = episode;
    state.playing = true;
    playerEl.hidden = false;
    var d = state.novel;
    document.getElementById('nvdPlTitle').textContent = 'Temporada ' + state.season + ' · Episódio ' + episode;
    document.getElementById('nvdPlInfo').textContent = '';
    var video = videoEl();
    video.poster = (d && d.poster) || '';
    paintAudios();
    setSpin(true, 'Abrindo episódio ' + episode + '…');
    scrollToPlayer();

    var url = '/api/novelas/stream?slug=' + encodeURIComponent(d.slug) + '&s=' + state.season + '&e=' + episode + '&audio=' + state.audio;
    api(url).then(function (out) {
      state.audios = out.audios || [];
      paintAudios();
      document.getElementById('nvdPlInfo').textContent = (out.title ? out.title + ' · ' : '') + (out.audio || '');
      attach(out.url);
      var buttons = detailEl.querySelectorAll('.nvd-eps button');
      buttons.forEach(function (b) { b.classList.toggle('on', b.textContent === String(episode)); });
    }).catch(function (err) {
      state.lastError = err.message;
      var detail = isAdmin() && err.reason ? 'Detalhe (admin): ' + err.reason : '';
      showError(err.message, detail, function () { play(episode); });
      document.getElementById('nvdPlInfo').textContent = '';
      report('abrir', err.message);
    });
  }

  function scrollToPlayer() {
    if (!playerEl || !bodyEl) return;
    var delta = playerEl.getBoundingClientRect().top - bodyEl.getBoundingClientRect().top;
    bodyEl.scrollTop = Math.max(0, bodyEl.scrollTop + delta - 8);
  }

  function attach(url) {
    var video = videoEl();
    var Hls = window.Hls;
    if (Hls && Hls.isSupported()) {
      hls = new Hls({ enableWorker: true, lowLatencyMode: false });
      hls.on(Hls.Events.ERROR, function (evt, data) {
        if (!data || !data.fatal) return;
        var why = data.details || data.type || 'erro';
        document.getElementById('nvdPlInfo').textContent = '';
        showError('Não consegui tocar este episódio agora.', isAdmin() ? 'Detalhe (admin): ' + why : '', function () { play(state.episode); });
        report('player', why);
      });
      hls.on(Hls.Events.MANIFEST_PARSED, function () { setSpin(false); });
      hls.loadSource(url);
      hls.attachMedia(video);
      video.play().then(function () { setSpin(false); }).catch(function () {
        setSpin(false);
        document.getElementById('nvdPlInfo').textContent = 'Toque no play para começar.';
      });
      setTimeout(function () { if (state.playing) setSpin(false); }, 12000);
      return;
    }
    video.src = url;
    video.play().then(function () { setSpin(false); }).catch(function () {
      setSpin(false);
      document.getElementById('nvdPlInfo').textContent = 'Toque no play para começar.';
    });
  }

  function stopPlayback() {
    if (hls) { try { hls.destroy(); } catch (e) { /* já morreu */ } hls = null; }
    var video = videoEl();
    if (video) {
      try { video.pause(); } catch (e) { /* sem mídia */ }
      video.removeAttribute('src');
      try { video.load(); } catch (e) { /* sem mídia */ }
    }
    state.playing = false;
    setSpin(false);
  }

  function report(stage, message) {
    var d = state.novel;
    if (!d) return;
    api('/api/novelas/report', {
      method: 'POST',
      body: JSON.stringify({ slug: d.slug, s: state.season, e: state.episode, stage: stage, message: String(message || '').slice(0, 180) })
    }).catch(function () { /* relato é opcional */ });
  }

  /* ---------------- admin: interruptor + logs ---------------- */

  function loadSiteState() {
    api('/api/site/admin').then(function (d) {
      state.site = d;
      pubInput.checked = !!(d.novelas && d.novelas.on);
      if (subEl) subEl.textContent = pubInput.checked ? 'Pública · visível no menu' : 'Só admin · aba escondida dos visitantes';
      paintBanner();
    }).catch(function () { /* sem admin: esconde o switch pelo CSS */ });
  }

  function togglePublic() {
    if (!state.site) { pubInput.checked = !pubInput.checked; setNote('Não consegui falar com o servidor.', 'err'); return; }
    var on = pubInput.checked;
    var body = {
      maintenance: state.site.maintenance,
      moved: state.site.moved,
      novelas: { on: on }
    };
    pubInput.disabled = true;
    api('/api/site/set', { method: 'POST', body: JSON.stringify(body) }).then(function (out) {
      state.site = out;
      pubInput.checked = !!(out.novelas && out.novelas.on);
      if (subEl) subEl.textContent = pubInput.checked ? 'Pública · visível no menu' : 'Só admin · aba escondida dos visitantes';
      setNote(pubInput.checked ? 'Pronto: a aba Novelas agora aparece para os visitantes.' : 'Pronto: a aba Novelas está escondida para os visitantes.', 'ok');
      paintBanner();
      if (bodyEl) bodyEl.scrollTop = 0;
    }).catch(function (err) {
      pubInput.checked = !on;
      setNote('Não consegui salvar: ' + err.message, 'err');
    }).then(function () { pubInput.disabled = false; });
  }

  function logLine(item) {
    var row = el('div');
    row.appendChild(el('span', 't', new Date(item.t).toLocaleTimeString('pt-BR')));
    row.appendChild(el('span', item.level, '[' + item.step + '] '));
    row.appendChild(document.createTextNode(item.message));
    return row;
  }

  function loadLog() {
    if (!diagLogEl) return;
    api('/api/admin/novelas/log?limit=150').then(function (d) {
      diagLogEl.textContent = '';
      if (d.rateLimit && d.rateLimit.seconds > 0) {
        var warn = el('div', 'warn', '⏳ o site de origem pediu pausa: faltam ' + d.rateLimit.seconds + 's');
        diagLogEl.appendChild(warn);
      }
      var items = (d.items || []).slice().reverse();
      if (!items.length) { diagLogEl.textContent = 'Nada registrado ainda. Abra um episódio.'; return; }
      items.forEach(function (item) { diagLogEl.appendChild(logLine(item)); });
    }).catch(function (err) { diagLogEl.textContent = 'Não consegui ler os logs: ' + err.message; });
  }

  function startLogTimer() {
    stopLogTimer();
    state.logTimer = setInterval(function () { if (dlg.open && diagEl.open) loadLog(); }, 5000);
  }

  function stopLogTimer() {
    if (state.logTimer) { clearInterval(state.logTimer); state.logTimer = 0; }
  }

  /* ---------------- entrada ---------------- */

  function openDialog() {
    build();
    if (!dlg.open) dlg.showModal();
    if (!gridEl.querySelector('.nvd-card') && !gridEl.querySelector('.nvd-skel')) loadList(1);
    if (isAdmin() && !state.site) loadSiteState();
  }

  function makeButton() {
    var btn = el('button', 'nav-btn');
    btn.id = 'novelasOpen';
    btn.type = 'button';
    btn.title = 'Novelas: catálogo de novelas e episódios';
    btn.setAttribute('aria-label', 'Novelas');
    btn.innerHTML = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 3v2h-2V3H8v2H6V3H4v18h2v-2h2v2h8v-2h2v2h2V3zM8 17H6v-2h2zm0-4H6v-2h2zm0-4H6V7h2zm10 8h-2v-2h2zm0-4h-2v-2h2zm0-4h-2V7h2z"/></svg><span class="lbl">Novelas</span>';
    btn.addEventListener('click', openDialog);
    return btn;
  }

  function boot() {
    api('/api/novelas/config').then(function (cfg) {
      state.cfg = cfg;
      if (bannerEl) paintBanner();
      if (!(cfg && (cfg.enabled || cfg.admin || isAdmin()))) return;
      var nav = document.querySelector('.nav-right');
      if (!nav || document.getElementById('novelasOpen')) return;
      var live = document.getElementById('liveOpen');
      var btn = makeButton();
      if (live && live.parentNode === nav) nav.insertBefore(btn, live); else nav.appendChild(btn);
    }).catch(function () { /* sem servidor: não mostra a aba */ });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
