/*
 * fdsFlix · aba "Novelas"
 *
 * Catálogo de novelas (busca + grade) e player dos episódios. Os dados vêm de
 * /api/novelas/*; o vídeo chega como HLS pronto (pelo nó do adproxy, ou pelo
 * Render quando liberado) — esta tela só toca a URL que o servidor devolve.
 *
 * A aba aparece no menu quando o admin liga em Site → "Aba Novelas". O admin
 * continua vendo a aba mesmo desligada, para testar.
 */
(function () {
  'use strict';

  var CONFIG = window.__FDSFLIX_CONFIG__ || {};
  var API_BASE = String(CONFIG.apiBase || '').replace(/\/+$/, '');

  function adminKey() { try { return localStorage.getItem('fdsflix.adminKey') || ''; } catch (e) { return ''; } }
  function isAdmin() { return document.documentElement.classList.contains('is-admin') || !!adminKey(); }

  function api(path) {
    var headers = {};
    if (CONFIG.apiKey) headers['x-api-key'] = CONFIG.apiKey;
    var key = adminKey();
    if (key) headers['x-stats-key'] = key;
    return fetch(API_BASE + path, { headers: headers, cache: 'no-store' }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (!r.ok) throw new Error(d.error || ('HTTP ' + r.status));
        return d;
      });
    });
  }

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }

  function poster(url, alt, cls) {
    var img = el('img', cls || '');
    img.loading = 'lazy';
    img.alt = alt || '';
    img.src = url || '';
    img.onerror = function () { img.style.visibility = 'hidden'; };
    return img;
  }

  var CSS = [
    '#novelasDialog{max-width:1080px;width:calc(100vw - 2rem)}',
    '#novelasDialog .cfg-body{max-height:calc(100vh - 7rem);overflow:auto}',
    '#nvSearchRow{display:flex;gap:.5rem;margin:.2rem 0 .8rem}',
    '#nvSearchRow input{flex:1;min-width:0}',
    '#nvNote{min-height:1.1em}',
    '#nvGrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(118px,1fr));gap:10px;max-height:56vh;overflow:auto;padding:2px}',
    '#nvGrid .nv-card{background:var(--panel-2);border:1px solid var(--line);border-radius:10px;overflow:hidden;cursor:pointer;transition:border-color .15s,transform .15s}',
    '#nvGrid .nv-card:hover{border-color:var(--brand);transform:translateY(-2px)}',
    '#nvGrid .nv-card img{width:100%;aspect-ratio:2/3;object-fit:cover;display:block;background:#0a0a0f}',
    '#nvGrid .nv-card b{display:block;font-size:.78rem;line-height:1.25;padding:6px 7px;font-weight:600;color:var(--text)}',
    '#nvMore{display:block;margin:10px auto 0}',
    '#nvMore[hidden]{display:none !important}',
    '#nvDetail{display:none}',
    '#nvHead{display:flex;gap:14px;align-items:flex-start}',
    '#nvHead img{width:110px;aspect-ratio:2/3;object-fit:cover;border-radius:10px;border:1px solid var(--line);flex:0 0 auto}',
    '#nvHead h4{margin:0 0 6px;font-size:1.05rem}',
    '#nvSinopse{margin:0;color:var(--muted);font-size:.85rem;line-height:1.45;max-height:6.4em;overflow:auto}',
    '#nvSeasons{display:flex;gap:6px;flex-wrap:wrap;margin:12px 0 8px}',
    '#nvSeasons button{padding:4px 10px;border-radius:999px;border:1px solid var(--line);background:var(--panel-2);color:var(--text);cursor:pointer;font-size:.8rem}',
    '#nvSeasons button.on{background:var(--brand);border-color:var(--brand);color:#fff}',
    '#nvEps{display:grid;grid-template-columns:repeat(auto-fill,minmax(74px,1fr));gap:6px;max-height:30vh;overflow:auto;padding:2px}',
    '#nvEps button{padding:8px 4px;border-radius:8px;border:1px solid var(--line);background:var(--panel-2);color:var(--text);cursor:pointer;font-size:.82rem}',
    '#nvEps button:hover{border-color:var(--brand)}',
    '#nvEps button.on{background:var(--brand);border-color:var(--brand);color:#fff}',
    '#nvPlayerBox{display:none;margin-top:12px}',
    '#nvPlayer{width:100%;max-height:56vh;background:#000;border-radius:10px}',
    '#nvPlayerInfo{margin:.45rem 0 0;color:var(--muted);font-size:.82rem}',
    '#nvBack{margin-bottom:8px}'
  ].join('\n');

  var dialog = null;
  var grid = null;
  var detail = null;
  var note = null;
  var moreBtn = null;
  var playerBox = null;
  var video = null;
  var playerInfo = null;
  var hls = null;
  var state = { page: 1, hasMore: true, mode: 'list', current: null, season: 1, playing: null, busy: false };

  function setNote(text, kind) {
    if (!note) return;
    note.textContent = text || '';
    note.className = 'pix-note' + (kind ? ' ' + kind : '');
  }

  function build() {
    if (dialog) return;

    var style = el('style');
    style.textContent = CSS;
    document.head.appendChild(style);

    dialog = el('dialog', 'cfg');
    dialog.id = 'novelasDialog';

    var head = el('div', 'cfg-head');
    var title = el('h3', '', 'Novelas');
    var close = el('button', 'ghost', '✕');
    close.type = 'button';
    close.setAttribute('aria-label', 'Fechar');
    close.addEventListener('click', function () { dialog.close(); });
    head.appendChild(title);
    head.appendChild(close);

    var body = el('div', 'cfg-body');

    var searchRow = el('div');
    searchRow.id = 'nvSearchRow';
    var input = el('input');
    input.type = 'search';
    input.placeholder = 'Buscar novela…';
    input.setAttribute('aria-label', 'Buscar novela');
    var searchBtn = el('button', '', 'Buscar');
    searchBtn.type = 'button';
    searchRow.appendChild(input);
    searchRow.appendChild(searchBtn);

    note = el('p', 'pix-note');
    note.id = 'nvNote';
    note.setAttribute('role', 'status');

    grid = el('div');
    grid.id = 'nvGrid';

    moreBtn = el('button', 'ghost', 'Carregar mais');
    moreBtn.id = 'nvMore';
    moreBtn.type = 'button';
    moreBtn.hidden = true;

    detail = el('div');
    detail.id = 'nvDetail';

    playerBox = el('div');
    playerBox.id = 'nvPlayerBox';
    video = el('video');
    video.id = 'nvPlayer';
    video.controls = true;
    video.playsInline = true;
    video.setAttribute('crossorigin', 'anonymous');
    playerInfo = el('p');
    playerInfo.id = 'nvPlayerInfo';
    playerBox.appendChild(video);
    playerBox.appendChild(playerInfo);

    body.appendChild(searchRow);
    body.appendChild(note);
    body.appendChild(grid);
    body.appendChild(moreBtn);
    body.appendChild(detail);
    body.appendChild(playerBox);

    dialog.appendChild(head);
    dialog.appendChild(body);
    document.body.appendChild(dialog);

    dialog.addEventListener('click', function (e) { if (e.target === dialog) dialog.close(); });
    dialog.addEventListener('close', stopPlayback);

    var timer = null;
    input.addEventListener('input', function () {
      clearTimeout(timer);
      var q = input.value.trim();
      timer = setTimeout(function () { if (q) runSearch(q); else loadFirstPage(); }, 350);
    });
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter') { clearTimeout(timer); var q = input.value.trim(); if (q) runSearch(q); else loadFirstPage(); } });
    searchBtn.addEventListener('click', function () { var q = input.value.trim(); if (q) runSearch(q); else loadFirstPage(); });
    moreBtn.addEventListener('click', function () { loadPage(state.page + 1); });
  }

  function clearGrid() { grid.innerHTML = ''; }

  function paintCards(items, append) {
    if (!append) clearGrid();
    items.forEach(function (item) {
      var card = el('div', 'nv-card');
      card.appendChild(poster(item.poster, item.title));
      card.appendChild(el('b', '', item.title || item.slug));
      card.addEventListener('click', function () { openNovela(item.slug); });
      grid.appendChild(card);
    });
  }

  function loadFirstPage() {
    state.page = 1;
    state.hasMore = true;
    state.mode = 'list';
    detail.style.display = 'none';
    grid.style.display = '';
    moreBtn.hidden = true;
    clearGrid();
    setNote('Carregando novelas…');
    api('/api/novelas/list?page=1').then(function (d) {
      state.page = d.page || 1;
      state.hasMore = !!d.hasMore;
      paintCards(d.items || [], false);
      moreBtn.hidden = !state.hasMore;
      setNote((d.items || []).length ? '' : 'Nenhuma novela agora.');
    }).catch(function (err) { setNote(err.message, 'err'); });
  }

  function loadPage(page) {
    if (state.busy) return;
    state.busy = true;
    setNote('Carregando…');
    api('/api/novelas/list?page=' + page).then(function (d) {
      state.page = d.page || page;
      state.hasMore = !!d.hasMore;
      paintCards(d.items || [], true);
      moreBtn.hidden = !state.hasMore;
      setNote('');
    }).catch(function (err) { setNote(err.message, 'err'); })
      .then(function () { state.busy = false; });
  }

  function runSearch(q) {
    state.mode = 'search';
    detail.style.display = 'none';
    grid.style.display = '';
    moreBtn.hidden = true;
    clearGrid();
    setNote('Buscando…');
    api('/api/novelas/search?q=' + encodeURIComponent(q)).then(function (d) {
      paintCards(d.items || [], false);
      setNote((d.items || []).length ? '' : 'Nada encontrado com "' + q + '".');
    }).catch(function (err) { setNote(err.message, 'err'); });
  }

  function openNovela(slug) {
    setNote('Abrindo…');
    api('/api/novelas/novela?slug=' + encodeURIComponent(slug)).then(function (d) {
      state.current = d;
      state.season = d.seasons && d.seasons.length ? d.seasons[0].season : 1;
      state.playing = null;
      stopPlayback();
      renderDetail();
      setNote('');
    }).catch(function (err) { setNote(err.message, 'err'); });
  }

  function renderDetail() {
    var d = state.current;
    if (!d) return;
    grid.style.display = 'none';
    moreBtn.hidden = true;
    detail.style.display = 'block';

    detail.innerHTML = '';

    var back = el('button', 'ghost', '← Voltar');
    back.id = 'nvBack';
    back.type = 'button';
    back.addEventListener('click', function () { detail.style.display = 'none'; grid.style.display = ''; moreBtn.hidden = !state.hasMore; stopPlayback(); });
    detail.appendChild(back);

    var head = el('div');
    head.id = 'nvHead';
    head.appendChild(poster(d.poster, d.title));
    var info = el('div');
    info.appendChild(el('h4', '', d.title));
    info.appendChild(el('p', '', (d.totalEpisodes || 0) + ' episódio(s)')).style.color = 'var(--muted)';
    var syn = el('p', '', d.sinopse || '');
    syn.id = 'nvSinopse';
    info.appendChild(syn);
    head.appendChild(info);
    detail.appendChild(head);

    var seasonsBox = el('div');
    seasonsBox.id = 'nvSeasons';
    (d.seasons || []).forEach(function (season) {
      var b = el('button', state.season === season.season ? 'on' : '', 'Temporada ' + season.season);
      b.type = 'button';
      b.addEventListener('click', function () {
        state.season = season.season;
        renderDetail();
      });
      seasonsBox.appendChild(b);
    });
    if ((d.seasons || []).length > 1) detail.appendChild(seasonsBox);

    var epsBox = el('div');
    epsBox.id = 'nvEps';
    var season = (d.seasons || []).filter(function (s) { return s.season === state.season; })[0];
    var eps = (season && season.episodes) || [];
    if (!eps.length) epsBox.appendChild(el('p', 'pix-note', 'Nenhum episódio nesta temporada.'));
    eps.forEach(function (ep) {
      var b = el('button', state.playing === ep.episode ? 'on' : '', String(ep.episode));
      b.type = 'button';
      b.title = ep.title || ('Episódio ' + ep.episode);
      b.addEventListener('click', function () { play(d.slug, state.season, ep.episode); });
      epsBox.appendChild(b);
    });
    detail.appendChild(epsBox);
    detail.appendChild(playerBox);
    var scroller = dialog.querySelector('.cfg-body');
    if (scroller) scroller.scrollTop = 0;
  }

  function play(slug, season, episode) {
    stopPlayback();
    state.playing = episode;
    playerBox.style.display = 'block';
    playerInfo.textContent = 'Abrindo episódio ' + episode + '…';
    video.poster = (state.current && state.current.poster) || '';
    api('/api/novelas/stream?slug=' + encodeURIComponent(slug) + '&s=' + season + '&e=' + episode)
      .then(function (d) {
        playerInfo.textContent = (d.title || '') + (d.audio ? ' · ' + d.audio : '');
        attachHls(d.url);
        playerBox.scrollIntoView({ block: 'nearest' });
        var buttons = detail.querySelectorAll('#nvEps button');
        buttons.forEach(function (b) { b.classList.toggle('on', b.textContent === String(episode)); });
      })
      .catch(function (err) {
        playerInfo.textContent = err.message;
        playerBox.style.display = 'block';
      });
  }

  function attachHls(url) {
    var Hls = window.Hls;
    if (Hls && Hls.isSupported()) {
      hls = new Hls({ enableWorker: true, lowLatencyMode: false });
      hls.on(Hls.Events.ERROR, function (evt, data) { if (data && data.fatal) playerInfo.textContent = 'Não consegui tocar este episódio agora.'; });
      hls.loadSource(url);
      hls.attachMedia(video);
      video.play().catch(function () {});
      return;
    }
    video.src = url;
    video.play().catch(function () {});
  }

  function stopPlayback() {
    if (hls) { try { hls.destroy(); } catch (e) {} hls = null; }
    if (video) {
      try { video.pause(); } catch (e) {}
      video.removeAttribute('src');
      try { video.load(); } catch (e) {}
    }
    if (playerBox) playerBox.style.display = 'none';
  }

  function openDialog() {
    build();
    if (!dialog.open) dialog.showModal();
    if (!grid.querySelector('.nv-card')) loadFirstPage();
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
      var show = !!(cfg && (cfg.enabled || cfg.admin || isAdmin()));
      if (!show) return;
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
