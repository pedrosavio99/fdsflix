/*
 * fdsFlix · Painel admin único
 *
 * Um botão só na barra ("Painel") abre esta tela com TUDO do admin numa barra lateral:
 * Mapa do sistema, Logs, Carga e banda, Acessos, Fontes e torrents, Novelas, Vercels e falhas, Site, Pix e Aparelhos.
 *
 * Nada dos módulos antigos foi reescrito. Cada um (load.js, site.js, pix.js, devices.js, tokyo.js e as Configs do index.html)
 * continua dono do seu <dialog>; aqui o <dialog> é MOVIDO para dentro do painel e aberto sem modal (`show()`), e o
 * botão antigo é acionado para o módulo carregar os dados. Ao trocar de seção ou fechar, o <dialog> é fechado
 * (o módulo faz a limpeza dele) e devolvido ao lugar. Os botões antigos ficam escondidos na barra, e qualquer
 * clique neles (inclusive de outros módulos, como o aviso de carga) abre a seção certa aqui.
 *
 * Só aparece no modo admin (html.is-admin). O público nem carrega nada daqui.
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
    var headers = {};
    if (CONFIG.apiKey) headers['x-api-key'] = CONFIG.apiKey;
    if (adminKey()) headers['x-stats-key'] = adminKey();
    if (options.body) headers['Content-Type'] = 'application/json';
    return fetch(API_BASE + path, { method: options.method || 'GET', headers: headers, body: options.body, cache: 'no-store' }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) { if (!r.ok) throw new Error(d.error || ('HTTP ' + r.status)); return d; });
    });
  }
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }

  /* seção -> como montar. embed = <dialog> existente + botão que o módulo escuta. */
  var SECTIONS = [
    { group: 'Visão geral', items: [
      { id: 'map', label: 'Mapa do sistema', icon: 'M12 2a3 3 0 0 0-1 5.8V10H6a2 2 0 0 0-2 2v2.2a3 3 0 1 0 2 0V12h5v2.2a3 3 0 1 0 2 0V12h5v2.2a3 3 0 1 0 2 0V12a2 2 0 0 0-2-2h-5V7.8A3 3 0 0 0 12 2', native: 'map', desc: 'Todas as peças do sistema, ligações e onde está o gargalo.' },
      { id: 'logs', label: 'Logs detalhados', icon: 'M4 5h16v2H4zm0 6h16v2H4zm0 6h10v2H4z', native: 'logs', desc: 'Tudo que o servidor escreveu, por serviço, com filtros.' }
    ] },
    { group: 'Operação', items: [
      { id: 'load', label: 'Carga e banda', icon: 'M3 13h3.2l2.3-6.5 4 12 2.6-8.2 1.4 2.7H21v-2h-3.4l-2.2-4.2-2.6 8.2-4-12L6.8 11H3z', embed: { dialog: 'loadDialog', button: 'loadOpen' } },
      { id: 'visitors', label: 'Acessos', icon: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8m0 2c-3.3 0-8 1.7-8 5v1h16v-1c0-3.3-4.7-5-8-5', native: 'visitors' }
    ] },
    { group: 'Fontes e entrega', items: [
      { id: 'sources', label: 'Outras fontes e torrents', icon: 'M18 4l2 4h-3l-2-4h-2l2 4h-3l-2-4H8l2 4H7L5 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V4z', embed: { dialog: 'tokyoDialog', button: 'tokyoOpen' } },
      { id: 'novelas', label: 'Novelas', icon: 'M18 3v2h-2V3H8v2H6V3H4v18h2v-2h2v2h8v-2h2v2h2V3zM8 17H6v-2h2zm0-4H6v-2h2zm0-4H6V7h2zm10 8h-2v-2h2zm0-4h-2v-2h2zm0-4h-2V7h2z', native: 'novelas' },
      { id: 'configs', label: 'Vercels e falhas', icon: 'M19.14 12.94c.04-.31.06-.63.06-.94s-.02-.63-.07-.94l2.03-1.58a.5.5 0 0 0 .12-.64l-1.92-3.32a.5.5 0 0 0-.61-.22l-2.39.96a7 7 0 0 0-1.62-.94l-.36-2.54a.49.49 0 0 0-.48-.41h-3.84a.49.49 0 0 0-.48.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96a.49.49 0 0 0-.61.22L2.74 8.84a.48.48 0 0 0 .12.64l2.03 1.58c-.05.31-.08.63-.08.94s.03.63.08.94l-2.03 1.58a.5.5 0 0 0-.12.64l1.92 3.32c.12.22.37.29.61.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.26.41.48.41h3.84c.24 0 .44-.17.48-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.49 0 .61-.22l1.92-3.32a.5.5 0 0 0-.12-.64zM12 15.6A3.6 3.6 0 1 1 12 8.4a3.6 3.6 0 0 1 0 7.2', embed: { dialog: 'cfgDialog', button: 'cfgOpen' } }
    ] },
    { group: 'Site', items: [
      { id: 'site', label: 'Site e manutenção', icon: 'M22.7 19 13.6 9.9a5.5 5.5 0 0 0-1.3-5.8 5.4 5.4 0 0 0-5.3-1.4l3.2 3.2-.9 3.4-3.4.9-3.2-3.2a5.4 5.4 0 0 0 1.4 5.3 5.5 5.5 0 0 0 5.8 1.3l9.1 9.1a1.5 1.5 0 0 0 2.1 0l1.3-1.3a1.5 1.5 0 0 0 0-2.2', embed: { dialog: 'siteDialog', button: 'siteOpen' } },
      { id: 'pix', label: 'Pix', icon: 'M12 2.6 7.6 7a2 2 0 0 0 0 2.8l2 2-2 2a2 2 0 0 0 0 2.8L12 21.4l4.4-4.4a2 2 0 0 0 0-2.8l-2-2 2-2a2 2 0 0 0 0-2.8z', embed: { dialog: 'pixDialog', button: 'pixOpen' } },
      { id: 'devices', label: 'Aparelhos (TV)', icon: 'M21 3H3a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h7v2H8v2h8v-2h-2v-2h7a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2m0 13H3V5h18z', embed: { dialog: 'devDialog', button: 'devOpen' } }
    ] }
  ];
  var FLAT = [];
  SECTIONS.forEach(function (g) { g.items.forEach(function (i) { FLAT.push(i); }); });
  function sectionById(id) { return FLAT.filter(function (s) { return s.id === id; })[0] || null; }

  // botões antigos da barra (agora vivem aqui) -> seção
  var FOLD = { loadOpen: 'load', siteOpen: 'site', pixOpen: 'pix', cfgOpen: 'configs', devOpen: 'devices', tokyoOpen: 'sources', adminVisitors: 'visitors', bwCorner: 'configs' };

  var CSS = [
    '.nav-btn.fds-folded{display:none !important}',
    '#adminConsoleOpen{position:relative}',
    '#adminConsoleOpen .ac-dot{position:absolute;top:6px;right:6px;width:9px;height:9px;border-radius:50%;background:var(--c,#6f7a99);box-shadow:0 0 0 2px #0b0b10}',
    '#adminConsole{width:min(1520px,calc(100vw - 1rem));max-width:none;height:min(95vh,1040px);max-height:none;padding:0;border-radius:16px;overflow:hidden;background:var(--bg)}',
    '#adminConsole::backdrop{background:rgba(0,0,0,.72);backdrop-filter:blur(3px)}',
    '#adminConsole .ac{display:grid;grid-template-columns:236px minmax(0,1fr);grid-template-rows:auto minmax(0,1fr);height:100%}',
    '#adminConsole .ac-head{grid-column:1 / -1;display:flex;align-items:center;gap:12px;padding:10px 16px;border-bottom:1px solid var(--line);background:linear-gradient(180deg,rgba(255,255,255,.04),transparent)}',
    '#adminConsole .ac-logo{font-weight:900;letter-spacing:-.04em;font-size:1.25rem;color:var(--brand)}',
    '#adminConsole .ac-logo b{color:var(--text)}',
    '#adminConsole .ac-title{display:flex;flex-direction:column;min-width:0}',
    '#adminConsole .ac-title h2{margin:0;font-size:1.02rem;line-height:1.2}',
    '#adminConsole .ac-title small{color:var(--muted);font-size:.76rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '#adminConsole .ac-head .ac-sp{flex:1}',
    '#adminConsole .ac-side{border-right:1px solid var(--line);background:var(--bg-2);overflow:auto;padding:10px 8px 14px;display:flex;flex-direction:column;gap:2px}',
    '#adminConsole .ac-g{font-size:.66rem;letter-spacing:.09em;text-transform:uppercase;color:#7d8597;font-weight:700;padding:12px 10px 5px}',
    '#adminConsole .ac-g:first-child{padding-top:4px}',
    '#adminConsole .ac-it{display:flex;align-items:center;gap:10px;width:100%;text-align:left;background:transparent;border:1px solid transparent;color:var(--muted);padding:.6rem .7rem;border-radius:10px;font-size:.86rem;font-weight:600;position:relative}',
    '#adminConsole .ac-it:hover{background:rgba(255,255,255,.05);color:var(--text);filter:none}',
    '#adminConsole .ac-it.on{background:rgba(229,9,20,.14);border-color:rgba(229,9,20,.45);color:#fff}',
    '#adminConsole .ac-it svg{width:18px;height:18px;fill:currentColor;flex:0 0 auto}',
    '#adminConsole .ac-it .ac-b{margin-left:auto;min-width:8px;height:8px;border-radius:99px;background:var(--c);display:none}',
    '#adminConsole .ac-it .ac-b.on{display:block}',
    '#adminConsole .ac-it .ac-n{margin-left:auto;font-size:.7rem;background:var(--err);color:#fff;border-radius:99px;padding:1px 7px;display:none}',
    '#adminConsole .ac-it .ac-n.on{display:inline-block}',
    '#adminConsole .ac-spacer{flex:1}',
    '#adminConsole .ac-out{margin-top:8px}',
    '#adminConsole .ac-main{overflow:auto;padding:16px 18px 22px;min-width:0;min-height:0;position:relative}',
    '#adminConsole .ac-main.flush{padding:0}',
    '#adminConsole .ac-pane{min-height:100%}',
    '#adminConsole iframe.ac-frame{display:block;width:100%;height:100%;min-height:calc(min(95vh,1040px) - 70px);border:0;background:var(--bg)}',
    '#adminConsole dialog.fds-embedded{position:static !important;inset:auto !important;display:block;width:100% !important;max-width:none !important;height:auto !important;max-height:none !important;margin:0 !important;border:0;border-radius:0;background:transparent;box-shadow:none;color:var(--text);overflow:visible}',
    '#adminConsole dialog.fds-embedded .cfg-head{padding:0 0 .8rem;border-bottom:1px solid var(--line);margin-bottom:.9rem}',
    '#adminConsole dialog.fds-embedded .cfg-head button[aria-label="Fechar"],#adminConsole dialog.fds-embedded .cfg-head .ghost[id$="Close"]{display:none !important}',
    '#adminConsole dialog.fds-embedded .cfg-body{max-height:none;overflow:visible;padding:0}',
    '#adminConsole .ac-nv{display:flex;flex-direction:column;gap:14px;min-height:100%}',
    '#adminConsole .ac-card{border:1px solid var(--line);border-radius:12px;background:var(--panel);padding:14px 16px}',
    '#adminConsole .ac-card h3{margin:0 0 4px;font-size:.95rem}',
    '#adminConsole .ac-card p{margin:4px 0;color:var(--muted);font-size:.84rem;line-height:1.45}',
    '#adminConsole .ac-row{display:flex;flex-wrap:wrap;gap:10px;align-items:center}',
    '#adminConsole .ac-chip{font-size:.74rem;padding:4px 11px;border-radius:999px;border:1px solid var(--line);background:var(--panel-2);color:var(--muted)}',
    '#adminConsole .ac-chip.ok{color:#fff;background:rgba(53,208,127,.18);border-color:rgba(53,208,127,.55)}',
    '#adminConsole .ac-chip.warn{color:var(--warn);border-color:rgba(255,176,32,.6)}',
    '#adminConsole .ac-tg{display:inline-flex;align-items:center;gap:10px;cursor:pointer;user-select:none;font-size:.88rem;font-weight:600}',
    '#adminConsole .ac-tg input{position:absolute;opacity:0;width:1px;height:1px}',
    '#adminConsole .ac-tg i{width:42px;height:22px;border-radius:99px;background:#3a3a4c;position:relative;transition:background .18s;flex:0 0 auto}',
    '#adminConsole .ac-tg i:after{content:"";position:absolute;top:3px;left:3px;width:16px;height:16px;border-radius:50%;background:#fff;transition:transform .18s}',
    '#adminConsole .ac-tg input:checked + i{background:var(--ok)}',
    '#adminConsole .ac-tg input:checked + i:after{transform:translateX(20px)}',
    '#adminConsole .ac-tg input:focus-visible + i{outline:2px solid #fff;outline-offset:2px}',
    '#adminConsole .ac-msg{font-size:.8rem;min-height:1.1em}',
    '#adminConsole .ac-msg.err{color:var(--err)}#adminConsole .ac-msg.ok{color:var(--ok)}',
    '#adminConsole .ac-nvlogs{flex:1;min-height:360px}',
    '@media (max-width:860px){',
    '  #adminConsole{width:100vw;height:100dvh;max-height:100dvh;border-radius:0;margin:0}',
    '  #adminConsole .ac{grid-template-columns:minmax(0,1fr);grid-template-rows:auto auto minmax(0,1fr)}',
    '  #adminConsole .ac-side{flex-direction:row;overflow-x:auto;overflow-y:hidden;border-right:0;border-bottom:1px solid var(--line);padding:6px;gap:4px}',
    '  #adminConsole .ac-g,#adminConsole .ac-spacer,#adminConsole .ac-out{display:none}',
    '  #adminConsole .ac-it{width:auto;white-space:nowrap;flex:0 0 auto;padding:.5rem .8rem}',
    '  #adminConsole .ac-main{padding:12px}',
    '}'
  ].join('\n');

  var dlg; var mainEl; var titleEl; var subEl; var navItems = {}; var badges = {};
  var current = null;      // { id, section, release, ctl }
  var internal = false;
  var pollTimer = 0;
  var sysLevel = 'idle';

  function svgIcon(path) {
    var s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true');
    var p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', path); s.appendChild(p);
    return s;
  }

  function levelColor(l) { return l === 'bad' ? '#ff5c5c' : (l === 'warn' ? '#ffb020' : (l === 'ok' ? '#35d07f' : '#6f7a99')); }

  /* ---------------- construção ---------------- */

  var cssDone = false;
  function ensureCss() { if (cssDone) return; cssDone = true; var st = el('style'); st.textContent = CSS; document.head.appendChild(st); }

  function build() {
    if (dlg) return;
    ensureCss();

    dlg = el('dialog', 'cfg'); dlg.id = 'adminConsole'; dlg.setAttribute('aria-label', 'Painel do administrador');
    var wrap = el('div', 'ac');

    var head = el('div', 'ac-head');
    var logo = el('div', 'ac-logo'); logo.appendChild(document.createTextNode('fds')); logo.appendChild(el('b', '', 'Flix')); head.appendChild(logo);
    var tbox = el('div', 'ac-title'); titleEl = el('h2', '', 'Painel admin'); subEl = el('small', '', ''); tbox.appendChild(titleEl); tbox.appendChild(subEl); head.appendChild(tbox);
    head.appendChild(el('div', 'ac-sp'));
    var close = el('button', 'ghost', '✕'); close.type = 'button'; close.setAttribute('aria-label', 'Fechar painel'); close.addEventListener('click', function () { dlg.close(); });
    head.appendChild(close);

    var side = el('nav', 'ac-side'); side.setAttribute('aria-label', 'Seções do painel');
    SECTIONS.forEach(function (g) {
      side.appendChild(el('div', 'ac-g', g.group));
      g.items.forEach(function (it) {
        var b = el('button', 'ac-it'); b.type = 'button'; b.setAttribute('data-sec', it.id);
        b.appendChild(svgIcon(it.icon)); b.appendChild(el('span', '', it.label));
        var dot = el('i', 'ac-b'); var n = el('i', 'ac-n'); b.appendChild(dot); b.appendChild(n);
        b.addEventListener('click', function () { openSection(it.id); });
        side.appendChild(b); navItems[it.id] = b; badges[it.id] = { dot: dot, n: n };
      });
    });
    side.appendChild(el('div', 'ac-spacer'));
    var out = el('button', 'ac-it ac-out', 'Sair do modo admin'); out.type = 'button';
    out.textContent = ''; out.appendChild(svgIcon('M16 13v-2H7V8l-5 4 5 4v-3zM20 3h-9v2h9v14h-9v2h9a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2')); out.appendChild(el('span', '', 'Sair do modo admin'));
    out.addEventListener('click', function () { dlg.close(); var o = document.getElementById('adminLogout'); if (o) o.click(); });
    side.appendChild(out);

    mainEl = el('main', 'ac-main'); mainEl.id = 'acMain';
    wrap.appendChild(head); wrap.appendChild(side); wrap.appendChild(mainEl);
    dlg.appendChild(wrap);
    document.body.appendChild(dlg);

    dlg.addEventListener('click', function (e) { if (e.target === dlg) dlg.close(); });
    dlg.addEventListener('close', function () { release(); stopPoll(); });
  }

  /* ---------------- seções ---------------- */

  function release() {
    if (!current) return;
    var c = current; current = null;
    try { if (c.release) c.release(); } catch (e) { /* o módulo já limpou */ }
    mainEl.classList.remove('flush');
    mainEl.textContent = '';
  }

  function embed(section) {
    var d = document.getElementById(section.embed.dialog);
    var btn = document.getElementById(section.embed.button);
    if (!d || !btn) { mainEl.appendChild(el('p', 'ac-msg err', 'Este módulo não está carregado nesta página.')); return null; }
    var home = { parent: d.parentNode, next: d.nextSibling };
    var pane = el('div', 'ac-pane'); mainEl.appendChild(pane);
    if (d.open) d.close();
    pane.appendChild(d);
    d.classList.add('fds-embedded');
    d.show();                       // sem modal: o módulo vê `open` verdadeiro e não chama showModal()
    internal = true;
    try { btn.click(); } finally { internal = false; }
    return function () {
      try { if (d.open) d.close(); } catch (e) { /* já fechado */ }
      d.classList.remove('fds-embedded');
      if (home.parent) home.parent.insertBefore(d, home.next && home.next.parentNode === home.parent ? home.next : null);
    };
  }

  function nativeNovelas(opts) {
    var wrap = el('div', 'ac-nv'); mainEl.appendChild(wrap);
    var state = { site: null, cfg: null };

    var card = el('div', 'ac-card');
    card.appendChild(el('h3', '', 'Aba Novelas para os visitantes'));
    card.appendChild(el('p', '', 'Enquanto estiver desligada, só você vê a aba (para testar). Ligue quando estiver satisfeito.'));
    var row = el('div', 'ac-row'); row.style.marginTop = '10px';
    var tg = el('label', 'ac-tg'); var inp = el('input'); inp.type = 'checkbox'; tg.appendChild(inp); tg.appendChild(el('i')); var tgt = el('span', '', 'Pública'); tg.appendChild(tgt);
    row.appendChild(tg);
    var openBtn = el('button', 'ghost', 'Abrir a aba como visitante'); openBtn.type = 'button';
    openBtn.addEventListener('click', function () { dlg.close(); var b = document.getElementById('novelasOpen'); if (b) b.click(); });
    row.appendChild(openBtn);
    card.appendChild(row);
    var msg = el('div', 'ac-msg'); msg.setAttribute('role', 'status'); card.appendChild(msg);
    wrap.appendChild(card);

    var chips = el('div', 'ac-card'); chips.appendChild(el('h3', '', 'Estado da entrega')); var chipRow = el('div', 'ac-row'); chipRow.style.marginTop = '8px'; chips.appendChild(chipRow); wrap.appendChild(chips);

    var logCard = el('div', 'ac-card ac-nvlogs'); logCard.appendChild(el('h3', '', 'Logs de Novelas e Dublados')); var logBox = el('div'); logBox.style.marginTop = '8px'; logCard.appendChild(logBox); wrap.appendChild(logCard);
    var logs = window.FdsSysMap ? window.FdsSysMap.mountLogs(logBox, { service: (opts && opts.service) || 'novelas' }) : null;

    function paintChips(rate) {
      chipRow.textContent = '';
      var c = state.cfg || {};
      [['nó do AdFallback: ' + (c.node ? 'ativo' : 'desligado'), c.node ? 'ok' : 'warn'], ['vídeo no Render: ' + (c.renderAllowed ? 'liberado' : 'bloqueado'), c.renderAllowed ? 'ok' : '']].forEach(function (x) { chipRow.appendChild(el('span', 'ac-chip ' + x[1], x[0])); });
      if (!c.node && !c.renderAllowed) chipRow.appendChild(el('span', 'ac-chip warn', 'sem nó e sem Render: os visitantes não conseguem tocar'));
      if (rate && rate.seconds > 0) chipRow.appendChild(el('span', 'ac-chip warn', 'pausa da origem: ' + rate.seconds + ' s'));
    }
    function paintToggle() {
      var on = Boolean(state.site && state.site.novelas && state.site.novelas.on);
      inp.checked = on; tgt.textContent = on ? 'Pública (visível no menu)' : 'Só admin (escondida)';
    }
    api('/api/novelas/config').then(function (c) { state.cfg = c; paintChips(); }).catch(function () { paintChips(); });
    api('/api/admin/novelas/log?limit=1').then(function (d) { paintChips(d.rateLimit); }).catch(function () { /* opcional */ });
    api('/api/site/admin').then(function (d) { state.site = d; paintToggle(); }).catch(function (err) { msg.className = 'ac-msg err'; msg.textContent = 'Não consegui ler o estado do site: ' + err.message; });
    inp.addEventListener('change', function () {
      if (!state.site) { inp.checked = !inp.checked; return; }
      var want = inp.checked; inp.disabled = true; msg.className = 'ac-msg'; msg.textContent = 'Salvando…';
      api('/api/site/set', { method: 'POST', body: JSON.stringify({ maintenance: state.site.maintenance, moved: state.site.moved, novelas: { on: want } }) }).then(function (out) {
        state.site = out; paintToggle(); msg.className = 'ac-msg ok'; msg.textContent = want ? 'Pronto: a aba Novelas agora aparece para os visitantes.' : 'Pronto: a aba Novelas está escondida dos visitantes.';
      }).catch(function (err) { inp.checked = !want; msg.className = 'ac-msg err'; msg.textContent = 'Não consegui salvar: ' + err.message; }).then(function () { inp.disabled = false; });
    });
    return function () { if (logs) logs.destroy(); };
  }

  function openSection(id, opts) {
    var sec = sectionById(id) || sectionById('map');
    build();
    if (!dlg.open) dlg.showModal();
    release();
    Object.keys(navItems).forEach(function (k) { navItems[k].classList.toggle('on', k === sec.id); });
    titleEl.textContent = sec.label;
    subEl.textContent = sec.desc || '';
    try { sessionStorage.setItem('fdsflix.adminSection', sec.id); } catch (e) { /* sem storage */ }
    var rel = null;
    if (sec.embed) {
      rel = embed(sec);
    } else if (sec.native === 'map') {
      var box = el('div'); mainEl.appendChild(box);
      var ctl = window.FdsSysMap ? window.FdsSysMap.mountMap(box) : null;
      if (!ctl) box.appendChild(el('p', 'ac-msg err', 'O módulo do mapa não carregou.'));
      rel = function () { if (ctl) ctl.destroy(); };
    } else if (sec.native === 'logs') {
      var lbox = el('div'); lbox.style.height = '100%'; mainEl.appendChild(lbox);
      var lctl = window.FdsSysMap ? window.FdsSysMap.mountLogs(lbox, opts) : null;
      if (!lctl) lbox.appendChild(el('p', 'ac-msg err', 'O módulo de logs não carregou.'));
      rel = function () { if (lctl) lctl.destroy(); };
    } else if (sec.native === 'visitors') {
      mainEl.classList.add('flush');
      var fr = el('iframe', 'ac-frame'); fr.src = 'visitors.html?embed=1'; fr.title = 'Acessos'; mainEl.appendChild(fr);
      rel = function () { fr.src = 'about:blank'; };
    } else if (sec.native === 'novelas') {
      rel = nativeNovelas(opts);
    }
    current = { id: sec.id, section: sec, release: rel };
    mainEl.scrollTop = 0;
    startPoll();
  }

  /* ---------------- selo de saúde (pontinho no botão e na barra lateral) ---------------- */

  function paintHealth(d) {
    sysLevel = d && d.level ? d.level : 'idle';
    var btn = document.getElementById('adminConsoleOpen');
    var dot = btn && btn.querySelector('.ac-dot');
    if (dot) { dot.style.setProperty('--c', levelColor(sysLevel)); dot.title = 'Saúde do sistema: ' + (sysLevel === 'ok' ? 'tudo certo' : (sysLevel === 'warn' ? 'atenção' : 'problema')); }
    if (btn) btn.title = 'Painel admin: mapa do sistema, logs, carga, fontes, site… ' + (sysLevel === 'bad' ? '(há problema agora)' : (sysLevel === 'warn' ? '(há pontos de atenção)' : ''));
    if (badges.map) { badges.map.dot.style.setProperty('--c', levelColor(sysLevel)); badges.map.dot.classList.toggle('on', Boolean(d)); }
  }
  function paintLogBadge(l) {
    if (!badges.logs) return;
    var n = l && l.levels ? l.levels.err : 0;
    badges.logs.n.textContent = n > 99 ? '99+' : String(n);
    badges.logs.n.classList.toggle('on', n > 0);
  }
  function pollOnce() {
    if (document.hidden || !isAdmin()) return;
    api('/api/admin/system').then(paintHealth).catch(function () { /* sem resposta: mantém */ });
    if (dlg && dlg.open) api('/api/admin/system/logs?limit=1&level=err').then(paintLogBadge).catch(function () { /* opcional */ });
  }
  function startPoll() { stopPoll(); pollTimer = setInterval(pollOnce, 20000); pollOnce(); }
  function stopPoll() { clearInterval(pollTimer); pollTimer = 0; bgPoll(); }
  function bgPoll() { clearInterval(bgTimer); bgTimer = setInterval(pollOnce, 60000); }
  var bgTimer = 0;

  /* ---------------- botão na barra e interceptação dos antigos ---------------- */

  function mountButton() {
    var nav = document.querySelector('.nav-right');
    if (!nav || document.getElementById('adminConsoleOpen')) return;
    ensureCss();
    var b = el('button', 'nav-btn admin-only'); b.id = 'adminConsoleOpen'; b.type = 'button'; b.setAttribute('aria-label', 'Painel admin');
    b.title = 'Painel admin: mapa do sistema, logs, carga, fontes, site…';
    b.appendChild(svgIcon('M3 13h8V3H3zm0 8h8v-6H3zm10 0h8V11h-8zm0-18v6h8V3z'));
    b.firstChild.setAttribute('class', 'ic');
    b.appendChild(el('span', 'lbl', 'Painel'));
    b.appendChild(el('i', 'ac-dot'));
    b.addEventListener('click', function () { var last = ''; try { last = sessionStorage.getItem('fdsflix.adminSection') || ''; } catch (e) { /* sem storage */ } openSection(last && sectionById(last) ? last : 'map'); });
    var logout = document.getElementById('adminLogout');
    if (logout && logout.parentNode === nav) nav.insertBefore(b, logout); else nav.appendChild(b);
    Object.keys(FOLD).forEach(function (k) { var o = document.getElementById(k); if (o && k !== 'bwCorner') o.classList.add('fds-folded'); });
  }

  // Qualquer clique num botão antigo (de outro módulo, do aviso de carga, do portão do site…) abre a seção certa aqui.
  document.addEventListener('click', function (e) {
    if (internal || !isAdmin() || !e.target || !e.target.closest) return;
    var hit = e.target.closest('#loadOpen,#siteOpen,#pixOpen,#cfgOpen,#devOpen,#tokyoOpen,#adminVisitors,#bwCorner');
    if (!hit) return;
    var sec = FOLD[hit.id]; if (!sec) return;
    e.preventDefault(); e.stopImmediatePropagation();
    openSection(sec);
  }, true);

  // O botão 🎬 dos controles do player chama window.fdsFlixTokyo.openFor(...) direto (busca do TÍTULO aberto): continua como
  // sempre, em modal próprio; não passa por aqui.

  window.FdsAdmin = { open: openSection, close: function () { if (dlg && dlg.open) dlg.close(); }, sections: FLAT.map(function (s) { return s.id; }) };

  function boot() {
    mountButton();
    // o <html> ganha is-admin quando a senha é aceita (depois do carregamento): reaplica sem recarregar
    var was = isAdmin();
    new MutationObserver(function () { var now = isAdmin(); if (now && !was) { mountButton(); bgPoll(); pollOnce(); } was = now; }).observe(root, { attributes: true, attributeFilter: ['class'] });
    if (isAdmin()) { bgPoll(); setTimeout(pollOnce, 2500); }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
