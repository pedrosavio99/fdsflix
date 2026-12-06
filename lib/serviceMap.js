'use strict';

/**
 * Mapa de saúde do sistema (só administrador: GET /api/admin/system, /api/admin/system/logs).
 *
 * Responde "onde está o gargalo?" olhando o sistema inteiro como um grafo:
 *   - NÓS  = cada peça (Render, TMDB, Supabase, cada fonte de vídeo, Vercels, Worker, nós de torrent, CinePro…);
 *   - ARESTAS = quem depende de quem (as ligações do `EDGES`), com o tráfego medido quando dá;
 *   - CAMINHOS = o que a pessoa faz (abrir filme, novela, TV, torrent) e qual elo está mais fraco.
 *
 * De onde vêm os números (nada disso muda o comportamento do servidor):
 *   - `tapFetch()` embrulha o `fetch` global e anota, POR HOST, chamadas, falhas, "recusou" (401/403/429) e latência
 *     em baldes de 1 minuto (últimos 30). Só observa: devolve a mesma Promise e erro nenhum sai daqui;
 *   - `middleware()` mede as rotas que o servidor ATENDE por grupo (stream, novelas, TV, legendas…): taxa, 5xx, p95;
 *   - `tapConsole()` guarda as últimas linhas de log do processo (console.log/warn/error continuam saindo igual);
 *   - os módulos que já medem (loadMonitor, disjuntor do Vidsrc, pool de Vercels, nós de torrent, CinePro) entram por `deps`;
 *   - `probeAll()` (botão "Testar agora") faz uma chamada leve a cada serviço, sem poluir as estatísticas.
 *
 * Tudo em memória; zera quando o Render dorme/reinicia. Erro de leitura vira "desconhecido", nunca derruba nada.
 */

const MIN_MS = 60 * 1000;
const KEEP_MIN = 31;
const MAX_HOSTS = 120;
const MAX_MS_SAMPLES = 60;
const LOG_MAX = 2000;
const RANK = { off: -1, idle: 0, ok: 0, warn: 1, bad: 2 };

/* ------------------------------------------------------------------ catálogo ------------------------------------------------------------------ */

// group: client | core | data | source | delivery
// hosts: expressões que ligam um host de saída a este serviço. `env` = ligado só se a variável existir.
const SERVICES = [
  { id: 'visitors', label: 'Visitantes', group: 'client', kind: 'clientes', desc: 'Quem abre o site: escolhe título, episódio e legenda.' },
  { id: 'admin', label: 'Você (admin)', group: 'client', kind: 'clientes', desc: 'Esta tela e os botões de administração.' },
  { id: 'roku', label: 'Apps de TV (Roku)', group: 'client', kind: 'clientes', desc: 'Cliente fino da API; não manda telemetria própria.' },

  { id: 'render', label: 'API (Render)', group: 'core', kind: 'servidor', desc: 'Express: página, API, orquestra as fontes. Plano Free = 0,1 CPU / 512 MB.' },
  { id: 'streamguard', label: 'streamGuard', group: 'core', kind: 'servidor', desc: 'Junta pedidos iguais e limita 30 buscas simultâneas de vídeo.' },
  { id: 'cascade', label: 'Cascata de fontes', group: 'core', kind: 'servidor', desc: 'Roda as fontes em paralelo e entrega a de maior prioridade que respondeu.' },
  { id: 'subs', label: 'Legendas (pt-BR)', group: 'core', kind: 'servidor', desc: 'Acha, confere e sincroniza a legenda; guarda a biblioteca no Supabase.' },
  { id: 'novelas', label: 'Aba Novelas', group: 'core', kind: 'servidor', desc: 'Catálogo, resolução de episódio e playlist de borda.' },
  { id: 'dublados', label: 'Aba Dublados', group: 'core', kind: 'servidor', desc: 'RedeCanais: servidores e extração do dublado.' },
  { id: 'live', label: 'TV ao vivo', group: 'core', kind: 'servidor', desc: 'Canais, EPG e escolha de fonte ao vivo.' },
  { id: 'torrentfb', label: 'Torrent (reserva)', group: 'core', kind: 'servidor', desc: 'Busca de torrent e fila para o último recurso do filme.' },
  { id: 'cinepro', label: 'CinePro (processo filho)', group: 'core', kind: 'servidor', desc: 'Raspador interno; só existe no Docker. Usa CPU/RAM do mesmo contêiner.' },

  { id: 'tmdb', label: 'TMDB', group: 'data', kind: 'dados', hosts: [/themoviedb\.org$/, /tmdb\.org$/], desc: 'Catálogo, pôsteres, elenco, temporadas.' },
  { id: 'supabase', label: 'Supabase', group: 'data', kind: 'dados', hosts: [/supabase\.(co|in)$/], desc: 'Persistência: acessos, banda, catálogo de links, biblioteca de legendas, estado do site.' },
  { id: 'anilist', label: 'AniList', group: 'data', kind: 'dados', hosts: [/anilist\.co$/], desc: 'Nomes romaji/inglês para achar anime.' },
  { id: 'opensubs', label: 'Legendas (fontes)', group: 'data', kind: 'dados', hosts: [/opensubtitles\.(org|com)$/, /strem\.io$/], desc: 'OpenSubtitles (legado e nova) e addon do Stremio.' },
  { id: 'translate', label: 'Tradução automática', group: 'data', kind: 'dados', hosts: [/translate\./, /translation/], desc: 'Tradução de legenda quando só há outro idioma.' },

  { id: 'vidsrc', label: 'Vidsrc', group: 'source', kind: 'fonte', hosts: [/vidsrc/, /stellarconductornexus/, /cineby/, /vsdec/], desc: 'Fonte principal; hoje pede desafio (Turnstile) de IP de datacenter.' },
  { id: 'vidlink', label: 'VidLink', group: 'source', kind: 'fonte', hosts: [/vidlink\.pro$/, /bcdnxw/], desc: 'Original 1080 e legendas de companhia.' },
  { id: 'vixsrc', label: 'VixSrc', group: 'source', kind: 'fonte', hosts: [/vixsrc\.to$/], desc: 'Filmes e séries por nó de mídia (0 byte no Render).' },
  { id: 'animesdigital', label: 'AnimesDigital', group: 'source', kind: 'fonte', hosts: [/animesdigital\.org$/, /anivideo\.net$/, /maximaimg\.online$/], desc: 'Anime dublado/legendado em pt-BR.' },
  { id: 'tokyvideo', label: 'TokyVideo', group: 'source', kind: 'fonte', hosts: [/tokyvideo\.com$/], desc: 'Acervo de filmes em MP4 direto.' },
  { id: 'archive', label: 'Internet Archive', group: 'source', kind: 'fonte', hosts: [/archive\.org$/], desc: 'Filmes inteiros em MP4 estável.' },
  { id: 'bitchute', label: 'BitChute / Catálogo', group: 'source', kind: 'fonte', hosts: [/bitchute\.com$/], desc: 'Busca ao vivo e catálogo de links no Supabase.' },
  { id: 'peertube', label: 'PeerTube', group: 'source', kind: 'fonte', hosts: [/sepiasearch\.org$/, /peertube/], desc: 'Busca federada.' },
  { id: 'mgeb', label: 'MGEB', group: 'source', kind: 'fonte', hosts: [/mgeb\.(lat|space)$/, /fontedecanais/], desc: 'MP4 por id do TMDB; atrás de Cloudflare.' },
  { id: 'redecanais', label: 'RedeCanais', group: 'source', kind: 'fonte', hosts: [/redecanais/], desc: 'Servidores dublados (barra datacenter; passa pela borda).' },
  { id: 'novelasflix', label: 'NovelasFlix', group: 'source', kind: 'fonte', hosts: [/novelasflix/, /novelascdn/], desc: 'Origem das novelas; limita por IP (429).' },
  { id: 'websearch', label: 'Busca na web', group: 'source', kind: 'fonte', hosts: [/duckduckgo\.com$/, /bing\.com$/], desc: 'Plano B: DuckDuckGo e Bing.' },
  { id: 'torrentsearch', label: 'Trackers de torrent', group: 'source', kind: 'fonte', hosts: [/apibay\.org$/, /yts\./, /thepiratebay/, /1337x/, /rede-?torrent/, /comando/, /pirateiro/, /torrentdosfilmes/], desc: 'TPB, YTS e trackers PT-BR (só o link).' },
  { id: 'optional', label: 'Fontes opcionais', group: 'source', kind: 'fonte', desc: 'Consumet, CineWinx, Stream-Winx… (só com serviço do dono).' },

  { id: 'vpool', label: 'Pool de Vercels (Vidsrc)', group: 'delivery', kind: 'entrega', desc: 'Funções que extraem e entregam o Vidsrc.' },
  { id: 'adnodes', label: 'Nós de mídia (AdFallback)', group: 'delivery', kind: 'entrega', desc: 'Vercel/Wasmer que entregam o vídeo direto ao navegador.' },
  { id: 'worker', label: 'Worker Cloudflare', group: 'delivery', kind: 'entrega', desc: 'Relay/borda: playlists e segmentos com CORS.' },
  { id: 'homerelay', label: 'Relay residencial', group: 'delivery', kind: 'entrega', desc: 'IP de casa por túnel; passa o que barra datacenter.' },
  { id: 'tnodes', label: 'Nós de torrent', group: 'delivery', kind: 'entrega', desc: 'Containers que baixam o torrent e entregam o vídeo.' }
];

const BY_ID = new Map(SERVICES.map((s) => [s.id, s]));

// [de, para, rótulo, tipo]  tipo: req (pedido), data (consulta), video (vídeo direto ao navegador), dep (dependência interna)
const EDGES = [
  ['visitors', 'render', 'páginas e API', 'req'],
  ['admin', 'render', 'painel', 'req'],
  ['roku', 'render', 'API', 'req'],
  ['render', 'streamguard', 'play', 'dep'],
  ['streamguard', 'cascade', 'busca', 'dep'],
  ['render', 'subs', 'legenda', 'dep'],
  ['render', 'novelas', 'aba', 'dep'],
  ['render', 'dublados', 'aba', 'dep'],
  ['render', 'live', 'TV', 'dep'],
  ['render', 'torrentfb', 'último recurso', 'dep'],
  ['render', 'cinepro', 'loopback', 'dep'],
  ['render', 'tmdb', 'catálogo', 'data'],
  ['render', 'supabase', 'grava/lê', 'data'],
  ['subs', 'opensubs', 'legendas', 'data'],
  ['subs', 'supabase', 'biblioteca', 'data'],
  ['subs', 'translate', 'tradução', 'data'],
  ['cascade', 'anilist', 'nomes', 'data'],
  ['cascade', 'tmdb', 'título', 'data'],
  ['cascade', 'vidsrc', 'prioridade 1', 'dep'],
  ['cascade', 'vidlink', '', 'dep'],
  ['cascade', 'vixsrc', '', 'dep'],
  ['cascade', 'animesdigital', 'anime', 'dep'],
  ['cascade', 'tokyvideo', '', 'dep'],
  ['cascade', 'archive', '', 'dep'],
  ['cascade', 'bitchute', '', 'dep'],
  ['cascade', 'peertube', '', 'dep'],
  ['cascade', 'mgeb', '', 'dep'],
  ['cascade', 'optional', '', 'dep'],
  ['cascade', 'cinepro', 'reserva', 'dep'],
  ['cascade', 'websearch', 'plano B', 'dep'],
  ['novelas', 'novelasflix', 'episódio', 'dep'],
  ['novelas', 'worker', 'segmentos', 'dep'],
  ['novelas', 'adnodes', 'nó', 'dep'],
  ['dublados', 'redecanais', 'servidores', 'dep'],
  ['dublados', 'vidsrc', 'extração', 'dep'],
  ['dublados', 'worker', 'borda', 'dep'],
  ['torrentfb', 'torrentsearch', 'busca', 'dep'],
  ['torrentfb', 'tnodes', 'fila', 'dep'],
  ['mgeb', 'worker', 'passa Cloudflare', 'dep'],
  ['mgeb', 'homerelay', 'passa Cloudflare', 'dep'],
  ['redecanais', 'worker', 'passa Cloudflare', 'dep'],
  ['vidsrc', 'vpool', 'extrai', 'dep'],
  ['vixsrc', 'adnodes', 'prepara', 'dep'],
  ['vidlink', 'adnodes', 'prepara', 'dep'],
  ['animesdigital', 'adnodes', 'prepara', 'dep'],
  ['vpool', 'visitors', 'vídeo direto', 'video'],
  ['adnodes', 'visitors', 'vídeo direto', 'video'],
  ['worker', 'visitors', 'vídeo direto', 'video'],
  ['tnodes', 'visitors', 'vídeo direto', 'video'],
  ['tokyvideo', 'visitors', 'MP4 direto', 'video'],
  ['archive', 'visitors', 'MP4 direto', 'video']
];

// Jornadas: cada etapa tem nós; "any" = basta um (redundância), "all" = todos são necessários.
const PATHS = [
  {
    id: 'movie', label: 'Abrir um filme',
    steps: [
      { label: 'API no ar', nodes: ['render'], mode: 'all' },
      { label: 'Catálogo', nodes: ['tmdb'], mode: 'all' },
      { label: 'Achar o vídeo', nodes: ['cascade', 'streamguard'], mode: 'all' },
      { label: 'Alguma fonte', nodes: ['vidsrc', 'vidlink', 'vixsrc', 'tokyvideo', 'archive', 'bitchute', 'mgeb', 'peertube'], mode: 'any' },
      { label: 'Entregar ao navegador', nodes: ['vpool', 'adnodes', 'worker'], mode: 'any' },
      { label: 'Legenda', nodes: ['subs'], mode: 'all', soft: true }
    ]
  },
  {
    id: 'series', label: 'Abrir série ou anime',
    steps: [
      { label: 'API no ar', nodes: ['render'], mode: 'all' },
      { label: 'Catálogo', nodes: ['tmdb'], mode: 'all' },
      { label: 'Achar o vídeo', nodes: ['cascade', 'streamguard'], mode: 'all' },
      { label: 'Alguma fonte', nodes: ['vidsrc', 'vidlink', 'vixsrc', 'animesdigital'], mode: 'any' },
      { label: 'Entregar ao navegador', nodes: ['vpool', 'adnodes', 'worker'], mode: 'any' }
    ]
  },
  {
    id: 'novela', label: 'Abrir uma novela',
    steps: [
      { label: 'API no ar', nodes: ['render'], mode: 'all' },
      { label: 'Aba Novelas', nodes: ['novelas'], mode: 'all' },
      { label: 'Origem', nodes: ['novelasflix'], mode: 'all' },
      { label: 'Entregar ao navegador', nodes: ['worker', 'adnodes'], mode: 'any' }
    ]
  },
  {
    id: 'live', label: 'TV ao vivo',
    steps: [
      { label: 'API no ar', nodes: ['render'], mode: 'all' },
      { label: 'Módulo de TV', nodes: ['live'], mode: 'all' }
    ]
  },
  {
    id: 'torrent', label: 'Torrent (último recurso)',
    steps: [
      { label: 'API no ar', nodes: ['render'], mode: 'all' },
      { label: 'Buscar torrent', nodes: ['torrentsearch'], mode: 'any' },
      { label: 'Nó com banda', nodes: ['tnodes'], mode: 'all' }
    ],
    optional: true
  }
];

const HINTS = {
  render: 'Tire carga do Render: cache do HTML (próximo passo 1), host estático com API_ONLY=1 ou plano Starter. Veja a tela Carga.',
  streamguard: 'Muitas buscas lentas ao mesmo tempo. Olhe as fontes mais lentas abaixo: uma delas está segurando a fila.',
  cascade: 'Plays falhando ou lentos: abra “Outras fontes” com um título e veja qual fonte parou de entregar.',
  vidsrc: 'Normalmente é o gate de IP (Turnstile). A cascata já cai no VixSrc; só ligue de novo com relay residencial.',
  vixsrc: 'Precisa de nó com MEDIA_PROXY=1. Sem nó novo, ele é pulado.',
  vpool: 'Todas as Vercels do pool estão cheias ou esfriando. Adicione outra em Configs.',
  adnodes: 'Nós de mídia lentos, cheios ou fora. Nós Wasmer tendem a ser lentos; Vercel é melhor.',
  worker: 'Worker recusando ou lento: confira a cota (100 mil req/dia) e o teste de 1 byte.',
  homerelay: 'O túnel de casa caiu ou o PC está desligado.',
  supabase: 'Sem Supabase o histórico (acessos, banda, legendas) fica só em memória e some no reinício.',
  tmdb: 'Sem TMDB não há catálogo nem busca. Confira a chave e o limite.',
  novelasflix: 'Origem limitando o IP (429) ou fora. A aba pausa sozinha e volta.',
  tnodes: 'Nós de torrent esgotados ou dormindo. Veja “Banda dos nós” em Outras fontes.',
  cinepro: 'O CinePro come CPU/RAM do mesmo contêiner. Se não é necessário, CINEPRO_EMBEDDED=0 libera recursos.',
  subs: 'Cota da API nova do OpenSubtitles ou fonte fora: o legado e o Stremio seguram.'
};

/* ------------------------------------------------------------------ utilidades ------------------------------------------------------------------ */

const safe = (fn, fallback = null) => { try { const v = fn(); return v === undefined ? fallback : v; } catch (err) { return fallback; } };
const pct = (a, b) => (b > 0 ? (a / b) * 100 : null);
const round = (v, d = 0) => (v == null || !Number.isFinite(v) ? null : Number(v.toFixed(d)));

function percentile(sorted, p) {
  if (!sorted.length) return null;
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
}

function worst(a, b) { return (RANK[b] || 0) > (RANK[a] || 0) ? b : a; }

function hostOfUrl(url) {
  try { return new URL(String(url)).hostname.toLowerCase().replace(/^www\./, ''); } catch (err) { return ''; }
}

const SECRET = /((?:token|key|senha|password|passwd|secret|apikey|api_key|authorization|x-stats-key)=)[^&\s"']+/gi;
function redact(text) {
  return String(text).replace(SECRET, '$1***').replace(/(Bearer\s+)[A-Za-z0-9._-]{12,}/gi, '$1***').replace(/eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]*/g, 'jwt…');
}

function groupOf(path) {
  if (path === '/api/stream/options') return 'stream-options';
  if (path === '/api/stream') return 'stream';
  if (path.startsWith('/api/novelas')) return 'novelas';
  if (path.startsWith('/api/dublados')) return 'dublados';
  if (path.startsWith('/api/live')) return 'live';
  if (path.startsWith('/api/subtitle') || path.startsWith('/api/torrent/subtitles')) return 'subtitle';
  if (path === '/api/proxy' || path === '/api/hls-proxy' || path.startsWith('/hls/')) return 'video-render';
  if (path.startsWith('/api/torrent')) return 'torrent';
  if (/^\/api\/(home|row|details|season|search|popular)\b/.test(path)) return 'catalog';
  if (path.startsWith('/api/admin') || path.startsWith('/api/site/admin') || path.startsWith('/api/site/set') || path === '/api/usage/stats' || path.startsWith('/api/diag') || path.startsWith('/api/debug') || path.startsWith('/api/pool')) return 'admin';
  if (path.startsWith('/api/')) return 'telemetry';
  return 'static';
}

const GROUP_LABEL = {
  stream: 'Abrir vídeo (/api/stream)', 'stream-options': 'Dublado/original (/api/stream/options)', novelas: 'Novelas', dublados: 'Dublados', live: 'TV ao vivo',
  subtitle: 'Legendas', 'video-render': 'Vídeo pelo Render (proxy/ffmpeg)', torrent: 'Torrent', catalog: 'Catálogo (TMDB)', admin: 'Admin', telemetry: 'Telemetria e avisos', static: 'Páginas e arquivos'
};

/* ------------------------------------------------------------------ fábrica ------------------------------------------------------------------ */

function createServiceMap(deps = {}) {
  const now = deps.now || Date.now;
  const env = deps.env || process.env;
  const rawFetch = deps.fetch || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);

  const hosts = new Map();       // host -> { host, mins: Map(min -> bucket), total, lastOkAt, lastFailAt, lastErr, lastStatus, seenAt }
  const routes = new Map();      // grupo -> { mins: Map(min -> bucket) }
  const probes = new Map();      // id -> { ok, status, ms, at, note, state }
  const logs = [];
  let logSeq = 0;
  let lastLevels = new Map();
  let probing = null;
  let lastProbeAt = 0;
  let egressCache = { at: 0, value: null, busy: false };

  const startedAt = now();

  /* ---- baldes por minuto ---- */

  const minOf = (t) => Math.floor(t / MIN_MS);
  const newBucket = () => ({ n: 0, fail: 0, blocked: 0, sumMs: 0, ms: [] });

  function bucketOf(map, t) {
    const m = minOf(t);
    let b = map.get(m);
    if (!b) {
      b = newBucket();
      map.set(m, b);
      for (const k of map.keys()) if (k < m - KEEP_MIN) map.delete(k); else break; // Map guarda ordem de inserção
    }
    return b;
  }

  function addSample(b, ms) {
    b.sumMs += ms;
    if (b.ms.length < MAX_MS_SAMPLES) b.ms.push(ms);
    else b.ms[Math.floor(Math.random() * MAX_MS_SAMPLES)] = ms;
  }

  /* ---- saída: chamadas do servidor para fora ---- */

  function record(host, { ms = 0, status = 0, error = '' } = {}) {
    if (!host) return;
    const t = now();
    let h = hosts.get(host);
    if (!h) {
      if (hosts.size >= MAX_HOSTS) {
        let oldest = null;
        for (const x of hosts.values()) if (!oldest || x.seenAt < oldest.seenAt) oldest = x;
        if (oldest) hosts.delete(oldest.host);
      }
      h = { host, mins: new Map(), total: { n: 0, fail: 0, blocked: 0 }, lastOkAt: 0, lastFailAt: 0, lastErr: '', lastStatus: 0, seenAt: t };
      hosts.set(host, h);
    }
    h.seenAt = t;
    const b = bucketOf(h.mins, t);
    const blocked = !error && (status === 401 || status === 403 || status === 429);
    const failed = Boolean(error) || status >= 500 || blocked;
    b.n += 1; h.total.n += 1;
    addSample(b, ms);
    h.lastStatus = status || h.lastStatus;
    if (failed) {
      b.fail += 1; h.total.fail += 1;
      if (blocked) { b.blocked += 1; h.total.blocked += 1; }
      h.lastFailAt = t;
      h.lastErr = error || (blocked ? `HTTP ${status} (recusou)` : `HTTP ${status}`);
    } else {
      h.lastOkAt = t;
    }
  }

  function errName(err) {
    const name = String(err && err.name || '');
    const code = String(err && (err.code || (err.cause && err.cause.code)) || '');
    if (name === 'TimeoutError' || /timeout|ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT/i.test(code + String(err && err.message))) return 'tempo esgotado';
    if (name === 'AbortError') return 'abortado';
    if (code) return code;
    return String(err && err.message || 'erro de rede').slice(0, 60);
  }

  function tapFetch() {
    if (!rawFetch || globalThis.__fdsFetchTapped) return false;
    const original = globalThis.fetch;
    if (typeof original !== 'function') return false;
    globalThis.__fdsFetchTapped = true;
    globalThis.fetch = function tappedFetch(input, init) {
      let host = '';
      try { host = hostOfUrl(typeof input === 'string' ? input : (input && input.url) || String(input)); } catch (err) { host = ''; }
      if (!host) return original.apply(this, arguments);
      const t0 = Date.now();
      let promise;
      try { promise = original.apply(this, arguments); } catch (err) { throw err; }
      promise.then(
        (res) => { try { if (!(init && init.signal && init.signal.aborted)) record(host, { ms: Date.now() - t0, status: res.status }); } catch (e) { /* só observa */ } },
        (err) => { try { if (errName(err) !== 'abortado') record(host, { ms: Date.now() - t0, error: errName(err) }); } catch (e) { /* só observa */ } }
      );
      return promise;
    };
    return true;
  }

  /* ---- entrada: rotas que o servidor atende ---- */

  function middleware(req, res, next) {
    const t0 = process.hrtime.bigint();
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      try {
        const path = String(req.path || req.url || '/');
        if (path === '/api/health') return;
        const g = groupOf(path);
        let r = routes.get(g);
        if (!r) { r = { mins: new Map(), total: { n: 0, fail: 0 } }; routes.set(g, r); }
        const b = bucketOf(r.mins, now());
        const ms = Number(process.hrtime.bigint() - t0) / 1e6;
        const status = res.statusCode || 0;
        b.n += 1; r.total.n += 1;
        addSample(b, ms);
        if (status >= 500) { b.fail += 1; r.total.fail += 1; }
      } catch (err) { /* estatística nunca derruba o site */ }
    };
    res.once('finish', finish);
    res.once('close', finish);
    next();
  }

  function windowOf(map, minutes) {
    const m = minOf(now());
    const out = { n: 0, fail: 0, blocked: 0, sumMs: 0, ms: [] };
    for (let i = 0; i < minutes; i += 1) {
      const b = map.get(m - i);
      if (!b) continue;
      out.n += b.n; out.fail += b.fail; out.blocked += b.blocked || 0; out.sumMs += b.sumMs;
      for (const x of b.ms) out.ms.push(x);
    }
    out.ms.sort((a, b) => a - b);
    return out;
  }

  function seriesOf(maps, minutes) {
    const m = minOf(now());
    const calls = []; const fails = []; const p95 = [];
    for (let i = minutes - 1; i >= 0; i -= 1) {
      let n = 0; let f = 0; const ms = [];
      for (const map of maps) {
        const b = map.get(m - i);
        if (!b) continue;
        n += b.n; f += b.fail;
        for (const x of b.ms) ms.push(x);
      }
      ms.sort((a, b) => a - b);
      calls.push(n); fails.push(f); p95.push(ms.length ? Math.round(percentile(ms, 95)) : null);
    }
    return { calls, fails, p95 };
  }

  /* ---- host -> serviço ---- */

  function dynamicHosts() {
    const d = { pool: new Set(), ad: new Set(), tnodes: new Set(), worker: '', home: '', optional: new Set() };
    for (const b of safe(() => deps.poolBases && deps.poolBases(), []) || []) d.pool.add(hostOfUrl(b));
    for (const b of safe(() => deps.adBases && deps.adBases(), []) || []) d.ad.add(hostOfUrl(b));
    for (const b of safe(() => deps.torrentNodes && deps.torrentNodes(), []) || []) d.tnodes.add(hostOfUrl(b));
    d.worker = hostOfUrl(env.VIDEO_RELAY_URL || env.RELAY_URL || env.SM_RELAY || '');
    d.home = hostOfUrl(env.EXTRACT_RELAY_URL || '');
    for (const k of ['CONSUMET_API_BASE', 'CINEWINX_API_BASE', 'STREAM_WINX_API_BASE', 'MEGAMOVIES_API_BASE', 'API5_BASE', 'KEEKIKSTREAM_API_BASE', 'KEKIKSTREAM_API_BASE']) {
      const h = hostOfUrl(env[k] || '');
      if (h) d.optional.add(h);
    }
    return d;
  }

  function serviceOfHost(host, dyn) {
    if (!host) return 'other';
    if (host === 'localhost' || host === '127.0.0.1') return 'cinepro';
    if (dyn.home && host === dyn.home) return 'homerelay';
    if (dyn.worker && host === dyn.worker) return 'worker';
    if (dyn.tnodes.has(host)) return 'tnodes';
    if (dyn.pool.has(host)) return 'vpool';
    if (dyn.ad.has(host)) return 'adnodes';
    if (dyn.optional.has(host)) return 'optional';
    for (const s of SERVICES) {
      if (!s.hosts) continue;
      if (s.hosts.some((re) => re.test(host))) return s.id;
    }
    return 'other';
  }

  function hostsByService() {
    const dyn = dynamicHosts();
    const out = new Map();
    for (const h of hosts.values()) {
      const id = serviceOfHost(h.host, dyn);
      if (!out.has(id)) out.set(id, []);
      out.get(id).push(h);
    }
    return { map: out, dyn };
  }

  function statsOfService(list, minutes) {
    const w = { n: 0, fail: 0, blocked: 0, sumMs: 0, ms: [] };
    let lastOkAt = 0; let lastFailAt = 0; let lastErr = '';
    for (const h of list || []) {
      const x = windowOf(h.mins, minutes);
      w.n += x.n; w.fail += x.fail; w.blocked += x.blocked; w.sumMs += x.sumMs;
      for (const v of x.ms) w.ms.push(v);
      if (h.lastOkAt > lastOkAt) lastOkAt = h.lastOkAt;
      if (h.lastFailAt > lastFailAt) { lastFailAt = h.lastFailAt; lastErr = h.lastErr; }
    }
    w.ms.sort((a, b) => a - b);
    return {
      calls: w.n, fail: w.fail, blocked: w.blocked,
      failPct: round(pct(w.fail, w.n), 1),
      p50: w.ms.length ? Math.round(percentile(w.ms, 50)) : null,
      p95: w.ms.length ? Math.round(percentile(w.ms, 95)) : null,
      avg: w.n ? Math.round(w.sumMs / w.n) : null,
      lastOkAt: lastOkAt || null, lastFailAt: lastFailAt || null, lastErr
    };
  }

  /* ---- estado de cada nó ---- */

  /** Estado só pelo tráfego medido. */
  function fromTraffic(s, opts = {}) {
    const { minCalls = 3, warnPct = 25, badPct = 60, slowWarn = 10000, slowBad = 25000, label = 'chamadas' } = opts;
    if (!s || !s.calls) return { status: 'idle', why: 'Sem chamadas nos últimos 5 min.' };
    if (s.calls >= minCalls && s.failPct != null && s.failPct >= badPct) return { status: 'bad', why: `${Math.round(s.failPct)}% das ${label} falharam${s.lastErr ? ` (${s.lastErr})` : ''}.` };
    if (s.calls >= minCalls && s.failPct != null && s.failPct >= warnPct) return { status: 'warn', why: `${Math.round(s.failPct)}% das ${label} falharam${s.lastErr ? ` (${s.lastErr})` : ''}.` };
    if (s.calls >= minCalls && s.p95 != null && s.p95 >= slowBad) return { status: 'bad', why: `Muito lento: p95 ${(s.p95 / 1000).toFixed(1)} s.` };
    if (s.calls >= minCalls && s.p95 != null && s.p95 >= slowWarn) return { status: 'warn', why: `Lento: p95 ${(s.p95 / 1000).toFixed(1)} s.` };
    if (s.fail > 0 && s.calls < minCalls) return { status: 'warn', why: `${s.fail} falha(s) em ${s.calls} chamada(s)${s.lastErr ? ` (${s.lastErr})` : ''}.` };
    return { status: 'ok', why: 'Respondendo normalmente.' };
  }

  function withProbe(base, id, group) {
    const p = probes.get(id);
    if (!p || now() - p.at > 15 * MIN_MS) return base;
    if (!p.ok) {
      // Fonte de vídeo tem redundância (e várias barram datacenter): só o teste não a derruba, vira atenção.
      const st = p.state === 'blocked' || group === 'source' ? 'warn' : 'bad';
      return { status: worst(base.status, st), why: base.status === 'idle' || RANK[st] > RANK[base.status] ? `Teste: ${p.note}` : base.why, probe: p };
    }
    if (base.status === 'idle') return { status: 'ok', why: `Respondeu ao teste em ${p.ms} ms.`, probe: p };
    return { ...base, probe: p };
  }

  const cfgOf = {
    anilist: () => true, opensubs: () => true, translate: () => true, tmdb: () => Boolean(env.TMDB_API_KEY || env.TMDB_KEY),
    supabase: () => Boolean(env.SUPABASE_URL),
    worker: () => Boolean(env.VIDEO_RELAY_URL || env.RELAY_URL || env.SM_RELAY),
    homerelay: () => Boolean(env.EXTRACT_RELAY_URL)
  };

  function buildNodes() {
    const { map: byService, dyn } = hostsByService();
    const load = safe(() => deps.loadMonitor && deps.loadMonitor.current(), null);
    const guard = safe(() => deps.streamGuard && deps.streamGuard.stats(), null);
    const breaker = safe(() => deps.breaker && deps.breaker(), null);
    const vidsrcH = safe(() => deps.vidsrcHealth && deps.vidsrcHealth(), null);
    const pool = safe(() => deps.poolSnapshot && deps.poolSnapshot(), null);
    const ad = safe(() => deps.adSnapshot && deps.adSnapshot(), null);
    const tn = safe(() => deps.torrentSnapshot && deps.torrentSnapshot(), null);
    const cine = safe(() => deps.cinepro && deps.cinepro(), null);
    const storage = safe(() => deps.storage && deps.storage(), null);
    const nvRate = safe(() => deps.novelasRate && deps.novelasRate(), null);
    const siteState = safe(() => deps.siteState && deps.siteState(), null);
    const relays = safe(() => deps.relays && deps.relays(), null);
    const eg = egressCache.value;

    const routeStats = (g, minutes = 5) => { const r = routes.get(g); return r ? windowOf(r.mins, minutes) : { n: 0, fail: 0, ms: [] }; };
    const routeStatus = (g, label) => {
      const w = routeStats(g);
      if (!w.n) return { status: 'idle', why: 'Ninguém usou nos últimos 5 min.', w };
      const failPct = pct(w.fail, w.n);
      const p95 = w.ms.length ? percentile(w.ms, 95) : null;
      if (w.n >= 3 && failPct >= 50) return { status: 'bad', why: `${Math.round(failPct)}% dos pedidos de ${label} deram erro 5xx.`, w };
      if (w.n >= 3 && failPct >= 20) return { status: 'warn', why: `${Math.round(failPct)}% dos pedidos de ${label} deram erro 5xx.`, w };
      if (w.n >= 3 && p95 >= 15000) return { status: 'bad', why: `${label} muito lento (p95 ${(p95 / 1000).toFixed(1)} s).`, w };
      if (w.n >= 3 && p95 >= 6000) return { status: 'warn', why: `${label} lento (p95 ${(p95 / 1000).toFixed(1)} s).`, w };
      return { status: 'ok', why: 'Atendendo normalmente.', w };
    };

    const nodes = [];
    for (const def of SERVICES) {
      const n = { id: def.id, label: def.label, group: def.group, kind: def.kind, desc: def.desc, configured: true, status: 'idle', why: '', metrics: null, extra: {}, hosts: [], series: null };
      const list = byService.get(def.id) || [];
      n.hosts = list.map((h) => h.host).slice(0, 12);
      const s5 = statsOfService(list, 5);
      const s30 = statsOfService(list, 30);
      const tracked = list.length > 0 || Boolean(def.hosts) || ['vpool', 'adnodes', 'worker', 'homerelay', 'tnodes', 'optional', 'cinepro'].includes(def.id);
      if (tracked) {
        n.metrics = { calls5: s5.calls, fail5: s5.fail, failPct5: s5.failPct, blocked5: s5.blocked, p50: s5.p50, p95: s5.p95, avg: s5.avg, calls30: s30.calls, lastOkAt: s30.lastOkAt || s5.lastOkAt, lastFailAt: s30.lastFailAt, lastErr: s30.lastErr };
        n.series = seriesOf(list.map((h) => h.mins), 30);
      }
      let r = fromTraffic(s5);
      if (def.id === 'subs') r = fromTraffic(statsOfService([...(byService.get('opensubs') || [])], 5), { label: 'consultas de legenda' });

      switch (def.id) {
        case 'visitors':
          n.extra = { online: load ? load.online : null, watching: load ? load.watching : null, online5: load ? load.online5 : null };
          r = { status: 'ok', why: load ? `${load.online} online agora, ${load.watching} assistindo.` : 'Sem leitura de carga.' };
          if (load && !load.online) r = { status: 'idle', why: 'Ninguém online no último minuto.' };
          break;
        case 'admin':
          r = { status: 'ok', why: 'Você está aqui.' };
          break;
        case 'roku':
          r = { status: 'idle', why: 'Sem telemetria: só aparecem os links entregues e as falhas de busca nos relatórios.' };
          break;
        case 'render': {
          if (load) {
            r = { status: load.level === 'bad' ? 'bad' : (load.level === 'warn' ? 'warn' : 'ok'), why: load.alerts && load.alerts[0] ? load.alerts[0].title : 'CPU, memória e atraso dentro do limite.' };
            n.extra = {
              cpuPct: round(load.cpuPct, 1), memPct: round(load.memPct, 1), memMB: round(load.memMB, 0), lagP99Ms: round(load.lagP99Ms, 0), throttledPct: round(load.throttledPct, 1),
              rps: round(load.rps, 2), online: load.online, watching: load.watching, playsPerMin: load.playsPerMin, streamP95Ms: round(load.streamP95Ms, 0), projectedMaxOnline: load.projectedMaxOnline,
              alerts: (load.alerts || []).slice(0, 6)
            };
          }
          if (eg) n.extra.egress = eg;
          n.metrics = null;
          n.series = null;
          break;
        }
        case 'streamguard':
          if (guard) {
            n.extra = { waiting: guard.waiting, running: guard.running != null ? guard.running : guard.active, merged: guard.merged, queueTimeouts: guard.queueTimeouts };
            r = guard.waiting >= 15 ? { status: 'bad', why: `${guard.waiting} buscas esperando na fila.` } : (guard.waiting >= 1 ? { status: 'warn', why: `${guard.waiting} busca(s) esperando (mais de 30 ao mesmo tempo).` } : { status: 'ok', why: 'Sem fila.' });
          }
          break;
        case 'cascade': {
          const a = routeStatus('stream', 'abrir vídeo');
          r = { status: a.status, why: a.why };
          const w = a.w;
          n.metrics = { calls5: w.n, fail5: w.fail, failPct5: round(pct(w.fail, w.n), 1), p50: w.ms.length ? Math.round(percentile(w.ms, 50)) : null, p95: w.ms.length ? Math.round(percentile(w.ms, 95)) : null, avg: w.n ? Math.round(w.sumMs / w.n) : null, calls30: routeStats('stream', 30).n, lastOkAt: null, lastFailAt: null, lastErr: '' };
          const rm = routes.get('stream');
          n.series = rm ? seriesOf([rm.mins], 30) : null;
          if (breaker && breaker.open) n.extra.breaker = breaker;
          break;
        }
        case 'subs': {
          const a = routeStatus('subtitle', 'legendas');
          if (RANK[a.status] > RANK[r.status] || r.status === 'idle') r = { status: a.status === 'idle' ? r.status : a.status, why: a.status === 'idle' ? r.why : a.why };
          break;
        }
        case 'novelas': {
          const a = routeStatus('novelas', 'novelas');
          r = { status: a.status, why: a.why };
          const w = a.w;
          n.metrics = { calls5: w.n, fail5: w.fail, failPct5: round(pct(w.fail, w.n), 1), p50: w.ms.length ? Math.round(percentile(w.ms, 50)) : null, p95: w.ms.length ? Math.round(percentile(w.ms, 95)) : null, avg: w.n ? Math.round(w.sumMs / w.n) : null, calls30: routeStats('novelas', 30).n, lastOkAt: null, lastFailAt: null, lastErr: '' };
          const rm = routes.get('novelas'); n.series = rm ? seriesOf([rm.mins], 30) : null;
          n.extra = { public: siteState && siteState.novelas ? Boolean(siteState.novelas.on) : null };
          break;
        }
        case 'dublados': {
          const a = routeStatus('dublados', 'dublados');
          r = { status: a.status, why: a.why };
          n.extra = { public: siteState && siteState.dublados ? Boolean(siteState.dublados.on) : null };
          break;
        }
        case 'live': {
          const a = routeStatus('live', 'TV ao vivo');
          r = { status: a.status, why: a.why };
          break;
        }
        case 'torrentfb': {
          const a = routeStatus('torrent', 'torrent');
          r = { status: a.status, why: a.why };
          break;
        }
        case 'cinepro':
          if (cine) {
            n.configured = Boolean(cine.enabled);
            n.extra = { running: cine.running, restarts: cine.restarts, giveUp: cine.giveUp, pid: cine.pid, rssMB: load ? round(load.childRssMB, 0) : null };
            if (!cine.enabled) r = { status: 'off', why: 'Não está rodando neste ambiente (só no Docker).' };
            else if (cine.giveUp) r = { status: 'bad', why: 'Desistiu depois de reiniciar várias vezes.' };
            else if (!cine.running) r = { status: 'warn', why: 'Ligado mas parado.' };
            else r = { status: cine.restarts > 3 ? 'warn' : 'ok', why: cine.restarts > 3 ? `Reiniciou ${cine.restarts} vezes.` : `Rodando (pid ${cine.pid}).` };
          } else r = { status: 'off', why: 'Sem informação do processo.' };
          break;
        case 'supabase': {
          n.configured = cfgOf.supabase();
          if (!n.configured) { r = { status: 'off', why: 'Sem SUPABASE_URL: o histórico fica só em memória.' }; break; }
          if (storage) {
            n.extra = { ok: storage.ok, tablesMissing: storage.tablesMissing, error: storage.error, pendingRows: storage.pendingRows, lastFlushAt: storage.lastFlushAt, lastPullAt: storage.lastPullAt };
            if (storage.tablesMissing) r = { status: 'warn', why: 'Faltam tabelas no Supabase (rode o SQL).' };
            else if (storage.error) r = { status: worst(r.status, 'warn'), why: `Erro de gravação: ${String(storage.error).slice(0, 100)}` };
          }
          if (eg && eg.persistError) r = { status: worst(r.status, 'warn'), why: `Banda não gravou: ${eg.persistError}` };
          break;
        }
        case 'tmdb':
          n.configured = cfgOf.tmdb();
          if (!n.configured) r = { status: 'off', why: 'Sem TMDB_API_KEY: catálogo vazio.' };
          break;
        case 'vidsrc': {
          if (breaker && breaker.open) {
            r = { status: 'bad', why: `Disjuntor aberto: ${breaker.reason || 'falhas em sequência'}. Pulado por ~${breaker.windowMinutes || '?'} min.` };
            n.extra.breaker = breaker;
          } else if (breaker && breaker.failures) {
            r = { status: worst(r.status, 'warn'), why: `Já falhou ${breaker.failures}x em sequência (disjuntor fechado).` };
          }
          break;
        }
        case 'novelasflix':
          if (nvRate && nvRate.seconds > 0) { r = { status: 'warn', why: `Origem limitando o IP: pausa de ${nvRate.seconds}s.` }; n.extra.pauseSeconds = nvRate.seconds; }
          break;
        case 'optional': {
          const any = dyn.optional.size > 0;
          n.configured = any;
          if (!any) r = { status: 'off', why: 'Nenhum serviço opcional configurado.' };
          break;
        }
        case 'vpool': {
          const nodesIn = (vidsrcH && vidsrcH.nodes) || [];
          const total = (pool && pool.pool && pool.pool.length) || nodesIn.length;
          n.configured = total > 0;
          if (!total) { r = { status: 'off', why: 'Nenhuma Vercel no pool (VIDSRC_PROXY_URL).' }; break; }
          const rows = (pool && pool.pool ? pool.pool : []).map((p) => {
            const h = nodesIn.find((x) => x.base === p.base) || {};
            return { label: p.label || hostOfUrl(p.base), host: hostOfUrl(p.base), pct: round(p.pct, 1), usedGb: round(p.usedBytes / 1073741824, 1), quotaGb: round(p.quotaBytes / 1073741824, 0), cooling: Boolean(h.cooling), exhausted: Boolean(h.exhausted) || p.pct >= 99, calls1m: h.callsLastMinute || 0, ok: h.ok || 0, fail: h.fail || 0, lastError: h.lastError || '' };
          });
          n.extra = { nodes: rows, daysLeft: pool ? pool.daysLeft : null };
          const usable = rows.filter((x) => !x.exhausted && !x.cooling).length;
          if (!usable) r = { status: 'bad', why: `As ${rows.length} Vercel(s) estão cheias ou esfriando.` };
          else if (usable < rows.length) r = { status: 'warn', why: `${usable} de ${rows.length} Vercel(s) disponíveis.` };
          else if (rows.some((x) => x.pct >= 85)) r = { status: 'warn', why: `Alguma Vercel passou de 85% da cota (${Math.max(...rows.map((x) => x.pct))}%).` };
          else r = { status: r.status === 'idle' ? 'ok' : worst('ok', r.status), why: `${usable} de ${rows.length} Vercel(s) disponíveis.` };
          break;
        }
        case 'adnodes': {
          const list2 = (ad && ad.nodes) || [];
          n.configured = Boolean(ad && ad.enabled && list2.length);
          if (!n.configured) { r = { status: 'off', why: 'AdFallback desligado ou sem nós.' }; break; }
          const rows = list2.map((x) => ({ label: x.host, host: x.host, pct: round(x.usedPct, 1), usedGb: x.usedGb, quotaGb: x.quotaGb, cooling: Boolean(x.cooling), legacy: Boolean(x.legacy), exhausted: x.usedPct >= 99, reason: x.reason || '' }));
          n.extra = { nodes: rows, mediaNodes: rows.filter((x) => !x.legacy).length };
          const usable = rows.filter((x) => !x.exhausted && !x.cooling).length;
          const media = rows.filter((x) => !x.exhausted && !x.cooling && !x.legacy).length;
          if (!usable) r = { status: 'bad', why: `Os ${rows.length} nó(s) estão cheios ou esfriando.` };
          else if (!media) r = { status: 'warn', why: 'Só há nó de build antigo (sem proxy de mídia): vídeo por nó não serve.' };
          else if (usable < rows.length) r = { status: 'warn', why: `${usable} de ${rows.length} nó(s) disponíveis.` };
          else r = { status: r.status === 'idle' ? 'ok' : worst('ok', r.status), why: `${usable} nó(s) disponíveis (${media} com proxy de mídia).` };
          if (s5.p95 != null && s5.p95 >= 8000 && s5.calls >= 3) r = { status: worst(r.status, 'warn'), why: `${r.why} Lentos: p95 ${(s5.p95 / 1000).toFixed(1)} s.` };
          break;
        }
        case 'worker':
          n.configured = cfgOf.worker();
          if (!n.configured) r = { status: 'off', why: 'Sem VIDEO_RELAY_URL.' };
          break;
        case 'homerelay':
          n.configured = cfgOf.homerelay();
          if (!n.configured) r = { status: 'off', why: 'Sem EXTRACT_RELAY_URL (opcional).' };
          if (relays && relays.home === false && !n.configured) r = { status: 'off', why: 'Sem relay residencial (opcional).' };
          break;
        case 'tnodes': {
          const rows = ((tn && tn.nodes) || []).map((x) => ({ label: x.label || x.node, host: hostOfUrl(x.node), pct: x.pct, pctHours: x.pctHours, filmsLeft: x.filmsLeft, asleep: Boolean(x.asleep), exhausted: Boolean(x.exhausted), exhaustedBy: x.exhaustedBy || '' }));
          n.configured = rows.length > 0;
          if (!rows.length) { r = { status: 'off', why: 'Nenhum nó de torrent configurado.' }; break; }
          n.extra = { nodes: rows, rank: tn && tn.rank ? tn.rank.length : 0 };
          const live = rows.filter((x) => !x.exhausted);
          if (!live.length) r = { status: 'bad', why: 'Todos os nós esgotaram banda ou horas.' };
          else if (live.length < rows.length) r = { status: 'warn', why: `${live.length} de ${rows.length} nós com banda.` };
          else r = { status: 'ok', why: `${live.length} nó(s) com banda; ${rows.filter((x) => x.asleep).length} dormindo.` };
          break;
        }
        default: break;
      }

      if (!['visitors', 'admin', 'roku', 'render', 'streamguard', 'cascade', 'novelas', 'dublados', 'live', 'torrentfb', 'cinepro'].includes(def.id) && n.configured) r = withProbe(r, def.id, def.group);
      if (def.id === 'subs') r = withProbe(r, 'opensubs');
      n.status = n.configured === false ? 'off' : r.status;
      n.why = r.why || '';
      if (r.probe) n.extra.probe = r.probe;
      n.hint = HINTS[def.id] || '';
      nodes.push(n);
    }
    const other = byService.get('other') || [];
    return { nodes, other: other.map((h) => ({ host: h.host, ...statsOfService([h], 5) })).sort((a, b) => b.calls - a.calls).slice(0, 15) };
  }

  /* ---- arestas e caminhos ---- */

  function buildEdges(nodes) {
    const st = new Map(nodes.map((n) => [n.id, n]));
    return EDGES.map(([from, to, label, type]) => {
      const a = st.get(from); const b = st.get(to);
      if (!a || !b) return null;
      const target = type === 'video' ? a : b;
      const calls = target.metrics ? target.metrics.calls5 : 0;
      let status = 'idle';
      if (b.status === 'off' || a.status === 'off') status = 'off';
      else if (type === 'video') status = worst(a.status === 'idle' ? 'idle' : a.status, 'idle');
      else status = b.status;
      return { from, to, label, type, calls5: calls || 0, status };
    }).filter(Boolean);
  }

  function buildPaths(nodes) {
    const st = new Map(nodes.map((n) => [n.id, n]));
    return PATHS.map((p) => {
      const steps = p.steps.map((s) => {
        const items = s.nodes.map((id) => st.get(id)).filter(Boolean);
        const usable = items.filter((x) => x.status !== 'off');
        let status; let why;
        if (!usable.length) { status = 'off'; why = 'Nada configurado para esta etapa.'; }
        else if (s.mode === 'any') {
          const good = usable.filter((x) => x.status === 'ok');
          const idle = usable.filter((x) => x.status === 'idle');
          const warn = usable.filter((x) => x.status === 'warn');
          if (good.length) { status = 'ok'; why = `${good.length} de ${usable.length} opção(ões) funcionando: ${good.slice(0, 4).map((x) => x.label).join(', ')}${good.length > 4 ? '…' : ''}.`; }
          else if (idle.length) { status = 'idle'; why = 'Sem tráfego recente para confirmar; nada falhando.'; }
          else if (warn.length) { status = 'warn'; why = `Só opções com problema: ${warn.slice(0, 3).map((x) => x.label).join(', ')}.`; }
          else { status = 'bad'; why = `Todas as opções falharam (${usable.slice(0, 4).map((x) => x.label).join(', ')}).`; }
        } else {
          status = usable.reduce((acc, x) => worst(acc, x.status), 'ok');
          if (usable.every((x) => x.status === 'idle')) status = 'idle';
          const bad = usable.filter((x) => x.status === 'bad' || x.status === 'warn').sort((x, y) => RANK[y.status] - RANK[x.status])[0];
          why = bad ? `${bad.label}: ${bad.why}` : 'Tudo certo nesta etapa.';
        }
        if (s.soft && status === 'bad') status = 'warn';
        return { label: s.label, mode: s.mode, status, why, nodes: s.nodes };
      });
      let status = 'ok';
      for (const s of steps) if (s.status !== 'off') status = worst(status, s.status === 'idle' ? 'ok' : s.status);
      if (steps.every((s) => s.status === 'idle' || s.status === 'off')) status = 'idle';
      const weak = steps.filter((s) => s.status === 'bad' || s.status === 'warn').sort((x, y) => RANK[y.status] - RANK[x.status])[0] || null;
      return { id: p.id, label: p.label, optional: Boolean(p.optional), status, bottleneck: weak ? { step: weak.label, why: weak.why, nodes: weak.nodes } : null, steps };
    });
  }

  function buildFindings(nodes, paths) {
    const out = [];
    for (const n of nodes) {
      if (n.status !== 'warn' && n.status !== 'bad') continue;
      out.push({ level: n.status, node: n.id, label: n.label, title: `${n.label}: ${n.why}`, hint: n.hint || '', calls5: n.metrics ? n.metrics.calls5 : 0 });
    }
    for (const p of paths) {
      if (p.status === 'bad' && p.bottleneck) out.push({ level: 'bad', node: (p.bottleneck.nodes || [])[0] || '', label: p.label, title: `“${p.label}” está quebrado na etapa “${p.bottleneck.step}”.`, hint: p.bottleneck.why, path: p.id, calls5: 0 });
    }
    const render = nodes.find((n) => n.id === 'render');
    const egress = render && render.extra && render.extra.egress;
    if (egress && egress.monthGb != null && egress.limitGb) {
      const p = (egress.monthGb / egress.limitGb) * 100;
      if (p >= 90) out.push({ level: 'bad', node: 'render', label: 'API (Render)', title: `Banda do mês do Render em ${Math.round(p)}% (${egress.monthGb.toFixed(2)} de ${egress.limitGb} GB).`, hint: 'Veja a tela Carga → banda de saída por rota e por host.', calls5: 0 });
      else if (p >= 70) out.push({ level: 'warn', node: 'render', label: 'API (Render)', title: `Banda do mês do Render em ${Math.round(p)}% (${egress.monthGb.toFixed(2)} de ${egress.limitGb} GB).`, hint: 'Veja a tela Carga → banda de saída por rota e por host.', calls5: 0 });
    }
    const seen = new Set();
    return out.filter((f) => { const k = f.title; if (seen.has(k)) return false; seen.add(k); return true; })
      .sort((a, b) => (RANK[b.level] - RANK[a.level]) || (b.calls5 - a.calls5));
  }

  function routeRows(minutes = 5) {
    const rows = [];
    for (const [g, r] of routes) {
      const w = windowOf(r.mins, minutes);
      if (!w.n) continue;
      rows.push({
        id: g, label: GROUP_LABEL[g] || g, calls: w.n, perMin: round(w.n / minutes, 2), fail: w.fail, failPct: round(pct(w.fail, w.n), 1),
        p50: w.ms.length ? Math.round(percentile(w.ms, 50)) : null, p95: w.ms.length ? Math.round(percentile(w.ms, 95)) : null,
        totalMs: Math.round(w.sumMs), series: seriesOf([r.mins], 30)
      });
    }
    const sum = rows.reduce((a, r) => a + r.totalMs, 0) || 1;
    for (const r of rows) r.cpuShare = round((r.totalMs / sum) * 100, 0);
    return rows.sort((a, b) => b.totalMs - a.totalMs);
  }

  /* ---- egress (cache para não bater no Supabase a cada 4 s) ---- */

  function refreshEgress() {
    if (!deps.egressReport || egressCache.busy || now() - egressCache.at < 60 * 1000) return;
    egressCache.busy = true;
    Promise.resolve().then(() => deps.egressReport()).then((rep) => {
      const month = rep && rep.month ? rep.month : {};
      const limitGb = Number(env.RENDER_EGRESS_GB) || 5;
      const totalMb = (month.httpMb || 0) + (month.outSentMb || 0);
      egressCache.value = {
        monthGb: round(totalMb / 1024, 3), limitGb, httpMb: month.httpMb || 0, videoMb: month.videoMb || 0, outSentMb: month.outSentMb || 0,
        top: (month.out || []).slice(0, 5).map((x) => ({ host: x.host, mb: round((x.sentMb || 0) + (x.recvMb || 0), 1) })),
        persistError: rep && rep.persistence && rep.persistence.error ? String(rep.persistence.error).slice(0, 100) : ''
      };
    }).catch(() => { /* sem leitura: segue sem o card */ }).then(() => { egressCache.busy = false; egressCache.at = now(); });
  }

  /* ---- logs ---- */

  function pushLog(level, service, message, extra) {
    const item = { id: ++logSeq, t: now(), level: ['info', 'ok', 'warn', 'err'].includes(level) ? level : 'info', service: service || 'servidor', message: redact(message).replace(/\s+/g, ' ').trim().slice(0, 420) };
    if (extra) item.extra = extra;
    logs.push(item);
    if (logs.length > LOG_MAX) logs.splice(0, logs.length - LOG_MAX);
    return item;
  }

  const TAG_SERVICE = {
    carga: 'render', egress: 'render', health: 'render', server: 'render', servidor: 'render', vidsrc: 'vidsrc', 'torrent-public': 'torrentfb', torrent: 'torrentfb', dub: 'dublados', dublados: 'dublados',
    novelas: 'novelas', vixsrc: 'vixsrc', vidlink: 'vidlink', animesdigital: 'animesdigital', tokyvideo: 'tokyvideo', tokyovideo: 'tokyvideo', archive: 'archive', bitchute: 'bitchute', mgeb: 'mgeb', catalog: 'bitchute',
    catalogo: 'bitchute', cinepro: 'cinepro', supabase: 'supabase', usage: 'supabase', visitors: 'supabase', subtitle: 'subs', legendas: 'subs', subtitles: 'subs', live: 'live', tv: 'live', adfallback: 'adnodes', adshield: 'adnodes', pool: 'vpool', relay: 'worker', tmdb: 'tmdb'
  };

  function tapConsole() {
    if (console.__fdsTapped) return false;
    console.__fdsTapped = true;
    const wrap = (method, level) => {
      const orig = console[method].bind(console);
      console[method] = (...args) => {
        try {
          const text = args.map((a) => (typeof a === 'string' ? a : (a && a.stack) || (() => { try { return JSON.stringify(a); } catch (e) { return String(a); } })())).join(' ');
          const m = /^\s*\[([^\]]{1,32})\]\s*/.exec(text);
          const tag = m ? m[1].toLowerCase() : '';
          const service = TAG_SERVICE[tag] || (tag ? tag : 'servidor');
          let lv = level;
          if (lv === 'info' && /\b(erro|error|falhou|falha|cr[ií]tico|exception|ECONN|ETIMEDOUT)\b/i.test(text)) lv = 'warn';
          pushLog(lv, service, m ? text.slice(m[0].length) : text);
        } catch (err) { /* o log nunca quebra o console */ }
        return orig(...args);
      };
    };
    wrap('log', 'info'); wrap('info', 'info'); wrap('warn', 'warn'); wrap('error', 'err');
    return true;
  }

  function novelasEntries() {
    const items = safe(() => deps.novelasLog && deps.novelasLog.list(400), []) || [];
    return items.map((i) => ({ id: `n${i.id}`, t: i.t, level: i.level, service: /^\[?dub/i.test(i.step) || /\[dub\]/i.test(i.message) ? 'dublados' : 'novelas', step: i.step, message: i.message }));
  }

  function queryLogs({ service = '', level = '', q = '', limit = 300, since = 0 } = {}) {
    const lvRank = { info: 0, ok: 0, warn: 1, err: 2 };
    const minRank = level === 'err' ? 2 : (level === 'warn' ? 1 : 0);
    const needle = String(q || '').toLowerCase();
    const all = logs.concat(novelasEntries()).sort((a, b) => a.t - b.t);
    const filtered = all.filter((i) => i.t > since && (!service || i.service === service) && lvRank[i.level] >= minRank && (!needle || `${i.service} ${i.step || ''} ${i.message}`.toLowerCase().includes(needle)));
    const counts = {}; const levels = { info: 0, ok: 0, warn: 0, err: 0 };
    for (const i of all) { counts[i.service] = (counts[i.service] || 0) + 1; levels[i.level] += 1; }
    return { items: filtered.slice(-Math.max(1, Math.min(1000, Number(limit) || 300))).reverse(), counts, levels, total: all.length, now: now() };
  }

  /* ---- transições de estado viram eventos de log ---- */

  function noteTransitions(nodes) {
    for (const n of nodes) {
      const prev = lastLevels.get(n.id);
      if (prev === undefined) { lastLevels.set(n.id, n.status); if (n.status === 'warn' || n.status === 'bad') pushLog(n.status === 'bad' ? 'err' : 'warn', n.id, `Estado: ${n.status === 'bad' ? 'FORA' : 'ATENÇÃO'} — ${n.why}`, { transition: true }); continue; }
      if (prev === n.status) continue;
      lastLevels.set(n.id, n.status);
      if (n.status === 'bad') pushLog('err', n.id, `Caiu: ${n.why}`, { transition: true });
      else if (n.status === 'warn') pushLog('warn', n.id, `Atenção: ${n.why}`, { transition: true });
      else if ((prev === 'bad' || prev === 'warn') && (n.status === 'ok' || n.status === 'idle')) pushLog('ok', n.id, 'Voltou ao normal.', { transition: true });
    }
  }

  /* ---- teste ativo ---- */

  function probeTargets() {
    const t = [];
    const add = (id, url, opts = {}) => { if (url) t.push({ id, url, ...opts }); };
    const tmdbKey = env.TMDB_API_KEY || env.TMDB_KEY;
    if (tmdbKey) add('tmdb', `https://api.themoviedb.org/3/configuration?api_key=${encodeURIComponent(tmdbKey)}`);
    if (env.SUPABASE_URL) {
      const key = env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY || '';
      add('supabase', `${String(env.SUPABASE_URL).replace(/\/+$/, '')}/rest/v1/`, key ? { headers: { apikey: key, Authorization: `Bearer ${key}` } } : {});
    }
    add('anilist', 'https://graphql.anilist.co/', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"query":"{Page(perPage:1){media{id}}}"}' });
    add('opensubs', 'https://opensubtitles-v3.strem.io/manifest.json');
    add('vidlink', 'https://vidlink.pro/');
    add('vixsrc', 'https://vixsrc.to/');
    add('animesdigital', 'https://animesdigital.org/');
    add('tokyvideo', 'https://tokyvideo.com/');
    add('archive', 'https://archive.org/advancedsearch.php?q=identifier:fdsflixprobe&fl[]=identifier&rows=1&output=json');
    add('bitchute', 'https://www.bitchute.com/');
    add('peertube', 'https://sepiasearch.org/');
    add('mgeb', 'https://mgeb.lat/');
    add('novelasflix', 'https://novelasflix.lol/');
    add('websearch', 'https://duckduckgo.com/html/?q=fdsflix');
    const worker = String(env.VIDEO_RELAY_URL || env.RELAY_URL || env.SM_RELAY || '').trim().replace(/\/+$/, '');
    if (worker) add('worker', `${worker}/?probe=1`);
    const home = String(env.EXTRACT_RELAY_URL || '').trim().replace(/\/+$/, '');
    if (home) add('homerelay', `${home}/?probe=1`);
    for (const b of safe(() => deps.poolBases && deps.poolBases(), []) || []) add('vpool', `${String(b).replace(/\/+$/, '')}/_adshield/health`, { multi: true, host: hostOfUrl(b) });
    for (const b of safe(() => deps.adBases && deps.adBases(), []) || []) add('adnodes', `${String(b).replace(/\/+$/, '')}/_adshield/health`, { multi: true, host: hostOfUrl(b) });
    for (const b of safe(() => deps.torrentNodes && deps.torrentNodes(), []) || []) add('tnodes', `${String(b).replace(/\/+$/, '')}/health`, { multi: true, host: hostOfUrl(b), tnode: true });
    return t;
  }

  async function probeOne(target) {
    const t0 = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), target.timeoutMs || 7000);
    try {
      const res = await rawFetch(target.url, { method: target.method || 'GET', headers: Object.assign({ 'user-agent': 'fdsflix-health/1', accept: '*/*' }, target.headers || {}), body: target.body, signal: controller.signal, redirect: 'follow' });
      const ms = Date.now() - t0;
      let state = 'up'; let note = `HTTP ${res.status} em ${ms} ms`; let ok = res.status < 500;
      if (res.status === 403 || res.status === 429 || res.status === 401) { ok = false; state = 'blocked'; note = `HTTP ${res.status}: a origem recusa este servidor (bloqueio de datacenter/limite).`; }
      else if (res.status >= 500) { state = 'down'; note = `HTTP ${res.status} (origem com erro)`; }
      else if (target.tnode) {
        const ct = String(res.headers.get('content-type') || '');
        if (!/json/i.test(ct)) { state = 'asleep'; note = 'Dormindo (respondeu a página de espera); acorda no primeiro uso.'; ok = true; }
      }
      try { if (res.body && res.body.cancel) await res.body.cancel(); } catch (e) { /* já fechou */ }
      return { ok, status: res.status, ms, state, note };
    } catch (err) {
      return { ok: false, status: 0, ms: Date.now() - t0, state: 'down', note: errName(err) === 'abortado' ? 'tempo esgotado (7 s)' : errName(err) };
    } finally {
      clearTimeout(timer);
    }
  }

  async function probeAll() {
    if (probing) return probing;
    if (now() - lastProbeAt < 15 * 1000) return { ok: false, tooSoon: true, results: [...probes.entries()].map(([id, p]) => ({ id, ...p })) };
    lastProbeAt = now();
    probing = (async () => {
      const targets = probeTargets();
      const queue = targets.slice();
      const results = [];
      const worker = async () => {
        while (queue.length) {
          const tg = queue.shift();
          const r = await probeOne(tg);
          results.push({ target: tg, r });
        }
      };
      await Promise.all(Array.from({ length: 6 }, worker));
      const grouped = new Map();
      for (const { target, r } of results) {
        const prev = grouped.get(target.id);
        if (!prev) grouped.set(target.id, { ...r, at: now(), parts: [{ host: target.host || '', ...r }] });
        else {
          prev.parts.push({ host: target.host || '', ...r });
          // vários nós no mesmo serviço: ok se ao menos um responde; a nota conta quantos.
          const up = prev.parts.filter((p) => p.ok).length;
          prev.ok = up > 0;
          prev.state = up === prev.parts.length ? 'up' : (up ? 'partial' : 'down');
          prev.ms = Math.round(prev.parts.reduce((a, p) => a + p.ms, 0) / prev.parts.length);
          prev.note = `${up} de ${prev.parts.length} nó(s) responderam`;
          prev.status = prev.parts.find((p) => p.ok) ? prev.parts.find((p) => p.ok).status : prev.status;
        }
      }
      for (const [id, v] of grouped) {
        if (v.state === 'partial') { v.ok = true; }
        probes.set(id, v);
        const level = v.ok ? 'ok' : (v.state === 'blocked' ? 'warn' : 'err');
        pushLog(level, id, `Teste ativo: ${v.note}`, { probe: true });
      }
      return { ok: true, count: grouped.size, results: [...probes.entries()].map(([id, p]) => ({ id, ...p })) };
    })().finally(() => { probing = null; });
    return probing;
  }

  /* ---- retrato completo ---- */

  function snapshot() {
    refreshEgress();
    const { nodes, other } = buildNodes();
    noteTransitions(nodes);
    const edges = buildEdges(nodes);
    const paths = buildPaths(nodes);
    const findings = buildFindings(nodes, paths);
    let level = 'ok';
    for (const n of nodes) if (n.status === 'warn' || n.status === 'bad') level = worst(level, n.status);
    for (const p of paths) if (!p.optional && p.status === 'bad') level = 'bad';
    const counts = { ok: 0, idle: 0, warn: 0, bad: 0, off: 0 };
    for (const n of nodes) counts[n.status] = (counts[n.status] || 0) + 1;
    return {
      now: now(), startedAt, uptimeMin: Math.round((now() - startedAt) / MIN_MS), level, counts,
      nodes, edges, paths, findings, routes: routeRows(5), other,
      probe: { lastAt: lastProbeAt || null, running: Boolean(probing), cached: probes.size },
      note: 'Estados vêm do tráfego real dos últimos 5 min (chamadas que o servidor faz para fora e rotas que ele atende). “Sem tráfego” não é falha: use “Testar agora” para confirmar quem está de pé.'
    };
  }

  function _reset() { hosts.clear(); routes.clear(); probes.clear(); logs.length = 0; lastLevels = new Map(); logSeq = 0; egressCache = { at: 0, value: null, busy: false }; lastProbeAt = 0; }

  return { tapFetch, tapConsole, middleware, record, snapshot, queryLogs, pushLog, probeAll, _reset, _hosts: hosts, _routes: routes, _probes: probes };
}

module.exports = { createServiceMap, SERVICES, EDGES, PATHS, groupOf, redact, hostOfUrl };
