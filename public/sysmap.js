/*
 * fdsFlix · Mapa do sistema e Logs (só admin; vive dentro do Painel admin, public/admin.js)
 *
 *   FdsSysMap.mountMap(el)            grafo de todas as peças + jornadas + gargalos + rotas
 *   FdsSysMap.mountLogs(el, {service})  logs detalhados de tudo, com filtros
 *
 * Dados: GET /api/admin/system (a cada 4 s com a tela aberta), POST /api/admin/system/probe ("Testar agora"),
 * GET /api/admin/system/logs. Todo texto vindo do servidor entra por textContent.
 */
(function () {
  'use strict';

  var CONFIG = window.__FDSFLIX_CONFIG__ || {};
  var API_BASE = String(CONFIG.apiBase || '').replace(/\/+$/, '');
  var NS = 'http://www.w3.org/2000/svg';

  function adminKey() { try { return localStorage.getItem('fdsflix.adminKey') || ''; } catch (e) { return ''; } }
  function api(path, options) {
    options = options || {};
    var headers = {};
    if (CONFIG.apiKey) headers['x-api-key'] = CONFIG.apiKey;
    if (adminKey()) headers['x-stats-key'] = adminKey();
    return fetch(API_BASE + path, { method: options.method || 'GET', headers: headers, cache: 'no-store' }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (!r.ok) throw new Error(d.error || ('HTTP ' + r.status));
        return d;
      });
    });
  }

  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function sv(tag, attrs, text) {
    var n = document.createElementNS(NS, tag);
    for (var k in attrs) if (attrs[k] != null) n.setAttribute(k, attrs[k]);
    if (text != null) n.textContent = text;
    return n;
  }

  var STATUS = {
    ok: { label: 'Funcionando', color: '#35d07f' },
    idle: { label: 'Sem tráfego', color: '#6f7a99' },
    warn: { label: 'Atenção', color: '#ffb020' },
    bad: { label: 'Com problema', color: '#ff5c5c' },
    off: { label: 'Desligado', color: '#3c3f52' }
  };
  var GROUPS = [
    { id: 'client', label: 'Quem usa' },
    { id: 'core', label: 'Servidor (Render)' },
    { id: 'data', label: 'Dados' },
    { id: 'source', label: 'Fontes de vídeo' },
    { id: 'delivery', label: 'Entrega do vídeo' }
  ];

  var CSS = [
    '.sm{display:flex;flex-direction:column;gap:12px;min-width:0}',
    '.sm-top{display:flex;flex-wrap:wrap;align-items:center;gap:10px 14px;padding:12px 14px;border:1px solid var(--line);border-radius:12px;background:var(--panel-2)}',
    '.sm-top.ok{border-color:rgba(53,208,127,.45)}.sm-top.warn{border-color:rgba(255,176,32,.6)}.sm-top.bad{border-color:rgba(255,92,92,.7)}',
    '.sm-dot{width:12px;height:12px;border-radius:50%;flex:0 0 auto;background:var(--c,#6f7a99);box-shadow:0 0 0 4px color-mix(in srgb,var(--c,#6f7a99) 22%,transparent)}',
    '.sm-top h3{margin:0;font-size:1rem}',
    '.sm-top small{color:var(--muted);display:block;font-size:.78rem;margin-top:2px}',
    '.sm-grow{flex:1;min-width:180px}',
    '.sm-counts{display:flex;gap:6px;flex-wrap:wrap}',
    '.sm-pill{display:inline-flex;align-items:center;gap:6px;font-size:.74rem;padding:3px 10px;border-radius:999px;border:1px solid var(--line);background:var(--panel);color:var(--muted)}',
    '.sm-pill i{width:8px;height:8px;border-radius:50%;background:var(--c)}',
    '.sm-pill b{color:var(--text)}',
    '.sm-actions{display:flex;gap:8px;flex-wrap:wrap;align-items:center}',
    '.sm button.sm-btn{padding:.45rem .9rem;font-size:.82rem}',
    '.sm-tabs{display:inline-flex;border:1px solid var(--line);border-radius:999px;overflow:hidden}',
    '.sm-tabs button{background:transparent;border-radius:0;color:var(--muted);padding:.4rem .9rem;font-size:.8rem;border:0}',
    '.sm-tabs button.on{background:var(--brand);color:#fff}',
    '.sm-main{display:grid;grid-template-columns:minmax(0,1fr) 320px;gap:12px;align-items:start}',
    '.sm-card{border:1px solid var(--line);border-radius:12px;background:var(--panel);min-width:0}',
    '.sm-card > h4{margin:0;padding:10px 14px;font-size:.78rem;letter-spacing:.06em;text-transform:uppercase;color:var(--muted);border-bottom:1px solid var(--line);display:flex;align-items:center;gap:8px}',
    '.sm-card > h4 span{margin-left:auto;text-transform:none;letter-spacing:0;font-weight:500}',
    '.sm-body{padding:12px 14px}',
    '.sm-map{position:relative;overflow:hidden;border-radius:0 0 12px 12px;background:radial-gradient(120% 90% at 50% 0%,rgba(255,255,255,.035),transparent 60%),#0d0d14;touch-action:none;cursor:grab}',
    '.sm-map.drag{cursor:grabbing}',
    '.sm-map svg{display:block;width:100%;height:clamp(420px,calc(100vh - 360px),800px)}',
    '.sm-zoom{position:absolute;right:10px;bottom:10px;display:flex;gap:6px}',
    '.sm-zoom button{width:34px;height:34px;padding:0;border-radius:50%;background:rgba(20,20,29,.9);border:1px solid var(--line);color:var(--text);font-size:1.05rem}',
    '.sm-legend{position:absolute;left:10px;bottom:10px;display:flex;gap:10px;flex-wrap:wrap;font-size:.7rem;color:var(--muted);background:rgba(13,13,20,.86);border:1px solid var(--line);border-radius:999px;padding:4px 12px}',
    '.sm-legend span{display:inline-flex;align-items:center;gap:5px}.sm-legend i{width:8px;height:8px;border-radius:50%}',
    '.sm-lane{fill:rgba(255,255,255,.025);stroke:rgba(255,255,255,.05)}',
    '.sm-lane-t{fill:#7d8597;font-size:11px;letter-spacing:.08em;text-transform:uppercase;font-weight:700}',
    '.sm-edge{fill:none;stroke:#4a4f66;stroke-width:1.2;opacity:.28;transition:opacity .18s,stroke .18s}',
    '.sm-edge.video{stroke-dasharray:3 5;opacity:.14}',
    '.sm-edge.act{opacity:.55}',
    '.sm-edge.warn{stroke:#ffb020;opacity:.75}.sm-edge.bad{stroke:#ff5c5c;opacity:.9;stroke-width:1.8}',
    '.sm-edge.off{stroke-dasharray:2 5;opacity:.12}',
    '.sm-edge.flow{stroke-dasharray:6 9;animation:smflow 1.1s linear infinite}',
    '.sm-edge.hi{opacity:1;stroke-width:2.2}',
    '.sm-edge.dim{opacity:.05}',
    '@keyframes smflow{to{stroke-dashoffset:-30}}',
    '.sm-node{cursor:pointer;outline:none}',
    '.sm-node rect.bg{fill:#171722;stroke:#2e3146;stroke-width:1.2;transition:stroke .15s,fill .15s}',
    '.sm-node:hover rect.bg,.sm-node:focus-visible rect.bg{stroke:#fff}',
    '.sm-node.sel rect.bg{stroke:var(--brand-2);stroke-width:2;fill:#241821}',
    '.sm-node.dim{opacity:.28}',
    '.sm-node.off{opacity:.5}',
    '.sm-node.warn rect.bg{stroke:#ffb020}.sm-node.bad rect.bg{stroke:#ff5c5c;fill:#2a1519}',
    '.sm-node.bad .pulse{animation:smpulse 1.6s ease-out infinite}',
    '.sm-node .nm{fill:#f2f2f7;font-size:13.5px;font-weight:650}',
    '.sm-node .sb{fill:#9aa3bd;font-size:11px}',
    '@keyframes smpulse{0%{r:6;opacity:.7}100%{r:17;opacity:0}}',
    '.sm-side{display:flex;flex-direction:column;gap:12px;min-width:0}',
    '.sm-find{display:flex;gap:10px;padding:9px 0;border-top:1px solid var(--line);cursor:pointer}',
    '.sm-find:first-child{border-top:0;padding-top:0}',
    '.sm-find .sm-dot{margin-top:4px;width:10px;height:10px}',
    '.sm-find b{display:block;font-size:.84rem;line-height:1.3}',
    '.sm-find small{display:block;color:var(--muted);font-size:.76rem;line-height:1.4;margin-top:2px}',
    '.sm-empty{color:var(--muted);font-size:.84rem;padding:6px 0}',
    '.sm-kv{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:10px 0}',
    '.sm-kv div{background:var(--panel-2);border:1px solid var(--line);border-radius:10px;padding:8px 10px;min-width:0}',
    '.sm-kv b{display:block;font-size:1.02rem;font-variant-numeric:tabular-nums}',
    '.sm-kv small{color:var(--muted);font-size:.68rem}',
    '.sm-h{margin:12px 0 4px;font-size:.72rem;letter-spacing:.06em;text-transform:uppercase;color:var(--muted)}',
    '.sm-chips{display:flex;flex-wrap:wrap;gap:6px}',
    '.sm-chip{font-size:.72rem;padding:3px 9px;border-radius:999px;background:var(--panel-2);border:1px solid var(--line);color:var(--text);cursor:pointer}',
    '.sm-chip:hover{border-color:var(--brand)}',
    '.sm-chip i{display:inline-block;width:7px;height:7px;border-radius:50%;margin-right:5px;background:var(--c)}',
    '.sm-spark{width:100%;height:46px;display:block}',
    '.sm-bar{height:8px;border-radius:6px;background:#1b1f29;overflow:hidden;margin:4px 0 2px}',
    '.sm-bar i{display:block;height:100%;border-radius:6px;background:var(--c,#4f8dff)}',
    '.sm-row{display:flex;justify-content:space-between;gap:10px;font-size:.78rem;margin-top:6px}',
    '.sm-row span{color:var(--muted)}',
    '.sm-why{font-size:.84rem;line-height:1.45;margin:6px 0}',
    '.sm-hint{font-size:.78rem;line-height:1.45;padding:8px 10px;border-radius:10px;border:1px dashed rgba(255,176,32,.5);background:rgba(255,176,32,.07);color:#ffd9a0;margin:8px 0}',
    '.sm-path{display:grid;grid-template-columns:150px minmax(0,1fr);gap:8px 12px;padding:10px 0;border-top:1px solid var(--line);align-items:center}',
    '.sm-path:first-child{border-top:0}',
    '.sm-path > b{font-size:.84rem;display:flex;align-items:center;gap:8px}',
    '.sm-chain{display:flex;flex-wrap:wrap;gap:4px;align-items:center}',
    '.sm-step{font-size:.72rem;padding:4px 9px;border-radius:8px;border:1px solid var(--line);background:var(--panel-2);display:inline-flex;gap:6px;align-items:center;cursor:default}',
    '.sm-step i{width:7px;height:7px;border-radius:50%;background:var(--c)}',
    '.sm-step.weak{border-color:var(--c);box-shadow:0 0 0 2px color-mix(in srgb,var(--c) 22%,transparent)}',
    '.sm-arrow{color:#4a4f66;font-size:.7rem}',
    '.sm-tbl{width:100%;border-collapse:collapse;font-size:.78rem}',
    '.sm-tbl th{text-align:left;color:var(--muted);font-weight:600;font-size:.68rem;text-transform:uppercase;letter-spacing:.05em;padding:6px 8px;border-bottom:1px solid var(--line)}',
    '.sm-tbl td{padding:7px 8px;border-bottom:1px solid rgba(255,255,255,.05);font-variant-numeric:tabular-nums}',
    '.sm-tbl td.num,.sm-tbl th.num{text-align:right}',
    '.sm-tbl tr.click{cursor:pointer}.sm-tbl tr.click:hover td{background:rgba(255,255,255,.03)}',
    '.sm-share{display:inline-block;height:6px;border-radius:4px;background:var(--brand);vertical-align:middle;margin-right:6px;min-width:2px}',
    '.sm-list{overflow:auto}',
    '.sm-note{font-size:.74rem;color:var(--muted);line-height:1.45}',
    '.sm-err{color:var(--err);font-size:.84rem;padding:10px 0}',
    /* logs */
    '.lg{display:flex;flex-direction:column;gap:10px;min-width:0;height:100%}',
    '.lg-bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center}',
    '.lg-bar select,.lg-bar input{background:var(--panel-2);border:1px solid var(--line);border-radius:999px;color:var(--text);padding:.45rem .8rem;font-size:.82rem;outline:none;min-width:0}',
    '.lg-bar input{flex:1;min-width:140px}',
    '.lg-bar select:focus,.lg-bar input:focus{border-color:var(--brand)}',
    '.lg-chip{padding:.4rem .85rem;font-size:.78rem;border-radius:999px;background:var(--panel-2);border:1px solid var(--line);color:var(--muted);font-weight:600}',
    '.lg-chip.on{background:var(--brand);border-color:var(--brand);color:#fff}',
    '.lg-chip b{font-variant-numeric:tabular-nums;margin-left:4px;opacity:.85}',
    '.lg-list{flex:1;min-height:320px;max-height:calc(100vh - 290px);overflow:auto;border:1px solid var(--line);border-radius:12px;background:rgba(0,0,0,.3);padding:6px 0;font:12px/1.55 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}',
    '.lg-row{display:grid;grid-template-columns:62px 14px 128px minmax(0,1fr);gap:0 8px;padding:2px 12px;align-items:baseline}',
    '.lg-row:hover{background:rgba(255,255,255,.04)}',
    '.lg-row .t{color:#6b7385}',
    '.lg-row .lv{width:8px;height:8px;border-radius:50%;background:#7d8597;align-self:center}',
    '.lg-row.warn .lv{background:#ffb020}.lg-row.err .lv{background:#ff5c5c}.lg-row.ok .lv{background:#35d07f}',
    '.lg-row .sv{color:#9fd1ff;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;cursor:pointer}',
    '.lg-row .sv:hover{text-decoration:underline}',
    '.lg-row .m{white-space:pre-wrap;word-break:break-word;color:#c9d4e3}',
    '.lg-row.warn .m{color:#ffd479}.lg-row.err .m{color:#ff9d9d}.lg-row.ok .m{color:#8ee9b2}',
    '.lg-empty{color:var(--muted);padding:18px;text-align:center;font:13px system-ui}',
    '@media (max-width:1100px){.sm-main{grid-template-columns:minmax(0,1fr)}}',
    '@media (max-width:640px){.sm-path{grid-template-columns:1fr}.lg-row{grid-template-columns:54px 12px minmax(0,1fr)}.lg-row .sv{display:none}.sm-kv{grid-template-columns:repeat(2,1fr)}}'
  ].join('\n');

  var cssDone = false;
  function ensureCss() {
    if (cssDone) return;
    cssDone = true;
    var st = el('style');
    st.textContent = CSS;
    document.head.appendChild(st);
  }

  /* ---------------------------- formatação ---------------------------- */

  function fmtMs(ms) { if (ms == null) return '—'; return ms >= 1000 ? (ms / 1000).toFixed(1).replace('.', ',') + ' s' : Math.round(ms) + ' ms'; }
  function fmtPct(v) { return v == null ? '—' : (v >= 10 ? Math.round(v) : v.toFixed(1).replace('.', ',')) + '%'; }
  function fmtAgo(t, now) {
    if (!t) return 'nunca';
    var s = Math.max(0, Math.round(((now || Date.now()) - t) / 1000));
    if (s < 60) return 'há ' + s + ' s';
    if (s < 3600) return 'há ' + Math.round(s / 60) + ' min';
    return 'há ' + Math.round(s / 3600) + ' h';
  }
  function fmtTime(t) { return new Date(t).toLocaleTimeString('pt-BR'); }
  function colorOf(status) { return (STATUS[status] || STATUS.idle).color; }

  function spark(values, color, opts) {
    opts = opts || {};
    var w = 300; var h = 46; var pad = 3;
    var svg = sv('svg', { viewBox: '0 0 ' + w + ' ' + h, class: 'sm-spark', preserveAspectRatio: 'none', 'aria-hidden': 'true' });
    var nums = values.map(function (v) { return v == null ? null : Number(v); });
    var max = Math.max.apply(null, nums.filter(function (v) { return v != null; }).concat([opts.min || 1]));
    var pts = [];
    nums.forEach(function (v, i) {
      if (v == null) return;
      pts.push([pad + (i / Math.max(1, nums.length - 1)) * (w - pad * 2), h - pad - (v / max) * (h - pad * 2)]);
    });
    svg.appendChild(sv('line', { x1: 0, y1: h - 1, x2: w, y2: h - 1, stroke: '#2a2a3a', 'stroke-width': 1 }));
    if (pts.length > 1) {
      var d = pts.map(function (p, i) { return (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1); }).join(' ');
      svg.appendChild(sv('path', { d: d + ' L' + pts[pts.length - 1][0].toFixed(1) + ' ' + (h - 1) + ' L' + pts[0][0].toFixed(1) + ' ' + (h - 1) + ' Z', fill: color, opacity: .16 }));
      svg.appendChild(sv('path', { d: d, fill: 'none', stroke: color, 'stroke-width': 1.6, 'stroke-linejoin': 'round' }));
    } else if (pts.length === 1) svg.appendChild(sv('circle', { cx: pts[0][0], cy: pts[0][1], r: 2, fill: color }));
    return svg;
  }

  /* =============================== MAPA =============================== */

  var NODE_W = 156; var NODE_H = 38; var COL_GAP = 50; var ROW_GAP = 10; var PAD_X = 22; var PAD_T = 44;

  function layout(nodes) {
    var cols = GROUPS.map(function (g) { return nodes.filter(function (n) { return n.group === g.id; }); });
    var maxRows = Math.max.apply(null, cols.map(function (c) { return c.length; }));
    var colH = maxRows * (NODE_H + ROW_GAP) - ROW_GAP;
    var pos = {};
    cols.forEach(function (list, ci) {
      var h = list.length * (NODE_H + ROW_GAP) - ROW_GAP;
      var y0 = PAD_T + (colH - h) / 2;
      list.forEach(function (n, ri) {
        pos[n.id] = { x: PAD_X + ci * (NODE_W + COL_GAP), y: y0 + ri * (NODE_H + ROW_GAP), col: ci };
      });
    });
    return { pos: pos, width: PAD_X * 2 + GROUPS.length * NODE_W + (GROUPS.length - 1) * COL_GAP, height: PAD_T + colH + 44, colH: colH };
  }

  function edgePath(a, b, type, lay) {
    var x1; var y1 = a.y + NODE_H / 2; var x2; var y2 = b.y + NODE_H / 2;
    if (type === 'video' || b.col < a.col) {
      x1 = a.x; x2 = b.x + NODE_W; // sai pela esquerda do nó de entrega e volta para a direita do cliente
      var low = lay.height - 18;
      return 'M' + x1 + ' ' + y1 + ' C' + (x1 - 60) + ' ' + low + ' ' + (x2 + 60) + ' ' + low + ' ' + x2 + ' ' + y2;
    }
    if (a.col === b.col) {
      x1 = a.x; x2 = b.x;
      var bulge = Math.min(46, 16 + Math.abs(y2 - y1) * 0.12);
      return 'M' + x1 + ' ' + y1 + ' C' + (x1 - bulge) + ' ' + y1 + ' ' + (x2 - bulge) + ' ' + y2 + ' ' + x2 + ' ' + y2;
    }
    x1 = a.x + NODE_W; x2 = b.x;
    var dx = Math.max(40, (x2 - x1) * 0.5);
    return 'M' + x1 + ' ' + y1 + ' C' + (x1 + dx) + ' ' + y1 + ' ' + (x2 - dx) + ' ' + y2 + ' ' + x2 + ' ' + y2;
  }

  function nodeSub(n) {
    var m = n.metrics;
    if (n.status === 'off') return 'desligado';
    if (n.id === 'render' && n.extra) return n.extra.cpuPct != null ? 'CPU ' + Math.round(n.extra.cpuPct) + '% · RAM ' + Math.round(n.extra.memPct || 0) + '%' : 'no ar';
    if (n.id === 'visitors' && n.extra) return (n.extra.online || 0) + ' online · ' + (n.extra.watching || 0) + ' assistindo';
    if (n.id === 'streamguard' && n.extra) return n.extra.waiting ? n.extra.waiting + ' na fila' : 'sem fila';
    if ((n.id === 'vpool' || n.id === 'adnodes' || n.id === 'tnodes') && n.extra && n.extra.nodes) {
      var ok = n.extra.nodes.filter(function (x) { return !x.exhausted && !x.cooling; }).length;
      return ok + '/' + n.extra.nodes.length + ' nós disponíveis';
    }
    if (m && m.calls5) return (m.calls5 / 5).toFixed(m.calls5 >= 10 ? 0 : 1).replace('.', ',') + '/min · p95 ' + fmtMs(m.p95);
    if (n.extra && n.extra.probe && n.status !== 'idle') return 'teste ' + fmtMs(n.extra.probe.ms);
    return STATUS[n.status].label.toLowerCase();
  }

  function mountMap(root) {
    ensureCss();
    root.textContent = '';
    var wrap = el('div', 'sm');
    root.appendChild(wrap);

    var state = { data: null, sel: '', hover: '', view: 'map', timer: 0, destroyed: false, busy: false, auto: true, k: 1, x: 0, y: 0, probing: false, err: '' };

    var top = el('div', 'sm-top');
    var topDot = el('i', 'sm-dot');
    var topText = el('div', 'sm-grow');
    var topTitle = el('h3', '', 'Carregando…');
    var topSub = el('small', '', '');
    topText.appendChild(topTitle); topText.appendChild(topSub);
    var counts = el('div', 'sm-counts');
    var actions = el('div', 'sm-actions');
    var tabs = el('div', 'sm-tabs');
    var tabMap = el('button', 'on', 'Mapa'); tabMap.type = 'button';
    var tabList = el('button', '', 'Lista'); tabList.type = 'button';
    tabs.appendChild(tabMap); tabs.appendChild(tabList);
    var probeBtn = el('button', 'sm-btn', '⚡ Testar agora'); probeBtn.type = 'button';
    probeBtn.title = 'Faz uma chamada leve a cada serviço para confirmar quem está de pé (não conta nas estatísticas)';
    var autoBtn = el('button', 'sm-btn ghost', '● Ao vivo'); autoBtn.type = 'button';
    actions.appendChild(tabs); actions.appendChild(probeBtn); actions.appendChild(autoBtn);
    top.appendChild(topDot); top.appendChild(topText); top.appendChild(counts); top.appendChild(actions);

    var main = el('div', 'sm-main');
    var mapCard = el('div', 'sm-card');
    var mapHead = el('h4', '', 'Mapa de serviços'); var mapHeadR = el('span', '', ''); mapHead.appendChild(mapHeadR);
    var mapBox = el('div', 'sm-map');
    var listBox = el('div', 'sm-body sm-list'); listBox.hidden = true;
    mapCard.appendChild(mapHead); mapCard.appendChild(mapBox); mapCard.appendChild(listBox);
    var side = el('div', 'sm-side');
    main.appendChild(mapCard); main.appendChild(side);

    var pathsCard = el('div', 'sm-card');
    pathsCard.appendChild(el('h4', '', 'Jornadas: onde o elo mais fraco está'));
    var pathsBody = el('div', 'sm-body'); pathsCard.appendChild(pathsBody);

    var routesCard = el('div', 'sm-card');
    var routesHead = el('h4', '', 'Onde o servidor gasta tempo'); routesHead.appendChild(el('span', '', 'últimos 5 min · pedidos que o Render atende'));
    routesCard.appendChild(routesHead);
    var routesBody = el('div', 'sm-body sm-list'); routesCard.appendChild(routesBody);

    wrap.appendChild(top); wrap.appendChild(main); wrap.appendChild(pathsCard); wrap.appendChild(routesCard);
    wrap.appendChild(el('p', 'sm-note', ''));

    var svg; var viewport; var nodeEls = {}; var edgeEls = []; var lay = null; var sig = '';

    /* ---- construir o SVG (só quando a estrutura muda; depois só pinta) ---- */
    function build() {
      var d = state.data;
      lay = layout(d.nodes);
      mapBox.textContent = '';
      svg = sv('svg', { viewBox: '0 0 ' + lay.width + ' ' + lay.height, role: 'img', 'aria-label': 'Mapa de serviços do fdsFlix' });
      viewport = sv('g', { class: 'sm-vp' });
      svg.appendChild(viewport);
      GROUPS.forEach(function (g, ci) {
        var x = PAD_X + ci * (NODE_W + COL_GAP) - 12;
        viewport.appendChild(sv('rect', { class: 'sm-lane', x: x, y: 8, width: NODE_W + 24, height: lay.height - 16, rx: 14 }));
        viewport.appendChild(sv('text', { class: 'sm-lane-t', x: x + 14, y: 30 }, g.label));
      });
      var eg = sv('g'); var ng = sv('g');
      viewport.appendChild(eg); viewport.appendChild(ng);
      edgeEls = [];
      d.edges.forEach(function (e) {
        var a = lay.pos[e.from]; var b = lay.pos[e.to];
        if (!a || !b) return;
        var p = sv('path', { class: 'sm-edge', d: edgePath(a, b, e.type, lay) });
        var t = sv('title', {}, e.label ? (e.from + ' → ' + e.to + ' · ' + e.label) : (e.from + ' → ' + e.to));
        p.appendChild(t);
        eg.appendChild(p);
        edgeEls.push({ el: p, e: e });
      });
      nodeEls = {};
      d.nodes.forEach(function (n) {
        var p = lay.pos[n.id];
        var g = sv('g', { class: 'sm-node', transform: 'translate(' + p.x + ',' + p.y + ')', tabindex: 0, role: 'button', 'data-id': n.id });
        g.appendChild(sv('rect', { class: 'bg', width: NODE_W, height: NODE_H, rx: 10 }));
        g.appendChild(sv('circle', { class: 'pulse', cx: 15, cy: NODE_H / 2, r: 6, fill: 'none', stroke: '#ff5c5c', 'stroke-width': 2, opacity: 0 }));
        g.appendChild(sv('circle', { class: 'dot', cx: 15, cy: NODE_H / 2, r: 5 }));
        g.appendChild(sv('text', { class: 'nm', x: 28, y: 16 }, n.label.length > 20 ? n.label.slice(0, 19) + '…' : n.label));
        g.appendChild(sv('text', { class: 'sb', x: 28, y: 30 }, ''));
        g.appendChild(sv('title', {}, n.label));
        g.addEventListener('click', function (ev) { ev.stopPropagation(); select(n.id); });
        g.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); select(n.id); } });
        g.addEventListener('mouseenter', function () { state.hover = n.id; highlight(); });
        g.addEventListener('mouseleave', function () { state.hover = ''; highlight(); });
        ng.appendChild(g);
        nodeEls[n.id] = g;
      });
      mapBox.appendChild(svg);
      var legend = el('div', 'sm-legend');
      ['ok', 'warn', 'bad', 'idle', 'off'].forEach(function (k) {
        var s = el('span'); var i = el('i'); i.style.background = colorOf(k); s.appendChild(i); s.appendChild(document.createTextNode(STATUS[k].label)); legend.appendChild(s);
      });
      mapBox.appendChild(legend);
      var zoom = el('div', 'sm-zoom');
      [['+', 1.25, 'Aproximar'], ['−', 0.8, 'Afastar'], ['⟲', 0, 'Centralizar']].forEach(function (z) {
        var b = el('button', '', z[0]); b.type = 'button'; b.title = z[2]; b.setAttribute('aria-label', z[2]);
        b.addEventListener('click', function (ev) { ev.stopPropagation(); if (!z[1]) { state.k = 1; state.x = 0; state.y = 0; } else zoomAt(z[1], lay.width / 2, lay.height / 2); applyVp(); });
        zoom.appendChild(b);
      });
      mapBox.appendChild(zoom);
      attachPanZoom();
      applyVp();
    }

    function applyVp() { if (viewport) viewport.setAttribute('transform', 'translate(' + state.x.toFixed(1) + ',' + state.y.toFixed(1) + ') scale(' + state.k.toFixed(3) + ')'); }
    function zoomAt(f, cx, cy) {
      var nk = Math.max(0.5, Math.min(3, state.k * f));
      var r = nk / state.k;
      state.x = cx - (cx - state.x) * r; state.y = cy - (cy - state.y) * r; state.k = nk;
    }
    function svgPoint(ev) {
      var r = svg.getBoundingClientRect();
      var sx = lay.width / r.width; var sy = lay.height / r.height; var s = Math.max(sx, sy); // preserveAspectRatio meet
      var offX = (r.width * s - lay.width) / 2; var offY = (r.height * s - lay.height) / 2;
      return { x: (ev.clientX - r.left) * s - offX, y: (ev.clientY - r.top) * s - offY, s: s };
    }
    function attachPanZoom() {
      var drag = null;
      mapBox.addEventListener('wheel', function (ev) {
        if (!ev.ctrlKey && !ev.metaKey && Math.abs(ev.deltaY) < 1) return;
        ev.preventDefault();
        var p = svgPoint(ev);
        zoomAt(ev.deltaY < 0 ? 1.12 : 0.89, p.x, p.y); applyVp();
      }, { passive: false });
      mapBox.addEventListener('pointerdown', function (ev) {
        if (ev.target.closest && ev.target.closest('.sm-node,.sm-zoom')) return;
        drag = { x: ev.clientX, y: ev.clientY, ox: state.x, oy: state.y, s: svgPoint(ev).s };
        mapBox.classList.add('drag');
        try { mapBox.setPointerCapture(ev.pointerId); } catch (e) { /* sem captura */ }
      });
      mapBox.addEventListener('pointermove', function (ev) {
        if (!drag) return;
        state.x = drag.ox + (ev.clientX - drag.x) * drag.s; state.y = drag.oy + (ev.clientY - drag.y) * drag.s; applyVp();
      });
      var end = function () { drag = null; mapBox.classList.remove('drag'); };
      mapBox.addEventListener('pointerup', end); mapBox.addEventListener('pointercancel', end);
      mapBox.addEventListener('click', function (ev) { if (!(ev.target.closest && ev.target.closest('.sm-node'))) select(''); });
    }

    /* ---- pintar estados ---- */
    function paint() {
      var d = state.data;
      var byId = {}; d.nodes.forEach(function (n) { byId[n.id] = n; });
      d.nodes.forEach(function (n) {
        var g = nodeEls[n.id]; if (!g) return;
        g.setAttribute('class', 'sm-node ' + n.status + (state.sel === n.id ? ' sel' : ''));
        g.querySelector('.dot').setAttribute('fill', colorOf(n.status));
        g.querySelector('.sb').textContent = nodeSub(n);
        g.setAttribute('aria-label', n.label + ': ' + STATUS[n.status].label + '. ' + n.why);
      });
      d.edges.forEach(function (e, i) {
        var ref = edgeEls[i]; if (!ref) return;
        var cls = 'sm-edge ' + (e.type === 'video' ? 'video ' : '') + (e.status === 'warn' || e.status === 'bad' || e.status === 'off' ? e.status + ' ' : '') + (e.calls5 > 0 && e.status !== 'off' ? 'act flow' : '');
        ref.el.setAttribute('class', cls.trim());
        ref.e = e;
      });
      highlight();
    }

    function neighbors(id) {
      var set = {}; set[id] = 1;
      state.data.edges.forEach(function (e) { if (e.from === id) set[e.to] = 1; if (e.to === id) set[e.from] = 1; });
      return set;
    }
    function highlight() {
      if (!state.data) return;
      var focus = state.hover || state.sel;
      var near = focus ? neighbors(focus) : null;
      state.data.nodes.forEach(function (n) {
        var g = nodeEls[n.id]; if (!g) return;
        g.classList.toggle('dim', Boolean(near) && !near[n.id]);
      });
      edgeEls.forEach(function (r) {
        var on = focus && (r.e.from === focus || r.e.to === focus);
        r.el.classList.toggle('hi', Boolean(on));
        r.el.classList.toggle('dim', Boolean(focus) && !on);
      });
    }

    /* ---- painel lateral ---- */
    function select(id) {
      state.sel = id || '';
      if (state.data) { paint(); paintSide(); }
    }

    function chipFor(n, onClick) {
      var c = el('button', 'sm-chip'); c.type = 'button';
      c.style.setProperty('--c', colorOf(n.status));
      c.appendChild(el('i')); c.appendChild(document.createTextNode(n.label));
      c.addEventListener('click', onClick || function () { select(n.id); });
      return c;
    }

    function kv(label, value) { var d = el('div'); d.appendChild(el('b', '', value)); d.appendChild(el('small', '', label)); return d; }

    function usageRow(parent, row) {
      var item = el('div');
      var top2 = el('div', 'sm-row'); top2.style.marginTop = '8px';
      var name = el('b', '', row.label || row.host); name.style.fontSize = '.8rem';
      var tag = row.exhausted ? 'cheio' : (row.cooling ? 'esfriando' : (row.asleep ? 'dormindo' : (row.legacy ? 'build antigo' : '')));
      top2.appendChild(name); top2.appendChild(el('span', '', tag));
      item.appendChild(top2);
      var pctv = row.pct != null ? row.pct : 0;
      var bar = el('div', 'sm-bar'); var fill = el('i'); fill.style.width = Math.min(100, pctv) + '%';
      fill.style.setProperty('--c', pctv >= 90 || row.exhausted ? '#ff5c5c' : (pctv >= 70 ? '#ffb020' : '#4f8dff'));
      bar.appendChild(fill); item.appendChild(bar);
      var meta = [];
      if (row.usedGb != null) meta.push(row.usedGb + ' de ' + row.quotaGb + ' GB (' + Math.round(pctv) + '%)');
      else meta.push(Math.round(pctv) + '% da banda');
      if (row.pctHours != null) meta.push(Math.round(row.pctHours) + '% das horas');
      if (row.filmsLeft != null) meta.push('cabem ~' + row.filmsLeft + ' filmes');
      if (row.lastError) meta.push(row.lastError);
      item.appendChild(el('div', 'sm-note', meta.join(' · ')));
      parent.appendChild(item);
    }

    function paintSide() {
      var d = state.data; side.textContent = '';
      var n = state.sel ? d.nodes.filter(function (x) { return x.id === state.sel; })[0] : null;
      if (!n) {
        var card = el('div', 'sm-card');
        var h = el('h4', '', 'Gargalos e alertas'); h.appendChild(el('span', '', d.findings.length ? d.findings.length + ' ponto(s)' : 'tudo certo'));
        card.appendChild(h);
        var body = el('div', 'sm-body');
        if (!d.findings.length) body.appendChild(el('p', 'sm-empty', 'Nenhum gargalo agora. Clique num nó do mapa para ver os números dele.'));
        d.findings.forEach(function (f) {
          var row = el('div', 'sm-find');
          var dot = el('i', 'sm-dot'); dot.style.setProperty('--c', colorOf(f.level));
          var txt = el('div'); txt.appendChild(el('b', '', f.title));
          if (f.hint) txt.appendChild(el('small', '', f.hint));
          row.appendChild(dot); row.appendChild(txt);
          if (f.node) row.addEventListener('click', function () { select(f.node); });
          body.appendChild(row);
        });
        card.appendChild(body); side.appendChild(card);
        if (d.other && d.other.length) {
          var oc = el('div', 'sm-card'); oc.appendChild(el('h4', '', 'Outros destinos (sem nó próprio)'));
          var ob = el('div', 'sm-body');
          var t = el('table', 'sm-tbl'); var tr = el('tr');
          ['Host', 'Chamadas', 'Falhas', 'p95'].forEach(function (c, i) { tr.appendChild(el('th', i ? 'num' : '', c)); });
          t.appendChild(tr);
          d.other.slice(0, 8).forEach(function (o) {
            var r = el('tr'); r.appendChild(el('td', '', o.host)); r.appendChild(el('td', 'num', String(o.calls))); r.appendChild(el('td', 'num', String(o.fail))); r.appendChild(el('td', 'num', fmtMs(o.p95))); t.appendChild(r);
          });
          ob.appendChild(t); oc.appendChild(ob); side.appendChild(oc);
        }
        return;
      }
      var card2 = el('div', 'sm-card');
      var head = el('h4', '', n.label);
      var close = el('span', ''); var cb = el('button', 'ghost', '✕'); cb.type = 'button'; cb.style.padding = '.1rem .5rem'; cb.setAttribute('aria-label', 'Fechar detalhes'); cb.addEventListener('click', function () { select(''); });
      close.appendChild(cb); head.appendChild(close);
      card2.appendChild(head);
      var b = el('div', 'sm-body');
      var pill = el('span', 'sm-pill'); pill.style.setProperty('--c', colorOf(n.status)); pill.appendChild(el('i')); pill.appendChild(el('b', '', STATUS[n.status].label)); b.appendChild(pill);
      b.appendChild(el('p', 'sm-why', n.why));
      if (n.hint && (n.status === 'warn' || n.status === 'bad')) b.appendChild(el('div', 'sm-hint', '💡 ' + n.hint));
      b.appendChild(el('p', 'sm-note', n.desc));

      var m = n.metrics;
      if (m) {
        var g = el('div', 'sm-kv');
        g.appendChild(kv('chamadas / 5 min', String(m.calls5)));
        g.appendChild(kv('falhas', m.calls5 ? fmtPct(m.failPct5) : '—'));
        g.appendChild(kv('p95', fmtMs(m.p95)));
        g.appendChild(kv('p50', fmtMs(m.p50)));
        g.appendChild(kv('último ok', fmtAgo(m.lastOkAt, d.now)));
        g.appendChild(kv('última falha', fmtAgo(m.lastFailAt, d.now)));
        b.appendChild(g);
        if (m.lastErr) b.appendChild(el('p', 'sm-note', 'Último erro: ' + m.lastErr));
        if (n.series) {
          b.appendChild(el('div', 'sm-h', 'Chamadas por minuto · 30 min'));
          b.appendChild(spark(n.series.calls, colorOf(n.status === 'idle' ? 'ok' : n.status)));
          if (n.series.fails.some(function (v) { return v > 0; })) { b.appendChild(el('div', 'sm-h', 'Falhas por minuto')); b.appendChild(spark(n.series.fails, '#ff5c5c')); }
          if (n.series.p95.some(function (v) { return v != null; })) { b.appendChild(el('div', 'sm-h', 'Tempo p95 (ms)')); b.appendChild(spark(n.series.p95, '#ffb020')); }
        }
      }
      var x = n.extra || {};
      if (n.id === 'render') {
        var gr = el('div', 'sm-kv');
        gr.appendChild(kv('CPU do plano', x.cpuPct != null ? Math.round(x.cpuPct) + '%' : '—'));
        gr.appendChild(kv('memória', x.memPct != null ? Math.round(x.memPct) + '% (' + (x.memMB || 0) + ' MB)' : '—'));
        gr.appendChild(kv('atraso p99', fmtMs(x.lagP99Ms)));
        gr.appendChild(kv('pedidos/s', x.rps != null ? String(x.rps) : '—'));
        gr.appendChild(kv('plays/min', x.playsPerMin != null ? String(x.playsPerMin) : '—'));
        gr.appendChild(kv('teto estimado', x.projectedMaxOnline ? '~' + x.projectedMaxOnline + ' online' : 'precisa de 8+ online'));
        b.appendChild(gr);
        if (x.egress) {
          b.appendChild(el('div', 'sm-h', 'Banda de saída no mês'));
          var pe = Math.min(100, (x.egress.monthGb / x.egress.limitGb) * 100);
          var bar = el('div', 'sm-bar'); var f = el('i'); f.style.width = pe + '%'; f.style.setProperty('--c', pe >= 90 ? '#ff5c5c' : (pe >= 70 ? '#ffb020' : '#4f8dff')); bar.appendChild(f); b.appendChild(bar);
          b.appendChild(el('div', 'sm-note', x.egress.monthGb.toFixed(2).replace('.', ',') + ' de ' + x.egress.limitGb + ' GB (limite assumido; ajuste com RENDER_EGRESS_GB) · vídeo pelo Render: ' + Math.round(x.egress.videoMb) + ' MB'));
          if (x.egress.top && x.egress.top.length) b.appendChild(el('div', 'sm-note', 'Maiores destinos: ' + x.egress.top.map(function (t) { return t.host + ' ' + t.mb + ' MB'; }).join(' · ')));
        }
        (x.alerts || []).forEach(function (a) { b.appendChild(el('p', 'sm-note', '• ' + a.title)); });
      }
      if (n.id === 'streamguard') {
        var gs = el('div', 'sm-kv'); gs.appendChild(kv('na fila', String(x.waiting || 0))); gs.appendChild(kv('em andamento', String(x.running == null ? '—' : x.running))); gs.appendChild(kv('juntados', String(x.merged == null ? '—' : x.merged))); b.appendChild(gs);
      }
      if (n.id === 'vidsrc' && x.breaker) b.appendChild(el('p', 'sm-note', 'Disjuntor: ' + (x.breaker.reason || '') + (x.breaker.until ? ' · até ' + fmtTime(Date.parse(x.breaker.until)) : '')));
      if (n.id === 'visitors') { var gv = el('div', 'sm-kv'); gv.appendChild(kv('online agora', String(x.online || 0))); gv.appendChild(kv('assistindo', String(x.watching || 0))); gv.appendChild(kv('vistos em 5 min', String(x.online5 || 0))); b.appendChild(gv); }
      if (n.id === 'cinepro') { b.appendChild(el('p', 'sm-note', 'Reinícios: ' + (x.restarts || 0) + (x.rssMB ? ' · RAM ' + x.rssMB + ' MB' : ''))); }
      if (n.id === 'novelas' && x.public != null) b.appendChild(el('p', 'sm-note', x.public ? 'A aba está pública para os visitantes.' : 'A aba está escondida (só admin).'));
      if (x.nodes && x.nodes.length) {
        b.appendChild(el('div', 'sm-h', 'Cada nó (' + x.nodes.length + ')'));
        x.nodes.forEach(function (row) { usageRow(b, row); });
      }
      if (x.probe) b.appendChild(el('p', 'sm-note', 'Teste ativo ' + fmtAgo(x.probe.at, d.now) + ': ' + x.probe.note));
      if (n.hosts && n.hosts.length) { b.appendChild(el('div', 'sm-h', 'Hosts vistos')); b.appendChild(el('p', 'sm-note', n.hosts.join(', '))); }

      var deps = d.edges.filter(function (e) { return e.from === n.id && e.type !== 'video'; }).map(function (e) { return e.to; });
      var users = d.edges.filter(function (e) { return e.to === n.id && e.type !== 'video'; }).map(function (e) { return e.from; });
      var byId = {}; d.nodes.forEach(function (q) { byId[q.id] = q; });
      if (deps.length) { b.appendChild(el('div', 'sm-h', 'Depende de')); var c1 = el('div', 'sm-chips'); deps.forEach(function (id) { if (byId[id]) c1.appendChild(chipFor(byId[id])); }); b.appendChild(c1); }
      if (users.length) { b.appendChild(el('div', 'sm-h', 'Quem usa')); var c2 = el('div', 'sm-chips'); users.forEach(function (id) { if (byId[id]) c2.appendChild(chipFor(byId[id])); }); b.appendChild(c2); }
      var logBtn = el('button', 'ghost sm-btn', 'Ver logs de ' + n.label); logBtn.type = 'button'; logBtn.style.marginTop = '12px';
      logBtn.addEventListener('click', function () { if (window.FdsAdmin) window.FdsAdmin.open('logs', { service: n.id }); });
      b.appendChild(logBtn);
      card2.appendChild(b); side.appendChild(card2);
    }

    function paintPaths() {
      var d = state.data; pathsBody.textContent = '';
      d.paths.forEach(function (p) {
        var row = el('div', 'sm-path');
        var name = el('b'); var dot = el('i', 'sm-dot'); dot.style.setProperty('--c', colorOf(p.status)); name.appendChild(dot); name.appendChild(document.createTextNode(p.label));
        var chain = el('div', 'sm-chain');
        p.steps.forEach(function (s, i) {
          if (i) chain.appendChild(el('span', 'sm-arrow', '›'));
          var st = el('span', 'sm-step' + (p.bottleneck && p.bottleneck.step === s.label ? ' weak' : '')); st.style.setProperty('--c', colorOf(s.status));
          st.appendChild(el('i')); st.appendChild(document.createTextNode(s.label)); st.title = s.why;
          st.style.cursor = 'pointer';
          st.addEventListener('click', function () { var first = s.nodes.filter(function (id) { return d.nodes.some(function (q) { return q.id === id; }); })[0]; if (first) { state.view = 'map'; syncView(); select(first); } });
          chain.appendChild(st);
        });
        row.appendChild(name); row.appendChild(chain);
        if (p.bottleneck) { var why = el('div', 'sm-note', '⚠ ' + p.bottleneck.step + ': ' + p.bottleneck.why); why.style.gridColumn = '1 / -1'; row.appendChild(why); }
        pathsBody.appendChild(row);
      });
    }

    function paintRoutes() {
      var d = state.data; routesBody.textContent = '';
      if (!d.routes.length) { routesBody.appendChild(el('p', 'sm-empty', 'Ninguém usou o site nos últimos 5 min.')); return; }
      var t = el('table', 'sm-tbl'); var hr = el('tr');
      [['Rota', ''], ['Pedidos/min', 'num'], ['Erros 5xx', 'num'], ['p50', 'num'], ['p95', 'num'], ['Parte do tempo gasto', '']].forEach(function (c) { hr.appendChild(el('th', c[1], c[0])); });
      t.appendChild(hr);
      d.routes.forEach(function (r) {
        var tr = el('tr');
        tr.appendChild(el('td', '', r.label));
        tr.appendChild(el('td', 'num', String(r.perMin).replace('.', ',')));
        var f = el('td', 'num', r.fail ? r.fail + ' (' + fmtPct(r.failPct) + ')' : '0'); if (r.failPct >= 20) f.style.color = 'var(--err)'; tr.appendChild(f);
        tr.appendChild(el('td', 'num', fmtMs(r.p50)));
        var p = el('td', 'num', fmtMs(r.p95)); if (r.p95 >= 6000) p.style.color = 'var(--warn)'; tr.appendChild(p);
        var s = el('td'); var bar = el('span', 'sm-share'); bar.style.width = Math.max(2, (r.cpuShare || 0) * 1.2) + 'px'; s.appendChild(bar); s.appendChild(document.createTextNode((r.cpuShare || 0) + '%')); tr.appendChild(s);
        t.appendChild(tr);
      });
      routesBody.appendChild(t);
    }

    function paintList() {
      var d = state.data; listBox.textContent = '';
      var order = { bad: 0, warn: 1, ok: 2, idle: 3, off: 4 };
      var t = el('table', 'sm-tbl'); var hr = el('tr');
      [['Serviço', ''], ['Estado', ''], ['Chamadas/5 min', 'num'], ['Falhas', 'num'], ['p95', 'num'], ['O que está acontecendo', '']].forEach(function (c) { hr.appendChild(el('th', c[1], c[0])); });
      t.appendChild(hr);
      d.nodes.slice().sort(function (a, b) { return (order[a.status] - order[b.status]) || a.label.localeCompare(b.label); }).forEach(function (n) {
        var tr = el('tr', 'click');
        var c0 = el('td'); var dot = el('i', 'sm-dot'); dot.style.setProperty('--c', colorOf(n.status)); dot.style.display = 'inline-block'; dot.style.marginRight = '8px'; dot.style.width = '9px'; dot.style.height = '9px'; c0.appendChild(dot); c0.appendChild(document.createTextNode(n.label)); tr.appendChild(c0);
        tr.appendChild(el('td', '', STATUS[n.status].label));
        tr.appendChild(el('td', 'num', n.metrics ? String(n.metrics.calls5) : '—'));
        tr.appendChild(el('td', 'num', n.metrics && n.metrics.calls5 ? fmtPct(n.metrics.failPct5) : '—'));
        tr.appendChild(el('td', 'num', n.metrics ? fmtMs(n.metrics.p95) : '—'));
        tr.appendChild(el('td', '', n.why));
        tr.addEventListener('click', function () { state.view = 'map'; syncView(); select(n.id); });
        t.appendChild(tr);
      });
      listBox.appendChild(t);
    }

    function paintTop() {
      var d = state.data;
      var lvl = d.level;
      top.className = 'sm-top ' + lvl;
      topDot.style.setProperty('--c', colorOf(lvl));
      topTitle.textContent = lvl === 'ok' ? 'Sistema saudável' : (lvl === 'warn' ? 'Sistema com pontos de atenção' : 'Sistema com problema');
      topSub.textContent = 'Atualizado às ' + fmtTime(d.now) + ' · processo no ar há ' + (d.uptimeMin >= 60 ? Math.floor(d.uptimeMin / 60) + ' h ' + (d.uptimeMin % 60) + ' min' : d.uptimeMin + ' min') +
        (d.probe && d.probe.lastAt ? ' · último teste ' + fmtAgo(d.probe.lastAt, d.now) : ' · nenhum teste ativo ainda');
      counts.textContent = '';
      ['bad', 'warn', 'ok', 'idle', 'off'].forEach(function (k) {
        if (!d.counts[k]) return;
        var p = el('span', 'sm-pill'); p.style.setProperty('--c', colorOf(k)); p.appendChild(el('i')); p.appendChild(el('b', '', String(d.counts[k]))); p.appendChild(document.createTextNode(STATUS[k].label.toLowerCase())); counts.appendChild(p);
      });
      mapHeadR.textContent = d.nodes.length + ' serviços · ' + d.edges.length + ' ligações';
    }

    function syncView() {
      var map = state.view === 'map';
      mapBox.hidden = !map; listBox.hidden = map;
      tabMap.classList.toggle('on', map); tabList.classList.toggle('on', !map);
    }

    function render() {
      var d = state.data; if (!d) return;
      var s = d.nodes.map(function (n) { return n.id; }).join(',') + '|' + d.edges.length;
      if (s !== sig) { sig = s; build(); }
      paintTop(); paint(); paintSide(); paintPaths(); paintRoutes(); paintList();
      wrap.lastChild.textContent = d.note;
    }

    function tick() {
      if (state.destroyed || state.busy || document.hidden) return;
      state.busy = true;
      api('/api/admin/system').then(function (d) { state.data = d; state.err = ''; render(); }).catch(function (err) {
        state.err = err.message;
        if (!state.data) { topTitle.textContent = 'Não consegui ler o estado'; topSub.textContent = err.message + (/401|senha/i.test(err.message) ? ' — entre como admin de novo.' : ''); }
        else topSub.textContent = 'Sem resposta agora (' + err.message + '). Mostrando a última leitura.';
      }).then(function () { state.busy = false; });
    }

    function schedule() { clearInterval(state.timer); if (state.auto) state.timer = setInterval(tick, 4000); }

    tabMap.addEventListener('click', function () { state.view = 'map'; syncView(); });
    tabList.addEventListener('click', function () { state.view = 'list'; syncView(); });
    autoBtn.addEventListener('click', function () { state.auto = !state.auto; autoBtn.textContent = state.auto ? '● Ao vivo' : '❚❚ Pausado'; autoBtn.classList.toggle('ghost', state.auto); schedule(); if (state.auto) tick(); });
    probeBtn.addEventListener('click', function () {
      if (state.probing) return;
      state.probing = true; probeBtn.disabled = true; probeBtn.textContent = '⚡ Testando…';
      api('/api/admin/system/probe', { method: 'POST' }).then(function (r) {
        probeBtn.textContent = r && r.tooSoon ? '⚡ Espere uns segundos' : '⚡ Testar agora';
      }).catch(function (err) { probeBtn.textContent = '⚡ Falhou: ' + err.message; })
        .then(function () { state.probing = false; probeBtn.disabled = false; tick(); setTimeout(function () { probeBtn.textContent = '⚡ Testar agora'; }, 3500); });
    });
    var vis = function () { if (!document.hidden) tick(); };
    document.addEventListener('visibilitychange', vis);

    syncView(); tick(); schedule();

    return {
      destroy: function () { state.destroyed = true; clearInterval(state.timer); document.removeEventListener('visibilitychange', vis); root.textContent = ''; },
      select: select,
      refresh: tick
    };
  }

  /* =============================== LOGS =============================== */

  function mountLogs(root, opts) {
    ensureCss();
    opts = opts || {};
    root.textContent = '';
    var wrap = el('div', 'lg');
    root.appendChild(wrap);
    var state = { service: opts.service || '', level: '', q: '', auto: true, timer: 0, destroyed: false, busy: false, data: null };

    var bar = el('div', 'lg-bar');
    var sel = el('select'); sel.setAttribute('aria-label', 'Serviço');
    var chips = {};
    [['', 'Tudo'], ['warn', 'Avisos'], ['err', 'Erros']].forEach(function (c) {
      var b = el('button', 'lg-chip' + (c[0] === '' ? ' on' : ''), c[1]); b.type = 'button'; var cnt = el('b', '', ''); b.appendChild(cnt);
      b.addEventListener('click', function () { state.level = c[0]; Object.keys(chips).forEach(function (k) { chips[k].b.classList.toggle('on', k === c[0]); }); load(); });
      chips[c[0]] = { b: b, cnt: cnt };
      bar.appendChild(b);
    });
    var search = el('input'); search.type = 'search'; search.placeholder = 'Buscar no log…'; search.setAttribute('aria-label', 'Buscar no log');
    var liveBtn = el('button', 'lg-chip', '● Ao vivo'); liveBtn.type = 'button'; liveBtn.classList.add('on');
    var copyBtn = el('button', 'lg-chip', 'Copiar'); copyBtn.type = 'button';
    bar.appendChild(sel); bar.appendChild(search); bar.appendChild(liveBtn); bar.appendChild(copyBtn);
    var list = el('div', 'lg-list');
    var foot = el('p', 'sm-note', '');
    wrap.appendChild(bar); wrap.appendChild(list); wrap.appendChild(foot);

    function fillSelect(counts) {
      var cur = state.service; sel.textContent = '';
      var o0 = el('option', '', 'Todos os serviços'); o0.value = ''; sel.appendChild(o0);
      Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; }).forEach(function (k) { var o = el('option', '', k + ' (' + counts[k] + ')'); o.value = k; sel.appendChild(o); });
      if (cur && !counts[cur]) { var oc = el('option', '', cur + ' (0)'); oc.value = cur; sel.appendChild(oc); }
      sel.value = cur;
    }

    function paint(d) {
      var atTop = list.scrollTop < 30;
      list.textContent = '';
      chips[''].cnt.textContent = String(d.total);
      chips.warn.cnt.textContent = String(d.levels.warn + d.levels.err);
      chips.err.cnt.textContent = String(d.levels.err);
      fillSelect(d.counts);
      if (!d.items.length) { list.appendChild(el('div', 'lg-empty', 'Nada com esses filtros ainda. O log guarda o que o processo escreveu desde que subiu (zera quando o Render dorme ou reinicia).')); }
      d.items.forEach(function (i) {
        var row = el('div', 'lg-row ' + i.level);
        row.appendChild(el('span', 't', fmtTime(i.t)));
        row.appendChild(el('span', 'lv'));
        var sv2 = el('span', 'sv', i.service); sv2.title = 'Filtrar por ' + i.service;
        sv2.addEventListener('click', function () { state.service = i.service; load(); });
        row.appendChild(sv2);
        row.appendChild(el('span', 'm', (i.step ? '[' + i.step + '] ' : '') + i.message));
        list.appendChild(row);
      });
      if (atTop) list.scrollTop = 0;
      foot.textContent = 'Mostrando ' + d.items.length + ' de ' + d.total + ' linhas · senhas e tokens aparecem como ***.';
    }

    function load() {
      if (state.destroyed || state.busy) return;
      state.busy = true;
      var qs = '?limit=400' + (state.service ? '&service=' + encodeURIComponent(state.service) : '') + (state.level ? '&level=' + state.level : '') + (state.q ? '&q=' + encodeURIComponent(state.q) : '');
      api('/api/admin/system/logs' + qs).then(function (d) { state.data = d; paint(d); }).catch(function (err) {
        list.textContent = ''; list.appendChild(el('div', 'lg-empty', 'Não consegui ler os logs: ' + err.message));
      }).then(function () { state.busy = false; });
    }

    sel.addEventListener('change', function () { state.service = sel.value; load(); });
    var t = 0;
    search.addEventListener('input', function () { clearTimeout(t); t = setTimeout(function () { state.q = search.value.trim(); load(); }, 250); });
    liveBtn.addEventListener('click', function () { state.auto = !state.auto; liveBtn.classList.toggle('on', state.auto); liveBtn.textContent = state.auto ? '● Ao vivo' : '❚❚ Pausado'; });
    copyBtn.addEventListener('click', function () {
      if (!state.data) return;
      var text = state.data.items.slice().reverse().map(function (i) { return fmtTime(i.t) + ' ' + i.level.toUpperCase() + ' [' + i.service + '] ' + i.message; }).join('\n');
      var done = function () { copyBtn.textContent = 'Copiado ✓'; setTimeout(function () { copyBtn.textContent = 'Copiar'; }, 1800); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, function () { /* sem permissão */ }); else done();
    });
    state.timer = setInterval(function () { if (state.auto && !document.hidden) load(); }, 4000);
    load();

    return {
      destroy: function () { state.destroyed = true; clearInterval(state.timer); root.textContent = ''; },
      setService: function (s) { state.service = s || ''; load(); }
    };
  }

  window.FdsSysMap = { mountMap: mountMap, mountLogs: mountLogs };
})();
