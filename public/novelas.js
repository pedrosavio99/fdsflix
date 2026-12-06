/*
 * fdsFlix · aba "Novelas"
 *
 * Visual igual ao do resto do site: página cheia com destaque (.hero), grade de cartazes (.card) e, ao abrir uma
 * novela, o mesmo modal do filme (.modal: vídeo à esquerda, temporadas e episódios à direita, 1 coluna no celular).
 * As classes vêm do index.html; aqui só entra o que é específico das novelas (prefixo .nv).
 *
 * Dados: /api/novelas/*. O vídeo chega pronto (borda, nó do adproxy ou Render); esta tela só toca a URL.
 * Texto vindo do site entra sempre por textContent. O público só vê o vídeo: detalhe técnico fica em .admin-only.
 * Admin: o interruptor "Pública", o estado da entrega e os logs ficam no Painel admin (public/admin.js → Novelas).
 */
(function () {
  'use strict';

  var CONFIG = window.__FDSFLIX_CONFIG__ || {};
  var API_BASE = String(CONFIG.apiBase || '').replace(/\/+$/, '');
  var root = document.documentElement;

  function adminKey() { try { return localStorage.getItem('fdsflix.adminKey') || ''; } catch (e) { return ''; } }
  function isAdmin() { return root.classList.contains('is-admin') || !!adminKey(); }

  function api(path, options) {
    options = options || {};
    var headers = Object.assign({}, options.headers || {});
    if (CONFIG.apiKey) headers['x-api-key'] = CONFIG.apiKey;
    var key = adminKey();
    if (key) headers['x-stats-key'] = key;
    if (options.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
    return fetch(API_BASE + path, { method: options.method || 'GET', headers: headers, body: options.body, cache: 'no-store' }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (!r.ok) {
          var err = new Error(d.error || ('HTTP ' + r.status));
          err.status = r.status; err.reason = d.reason || ''; err.retryAfter = d.retryAfter || 0;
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
  var SVG_PLAY = 'M8 5v14l11-7z';
  function icon(path) {
    var s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('class', 'ic'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true');
    var p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', path); s.appendChild(p);
    return s;
  }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }

  var CSS = [
    /* página: mesma moldura da TV ao vivo (cobre a área de filmes, mantém a barra do topo) */
    '.nvl{position:fixed;inset:0;z-index:25;background:var(--bg);overflow-y:auto;overscroll-behavior:contain;padding:var(--nav-h) 0 calc(2rem + env(safe-area-inset-bottom,0px))}',
    '.nvl[hidden]{display:none}',
    'html.nvl-open .topbar{background:rgba(11,11,16,.94);-webkit-backdrop-filter:saturate(1.4) blur(18px);backdrop-filter:saturate(1.4) blur(18px);box-shadow:0 1px 0 rgba(255,255,255,.06)}',
    '.nvl .hero{height:clamp(380px,64svh,660px);margin-bottom:calc(-1 * clamp(30px,6vw,90px))}',
    '.nvl .hero[hidden]{display:none}',
    '.nvl .hero-slide{opacity:1;background:#14141d center/cover no-repeat;transform:scale(1.25);filter:blur(30px) saturate(1.25) brightness(.8)}',
    '.nvl .hero-body{padding-bottom:clamp(64px,10vw,130px);position:relative;z-index:2}',
    '.nvl .hero-genres .tag{display:inline-flex;align-items:center;background:var(--brand);color:#fff;padding:.18rem .5rem;border-radius:5px;font-size:.7rem;letter-spacing:.08em}',
    '.nv-heroart{position:absolute;right:var(--gutter);bottom:clamp(60px,9vw,120px);height:min(74%,440px);aspect-ratio:2/3;border-radius:14px;overflow:hidden;z-index:1;box-shadow:0 30px 70px rgba(0,0,0,.6),0 0 0 1px rgba(255,255,255,.12);background:#14141d}',
    '.nv-heroart img{width:100%;height:100%;object-fit:cover;display:block}',
    '.nv-heroart:empty{display:none}',
    '@media (max-width:760px){.nv-heroart{display:none}}',
    '.nv-admin{position:relative;z-index:3;display:flex;align-items:center;gap:.7rem;flex-wrap:wrap;margin:.8rem var(--gutter) 0;padding:.6rem .9rem;border:1px dashed rgba(255,176,32,.55);border-radius:12px;background:rgba(255,176,32,.08);color:var(--warn);font-size:.84rem}',
    '.nv-admin[hidden]{display:none}',
    '.nv-admin .sp{flex:1}',
    '.nv-admin button{padding:.4rem .9rem;font-size:.8rem}',
    '.nv-bar{position:relative;z-index:3;display:flex;align-items:center;gap:1rem;flex-wrap:wrap;padding:clamp(1.2rem,2.6vw,2rem) var(--gutter) .4rem}',
    '.nv-bar h2{margin:0;font-size:clamp(1.2rem,2vw,1.7rem);font-weight:800;letter-spacing:-.02em}',
    '.nv-search{position:relative;display:flex;align-items:center;margin-left:auto;height:44px;width:min(380px,100%);border:1px solid rgba(255,255,255,.22);border-radius:999px;background:rgba(0,0,0,.55);transition:border-color .2s,box-shadow .2s}',
    '.nv-search:focus-within{border-color:#fff;box-shadow:0 0 0 3px rgba(255,255,255,.12)}',
    '.nv-search svg{width:18px;height:18px;margin:0 .2rem 0 .95rem;fill:#c9c9d6;flex:none}',
    '.nv-search input{flex:1;min-width:0;height:100%;background:transparent;border:0;color:#fff;font-size:.95rem;padding:0 .6rem;outline:none;box-shadow:none}',
    '.nv-search input::placeholder{color:#b9b9c9}',
    '.nv-search input[type="search"]::-webkit-search-cancel-button{display:none}',
    '.nv-search button{flex:none;width:34px;height:34px;margin-right:5px;padding:0;border-radius:50%;background:rgba(255,255,255,.14);color:#fff;display:none;place-items:center}',
    '.nv-search.has-text button{display:grid}',
    '.nv-grid{position:relative;z-index:2;padding:1rem var(--gutter) 0}',
    '.nv-status{text-align:center;color:var(--muted);font-size:.9rem;margin:1.2rem 0 .4rem;min-height:1.2rem}',
    '.nv-status.err{color:var(--err)}',
    '.nv-more{display:block;margin:1rem auto 0}',
    '.nv-more[hidden]{display:none}',
    '.nv-empty{color:var(--muted);padding:2rem var(--gutter);font-size:1rem}',
    /* modal: reaproveita .modal/.modal-dialog/.modal-grid do filme; só o que falta */
    '#novelasModal{z-index:42}',
    '.nv-stage{position:relative}',
    '.nv-stage .video-wrap{background:#000 center/cover no-repeat}',
    '.nv-stage .overlay{background:rgba(0,0,0,.66)}',
    '.nv-stage .nv-start{pointer-events:auto;display:inline-flex;align-items:center;gap:.6rem;min-height:52px;padding:0 1.7rem;border-radius:12px;background:#fff;color:#0b0b10;font-size:1.05rem;font-weight:800}',
    '.nv-stage .nv-start[hidden]{display:none}',
    '.nv-stage .nv-start:hover{background:#e6e6ee;filter:none;transform:scale(1.03)}',
    '.nv-stage .nv-start svg{width:1.4em;height:1.4em}',
    '.nv-stage .overlay .nv-title{font-size:clamp(1.1rem,2.6vw,1.7rem);font-weight:900;letter-spacing:-.02em;text-shadow:0 2px 14px rgba(0,0,0,.8)}',
    '.nv-chips{display:flex;flex-wrap:wrap;gap:.4rem;margin-top:.4rem}',
    '.nv-chip{font-size:.72rem;font-weight:700;padding:.2rem .6rem;border-radius:999px;background:rgba(255,255,255,.08);color:#d6d6e4;border:1px solid var(--line)}',
    '.nv-ctl{display:flex;gap:.5rem;flex-wrap:wrap;align-items:center;margin-top:.1rem}',
    '.nv-ctl .ep-season{padding:.4rem .9rem}',
    '.nv-ctl .nv-sp{flex:1}',
    '.nv-syn{margin:.9rem 0 0;color:#cfcfdc;font-size:.9rem;line-height:1.55;max-width:70ch}',
    '.nv-syn.clamp{display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical;overflow:hidden}',
    '.nv-more-syn{margin-top:.3rem;background:transparent;border:0;color:var(--muted);padding:.2rem 0;font-size:.8rem;font-weight:700}',
    '.nv-more-syn:hover{color:var(--text);filter:none}',
    '.nv-side{padding:1.1rem 1.1rem 1.4rem .2rem}',
    '.nv-ep{grid-template-columns:2.2rem minmax(0,1fr) !important;padding:.62rem .6rem .62rem .4rem !important}',
    '.nv-ep .ep-title b{white-space:normal}',
    '.nv-list{max-height:none}',
    '.modal-side .ep-panel.nv-panel{margin-top:0}',
    '@media (min-width:980px){.nv-panel .ep-head{padding-right:2.4rem}}',
    '.nv-wait{text-align:center;color:var(--muted);padding:2rem 0;font-size:.9rem}',
    '@media (max-width:699px),(max-width:979px) and (min-height:561px){.nv-side{padding:1.2rem 1rem 1.6rem}.nv-list{max-height:none;overflow:visible}}',
    '@media (min-width:980px) and (min-height:561px){.nv-list{max-height:calc(100vh - 17rem)}}'
  ].join('\n');

  var els = {};
  var state = {
    open: false, modal: false, page: 1, hasMore: false, query: '', busy: false,
    novel: null, season: 1, episode: null, audio: 'dub', audios: [], retried: false,
    site: null, cfg: null, lastVia: '', lastUrlHost: '', token: 0, hero: null, opener: null
  };
  var hls = null;
  var observer = null;

  /* ---------------- preferências (continuar de onde parou) ---------------- */

  function lastKey(slug) { return 'fdsflix.nv.last.' + slug; }
  function lastOf(slug) { try { return JSON.parse(localStorage.getItem(lastKey(slug)) || 'null'); } catch (e) { return null; } }
  function saveLast(slug, s, e) { try { localStorage.setItem(lastKey(slug), JSON.stringify({ s: s, e: e })); } catch (err) { /* sem storage */ } }

  /* ---------------- construção ---------------- */

  function buildPage() {
    if (els.page) return;
    var style = el('style'); style.textContent = CSS; document.head.appendChild(style);

    var page = el('section', 'nvl'); page.id = 'novelasPage'; page.hidden = true;
    page.setAttribute('role', 'region'); page.setAttribute('aria-label', 'Novelas');

    var hero = el('section', 'hero'); hero.hidden = true; hero.setAttribute('aria-label', 'Novela em destaque');
    var slides = el('div', 'hero-slides'); var slide = el('div', 'hero-slide on'); slides.appendChild(slide);
    var fade = el('div', 'hero-fade');
    var art = el('div', 'nv-heroart'); art.setAttribute('aria-hidden', 'true');
    var body = el('div', 'hero-body');
    var genres = el('div', 'hero-genres'); var title = el('h2', 'hero-title'); var ov = el('p', 'hero-overview');
    var acts = el('div', 'hero-actions');
    var play = el('button', 'hero-play'); play.type = 'button'; play.appendChild(icon(SVG_PLAY)); play.appendChild(el('span', '', 'Assistir'));
    var info = el('button', 'hero-list'); info.type = 'button'; info.appendChild(icon('M11 7h2v2h-2zm0 4h2v6h-2zm1-9a10 10 0 1 0 0 20 10 10 0 0 0 0-20m0 18a8 8 0 1 1 0-16 8 8 0 0 1 0 16')); info.appendChild(el('span', '', 'Detalhes'));
    acts.appendChild(play); acts.appendChild(info);
    body.appendChild(genres); body.appendChild(title); body.appendChild(ov); body.appendChild(acts);
    hero.appendChild(slides); hero.appendChild(fade); hero.appendChild(art); hero.appendChild(body);
    play.addEventListener('click', function () { if (state.hero) openNovel(state.hero.slug, { autoplay: true }); });
    info.addEventListener('click', function () { if (state.hero) openNovel(state.hero.slug, { autoplay: false }); });

    var admin = el('div', 'nv-admin admin-only'); admin.hidden = true;

    var bar = el('div', 'nv-bar');
    var h2 = el('h2', '', 'Novelas');
    var search = el('div', 'nv-search'); search.setAttribute('role', 'search');
    search.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15.5 14h-.79l-.28-.27A6.47 6.47 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14"/></svg>';
    var input = el('input'); input.type = 'search'; input.placeholder = 'Buscar novela…'; input.setAttribute('aria-label', 'Buscar novela'); input.autocomplete = 'off'; input.spellcheck = false; input.enterKeyHint = 'search';
    var clear = el('button', '', '✕'); clear.type = 'button'; clear.setAttribute('aria-label', 'Limpar busca');
    search.appendChild(input); search.appendChild(clear);
    bar.appendChild(h2); bar.appendChild(search);

    var grid = el('div', 'results nv-grid');
    var status = el('p', 'nv-status'); status.setAttribute('role', 'status');
    var more = el('button', 'ghost nv-more', 'Carregar mais'); more.type = 'button'; more.hidden = true;

    page.appendChild(hero); page.appendChild(admin); page.appendChild(bar); page.appendChild(grid); page.appendChild(status); page.appendChild(more);
    document.body.appendChild(page);

    els.page = page; els.hero = hero; els.heroSlide = slide; els.heroArt = art; els.heroGenres = genres; els.heroTitle = title; els.heroOv = ov;
    els.admin = admin; els.bar = bar; els.h2 = h2; els.search = search; els.input = input; els.grid = grid; els.status = status; els.more = more;

    var timer = 0;
    function submit() { clearTimeout(timer); var q = input.value.trim(); if (q) runSearch(q); else loadList(1); }
    input.addEventListener('input', function () { search.classList.toggle('has-text', Boolean(input.value)); clearTimeout(timer); timer = setTimeout(submit, 380); });
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter') submit(); });
    clear.addEventListener('click', function () { input.value = ''; search.classList.remove('has-text'); input.focus(); loadList(1); });
    more.addEventListener('click', function () { loadList(state.page + 1); });
    if (window.IntersectionObserver) {
      observer = new IntersectionObserver(function (list) {
        if (list[0].isIntersecting && state.hasMore && !state.busy && !state.query && state.open) loadList(state.page + 1);
      }, { root: page, rootMargin: '400px 0px' });
      observer.observe(more);
    }
  }

  function buildModal() {
    if (els.modal) return;
    var modal = el('section', 'modal'); modal.id = 'novelasModal'; modal.hidden = true;
    modal.setAttribute('role', 'dialog'); modal.setAttribute('aria-modal', 'true'); modal.setAttribute('aria-label', 'Novela');
    var backdrop = el('div', 'modal-backdrop');
    var dialog = el('div', 'modal-dialog'); dialog.tabIndex = -1;
    var bg = el('div', 'modal-bg'); bg.setAttribute('aria-hidden', 'true');
    var x = el('button', 'modal-x', '✕'); x.type = 'button'; x.setAttribute('aria-label', 'Fechar (Esc)'); x.title = 'Fechar (Esc)';
    var scroll = el('div', 'modal-scroll'); var grid = el('div', 'modal-grid');

    var main = el('div', 'modal-main nv-stage');
    var wrap = el('div', 'video-wrap');
    var video = el('video'); video.controls = true; video.playsInline = true; video.preload = 'metadata'; video.setAttribute('crossorigin', 'anonymous');
    var overlay = el('div', 'overlay');
    var spinner = el('div', 'spinner'); var cine = el('div', 'cine'); cine.hidden = true; cine.setAttribute('aria-hidden', 'true');
    var otitle = el('div', 'nv-title'); otitle.hidden = true;
    var otext = el('div', 'msg', ''); var osub = el('div', 'msg-sub'); osub.hidden = true;
    var start = el('button', 'nv-start'); start.type = 'button'; start.hidden = true; start.appendChild(icon(SVG_PLAY)); var startLbl = el('span', '', 'Assistir'); start.appendChild(startLbl);
    var retry = el('button', 'ghost', 'Tentar de novo'); retry.type = 'button'; retry.hidden = true;
    overlay.appendChild(spinner); overlay.appendChild(cine); overlay.appendChild(otitle); overlay.appendChild(otext); overlay.appendChild(osub); overlay.appendChild(start); overlay.appendChild(retry);
    wrap.appendChild(video); wrap.appendChild(overlay);

    var pad = el('div', 'main-pad');
    var header = el('div', 'player-header');
    var ph = el('div', 'ph-title'); var h2 = el('h2', ''); var meta = el('div', ''); meta.id = 'nvMeta'; meta.style.cssText = 'color:var(--muted);font-size:.84rem;margin-top:.2rem'; ph.appendChild(h2); ph.appendChild(meta);
    var chips = el('div', 'nv-chips');
    var ctl = el('div', 'nv-ctl');
    var prev = el('button', 'step-btn ep-step ghost', '‹'); prev.type = 'button'; prev.title = 'Episódio anterior'; prev.setAttribute('aria-label', 'Episódio anterior');
    var epNow = el('span', 'ep-now'); epNow.setAttribute('aria-live', 'polite');
    var next = el('button', 'step-btn ep-step ghost', '›'); next.type = 'button'; next.title = 'Próximo episódio'; next.setAttribute('aria-label', 'Próximo episódio');
    var audioBox = el('span', 'nv-ctl'); audioBox.style.margin = '0';
    var reload = el('button', 'ghost', '↻ Recarregar'); reload.type = 'button';
    ctl.appendChild(prev); ctl.appendChild(epNow); ctl.appendChild(next); ctl.appendChild(audioBox); ctl.appendChild(el('span', 'nv-sp')); ctl.appendChild(reload);
    header.appendChild(ph); header.appendChild(chips); header.appendChild(ctl);
    var syn = el('p', 'nv-syn clamp'); var synMore = el('button', 'nv-more-syn', 'Ler mais'); synMore.type = 'button'; synMore.hidden = true;
    pad.appendChild(header); pad.appendChild(syn); pad.appendChild(synMore);
    main.appendChild(wrap); main.appendChild(pad);

    var side = el('aside', 'modal-side nv-side'); side.setAttribute('aria-label', 'Temporadas e episódios');
    var panel = el('section', 'ep-panel nv-panel');
    var head = el('div', 'ep-head'); var ht = el('h3', '', 'Episódios'); var sum = el('span', 'ep-summary'); head.appendChild(ht); head.appendChild(sum);
    var seasons = el('div', 'ep-seasons'); seasons.setAttribute('role', 'tablist');
    var list = el('div', 'ep-list nv-list');
    panel.appendChild(head); panel.appendChild(seasons); panel.appendChild(list); side.appendChild(panel);

    grid.appendChild(main); grid.appendChild(side); scroll.appendChild(grid);
    dialog.appendChild(bg); dialog.appendChild(x); dialog.appendChild(scroll);
    modal.appendChild(backdrop); modal.appendChild(dialog);
    document.body.appendChild(modal);

    Object.assign(els, { modal: modal, dialog: dialog, mbg: bg, video: video, wrap: wrap, overlay: overlay, spinner: spinner, cine: cine, otitle: otitle, otext: otext, osub: osub, start: start, startLbl: startLbl, retry: retry,
      title: h2, meta: meta, chips: chips, prev: prev, next: next, epNow: epNow, audioBox: audioBox, reload: reload, syn: syn, synMore: synMore, seasons: seasons, list: list, sum: sum });

    backdrop.addEventListener('click', closeModal);
    x.addEventListener('click', closeModal);
    start.addEventListener('click', function () { play(startEpisode()); });
    prev.addEventListener('click', function () { step(-1); });
    next.addEventListener('click', function () { step(1); });
    reload.addEventListener('click', function () { if (state.episode != null) play(state.episode, { retry: true }); });
    synMore.addEventListener('click', function () { var c = syn.classList.toggle('clamp'); synMore.textContent = c ? 'Ler mais' : 'Ler menos'; });
  }

  /* ---------------- página: catálogo ---------------- */

  function setStatus(text, err) { els.status.textContent = text || ''; els.status.className = 'nv-status' + (err ? ' err' : ''); }

  function skeletons(n) {
    els.grid.textContent = '';
    for (var i = 0; i < n; i++) {
      var c = el('div', 'card skel'); c.setAttribute('aria-hidden', 'true');
      c.appendChild(el('div', 'poster-wrap')); c.appendChild(el('div', 'info'));
      els.grid.appendChild(c);
    }
  }

  function cardFor(item) {
    var name = item.title || item.slug;
    var card = el('div', 'card'); card.tabIndex = 0; card.setAttribute('role', 'button'); card.title = name; card.setAttribute('aria-label', name);
    var pw = el('div', 'poster-wrap');
    pw.appendChild(el('div', 'poster-fallback', name));
    if (item.poster) {
      var img = el('img'); img.alt = ''; img.loading = 'lazy'; img.decoding = 'async'; img.referrerPolicy = 'no-referrer'; img.src = item.poster;
      img.addEventListener('error', function () { img.remove(); });
      pw.appendChild(img);
    }
    card.appendChild(pw);
    var info = el('div', 'info'); info.appendChild(el('div', 'title', name)); info.appendChild(el('div', 'meta', 'Novela')); card.appendChild(info);
    function go() { state.opener = card; openNovel(item.slug, { autoplay: false }); }
    card.addEventListener('click', go);
    card.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
    return card;
  }

  function cards(items, append) {
    if (!append) els.grid.textContent = '';
    items.forEach(function (item) { els.grid.appendChild(cardFor(item)); });
  }

  function setHero(item) {
    if (!item) { els.hero.hidden = true; state.hero = null; return; }
    state.hero = item;
    els.hero.hidden = false;
    els.heroSlide.style.backgroundImage = item.poster ? 'url("' + String(item.poster).replace(/"/g, '%22') + '")' : '';
    els.heroArt.textContent = '';
    if (item.poster) { var im = el('img'); im.alt = ''; im.referrerPolicy = 'no-referrer'; im.src = item.poster; im.addEventListener('error', function () { im.remove(); }); els.heroArt.appendChild(im); }
    els.heroTitle.textContent = item.title || item.slug;
    els.heroGenres.textContent = '';
    els.heroGenres.appendChild(el('span', 'tag', 'NOVELA'));
    els.heroOv.textContent = '';
    var mine = item.slug;
    api('/api/novelas/novela?slug=' + encodeURIComponent(mine)).then(function (d) {
      if (!state.hero || state.hero.slug !== mine) return;
      var bits = [];
      if (d.totalEpisodes) bits.push(plural(d.totalEpisodes, 'episódio', 'episódios'));
      if ((d.seasons || []).length > 1) bits.push(plural(d.seasons.length, 'temporada', 'temporadas'));
      bits.forEach(function (b) { els.heroGenres.appendChild(el('span', '', '· ' + b)); });
      els.heroOv.textContent = d.sinopse || '';
    }).catch(function () { /* destaque sem sinopse */ });
  }

  function loadList(page) {
    if (state.busy && page > 1) return;
    state.query = '';
    state.page = page || 1;
    state.hasMore = false;
    state.busy = true;
    els.more.hidden = true;
    els.h2.textContent = 'Todas as novelas';
    if (state.page === 1) { skeletons(12); setStatus(''); }
    else setStatus('Carregando mais novelas…');
    api('/api/novelas/list?page=' + state.page).then(function (d) {
      state.page = d.page || state.page;
      state.hasMore = !!d.hasMore;
      var items = d.items || [];
      cards(items, state.page > 1);
      if (state.page === 1) {
        setHero(items.filter(function (i) { return i.poster; })[0] || items[0] || null);
        if (!items.length) els.grid.appendChild(el('p', 'nv-empty', 'Nenhuma novela por aqui ainda.'));
      }
      els.more.hidden = !state.hasMore;
      setStatus('');
    }).catch(function (err) {
      if (state.page === 1) { els.grid.textContent = ''; setHero(null); }
      setStatus(err.message, true);
      var retry = el('button', 'ghost nv-more', 'Tentar de novo'); retry.type = 'button';
      retry.addEventListener('click', function () { retry.remove(); loadList(state.page); });
      els.status.appendChild(document.createElement('br')); els.status.appendChild(retry);
    }).then(function () { state.busy = false; });
  }

  function runSearch(q) {
    state.query = q;
    state.hasMore = false;
    state.busy = true;
    els.more.hidden = true;
    els.hero.hidden = true;
    els.h2.textContent = 'Resultados para “' + q + '”';
    skeletons(8);
    setStatus('');
    api('/api/novelas/search?q=' + encodeURIComponent(q)).then(function (d) {
      if (state.query !== q) return;
      var items = d.items || [];
      cards(items, false);
      if (!items.length) els.grid.appendChild(el('p', 'nv-empty', 'Nada encontrado com “' + q + '”. Tente outro nome.'));
    }).catch(function (err) { els.grid.textContent = ''; setStatus(err.message, true); }).then(function () { state.busy = false; });
  }

  /* ---------------- modal: novela e episódios ---------------- */

  function setOverlay(mode, text, sub) {
    // mode: 'loading' | 'idle' | 'error' | 'hidden'
    els.overlay.hidden = mode === 'hidden';
    els.spinner.hidden = true;
    els.cine.hidden = mode !== 'loading';
    els.otitle.hidden = mode !== 'idle';
    els.start.hidden = mode !== 'idle';
    els.retry.hidden = mode !== 'error';
    els.otext.textContent = text || '';
    els.otext.hidden = !text;
    els.osub.hidden = !sub;
    els.osub.textContent = sub || '';
  }

  function startEpisode() {
    var d = state.novel; if (!d) return 1;
    var last = lastOf(d.slug);
    if (last && (d.seasons || []).some(function (s) { return s.season === last.s && (s.episodes || []).some(function (e) { return e.episode === last.e; }); })) {
      state.season = last.s;
      return last.e;
    }
    var first = (d.seasons || [])[0];
    state.season = first ? first.season : 1;
    return first && first.episodes && first.episodes[0] ? first.episodes[0].episode : 1;
  }

  function seasonOf(n) { return ((state.novel && state.novel.seasons) || []).filter(function (s) { return s.season === n; })[0] || null; }
  function episodesOf(n) { var s = seasonOf(n); return (s && s.episodes) || []; }

  function openNovel(slug, opts) {
    opts = opts || {};
    buildModal();
    var token = ++state.token;
    stopPlayback();
    els.modal.hidden = false;
    root.classList.add('nvl-modal');
    root.style.overflow = 'hidden';
    state.modal = true;
    els.title.textContent = ''; els.meta.textContent = ''; els.chips.textContent = ''; els.syn.textContent = ''; els.synMore.hidden = true; els.list.textContent = ''; els.seasons.textContent = ''; els.sum.textContent = '';
    els.audioBox.textContent = ''; els.epNow.textContent = ''; els.prev.disabled = true; els.next.disabled = true;
    els.list.appendChild(el('p', 'nv-wait', 'Abrindo novela…'));
    setOverlay('loading', 'Abrindo novela…');
    els.wrap.style.backgroundImage = '';
    els.dialog.focus();
    api('/api/novelas/novela?slug=' + encodeURIComponent(slug)).then(function (d) {
      if (token !== state.token) return;
      state.novel = d;
      state.episode = null;
      state.audios = [];
      state.audio = 'dub';
      var ep = startEpisode();
      var poster = d.poster ? 'url("' + String(d.poster).replace(/"/g, '%22') + '")' : '';
      els.mbg.style.backgroundImage = poster; els.mbg.classList.toggle('on', Boolean(poster));
      els.wrap.style.backgroundImage = poster;
      els.title.textContent = d.title;
      els.meta.textContent = 'Novela';
      els.chips.textContent = '';
      els.chips.appendChild(el('span', 'nv-chip', plural(d.totalEpisodes || 0, 'episódio', 'episódios')));
      if ((d.seasons || []).length > 1) els.chips.appendChild(el('span', 'nv-chip', plural(d.seasons.length, 'temporada', 'temporadas')));
      els.syn.textContent = d.sinopse || '';
      els.syn.hidden = !d.sinopse;
      els.syn.classList.add('clamp');
      els.synMore.textContent = 'Ler mais';
      els.synMore.hidden = !d.sinopse || d.sinopse.length < 220;
      renderEpisodes();
      var last = lastOf(d.slug);
      els.otitle.textContent = d.title;
      els.startLbl.textContent = last ? 'Continuar · T' + state.season + ' E' + ep : 'Assistir';
      if (opts.autoplay) play(ep);
      else { setOverlay('idle', ''); els.start.focus({ preventScroll: true }); }
    }).catch(function (err) {
      if (token !== state.token) return;
      els.list.textContent = '';
      setOverlay('error', err.message || 'Não consegui abrir esta novela agora.', isAdmin() && err.reason ? 'Detalhe (admin): ' + err.reason : '');
      els.retry.onclick = function () { openNovel(slug, opts); };
    });
  }

  function renderEpisodes() {
    var d = state.novel; if (!d) return;
    els.seasons.textContent = '';
    var many = (d.seasons || []).length > 1;
    els.seasons.hidden = !many;
    (d.seasons || []).forEach(function (s) {
      var b = el('button', 'ep-season' + (s.season === state.season ? ' sel' : '') + (state.episode != null && playingSeason() === s.season && s.season !== state.season ? ' playing' : ''), 'Temporada ' + s.season);
      b.type = 'button'; b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', s.season === state.season ? 'true' : 'false');
      b.addEventListener('click', function () { state.season = s.season; renderEpisodes(); });
      els.seasons.appendChild(b);
    });
    var list = episodesOf(state.season);
    els.sum.textContent = plural(list.length, 'episódio', 'episódios');
    els.list.textContent = '';
    if (!list.length) els.list.appendChild(el('p', 'nv-wait', 'Nenhum episódio nesta temporada.'));
    list.forEach(function (ep) {
      var now = state.episode === ep.episode && playingSeason() === state.season;
      var b = el('button', 'ep-item nv-ep' + (now ? ' now' : '')); b.type = 'button';
      b.appendChild(el('span', 'ep-num', String(ep.episode)));
      var info = el('span', 'ep-info'); var t = el('span', 'ep-title'); t.appendChild(el('b', '', ep.title && ep.title !== String(ep.episode) ? ep.title : 'Episódio ' + ep.episode)); info.appendChild(t);
      if (now) { var tags = el('span', 'ep-tags'); tags.appendChild(el('span', 'ep-tag now', 'Assistindo')); info.appendChild(tags); }
      b.appendChild(info);
      b.addEventListener('click', function () { play(ep.episode); });
      els.list.appendChild(b);
    });
    var active = els.list.querySelector('.now');
    if (active && active.scrollIntoView) active.scrollIntoView({ block: 'nearest' });
  }

  var playSeasonNow = 1;
  function playingSeason() { return playSeasonNow; }

  function paintControls() {
    var list = episodesOf(playSeasonNow);
    var idx = list.map(function (e) { return e.episode; }).indexOf(state.episode);
    els.epNow.textContent = state.episode != null ? 'T' + playSeasonNow + ' · E' + state.episode : '';
    els.meta.textContent = state.episode != null ? 'Novela · Temporada ' + playSeasonNow + ' · Episódio ' + state.episode : 'Novela';
    els.prev.disabled = idx <= 0;
    els.next.disabled = idx < 0 || idx >= list.length - 1;
    els.audioBox.textContent = '';
    if (state.audios.length > 1) {
      state.audios.forEach(function (a) {
        var on = a.type === (state.audio === 'orig' ? 2 : 1);
        var b = el('button', 'ep-season' + (on ? ' sel' : ''), a.label); b.type = 'button';
        b.addEventListener('click', function () { if (on) return; state.audio = a.type === 2 ? 'orig' : 'dub'; play(state.episode); });
        els.audioBox.appendChild(b);
      });
    }
  }

  function step(dir) {
    var list = episodesOf(playSeasonNow);
    var idx = list.map(function (e) { return e.episode; }).indexOf(state.episode);
    var target = list[idx + dir];
    if (target) { state.season = playSeasonNow; play(target.episode); }
  }

  function closeModal() {
    if (!els.modal || els.modal.hidden) return;
    state.token += 1;
    stopPlayback();
    els.modal.hidden = true;
    state.modal = false;
    root.classList.remove('nvl-modal');
    if (!(state.open && els.page && !els.page.hidden)) root.style.overflow = '';
    else root.style.overflow = 'hidden';
    if (state.opener && state.opener.focus) { try { state.opener.focus({ preventScroll: true }); } catch (e) { /* sumiu */ } }
  }

  /* ---------------- tocar ---------------- */

  function play(episode, options) {
    options = options || {};
    var d = state.novel; if (!d) return;
    stopPlayback();
    var token = ++state.token;
    playSeasonNow = state.season;
    state.episode = episode;
    state.retried = !!options.retry;
    saveLast(d.slug, state.season, episode);
    paintControls();
    renderEpisodes();
    els.wrap.style.backgroundImage = els.wrap.style.backgroundImage; // mantém o cartaz atrás do carregamento
    setOverlay('loading', 'Abrindo o episódio ' + episode + '…');
    var url = '/api/novelas/stream?slug=' + encodeURIComponent(d.slug) + '&s=' + state.season + '&e=' + episode + '&audio=' + state.audio;
    if (options.retry) url += '&nocache=1';
    api(url).then(function (out) {
      if (token !== state.token) return;
      state.audios = out.audios || [];
      state.lastVia = out.via || '';
      try { state.lastUrlHost = new URL(out.url).host; } catch (e) { state.lastUrlHost = ''; }
      paintControls();
      attach(out.url, token);
    }).catch(function (err) {
      if (token !== state.token) return;
      showError(err.message, isAdmin() && err.reason ? 'Detalhe (admin): ' + err.reason : '', function () { play(episode, { retry: true }); });
      report('abrir', err.message + (err.reason ? ' | ' + err.reason : ''));
    });
  }

  function showError(text, detail, retry) {
    setOverlay('error', text || 'Não consegui tocar este episódio agora.', detail);
    els.retry.onclick = retry || null;
  }

  function attach(url, token) {
    var video = els.video;
    var Hls = window.Hls;
    function started() { if (token === state.token) setOverlay('hidden'); }
    function needTap() { if (token === state.token) { setOverlay('idle', ''); els.otitle.hidden = true; els.startLbl.textContent = 'Continuar'; els.start.onclick = function () { setOverlay('hidden'); video.play().catch(function () { /* controles do vídeo */ }); els.start.onclick = null; }; } }
    if (Hls && Hls.isSupported()) {
      hls = new Hls({ enableWorker: true, lowLatencyMode: false });
      hls.on(Hls.Events.ERROR, function (evt, data) {
        if (token !== state.token || !data || !data.fatal) return;
        var why = data.details || data.type || 'erro';
        if (!state.retried && /manifest|levelLoad|network/i.test(why)) {
          report('player', why + ' (retry)');
          play(state.episode, { retry: true });
          return;
        }
        var diag = [why, state.lastVia ? 'via ' + state.lastVia : '', state.lastUrlHost || ''].filter(Boolean).join(' · ');
        showError('Não consegui tocar este episódio agora.', isAdmin() ? 'Detalhe (admin): ' + diag : '', function () { play(state.episode, { retry: true }); });
        report('player', why);
      });
      hls.on(Hls.Events.MANIFEST_PARSED, function () { setOverlay('loading', 'Quase lá…'); });
      hls.loadSource(url);
      hls.attachMedia(video);
      video.addEventListener('playing', started, { once: true });
      var p = video.play(); if (p && p.then) p.then(started).catch(needTap);
      return;
    }
    video.src = url;
    video.addEventListener('playing', started, { once: true });
    var q = video.play(); if (q && q.then) q.then(started).catch(needTap);
  }

  function stopPlayback() {
    if (hls) { try { hls.destroy(); } catch (e) { /* já morreu */ } hls = null; }
    var video = els.video;
    if (video) {
      try { video.pause(); } catch (e) { /* sem mídia */ }
      video.removeAttribute('src');
      try { video.load(); } catch (e) { /* sem mídia */ }
    }
  }

  function report(stage, message) {
    var d = state.novel; if (!d) return;
    api('/api/novelas/report', { method: 'POST', body: JSON.stringify({ slug: d.slug, s: state.season, e: state.episode, stage: stage, message: String(message || '').slice(0, 180), via: state.lastVia || '' }) }).catch(function () { /* relato é opcional */ });
  }

  /* ---------------- admin (só o aviso; o resto vive no Painel admin) ---------------- */

  function paintAdmin() {
    if (!els.admin) return;
    var off = state.site && state.site.novelas && !state.site.novelas.on;
    var noNode = state.cfg && state.cfg.admin && !state.cfg.node && !state.cfg.renderAllowed;
    els.admin.hidden = !isAdmin() || (!off && !noNode);
    els.admin.textContent = '';
    if (off) els.admin.appendChild(el('span', '', '👀 Esta aba está visível só para você.'));
    if (noNode) els.admin.appendChild(el('span', '', '⚠ Sem nó de mídia nem Render liberado: os visitantes não conseguem tocar (só você).'));
    els.admin.appendChild(el('span', 'sp'));
    if (off) {
      var pub = el('button', '', 'Tornar pública'); pub.type = 'button';
      pub.addEventListener('click', function () {
        pub.disabled = true;
        api('/api/site/set', { method: 'POST', body: JSON.stringify({ maintenance: state.site.maintenance, moved: state.site.moved, novelas: { on: true } }) })
          .then(function (out) { state.site = out; paintAdmin(); }).catch(function (err) { pub.disabled = false; pub.textContent = 'Falhou: ' + err.message; });
      });
      els.admin.appendChild(pub);
    }
    var panel = el('button', 'ghost', 'Estado e logs'); panel.type = 'button';
    panel.addEventListener('click', function () { if (window.FdsAdmin) window.FdsAdmin.open('novelas'); });
    els.admin.appendChild(panel);
  }

  function loadAdminState() {
    if (!isAdmin()) return;
    api('/api/site/admin').then(function (d) { state.site = d; paintAdmin(); }).catch(function () { /* sem admin */ });
  }

  /* ---------------- abrir/fechar a página ---------------- */

  function openPage() {
    buildPage();
    if (state.open) return;
    var live = document.getElementById('liveOpen');
    if (live && live.getAttribute('aria-pressed') === 'true') live.click();   // só uma "tela cheia" por vez
    state.open = true;
    els.page.hidden = false;
    root.classList.add('nvl-open');
    root.style.overflow = 'hidden';
    var btn = document.getElementById('novelasOpen'); if (btn) btn.setAttribute('aria-pressed', 'true');
    els.page.scrollTop = 0;
    if (!els.grid.querySelector('.card')) loadList(1);
    loadAdminState();
    paintAdmin();
  }

  function closePage() {
    if (!state.open) return;
    closeModal();
    state.open = false;
    els.page.hidden = true;
    root.classList.remove('nvl-open');
    root.style.overflow = '';
    var btn = document.getElementById('novelasOpen'); if (btn) btn.setAttribute('aria-pressed', 'false');
  }

  function makeButton() {
    var btn = el('button', 'nav-btn');
    btn.id = 'novelasOpen'; btn.type = 'button'; btn.setAttribute('aria-pressed', 'false');
    btn.title = 'Novelas: catálogo de novelas e episódios'; btn.setAttribute('aria-label', 'Novelas');
    btn.innerHTML = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 3v2h-2V3H8v2H6V3H4v18h2v-2h2v2h8v-2h2v2h2V3zM8 17H6v-2h2zm0-4H6v-2h2zm0-4H6V7h2zm10 8h-2v-2h2zm0-4h-2v-2h2zm0-4h-2V7h2z"/></svg><span class="lbl">Novelas</span>';
    btn.addEventListener('click', function () { if (state.open) closePage(); else openPage(); });
    return btn;
  }

  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape' || !state.open || document.fullscreenElement) return;
    if (state.modal) closeModal(); else closePage();
  });
  // Abrir a TV ao vivo ou buscar um filme na barra do topo fecha a página de novelas.
  document.addEventListener('click', function (e) { if (state.open && e.target && e.target.closest && e.target.closest('#liveOpen,#dubladosOpen,#logoLink')) closePage(); }, true);
  document.addEventListener('input', function (e) { if (state.open && e.target && e.target.id === 'searchInput') closePage(); });

  function boot() {
    api('/api/novelas/config').then(function (cfg) {
      state.cfg = cfg;
      if (els.admin) paintAdmin();
      if (!(cfg && (cfg.enabled || cfg.admin || isAdmin()))) return;
      var nav = document.querySelector('.nav-right');
      if (!nav || document.getElementById('novelasOpen')) return;
      var live = document.getElementById('liveOpen');
      var btn = makeButton();
      if (live && live.parentNode === nav) nav.insertBefore(btn, live); else nav.appendChild(btn);
    }).catch(function () { /* sem servidor: não mostra a aba */ });
  }

  window.fdsFlixNovelas = { open: openPage, close: closePage };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
