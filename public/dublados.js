/*
 * fdsFlix · aba "Dublados" (em teste)
 *
 * Grade = populares do TMDB. Ao abrir um filme, o servidor procura no RedeCanais
 * (slug + API do Dooplay) e devolve os servidores. Nesta versão os players tocam
 * no iframe do site (os seis bloqueiam extração: Turnstile, auth, token preso ao IP).
 *
 * Admin liga/desliga a aba no cabeçalho (e em Site → "Aba Dublados"). Logs no botão
 * "Logs" (mesmo /api/admin/novelas/log, que já mostra os passos com prefixo [dub]).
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
          throw err;
        }
        return d;
      });
    }).catch(function (err) {
      if (err && !err.status && (err.name === 'TypeError' || /networkerror|failed to fetch/i.test(err.message || ''))) {
        throw new Error('Falha de conexão. Tente de novo.');
      }
      throw err;
    });
  }

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  var CSS = [
    '#dubladosDialog{width:min(1040px,calc(100vw - 1.5rem));max-width:1040px;padding:0;border-radius:16px;overflow:hidden}',
    '#dubladosDialog .dub-wrap{display:flex;flex-direction:column;height:min(90vh,880px)}',
    '#dubladosDialog .dub-head{display:flex;align-items:center;gap:12px;padding:12px 16px;border-bottom:1px solid var(--line);background:linear-gradient(180deg,rgba(255,255,255,.03),transparent);flex:0 0 auto}',
    '#dubladosDialog .dub-head h3{margin:0;font-size:1.12rem}',
    '#dubladosDialog .dub-sub{font-size:.75rem;color:var(--muted);margin-top:1px}',
    '#dubladosDialog .dub-actions{margin-left:auto;display:flex;align-items:center;gap:8px}',
    '#dubladosDialog .dub-pub{display:flex;align-items:center;gap:8px;font-size:.78rem;color:var(--muted);cursor:pointer;user-select:none;padding:5px 10px;border:1px solid var(--line);border-radius:999px;background:var(--panel-2)}',
    '#dubladosDialog .dub-pub input{position:absolute;opacity:0;width:1px;height:1px}',
    '#dubladosDialog .dub-pub i{width:30px;height:16px;border-radius:999px;background:#3a3a4c;position:relative;transition:background .18s}',
    '#dubladosDialog .dub-pub i:after{content:"";position:absolute;top:2px;left:2px;width:12px;height:12px;border-radius:50%;background:#fff;transition:transform .18s}',
    '#dubladosDialog .dub-pub input:checked + i{background:var(--ok)}',
    '#dubladosDialog .dub-pub input:checked + i:after{transform:translateX(14px)}',
    '#dubladosDialog .dub-search{display:flex;align-items:center;gap:8px;padding:10px 16px;border-bottom:1px solid var(--line);background:var(--bg-2);flex:0 0 auto}',
    '#dubladosDialog .dub-search input{flex:1;min-width:0;background:var(--panel);border:1px solid var(--line);border-radius:999px;color:var(--text);padding:9px 14px;font-size:.9rem;outline:none}',
    '#dubladosDialog .dub-search input:focus{border-color:var(--brand)}',
    '#dubladosDialog .dub-note{margin:10px 16px 0;font-size:.8rem;color:var(--muted)}',
    '#dubladosDialog .dub-note:empty{display:none}',
    '#dubladosDialog .dub-note.err{color:var(--err)}',
    '#dubladosDialog .dub-note.ok{color:var(--ok)}',
    '#dubladosDialog .dub-body{flex:1;min-height:0;overflow:auto;padding:12px 16px 16px}',
    '#dubladosDialog .dub-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(118px,1fr));gap:12px}',
    '#dubladosDialog .dub-grid[hidden]{display:none !important}',
    '#dubladosDialog .dub-card{background:var(--panel-2);border:1px solid var(--line);border-radius:12px;overflow:hidden;cursor:pointer;transition:transform .16s,border-color .16s}',
    '#dubladosDialog .dub-card:hover{transform:translateY(-3px);border-color:var(--brand)}',
    '#dubladosDialog .dub-card img{width:100%;aspect-ratio:2/3;object-fit:cover;display:block;background:#0a0a10}',
    '#dubladosDialog .dub-card b{display:block;font-size:.77rem;line-height:1.25;padding:7px 8px;font-weight:600;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;min-height:2.6em}',
    '#dubladosDialog .dub-more{display:block;margin:14px auto 2px;padding:9px 18px;border-radius:999px;border:1px solid var(--line);background:var(--panel-2);color:var(--text);cursor:pointer;font-size:.84rem}',
    '#dubladosDialog .dub-more[hidden]{display:none !important}',
    '#dubladosDialog .dub-hero{display:flex;gap:14px;align-items:flex-start;margin-bottom:12px}',
    '#dubladosDialog .dub-hero img{width:104px;aspect-ratio:2/3;object-fit:cover;border-radius:10px;border:1px solid var(--line)}',
    '#dubladosDialog .dub-hero h4{margin:0 0 6px;font-size:1.05rem}',
    '#dubladosDialog .dub-chips{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px}',
    '#dubladosDialog .dub-chip{font-size:.72rem;padding:3px 9px;border-radius:999px;background:var(--panel-2);border:1px solid var(--line);color:var(--muted)}',
    '#dubladosDialog .dub-chip.dub{color:#fff;background:rgba(53,208,127,.16);border-color:rgba(53,208,127,.5)}',
    '#dubladosDialog .dub-sectitle{margin:14px 0 4px;font-size:.82rem;color:var(--muted)}',
    '#dubladosDialog .dub-servers{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0}',
    '#dubladosDialog .dub-servers button{padding:8px 12px;border-radius:9px;border:1px solid var(--line);background:var(--panel-2);color:var(--text);cursor:pointer;font-size:.82rem}',
    '#dubladosDialog .dub-servers button.on{background:var(--brand);border-color:var(--brand);color:#fff;font-weight:600}',
    '#dubladosDialog .dub-frame{position:relative;width:100%;aspect-ratio:16/9;background:#000;border-radius:12px;overflow:hidden;border:1px solid var(--line)}',
    '#dubladosDialog .dub-frame iframe{position:absolute;inset:0;width:100%;height:100%;border:0}',
    '#dubladosDialog .dub-frame .dub-wait{position:absolute;inset:0;display:grid;place-items:center;color:var(--muted);font-size:.85rem;background:#000}',
    '#dubladosDialog .dub-back{background:transparent;border:0;color:var(--muted);cursor:pointer;font-size:.85rem;padding:2px 0;margin-bottom:10px}',
    '#dubladosDialog .dub-back:hover{color:var(--text)}',
    '#dubladosDialog .dub-logs{margin-top:12px;border:1px solid var(--line);border-radius:10px;background:var(--bg-2);padding:8px 10px;max-height:200px;overflow:auto;font:12px/1.5 ui-monospace,Menlo,Consolas,monospace}',
    '#dubladosDialog .dub-logs[hidden]{display:none !important}',
    '#dubladosDialog .dub-logs .t{color:#6b7385;margin-right:.5rem}',
    '#dubladosDialog .dub-logs .warn{color:#ffd479}',
    '#dubladosDialog .dub-logs .err{color:#ff8f8f}',
    '#dubladosDialog .dub-logs .ok{color:#7ee2a8}',
    '@media (max-width:640px){',
    '  #dubladosDialog{width:100vw;max-width:100vw;height:100dvh;max-height:100dvh;border-radius:0;margin:0}',
    '  #dubladosDialog .dub-wrap{height:100dvh}',
    '  #dubladosDialog .dub-grid{grid-template-columns:repeat(auto-fill,minmax(100px,1fr));gap:9px}',
    '  #dubladosDialog .dub-head{padding:10px 12px}',
    '  #dubladosDialog .dub-body{padding:10px 12px 12px}',
    '}'
  ].join('\n');

  var dlg, gridEl, detailEl, noteEl, subEl, pubInput, moreEl, logsEl, frameBox;
  var state = { page: 1, hasMore: false, site: null, busy: false, current: null, server: null, logs: false, timer: 0 };

  function setNote(text, kind) {
    noteEl.textContent = text || '';
    noteEl.className = 'dub-note' + (kind ? ' ' + kind : '');
  }

  function build() {
    if (dlg) return;
    var style = el('style');
    style.textContent = CSS;
    document.head.appendChild(style);

    dlg = el('dialog', 'cfg');
    dlg.id = 'dubladosDialog';
    var wrap = el('div', 'dub-wrap');

    var head = el('div', 'dub-head');
    var box = el('div');
    box.appendChild(el('h3', '', 'Dublados'));
    subEl = el('div', 'dub-sub', 'Filmes dublados (RedeCanais) · em teste');
    box.appendChild(subEl);
    head.appendChild(box);

    var actions = el('div', 'dub-actions');

    var logsBtn = el('button', 'ghost admin-only', 'Logs');
    logsBtn.type = 'button';
    logsBtn.addEventListener('click', toggleLogs);
    actions.appendChild(logsBtn);

    var pub = el('label', 'dub-pub admin-only');
    pub.title = 'Mostrar a aba Dublados para os visitantes';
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

    var search = el('div', 'dub-search');
    var input = el('input');
    input.type = 'search';
    input.placeholder = 'Buscar filme ou colar link do RedeCanais…';
    input.setAttribute('aria-label', 'Buscar filme');
    search.appendChild(input);
    var searchTimer = null;
    input.addEventListener('input', function () {
      clearTimeout(searchTimer);
      var q = input.value.trim();
      searchTimer = setTimeout(function () {
        if (!q) loadPage(1);
        else if (/^https?:\/\//i.test(q)) openLink(q);
        else runSearch(q);
      }, 400);
    });

    noteEl = el('p', 'dub-note');
    noteEl.setAttribute('role', 'status');
    var body = el('div', 'dub-body');
    gridEl = el('div', 'dub-grid');
    moreEl = el('button', 'dub-more', 'Carregar mais');
    moreEl.type = 'button';
    moreEl.hidden = true;
    moreEl.addEventListener('click', function () { loadPage(state.page + 1); });
    detailEl = el('div');
    detailEl.hidden = true;
    logsEl = el('div', 'dub-logs admin-only');
    logsEl.hidden = true;

    body.appendChild(gridEl);
    body.appendChild(moreEl);
    body.appendChild(detailEl);
    body.appendChild(logsEl);

    wrap.appendChild(head);
    wrap.appendChild(search);
    wrap.appendChild(noteEl);
    wrap.appendChild(body);
    dlg.appendChild(wrap);
    document.body.appendChild(dlg);

    dlg.addEventListener('click', function (e) { if (e.target === dlg) dlg.close(); });
    dlg.addEventListener('close', function () { stopLogs(); });
    if (isAdmin()) loadSiteState();
  }

  function paintCard(item) {
    var card = el('div', 'dub-card');
    var img = el('img');
    img.loading = 'lazy';
    img.src = item.poster || '';
    img.alt = item.title;
    img.addEventListener('error', function () { img.style.visibility = 'hidden'; });
    card.appendChild(img);
    card.appendChild(el('b', '', item.title + (item.year ? ' (' + item.year + ')' : '')));
    card.addEventListener('click', function () { openMovie(item); });
    gridEl.appendChild(card);
  }

  function loadPage(page) {
    if (state.busy) return;
    state.busy = true;
    detailEl.hidden = true;
    detailEl.textContent = '';
    gridEl.hidden = false;
    if (page === 1) gridEl.textContent = '';
    setNote('Carregando filmes…');
    api('/api/dublados/list?page=' + page).then(function (d) {
      state.page = d.page || page;
      state.hasMore = !!d.hasMore;
      (d.items || []).forEach(paintCard);
      moreEl.hidden = !state.hasMore;
      setNote('');
      if (subEl) subEl.textContent = 'Populares · ' + gridEl.children.length + ' filmes';
    }).catch(function (err) { setNote(err.message, 'err'); })
      .then(function () { state.busy = false; });
  }

  function runSearch(q) {
    setNote('Buscando "' + q + '"…');
    gridEl.hidden = false;
    gridEl.textContent = '';
    detailEl.hidden = true;
    detailEl.textContent = '';
    moreEl.hidden = true;
    api('/api/search?q=' + encodeURIComponent(q)).then(function (d) {
      var items = (d.results || []).filter(function (r) { return r.type === 'movie' && r.id; }).map(function (r) {
        return {
          id: Number(r.id),
          title: String(r.title || ''),
          year: Number(r.year) || 0,
          poster: r.poster ? ('https://image.tmdb.org/t/p/w342' + r.poster) : '',
          overview: String(r.overview || '')
        };
      });
      items.forEach(paintCard);
      setNote(items.length ? '' : 'Nada encontrado para "' + q + '".');
      if (subEl) subEl.textContent = 'Busca · ' + items.length + ' filme(s)';
    }).catch(function (err) { setNote(err.message, 'err'); });
  }

  function showFilm(data) {
    setNote('');
    gridEl.hidden = true;
    moreEl.hidden = true;
    detailEl.hidden = false;
    detailEl.textContent = '';
    var filmTitle = String(data.title || 'Filme').replace(/\s*\(\d{4}\)\s*$/, '');
    if (subEl) subEl.textContent = filmTitle + (data.year ? ' (' + data.year + ')' : '');

    var back = el('button', 'dub-back', '← Voltar');
    back.type = 'button';
    back.addEventListener('click', function () { detailEl.hidden = true; detailEl.textContent = ''; gridEl.hidden = false; moreEl.hidden = !state.hasMore; setNote(''); });
    detailEl.appendChild(back);

    var hero = el('div', 'dub-hero');
    var img = el('img');
    img.src = data.poster || '';
    img.alt = data.title || '';
    hero.appendChild(img);
    var info = el('div');
    info.appendChild(el('h4', '', filmTitle + (data.year ? ' (' + data.year + ')' : '')));
    var chips = el('div', 'dub-chips');
    chips.appendChild(el('span', 'dub-chip', 'Filme'));
    chips.appendChild(el('span', 'dub-chip', 'RedeCanais'));
    info.appendChild(chips);
    if (data.overview) {
      var syn = el('p', '', data.overview);
      syn.style.cssText = 'margin:0;color:var(--muted);font-size:.84rem;line-height:1.5;max-height:5.4em;overflow:auto';
      info.appendChild(syn);
    }
    hero.appendChild(info);
    detailEl.appendChild(hero);

    if (data.id) {
      detailEl.appendChild(el('div', 'dub-sectitle', 'Direto no fdsFlix (extraído do player, dublado)'));
      var exBox = el('div', 'dub-servers');
      var exBtn = el('button', '', '▶ Tocar dublado (extraído)');
      exBtn.type = 'button';
      exBtn.style.background = 'var(--brand)';
      exBtn.style.borderColor = 'var(--brand)';
      exBtn.style.color = '#fff';
      exBtn.addEventListener('click', function () { playExtracted(data, exBtn); });
      exBox.appendChild(exBtn);
      detailEl.appendChild(exBox);
    }

    detailEl.appendChild(el('div', 'dub-sectitle', 'RedeCanais · players do site (podem pedir verificação)'));
    var serversBox = el('div', 'dub-servers');
    serversBox.id = 'dubServers';
    detailEl.appendChild(serversBox);

    // Torrents: o fallback do projeto. Trackers PT-BR indexam releases "Dublado".
    detailEl.appendChild(el('div', 'dub-sectitle', 'Torrent dublado (P2P — não usa nuvem)'));
    var torBox = el('div', 'dub-servers');
    torBox.id = 'dubTorrents';
    var torBtn = el('button', '', '🔎 Buscar torrents dublados');
    torBtn.type = 'button';
    torBtn.addEventListener('click', function () { loadTorrents(data, torBtn, torBox); });
    torBox.appendChild(torBtn);
    detailEl.appendChild(torBox);

    var webTitle = el('div', 'dub-sectitle', 'Outras fontes (busca na web)…');
    webTitle.id = 'dubWebTitle';
    detailEl.appendChild(webTitle);
    var webBox = el('div', 'dub-servers');
    webBox.id = 'dubWebServers';
    detailEl.appendChild(webBox);

    frameBox = el('div', 'dub-frame');
    frameBox.appendChild(el('div', 'dub-wait', 'Escolha um servidor acima'));
    detailEl.appendChild(frameBox);

    (data.servers || []).forEach(function (s) {
      var b = el('button', '', s.label);
      b.type = 'button';
      b.title = (s.dub ? 'Dublado' : 'Legendado') + ' · ' + s.url;
      b.addEventListener('click', function () { playServer(s, b); });
      serversBox.appendChild(b);
    });
    if (!(data.servers || []).length) setNote('O RedeCanais não devolveu servidores para este filme.', 'err');
    loadWeb(data);
  }

  function fmtSize(n) {
    const v = Number(n) || 0;
    if (!v) return '';
    if (v > 1024 * 1024 * 1024) return (v / (1024 * 1024 * 1024)).toFixed(1) + ' GB';
    return Math.round(v / (1024 * 1024)) + ' MB';
  }

  function loadTorrents(data, btn, box) {
    btn.disabled = true;
    btn.textContent = 'Procurando nos trackers…';
    api('/api/admin/torrents?title=' + encodeURIComponent(data.title || '') +
        '&year=' + (data.year || '') + '&type=movie&limit=20')
      .then(function (out) {
        box.textContent = '';
        var list = (out.results || []).filter(function (r) { return r.audio === 'dub' || r.audio === 'dual'; });
        if (!list.length) {
          box.appendChild(el('span', 'dub-chip', 'Nenhum torrent dublado agora'));
          return;
        }
        list.slice(0, 8).forEach(function (item) {
          var row = el('div');
          row.style.cssText = 'display:flex;flex-direction:column;gap:4px;width:100%;padding:8px 10px;border:1px solid var(--line);border-radius:9px;background:var(--panel-2)';
          var head = el('div', '', '[' + (item.audio || 'dub') + '/' + (item.quality || 'auto') + '] ' + (item.title || ''));
          head.style.cssText = 'font-size:.78rem;line-height:1.3';
          row.appendChild(head);
          var meta = el('div', '', (item.seeds || 0) + ' seeds · ' + fmtSize(item.size) + (item.source ? ' · ' + item.source : ''));
          meta.style.cssText = 'font-size:.72rem;color:var(--muted)';
          row.appendChild(meta);
          var acts = el('div');
          acts.style.cssText = 'display:flex;gap:6px;margin-top:2px';
          var copy = el('button', 'ghost', 'copiar magnet');
          copy.type = 'button';
          copy.addEventListener('click', function () {
            try { navigator.clipboard.writeText(item.magnet || item.torrent || ''); copy.textContent = 'copiado!'; } catch (e) { /* sem clipboard */ }
          });
          acts.appendChild(copy);
          row.appendChild(acts);
          box.appendChild(row);
        });
        setNote('Torrent dublado: copie o magnet e abra no seu app de torrent (WebTorrent no navegador só vê peers WebRTC — quase nenhum seed comum).');
      })
      .catch(function (err) { box.textContent = ''; box.appendChild(el('span', 'dub-chip', err.message)); })
      .then(function () { btn.disabled = false; btn.textContent = '🔎 Buscar torrents dublados'; });
  }

  function playTorrent(item) {
    if (!window.WebTorrent) {
      setNote('O WebTorrent não carregou (CDN). Use "copiar magnet" e abra no seu app de torrent.', 'err');
      return;
    }
    var src = item.magnet || item.torrent;
    if (!src) { setNote('Torrent sem link.', 'err'); return; }
    setNote('Conectando aos peers (WebTorrent)…');
    frameBox.textContent = '';
    var status = el('div', 'dub-wait', 'Conectando…');
    frameBox.appendChild(status);
    var wt = new window.WebTorrent();
    wt.on('error', function (e) { setNote('Torrent: ' + (e && e.message ? e.message : e), 'err'); });
    wt.add(src, { announce: ['wss://tracker.webtorrent.dev', 'wss://tracker.openwebtorrent.com', 'wss://tracker.files.fm:7073/announce'] }, function (torrent) {
      var files = (torrent.files || []).filter(function (f) { return /\.(mp4|webm|m4v)$/i.test(f.name); });
      var file = files.sort(function (a, b) { return (b.length || 0) - (a.length || 0); })[0];
      if (!file) { setNote('O torrent não tem arquivo MP4/WebM tocável no navegador.', 'err'); return; }
      setNote('Abrindo ' + file.name + ' por P2P (streaming)…');
      status.textContent = 'Conectando e baixando o começo de ' + file.name + '…';
      frameBox.textContent = '';
      var video = el('video');
      video.controls = true;
      video.playsInline = true;
      video.style.cssText = 'width:100%;height:100%;background:#000';
      frameBox.appendChild(video);
      try {
        // v2.5: streamTo toca enquanto baixa (não espera o arquivo inteiro).
        file.streamTo(video);
      } catch (err) {
        file.getBlobURL(function (e2, url) {
          if (e2) { setNote('Falha no torrent: ' + (e2.message || e2), 'err'); return; }
          video.src = url;
        });
      }
      video.addEventListener('playing', function () { setNote('Tocando ' + file.name + ' (P2P).'); });
      video.play().catch(function () {});
      setNote('Tocando ' + file.name + ' (P2P, quanto mais seeds melhor).');
    });
  }

  function loadWeb(data) {
    var title = String(data.title || '').replace(/\s*\(\d{4}\)\s*$/, '');
    if (!title) return;
    api('/api/dublados/web?id=' + (data.id || 0) + '&title=' + encodeURIComponent(title) + '&year=' + (data.year || ''))
      .then(function (d) {
        var list = d.items || [];
        var haveRc = document.querySelectorAll('#dubServers button').length > 0;
        // O RedeCanais já tem a seção dele acima; aqui só entram as OUTRAS fontes.
        if (haveRc) list = list.filter(function (s) { return s.site !== 'redecanais'; });
        var titleEl = document.getElementById('dubWebTitle');
        var box = document.getElementById('dubWebServers');
        if (!box) return;
        if (!list.length) { if (titleEl) titleEl.textContent = 'Outras fontes: nenhuma encontrada'; return; }
        if (titleEl) titleEl.textContent = 'Outras fontes (' + list.length + ')';
        list.forEach(function (src) {
          var label = (src.site || 'fonte') + ' · ' + (src.label || 'Canal') + (src.audio ? ' · ' + src.audio : '');
          var b = el('button', src.audio === 'dublado' ? 'dub-src-dub' : '', label);
          b.type = 'button';
          b.title = src.url;
          b.addEventListener('click', function () { playSource(src, b); });
          box.appendChild(b);
        });
      })
      .catch(function () {
        var titleEl = document.getElementById('dubWebTitle');
        if (titleEl) titleEl.textContent = 'Outras fontes: busca indisponível agora';
      });
  }

  function playExtracted(data, btn) {
    var oldOpen = detailEl.querySelector('.dub-open');
    if (oldOpen) oldOpen.remove();
    Array.prototype.forEach.call(detailEl.querySelectorAll('.dub-servers button'), function (b) { b.classList.remove('on'); });
    if (btn) btn.classList.add('on');
    frameBox.textContent = '';
    var wait = el('div', 'dub-wait', 'Extraindo o vídeo do player…');
    wait.id = 'dubWait';
    frameBox.appendChild(wait);
    setNote('Extraindo a playlist do player… (pode levar ~5 s)');
    api('/api/dublados/stream?id=' + data.id)
      .then(function (d) {
        setNote('');
        playMedia(d.url, 'Dublado · extraído');
      })
      .catch(function (err) {
        setNote(err.message, 'err');
        var w = document.getElementById('dubWait');
        if (w) w.textContent = (err.reason || err.message) + ' — use um dos players abaixo enquanto isso.';
      });
  }

  function playMedia(url, label) {
    frameBox.textContent = '';
    var video = el('video');
    video.controls = true;
    video.playsInline = true;
    video.style.cssText = 'width:100%;height:100%;background:#000';
    frameBox.appendChild(video);
    if (window.Hls && window.Hls.isSupported()) {
      var h = new window.Hls({ enableWorker: true, lowLatencyMode: false });
      h.on(window.Hls.Events.ERROR, function (e, d) {
        if (!d || !d.fatal) return;
        setNote('O vídeo extraído caiu (' + (d.details || 'erro') + '). Tente de novo ou use um player abaixo.', 'err');
      });
      h.loadSource(url);
      h.attachMedia(video);
    } else {
      video.src = url;
    }
    video.play().catch(function () {});
    setNote(label + ': tocando direto pelo fdsFlix (sem anúncios).');
  }

  function playSource(src, btn) {
    var oldOpen = detailEl.querySelector('.dub-open');
    if (oldOpen) oldOpen.remove();
    Array.prototype.forEach.call(detailEl.querySelectorAll('.dub-servers button'), function (b) { b.classList.remove('on'); });
    if (btn) btn.classList.add('on');
    frameBox.textContent = '';
    if (src.kind === 'media' || /\.(mp4|m3u8)(\?|$)/i.test(src.url)) {
      var video = el('video');
      video.controls = true;
      video.playsInline = true;
      video.style.cssText = 'width:100%;height:100%;background:#000';
      frameBox.appendChild(video);
      if (/\.m3u8(\?|$)/i.test(src.url) && window.Hls && window.Hls.isSupported()) {
        var h = new window.Hls();
        h.loadSource(src.url);
        h.attachMedia(video);
      } else {
        video.src = src.url;
      }
      video.play().catch(function () {});
      setNote('Tocando direto de ' + (src.site || 'fonte'));
      return;
    }
    var frame = el('iframe');
    frame.src = src.url;
    frame.allow = 'autoplay; fullscreen; encrypted-media; picture-in-picture';
    frame.setAttribute('allowfullscreen', '');
    frame.setAttribute('referrerpolicy', 'no-referrer');
    frame.setAttribute('title', src.site || 'fonte');
    frameBox.appendChild(frame);
    var opener = el('a', 'dub-open', 'Não carregou? Abrir no site ↗');
    opener.href = src.url;
    opener.target = '_blank';
    opener.rel = 'noopener noreferrer';
    opener.style.cssText = 'display:inline-block;margin-top:8px;font-size:.8rem;color:var(--brand)';
    detailEl.appendChild(opener);
    setNote('Abrindo ' + (src.site || 'fonte') + '…');
  }

  function openMovie(item) {
    state.current = item;
    state.server = null;
    setNote('Procurando no RedeCanais… (pode levar alguns segundos)');
    gridEl.hidden = true;
    moreEl.hidden = true;
    detailEl.hidden = false;
    detailEl.textContent = '';
    api('/api/dublados/servers?id=' + item.id + '&title=' + encodeURIComponent(item.title) + '&year=' + (item.year || ''))
      .then(function (d) {
        showFilm({
          id: item.id,
          title: d.title || item.title,
          year: d.year || item.year,
          poster: item.poster,
          overview: item.overview,
          servers: d.servers || []
        });
      })
      .catch(function (err) {
        showFilm({
          title: item.title, year: item.year, poster: item.poster, overview: item.overview,
          id: item.id, servers: []
        });
        setNote(err.message + ' Buscando outras fontes…', 'err');
      });
  }

  function openLink(url) {
    setNote('Abrindo o link do RedeCanais…');
    gridEl.hidden = true;
    moreEl.hidden = true;
    detailEl.hidden = false;
    detailEl.textContent = '';
    api('/api/dublados/servers?url=' + encodeURIComponent(url))
      .then(function (d) {
        showFilm({
          id: d.id || 0,
          title: (d.title || 'Filme').replace(/\s*\(\d{4}\)\s*$/, ''),
          year: d.year || 0,
          poster: d.poster || '',
          overview: d.sinopse || '',
          servers: d.servers || []
        });
      })
      .catch(function (err) {
        setNote(err.message, 'err');
        detailEl.hidden = true;
        detailEl.textContent = '';
        gridEl.hidden = false;
        moreEl.hidden = !state.hasMore;
      });
  }

  function playServer(server, btn) {
    state.server = server;
    var old = detailEl.querySelector('.dub-open');
    if (old) old.remove();
    Array.prototype.forEach.call(detailEl.querySelectorAll('.dub-servers button'), function (b) { b.classList.remove('on'); });
    if (btn) btn.classList.add('on');
    frameBox.textContent = '';
    var frame = el('iframe');
    frame.src = server.url;
    frame.allow = 'autoplay; fullscreen; encrypted-media; picture-in-picture';
    frame.setAttribute('allowfullscreen', '');
    frame.setAttribute('referrerpolicy', 'no-referrer');
    frame.setAttribute('title', server.label);
    frameBox.appendChild(frame);
    var open = el('a', 'dub-open', 'Não carregou? Abrir no site ↗');
    open.href = server.url;
    open.target = '_blank';
    open.rel = 'noopener noreferrer';
    open.style.cssText = 'display:inline-block;margin-top:8px;font-size:.8rem;color:var(--brand)';
    detailEl.appendChild(open);
    setNote('Servidor ' + server.n + ': se não carregar no player, use o link acima (abre direto no site).');
  }

  /* ---------------- admin ---------------- */

  function loadSiteState() {
    api('/api/site/admin').then(function (d) {
      state.site = d;
      pubInput.checked = !!(d.dublados && d.dublados.on);
      if (subEl) subEl.textContent = pubInput.checked ? 'Dublados · visível no menu' : 'Dublados · só admin';
    }).catch(function () { /* sem admin */ });
  }

  function togglePublic() {
    if (!state.site) { pubInput.checked = !pubInput.checked; setNote('Não consegui falar com o servidor.', 'err'); return; }
    var on = pubInput.checked;
    pubInput.disabled = true;
    api('/api/site/set', {
      method: 'POST',
      body: JSON.stringify({
        maintenance: state.site.maintenance,
        moved: state.site.moved,
        novelas: state.site.novelas,
        dublados: { on: on }
      })
    }).then(function (out) {
      state.site = out;
      pubInput.checked = !!(out.dublados && out.dublados.on);
      if (subEl) subEl.textContent = pubInput.checked ? 'Dublados · visível no menu' : 'Dublados · só admin';
      setNote(pubInput.checked ? 'Pronto: a aba Dublados aparece para os visitantes.' : 'Pronto: a aba Dublados está escondida.', 'ok');
    }).catch(function (err) {
      pubInput.checked = !on;
      setNote('Não consegui salvar: ' + err.message, 'err');
    }).then(function () { pubInput.disabled = false; });
  }

  function toggleLogs() {
    state.logs = !state.logs;
    logsEl.hidden = !state.logs;
    if (!state.logs) { stopLogs(); return; }
    loadLogs();
    state.timer = setInterval(function () { if (state.logs && dlg.open) loadLogs(); }, 4000);
  }

  function stopLogs() {
    if (state.timer) { clearInterval(state.timer); state.timer = 0; }
  }

  function loadLogs() {
    api('/api/admin/novelas/log?limit=120').then(function (d) {
      logsEl.textContent = '';
      var items = (d.items || []).slice().reverse();
      if (!items.length) { logsEl.textContent = 'Nada registrado ainda.'; return; }
      items.forEach(function (item) {
        var row = el('div');
        row.appendChild(el('span', 't', new Date(item.t).toLocaleTimeString('pt-BR')));
        row.appendChild(el('span', item.level, '[' + item.step + '] '));
        row.appendChild(document.createTextNode(item.message));
        logsEl.appendChild(row);
      });
    }).catch(function (err) { logsEl.textContent = 'Não consegui ler os logs: ' + err.message; });
  }

  /* ---------------- entrada ---------------- */

  function openDialog() {
    build();
    if (!dlg.open) dlg.showModal();
    if (!gridEl.children.length) loadPage(1);
    if (isAdmin() && !state.site) loadSiteState();
  }

  function makeButton() {
    var btn = el('button', 'nav-btn');
    btn.id = 'dubladosOpen';
    btn.type = 'button';
    btn.title = 'Dublados: filmes dublados (em teste)';
    btn.setAttribute('aria-label', 'Dublados');
    btn.innerHTML = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2m0 2v12h16V6H4m3 2h2v2H7V8m4 0h2v2h-2V8m4 0h2v2h-2V8M7 12h2v2H7v-2m4 0h2v2h-2v-2m4 0h2v2h-2v-2"/></svg><span class="lbl">Dublados</span>';
    btn.addEventListener('click', openDialog);
    return btn;
  }

  function boot() {
    api('/api/dublados/config').then(function (cfg) {
      if (!(cfg && (cfg.enabled || cfg.admin || isAdmin()))) return;
      var nav = document.querySelector('.nav-right');
      if (!nav || document.getElementById('dubladosOpen')) return;
      var btn = makeButton();
      var anchor = document.getElementById('liveOpen');
      if (anchor && anchor.parentNode === nav) nav.insertBefore(btn, anchor); else nav.appendChild(btn);
    }).catch(function () { /* sem servidor */ });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
