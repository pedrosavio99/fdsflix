/*
 * fdsFlix · aba "Novelas"
 *
 * Catálogo (busca + grade), temporadas, episódios e player HLS em três telas
 * separadas — grade, novela e "assistindo" — para nunca precisar rolar até o
 * vídeo. O admin tem o interruptor "Pública" no cabeçalho e a tela de Logs.
 *
 * Dados: /api/novelas/*. O vídeo chega pronto (nó do adproxy ou Render); esta
 * tela só toca a URL. Texto vindo do site entra sempre por textContent.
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
    '#novelasDialog .nvd-wrap{display:flex;flex-direction:column;height:min(92vh,900px)}',
    '#novelasDialog .nvd-head{display:flex;align-items:center;gap:12px;padding:12px 16px;border-bottom:1px solid var(--line);background:linear-gradient(180deg,rgba(255,255,255,.03),transparent);flex:0 0 auto}',
    '#novelasDialog .nvd-head h3{margin:0;font-size:1.12rem}',
    '#novelasDialog .nvd-sub{font-size:.75rem;color:var(--muted);margin-top:1px}',
    '#novelasDialog .nvd-head-actions{margin-left:auto;display:flex;align-items:center;gap:8px}',
    '#novelasDialog .nvd-pub{display:flex;align-items:center;gap:8px;font-size:.78rem;color:var(--muted);cursor:pointer;user-select:none;padding:5px 10px;border:1px solid var(--line);border-radius:999px;background:var(--panel-2)}',
    '#novelasDialog .nvd-pub input{position:absolute;opacity:0;width:1px;height:1px}',
    '#novelasDialog .nvd-pub i{width:30px;height:16px;border-radius:999px;background:#3a3a4c;position:relative;transition:background .18s;flex:0 0 auto}',
    '#novelasDialog .nvd-pub i:after{content:"";position:absolute;top:2px;left:2px;width:12px;height:12px;border-radius:50%;background:#fff;transition:transform .18s}',
    '#novelasDialog .nvd-pub input:checked + i{background:var(--ok)}',
    '#novelasDialog .nvd-pub input:checked + i:after{transform:translateX(14px)}',
    '#novelasDialog .nvd-pub b{color:var(--text);font-weight:600}',
    '#novelasDialog .nvd-search{display:flex;align-items:center;gap:8px;padding:10px 16px;border-bottom:1px solid var(--line);background:var(--bg-2);flex:0 0 auto}',
    '#novelasDialog .nvd-search[hidden]{display:none !important}',
    '#novelasDialog .nvd-search svg{width:17px;height:17px;fill:var(--muted);flex:0 0 auto}',
    '#novelasDialog .nvd-search input{flex:1;min-width:0;background:var(--panel);border:1px solid var(--line);border-radius:999px;color:var(--text);padding:9px 14px;font-size:.9rem;outline:none}',
    '#novelasDialog .nvd-search input:focus{border-color:var(--brand)}',
    '#novelasDialog .nvd-body{display:flex;flex-direction:column;flex:1;min-height:0;overflow:hidden}',
    '#novelasDialog .nvd-note{margin:10px 16px 0;font-size:.8rem;color:var(--muted);flex:0 0 auto}',
    '#novelasDialog .nvd-note:empty{display:none}',
    '#novelasDialog .nvd-note.err{color:var(--err)}',
    '#novelasDialog .nvd-note.ok{color:var(--ok)}',
    '#novelasDialog .nvd-banner{display:flex;align-items:center;gap:10px;justify-content:space-between;margin:10px 16px 0;padding:8px 12px;border:1px dashed rgba(255,176,32,.55);border-radius:10px;background:rgba(255,176,32,.08);color:var(--warn);font-size:.8rem;flex:0 0 auto}',
    '#novelasDialog .nvd-banner[hidden]{display:none !important}',
    '#novelasDialog .nvd-view{flex:1;min-height:0;padding:12px 16px 16px}',
    '#novelasDialog .nvd-view[hidden]{display:none !important}',
    '#novelasDialog .nvd-view.nvd-scroll{overflow:auto}',
    '#novelasDialog .nvd-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(124px,1fr));gap:12px}',
    '#novelasDialog .nvd-card{position:relative;background:var(--panel-2);border:1px solid var(--line);border-radius:12px;overflow:hidden;cursor:pointer;transition:transform .16s var(--ease),border-color .16s,box-shadow .16s}',
    '#novelasDialog .nvd-card:hover{transform:translateY(-3px);border-color:var(--brand);box-shadow:0 10px 24px rgba(0,0,0,.35)}',
    '#novelasDialog .nvd-card .nvd-poster{position:relative;aspect-ratio:2/3;background:#0a0a10}',
    '#novelasDialog .nvd-card img{width:100%;height:100%;object-fit:cover;display:block}',
    '#novelasDialog .nvd-card img.nvd-noimg{opacity:.15}',
    '#novelasDialog .nvd-card .nvd-play{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;opacity:0;transition:opacity .16s;background:linear-gradient(180deg,rgba(0,0,0,.05),rgba(0,0,0,.55))}',
    '#novelasDialog .nvd-card:hover .nvd-play{opacity:1}',
    '#novelasDialog .nvd-play span{width:42px;height:42px;border-radius:50%;background:var(--brand);display:grid;place-items:center;color:#fff;font-size:.9rem}',
    '#novelasDialog .nvd-card b{display:block;font-size:.78rem;line-height:1.25;padding:7px 8px;font-weight:600;color:var(--text);-webkit-line-clamp:2;-webkit-box-orient:vertical;display:-webkit-box;overflow:hidden;min-height:2.6em}',
    '#novelasDialog .nvd-more{display:block;margin:14px auto 2px;padding:9px 18px;border-radius:999px;border:1px solid var(--line);background:var(--panel-2);color:var(--text);cursor:pointer;font-size:.84rem}',
    '#novelasDialog .nvd-more:hover{border-color:var(--brand)}',
    '#novelasDialog .nvd-more[hidden]{display:none !important}',
    '#novelasDialog .nvd-back{display:inline-flex;align-items:center;gap:6px;background:transparent;border:0;color:var(--muted);cursor:pointer;font-size:.85rem;padding:2px 0;margin-bottom:10px}',
    '#novelasDialog .nvd-back:hover{color:var(--text)}',
    '#novelasDialog .nvd-hero{display:flex;gap:16px;align-items:flex-start}',
    '#novelasDialog .nvd-hero .nvd-hposter{flex:0 0 116px;width:116px;aspect-ratio:2/3;border-radius:12px;object-fit:cover;border:1px solid var(--line);background:#0a0a10}',
    '#novelasDialog .nvd-hero h4{margin:0 0 6px;font-size:1.1rem;line-height:1.25}',
    '#novelasDialog .nvd-chips{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px}',
    '#novelasDialog .nvd-chip{font-size:.72rem;padding:3px 9px;border-radius:999px;background:var(--panel-2);border:1px solid var(--line);color:var(--muted)}',
    '#novelasDialog .nvd-syn{margin:0;color:var(--muted);font-size:.84rem;line-height:1.5;max-height:5.6em;overflow:auto;padding-right:4px}',
    '#novelasDialog .nvd-seasons{display:flex;flex-wrap:wrap;gap:6px;margin:14px 0 10px}',
    '#novelasDialog .nvd-seasons button{padding:5px 12px;border-radius:999px;border:1px solid var(--line);background:var(--panel-2);color:var(--text);cursor:pointer;font-size:.8rem}',
    '#novelasDialog .nvd-seasons button.on{background:var(--brand);border-color:var(--brand);color:#fff}',
    '#novelasDialog .nvd-eps{display:grid;grid-template-columns:repeat(auto-fill,minmax(64px,1fr));gap:7px}',
    '#novelasDialog .nvd-eps button{padding:9px 4px;border-radius:9px;border:1px solid var(--line);background:var(--panel-2);color:var(--text);cursor:pointer;font-size:.83rem;font-variant-numeric:tabular-nums}',
    '#novelasDialog .nvd-eps button:hover{border-color:var(--brand)}',
    '#novelasDialog .nvd-eps button.on{background:var(--brand);border-color:var(--brand);color:#fff;font-weight:700}',
    /* tela "assistindo" */
    '#novelasDialog .nvd-watch{display:flex;flex-direction:column;gap:10px;padding:10px 16px 12px}',
    '#novelasDialog .nvd-watch-top{display:flex;align-items:center;gap:10px;font-size:.85rem;flex:0 0 auto}',
    '#novelasDialog .nvd-watch-top b{font-weight:600}',
    '#novelasDialog .nvd-audios{margin-left:auto;display:flex;gap:6px}',
    '#novelasDialog .nvd-audios button{padding:3px 10px;border-radius:999px;border:1px solid var(--line);background:var(--panel-2);color:var(--muted);font-size:.74rem;cursor:pointer}',
    '#novelasDialog .nvd-audios button.on{background:var(--brand);border-color:var(--brand);color:#fff}',
    '#novelasDialog .nvd-stage{position:relative;flex:1;min-height:200px;background:#000;border-radius:10px;overflow:hidden}',
    '#novelasDialog .nvd-stage video{width:100%;height:100%;display:block;background:#000;object-fit:contain}',
    '#novelasDialog .nvd-spin{position:absolute;inset:0;display:grid;place-items:center;background:rgba(0,0,0,.6);color:var(--text);font-size:.85rem;text-align:center;padding:16px}',
    '#novelasDialog .nvd-spin[hidden]{display:none !important}',
    '#novelasDialog .nvd-spin i{width:26px;height:26px;border-radius:50%;border:3px solid rgba(255,255,255,.2);border-top-color:var(--brand);animation:nvdspin .9s linear infinite;display:block;margin:0 auto 8px}',
    '#novelasDialog .nvd-errbox{max-width:440px;padding:14px 16px;border:1px solid rgba(255,92,92,.45);border-radius:12px;background:rgba(20,10,12,.92);color:var(--text);font-size:.86rem;line-height:1.45;text-align:center}',
    '#novelasDialog .nvd-errbox small{display:block;margin-top:6px;color:var(--muted);font-size:.75rem;word-break:break-word}',
    '#novelasDialog .nvd-errbox button{margin-top:10px}',
    '#novelasDialog .nvd-caption{margin:0;color:var(--muted);font-size:.78rem;flex:0 0 auto}',
    '#novelasDialog .nvd-strip{display:flex;gap:6px;overflow-x:auto;padding-bottom:4px;flex:0 0 auto}',
    '#novelasDialog .nvd-strip button{flex:0 0 auto;min-width:42px;padding:7px 8px;border-radius:8px;border:1px solid var(--line);background:var(--panel-2);color:var(--text);cursor:pointer;font-size:.8rem;font-variant-numeric:tabular-nums}',
    '#novelasDialog .nvd-strip button.on{background:var(--brand);border-color:var(--brand);color:#fff;font-weight:700}',
    /* logs */
    '#novelasDialog .nvd-tabs{display:flex;gap:4px;padding:8px 16px 0;border-bottom:1px solid var(--line);background:var(--bg-2);flex:0 0 auto}',
    '#novelasDialog .nvd-tabs[hidden]{display:none !important}',
    '#novelasDialog .nvd-tab{display:flex;align-items:center;gap:7px;border:1px solid transparent;border-bottom:none;background:transparent;color:var(--muted);padding:7px 14px;border-radius:10px 10px 0 0;cursor:pointer;font-size:.85rem}',
    '#novelasDialog .nvd-tab:hover{color:var(--text)}',
    '#novelasDialog .nvd-tab.on{background:var(--panel);border-color:var(--line);color:var(--text);margin-bottom:-1px;font-weight:600;box-shadow:inset 0 -2px 0 var(--brand)}',
    '#novelasDialog .nvd-dot{width:7px;height:7px;border-radius:50%;background:var(--err);display:inline-block;box-shadow:0 0 0 3px rgba(255,92,92,.18)}',
    '#novelasDialog .nvd-dot[hidden]{display:none !important}',
    '#novelasDialog .nvd-logbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;flex:0 0 auto}',
    '#novelasDialog .nvd-logactions{margin-left:auto;display:flex;gap:8px}',
    '#novelasDialog .nvd-logbar .nvd-chip{font-size:.72rem}',
    '#novelasDialog .nvd-logbar .nvd-chip.on{color:#fff;background:rgba(53,208,127,.18);border-color:rgba(53,208,127,.55)}',
    '#novelasDialog .nvd-loglist{flex:1;min-height:0;overflow:auto;border:1px solid var(--line);border-radius:10px;background:rgba(0,0,0,.28);padding:8px 10px;font:12px/1.5 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}',
    '#novelasDialog .nvd-loglist div{white-space:pre-wrap;word-break:break-word}',
    '#novelasDialog .nvd-loglist .t{color:#6b7385;margin-right:.5rem}',
    '#novelasDialog .nvd-loglist .info{color:#c9d4e3}',
    '#novelasDialog .nvd-loglist .ok{color:#7ee2a8}',
    '#novelasDialog .nvd-loglist .warn{color:#ffd479}',
    '#novelasDialog .nvd-loglist .err{color:#ff8f8f}',
    '#novelasDialog .nvd-skel{aspect-ratio:2/3;border-radius:12px;background:linear-gradient(100deg,var(--panel-2) 30%,#22222f 50%,var(--panel-2) 70%);background-size:200% 100%;animation:nvdshimmer 1.2s infinite}',
    '#novelasDialog .nvd-hide{display:none !important}',
    '@keyframes nvdspin{to{transform:rotate(360deg)}}',
    '@keyframes nvdshimmer{to{background-position:-200% 0}}',
    '@media (max-width:640px){',
    '  #novelasDialog{width:100vw;max-width:100vw;height:100dvh;max-height:100dvh;border-radius:0;margin:0}',
    '  #novelasDialog .nvd-wrap{height:100dvh}',
    '  #novelasDialog .nvd-grid{grid-template-columns:repeat(auto-fill,minmax(102px,1fr));gap:9px}',
    '  #novelasDialog .nvd-hero .nvd-hposter{flex-basis:92px;width:92px}',
    '  #novelasDialog .nvd-eps{grid-template-columns:repeat(auto-fill,minmax(54px,1fr))}',
    '  #novelasDialog .nvd-head{padding:10px 12px}',
    '  #novelasDialog .nvd-search{padding:10px 12px}',
    '  #novelasDialog .nvd-view{padding:10px 12px 12px}',
    '  #novelasDialog .nvd-watch{padding:8px 10px 10px}',
    '  #novelasDialog .nvd-note,#novelasDialog .nvd-banner{margin-left:12px;margin-right:12px}',
    '  #novelasDialog .nvd-pub b{display:none}',
    '  #novelasDialog .nvd-logactions{margin-left:0;width:100%}',
    '  #novelasDialog .nvd-logactions button{flex:1}',
    '}'
  ].join('\n');

  var dlg, bodyEl, noteEl, bannerEl, searchRow, searchInput, subEl, pubInput;
  var tabsEl, tabCatalog, tabLogs, logDot;
  var viewGrid, viewDetail, viewWatch, viewLogs;
  var gridEl, moreEl, detailEl, watchEl, logListEl, logBarEl;
  var playerEl, audioBox, captionEl, stripEl;
  var hls = null;

  var state = {
    view: 'grid', page: 1, hasMore: false, query: '', busy: false,
    novel: null, season: 1, episode: null, audio: 'dub', audios: [],
    site: null, cfg: null, retried: false,
    logTimer: 0, logLoaded: false
  };

  function setNote(text, kind) {
    noteEl.textContent = text || '';
    noteEl.className = 'nvd-note' + (kind ? ' ' + kind : '');
  }

  /* ---------------- construção ---------------- */

  function build() {
    if (dlg) return;

    var style = el('style');
    style.textContent = CSS;
    document.head.appendChild(style);

    dlg = el('dialog', 'cfg');
    dlg.id = 'novelasDialog';
    var wrap = el('div', 'nvd-wrap');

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

    // Abas (admin): Catálogo x Logs. Ficam no topo, sem esconder nada no rodapé.
    tabsEl = el('div', 'nvd-tabs admin-only');
    tabCatalog = el('button', 'nvd-tab on');
    tabCatalog.type = 'button';
    tabCatalog.appendChild(document.createTextNode('Catálogo'));
    tabCatalog.addEventListener('click', function () { selectTab('catalog'); });
    tabLogs = el('button', 'nvd-tab');
    tabLogs.type = 'button';
    tabLogs.title = 'Ver o passo a passo da resolução (admin)';
    tabLogs.appendChild(document.createTextNode('Logs'));
    logDot = el('i', 'nvd-dot');
    logDot.hidden = true;
    tabLogs.appendChild(logDot);
    tabLogs.addEventListener('click', function () { selectTab('logs'); });
    tabsEl.appendChild(tabCatalog);
    tabsEl.appendChild(tabLogs);

    searchRow = el('div', 'nvd-search');
    searchRow.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15.5 14h-.79l-.28-.27A6.47 6.47 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14"/></svg>';
    searchInput = el('input');
    searchInput.type = 'search';
    searchInput.placeholder = 'Buscar novela…';
    searchInput.setAttribute('aria-label', 'Buscar novela');
    searchRow.appendChild(searchInput);
    var clear = el('button', '', '✕');
    clear.type = 'button';
    clear.setAttribute('aria-label', 'Limpar busca');
    clear.addEventListener('click', function () { searchInput.value = ''; searchInput.focus(); loadList(1); });
    searchRow.appendChild(clear);

    bodyEl = el('div', 'nvd-body');
    noteEl = el('p', 'nvd-note');
    noteEl.setAttribute('role', 'status');
    bannerEl = el('div', 'nvd-banner admin-only');
    bannerEl.hidden = true;
    bodyEl.appendChild(bannerEl);
    bodyEl.appendChild(noteEl);

    // grade
    viewGrid = el('section', 'nvd-view nvd-scroll');
    viewGrid.id = 'nvdViewGrid';
    gridEl = el('div', 'nvd-grid');
    moreEl = el('button', 'nvd-more', 'Carregar mais');
    moreEl.type = 'button';
    moreEl.hidden = true;
    viewGrid.appendChild(gridEl);
    viewGrid.appendChild(moreEl);

    // novela
    viewDetail = el('section', 'nvd-view nvd-scroll');
    viewDetail.id = 'nvdViewDetail';
    viewDetail.hidden = true;
    detailEl = viewDetail;

    // assistindo
    viewWatch = el('section', 'nvd-view nvd-watch');
    viewWatch.id = 'nvdViewWatch';
    viewWatch.hidden = true;
    watchEl = viewWatch;

    // logs (tela cheia dentro do painel)
    viewLogs = el('section', 'nvd-view nvd-logs');
    viewLogs.id = 'nvdViewLogs';
    viewLogs.hidden = true;
    logBarEl = el('div', 'nvd-logbar');
    logListEl = el('div', 'nvd-loglist');
    viewLogs.appendChild(logBarEl);
    viewLogs.appendChild(logListEl);

    bodyEl.appendChild(viewGrid);
    bodyEl.appendChild(viewDetail);
    bodyEl.appendChild(viewWatch);
    bodyEl.appendChild(viewLogs);

    wrap.appendChild(head);
    wrap.appendChild(tabsEl);
    wrap.appendChild(searchRow);
    wrap.appendChild(bodyEl);
    dlg.appendChild(wrap);
    document.body.appendChild(dlg);

    dlg.addEventListener('click', function (e) { if (e.target === dlg) dlg.close(); });
    dlg.addEventListener('close', function () { stopPlayback(); stopLogTimer(); });

    var timer = null;
    searchInput.addEventListener('input', function () {
      clearTimeout(timer);
      var q = searchInput.value.trim();
      timer = setTimeout(function () { if (q) runSearch(q); else loadList(1); }, 350);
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
    showView('grid');
  }

  function showView(name) {
    var prev = state.view;
    if (name !== 'logs') state.lastContent = name;
    state.view = name;
    viewGrid.hidden = name !== 'grid';
    viewDetail.hidden = name !== 'detail';
    viewWatch.hidden = name !== 'watch';
    viewLogs.hidden = name !== 'logs';
    searchRow.hidden = name !== 'grid';
    if (name === 'logs' && prev === 'watch') {
      // Vindo do player: pausa (não destrói), para voltar no mesmo ponto.
      var v = document.getElementById('nvdVideo');
      if (v && !v.paused) { try { v.pause(); } catch (e) { /* sem mídia */ } state.resumeOnReturn = true; }
    } else if (name !== 'watch') {
      stopPlayback();
    }
    if (tabsEl) {
      tabCatalog.classList.toggle('on', name !== 'logs');
      tabLogs.classList.toggle('on', name === 'logs');
    }
    if (name === 'logs') { startLogTimer(); loadLog(); }
    else stopLogTimer();
    if (bannerEl && state.site) paintBanner();
  }

  function selectTab(which) {
    if (which === 'logs') { showView('logs'); return; }
    var back = state.lastContent && state.lastContent !== 'logs' ? state.lastContent : 'grid';
    showView(back);
    if (back === 'watch' && state.resumeOnReturn) {
      state.resumeOnReturn = false;
      var v = document.getElementById('nvdVideo');
      if (v && v.src) { v.play().catch(function () { /* usuário aperta play */ }); }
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
    state.page = page || 1;
    state.hasMore = false;
    showView('grid');
    moreEl.hidden = true;
    setNote('Carregando novelas…');
    if (state.page === 1) skeletons(12);
    api('/api/novelas/list?page=' + state.page).then(function (d) {
      state.page = d.page || state.page;
      state.hasMore = !!d.hasMore;
      cards(d.items || [], state.page > 1);
      moreEl.hidden = !state.hasMore;
      setNote('');
      if (subEl) subEl.textContent = 'Catálogo · ' + (d.items || []).length + ' nesta página';
    }).catch(function (err) {
      gridEl.textContent = '';
      setNote(err.message, 'err');
    });
  }

  function runSearch(q) {
    state.query = q;
    state.hasMore = false;
    showView('grid');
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

  /* ---------------- novela ---------------- */

  function openNovel(slug) {
    setNote('Abrindo novela…');
    api('/api/novelas/novela?slug=' + encodeURIComponent(slug)).then(function (d) {
      state.novel = d;
      state.season = d.seasons && d.seasons.length ? d.seasons[0].season : 1;
      state.episode = null;
      state.audios = [];
      state.audio = 'dub';
      renderDetail();
      showView('detail');
      setNote('');
      if (subEl) subEl.textContent = d.title;
    }).catch(function (err) { setNote(err.message, 'err'); });
  }

  function renderDetail() {
    var d = state.novel;
    if (!d) return;
    detailEl.textContent = '';

    var back = el('button', 'nvd-back', '← Voltar para as novelas');
    back.type = 'button';
    back.addEventListener('click', function () {
      showView('grid');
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
    info.appendChild(chips);
    if (d.sinopse) info.appendChild(el('p', 'nvd-syn', d.sinopse));
    hero.appendChild(info);
    detailEl.appendChild(hero);

    if ((d.seasons || []).length > 1) {
      var seasons = el('div', 'nvd-seasons');
      d.seasons.forEach(function (s) {
        var b = el('button', state.season === s.season ? 'on' : '', 'Temporada ' + s.season);
        b.type = 'button';
        b.addEventListener('click', function () { state.episode = null; state.season = s.season; renderDetail(); });
        seasons.appendChild(b);
      });
      detailEl.appendChild(seasons);
    }

    var eps = el('div', 'nvd-eps');
    var season = (d.seasons || []).filter(function (s) { return s.season === state.season; })[0];
    var list = (season && season.episodes) || [];
    if (!list.length) eps.appendChild(el('p', 'nvd-note', 'Nenhum episódio nesta temporada.'));
    list.forEach(function (ep) {
      var b = el('button', '', String(ep.episode));
      b.type = 'button';
      b.title = ep.title || ('Episódio ' + ep.episode);
      b.addEventListener('click', function () { play(ep.episode); });
      eps.appendChild(b);
    });
    detailEl.appendChild(eps);
  }

  /* ---------------- assistindo ---------------- */

  function buildWatch() {
    watchEl.textContent = '';

    var top = el('div', 'nvd-watch-top');
    var back = el('button', 'nvd-back', '← Episódios');
    back.type = 'button';
    back.style.margin = '0';
    back.addEventListener('click', function () { showView('detail'); });
    top.appendChild(back);
    var title = el('b', '');
    title.id = 'nvdWatchTitle';
    top.appendChild(title);
    audioBox = el('div', 'nvd-audios');
    audioBox.id = 'nvdAudios';
    top.appendChild(audioBox);
    watchEl.appendChild(top);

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
    watchEl.appendChild(stage);

    captionEl = el('p', 'nvd-caption', '');
    captionEl.id = 'nvdCaption';
    watchEl.appendChild(captionEl);

    stripEl = el('div', 'nvd-strip');
    stripEl.id = 'nvdStrip';
    watchEl.appendChild(stripEl);
  }

  function paintStrip() {
    if (!stripEl) return;
    stripEl.textContent = '';
    var d = state.novel;
    if (!d) return;
    var season = (d.seasons || []).filter(function (s) { return s.season === state.season; })[0];
    (season && season.episodes ? season.episodes : []).forEach(function (ep) {
      var b = el('button', ep.episode === state.episode ? 'on' : '', String(ep.episode));
      b.type = 'button';
      b.title = ep.title || ('Episódio ' + ep.episode);
      b.addEventListener('click', function () { play(ep.episode); });
      stripEl.appendChild(b);
    });
    var active = stripEl.querySelector('button.on');
    if (active && active.scrollIntoView) active.scrollIntoView({ block: 'nearest', inline: 'center' });
  }

  function paintAudios() {
    if (!audioBox) return;
    audioBox.textContent = '';
    if (state.audios.length < 2) return;
    state.audios.forEach(function (a) {
      var b = el('button', a.type === (state.audio === 'orig' ? 2 : 1) ? 'on' : '', a.label);
      b.type = 'button';
      b.addEventListener('click', function () { state.audio = a.type === 2 ? 'orig' : 'dub'; play(state.episode); });
      audioBox.appendChild(b);
    });
  }

  function setSpin(on, text) {
    var spin = document.getElementById('nvdSpin');
    if (!spin) return;
    spin.hidden = !on;
    if (!on) return;
    spin.textContent = '';
    spin.appendChild(el('i'));
    spin.appendChild(el('div', '', text || 'Abrindo episódio…'));
  }

  function showError(text, detail, retry) {
    var spin = document.getElementById('nvdSpin');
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

  function play(episode, options) {
    options = options || {};
    stopPlayback();
    state.episode = episode;
    state.retried = !!options.retry;
    if (!viewWatch.firstChild) buildWatch();
    showView('watch');
    // showView('watch') não deve destruir o player que acabamos de criar
    state.view = 'watch';
    paintStrip();
    document.getElementById('nvdWatchTitle').textContent = 'T' + state.season + ' · E' + episode;
    if (captionEl) captionEl.textContent = '';
    paintAudios();
    setSpin(true, 'Abrindo episódio ' + episode + '…');

    var d = state.novel;
    var url = '/api/novelas/stream?slug=' + encodeURIComponent(d.slug) + '&s=' + state.season + '&e=' + episode + '&audio=' + state.audio;
    if (options.retry) url += '&nocache=1';
    api(url).then(function (out) {
      state.audios = out.audios || [];
      state.lastVia = out.via || '';
      try { state.lastUrlHost = new URL(out.url).host; } catch (e) { state.lastUrlHost = ''; }
      paintAudios();
      if (captionEl) captionEl.textContent = (out.title ? out.title + ' · ' : '') + (out.audio || '');
      if (out.warning) setNote(out.warning, 'err');
      attach(out.url);
    }).catch(function (err) {
      showError(err.message, isAdmin() && err.reason ? 'Detalhe (admin): ' + err.reason : '', function () { play(episode, { retry: true }); });
      report('abrir', err.message + (err.reason ? ' | ' + err.reason : ''));
      if (logDot) logDot.hidden = false;
    });
  }

  function attach(url) {
    var video = document.getElementById('nvdVideo');
    var Hls = window.Hls;
    if (Hls && Hls.isSupported()) {
      hls = new Hls({ enableWorker: true, lowLatencyMode: false });
      hls.on(Hls.Events.ERROR, function (evt, data) {
        if (!data || !data.fatal) return;
        var why = data.details || data.type || 'erro';
        // Erro de rede na playlist: tenta UMA vez de novo, sem cache (o nó/Render pode ter mudado).
        if (!state.retried && /manifest|levelLoad|network/i.test(why)) {
          report('player', why + ' (retry)');
          play(state.episode, { retry: true });
          return;
        }
        var diag = [why, state.lastVia ? 'via ' + state.lastVia : '', state.lastUrlHost || ''].filter(Boolean).join(' · ');
        showError('Não consegui tocar este episódio agora.', isAdmin() ? 'Detalhe (admin): ' + diag : '', function () { play(state.episode, { retry: true }); });
        report('player', why);
        if (logDot) logDot.hidden = false;
      });
      hls.on(Hls.Events.MANIFEST_PARSED, function () { setSpin(false); });
      hls.loadSource(url);
      hls.attachMedia(video);
      video.play().then(function () { setSpin(false); }).catch(function () {
        setSpin(false);
        if (captionEl) captionEl.textContent = 'Toque no play para começar.';
      });
      setTimeout(function () {
        var spin = document.getElementById('nvdSpin');
        if (spin && !spin.querySelector('.nvd-errbox')) setSpin(false);
      }, 12000);
      return;
    }
    video.src = url;
    video.play().then(function () { setSpin(false); }).catch(function () {
      setSpin(false);
      if (captionEl) captionEl.textContent = 'Toque no play para começar.';
    });
  }

  function stopPlayback() {
    if (hls) { try { hls.destroy(); } catch (e) { /* já morreu */ } hls = null; }
    var video = document.getElementById('nvdVideo');
    if (video) {
      try { video.pause(); } catch (e) { /* sem mídia */ }
      video.removeAttribute('src');
      try { video.load(); } catch (e) { /* sem mídia */ }
    }
    setSpin(false);
  }

  function report(stage, message) {
    var d = state.novel;
    if (!d) return;
    api('/api/novelas/report', {
      method: 'POST',
      body: JSON.stringify({
        slug: d.slug, s: state.season, e: state.episode, stage: stage,
        message: String(message || '').slice(0, 180), via: state.lastVia || ''
      })
    }).catch(function () { /* relato é opcional */ });
  }

  /* ---------------- admin ---------------- */

  function loadSiteState() {
    api('/api/site/admin').then(function (d) {
      state.site = d;
      pubInput.checked = !!(d.novelas && d.novelas.on);
      if (subEl) subEl.textContent = pubInput.checked ? 'Pública · visível no menu' : 'Só admin · aba escondida dos visitantes';
      paintBanner();
    }).catch(function () { /* sem admin: esconde o switch pelo CSS */ });
  }

  function paintBanner() {
    if (!bannerEl) return;
    var off = state.site && state.site.novelas && !state.site.novelas.on;
    var noNode = state.cfg && state.cfg.admin && !state.cfg.node && !state.cfg.renderAllowed;
    bannerEl.hidden = state.view !== 'grid' || (!off && !noNode);
    bannerEl.textContent = '';
    if (off) {
      bannerEl.appendChild(el('span', '', '👀 Esta aba está visível só para você.'));
      var b = el('button', 'ghost', 'Tornar pública');
      b.type = 'button';
      b.addEventListener('click', function () { pubInput.checked = true; togglePublic(); });
      bannerEl.appendChild(b);
      return;
    }
    if (noNode && !off) bannerEl.appendChild(el('span', '', '⚠ Sem nó do AdFallback: os visitantes não conseguem tocar (só você, pelo Render).'));
  }

  function togglePublic() {
    if (!state.site) { pubInput.checked = !pubInput.checked; setNote('Não consegui falar com o servidor.', 'err'); return; }
    var on = pubInput.checked;
    pubInput.disabled = true;
    api('/api/site/set', {
      method: 'POST',
      body: JSON.stringify({ maintenance: state.site.maintenance, moved: state.site.moved, novelas: { on: on } })
    }).then(function (out) {
      state.site = out;
      pubInput.checked = !!(out.novelas && out.novelas.on);
      if (subEl) subEl.textContent = pubInput.checked ? 'Pública · visível no menu' : 'Só admin · aba escondida dos visitantes';
      setNote(pubInput.checked ? 'Pronto: a aba Novelas agora aparece para os visitantes.' : 'Pronto: a aba Novelas está escondida para os visitantes.', 'ok');
      paintBanner();
    }).catch(function (err) {
      pubInput.checked = !on;
      setNote('Não consegui salvar: ' + err.message, 'err');
    }).then(function () { pubInput.disabled = false; });
  }

  /* ---------------- logs ---------------- */



  function paintLogBar(d) {
    logBarEl.textContent = '';
    var chips = [
      { text: d.node ? 'nó do AdFallback: ativo' : 'nó do AdFallback: desligado', on: !!d.node },
      { text: d.renderAllowed ? 'vídeo no Render: liberado' : 'vídeo no Render: bloqueado', on: !!d.renderAllowed }
    ];
    if (d.rateLimit && d.rateLimit.seconds > 0) chips.push({ text: 'pausa da origem: ' + d.rateLimit.seconds + 's', on: false, warn: true });
    chips.forEach(function (c) {
      var chip = el('span', 'nvd-chip' + (c.on ? ' on' : ''), c.text);
      if (c.warn) chip.style.color = 'var(--warn)';
      logBarEl.appendChild(chip);
    });
    var acts = el('div', 'nvd-logactions');
    var refresh = el('button', 'ghost', '⟳ Atualizar');
    refresh.type = 'button';
    refresh.addEventListener('click', loadLog);
    acts.appendChild(refresh);
    var clear = el('button', 'ghost', 'Limpar');
    clear.type = 'button';
    clear.addEventListener('click', function () { api('/api/admin/novelas/log/clear', { method: 'POST' }).then(loadLog); });
    acts.appendChild(clear);
    logBarEl.appendChild(acts);
  }

  function loadLog() {
    api('/api/admin/novelas/log?limit=150').then(function (d) {
      logListEl.textContent = '';
      paintLogBar({ node: state.cfg && state.cfg.node, renderAllowed: state.cfg && state.cfg.renderAllowed, rateLimit: d.rateLimit });
      var items = (d.items || []).slice().reverse();
      var hasProblem = items.slice(0, 40).some(function (i) { return i.level === 'err' || i.level === 'warn'; });
      if (logDot) logDot.hidden = !hasProblem || state.view === 'logs';
      if (!items.length) { logListEl.textContent = 'Nada registrado ainda. Abra um episódio para ver os passos aqui.'; return; }
      items.forEach(function (item) {
        var row = el('div');
        row.appendChild(el('span', 't', new Date(item.t).toLocaleTimeString('pt-BR')));
        row.appendChild(el('span', item.level, '[' + item.step + '] '));
        row.appendChild(document.createTextNode(item.message));
        logListEl.appendChild(row);
      });
      logListEl.scrollTop = 0;
    }).catch(function (err) { logListEl.textContent = 'Não consegui ler os logs: ' + err.message; });
  }

  function startLogTimer() {
    stopLogTimer();
    state.logTimer = setInterval(function () { if (dlg.open && state.view === 'logs') loadLog(); }, 4000);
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
    if (isAdmin()) loadLog(); // já calcula o pontinho de erro na aba Logs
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
