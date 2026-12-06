'use strict';

require('dotenv').config({ quiet: true });

const express = require('express');
const compression = require('compression');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const { getVidLinkStream, probeVideo } = require('./lib/streamExtractor');
const { getFallbackStream, getProviderList, getCineProReport, breakerOpen, breakerState, vidsrcHealth, companionCaptions, formatCaptions } = require('./lib/fallbackCascade');
const { getAnimeReport } = require('./lib/animeFire');
const tokyoVideo = require('./lib/tokyoVideo');
const audioLang = require('./lib/audioLang');
const streamOptions = require('./lib/streamOptions');
const websearch = require('./lib/websearch');
const extractFetch = require('./lib/extractFetch');
const catalogStore = require('./lib/catalog');
const catalogHarvest = require('./lib/catalogHarvest');
const cineproRunner = require('./lib/cineproRunner');
const { normalizeCineProUrl } = require('./lib/cineproUrl');
const {
  startHlsSession,
  stopSession,
  getSession,
  touchSession,
  activeSessions,
  hasFfmpeg,
  shutdown
} = require('./lib/transcoder');
const { proxyVideo, USER_AGENT, TOKEN_TTL_MS } = require('./lib/proxy');
const { srtToVtt, shiftVtt, decodeSubtitle, stripSpamCues, analyzeVtt, vttToSrt } = require('./lib/subtitles');
const { buildCaptions, smartCaptions } = require('./lib/captionPlan');
const subtitleBrain = require('./lib/subtitleBrain');
const { translateVtt } = require('./lib/translate');
const registry = require('./lib/registry');
const usageLedger = require('./lib/usageLedger');
const visitors = require('./lib/visitors');
const watchStats = require('./lib/watchStats');
const playReports = require('./lib/playReports');
const egress = require('./lib/egressMeter');
egress.install(); // mede também o que o servidor ENVIA por iniciativa própria (o "Service-Initiated" do Render)
// Mapa de saúde do sistema (admin): só OBSERVA — embrulha fetch/console e mede as rotas. Ver lib/serviceMap.js.
const { createServiceMap } = require('./lib/serviceMap');
const memo = (fn, ms) => { let at = 0; let val; return () => { const t = Date.now(); if (t - at > ms) { val = fn(); at = t; } return val; }; };
const serviceMap = createServiceMap({
  loadMonitor: { current: () => loadMonitor.current() },
  streamGuard: { stats: () => streamGuard.stats() },
  breaker: () => breakerState(),
  vidsrcHealth: () => vidsrcHealth(),
  poolBases: () => usageLedger.getPool(),
  poolSnapshot: memo(() => usageLedger.snapshot(), 10000),
  adBases: () => adshieldFallback.nodes(),
  adSnapshot: () => adshieldFallback.snapshot(),
  torrentNodes: () => torrentNodes.publicNodes(),
  torrentSnapshot: memo(() => torrentNodes.snapshot(torrentNodes.publicNodes()), 10000),
  cinepro: () => cineproRunner.getStatus(),
  storage: () => usageLedger.storageStatus(),
  novelasRate: () => novelasflix.rateLimitState(),
  novelasLog: { list: (n) => novelasLog.list(n) },
  siteState: () => site.adminView(),
  egressReport: () => egress.report({ days: 31 })
});
serviceMap.tapConsole();
serviceMap.tapFetch();
const poolKit = require('./lib/poolKit');
const rokuKit = require('./lib/rokuKit');
const torrentSearch = require('./lib/torrentSearch');
const torrentKit = require('./lib/torrentKit');
const torrentStreamerKit = require('./lib/torrentStreamerKit');
const torrentNodes = require('./lib/torrentNodes');
const torrentPublic = require('./lib/torrentPublic');
const pixKit = require('./lib/pixKit');
const pixAuth = require('./lib/pixAuth');
const siteStatus = require('./lib/siteStatus');
const { createStreamGuard } = require('./lib/streamGuard');
const { createLoadMonitor } = require('./lib/loadMonitor');
const liveTv = require('./lib/liveTv');
const liveEpg = require('./lib/liveEpg');
const { relayFetch, getRelayConfig } = require('./lib/relayFetch');
const { edgeEnabled, canUseEdge, edgeReachable, edgeUrl } = require('./lib/edgeMedia');
const adshieldFallback = require('./lib/adshieldFallback');
const novelasflix = require('./lib/novelasflix');
const novelasMedia = require('./lib/novelasMedia');
const novelasEdge = require('./lib/novelasEdge');
const dublados = require('./lib/dublados');
const tmdbLite = require('./lib/tmdbLite');
const novelasLog = require('./lib/novelasLog');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const TMDB_API_KEY = String(process.env.TMDB_API_KEY || '').trim();
const FFMPEG_OK = hasFfmpeg();
const TMDB_BASE = 'https://api.themoviedb.org/3';

// API pública (opcional): se API_KEY estiver definida, /api/search, /api/popular
// e /api/stream exigem o header x-api-key (ou ?key=). Sem ela, a API fica aberta.
const API_KEY = String(process.env.API_KEY || '').trim();
// URL pública do backend (ex.: https://fdsflix-80ya.onrender.com). Se vazia, é
// derivada do próprio request — necessário para devolver URLs absolutas.
const PUBLIC_BASE_URL = String(
  process.env.PUBLIC_BASE_URL ||
  process.env.RENDER_EXTERNAL_URL ||
  ''
).trim().replace(/\/+$/, '');
// Teto de resolução da transcodificação. Em hosts fracos (Render Free) use 360.
const MAX_TRANSCODE_HEIGHT = Math.max(
  240,
  Math.min(1080, Number(process.env.MAX_TRANSCODE_HEIGHT) || 720)
);

app.disable('x-powered-by');
// Necessário para req.protocol correto atrás de proxy (Render/Vercel).
app.set('trust proxy', true);
// Medidor de banda de saída (o que o Render Free conta). Vem ANTES da compressão para medir o que sai de fato.
app.use(egress.middleware);
// Comprime texto (html/js/json/css/wasm/vtt). Vídeo não entra: já é comprimido e passa por pipe.
app.use(compression({
  filter: (req, res) => {
    if (req.path === '/api/proxy' || req.path === '/api/hls-proxy' || req.path.startsWith('/hls/')) return false;
    return compression.filter(req, res);
  }
}));
app.use(express.json({ limit: '64kb' }));

// CORS: permite que o frontend hospedado na Vercel (outro domínio) consuma a API.
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Range, x-api-key, x-stats-key');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges');
  if (req.method === 'OPTIONS') return res.status(204).end();
  next();
});

// Contador de acessos por IP (lib/visitors.js). Síncrono e barato; qualquer erro é ignorado.
visitors.init();
app.use((req, res, next) => {
  try { visitors.record(req); } catch (err) { /* estatística nunca derruba o site */ }
  try { watchStats.record(req); } catch (err) { /* idem: o que o público assiste (lib/watchStats.js) */ }
  next();
});

// Monitor de carga do administrador (tela "Carga"): CPU/memória/atraso do servidor, online, plays. Só lê; ver lib/loadMonitor.js.
const loadMonitor = createLoadMonitor({
  getGuard: () => streamGuard.stats(),
  getBreaker: () => breakerState(),
  getChildPid: () => cineproRunner.getStatus().pid,
  isBot: visitors.isBot,
  visitorOf: (req) => visitors.visitorId(visitors.clientIp(req))
});
loadMonitor.start();
app.use(loadMonitor.middleware);
app.use(serviceMap.middleware);

// Manutenção (tela do administrador "Site"): com o switch ligado a API e o /hls/ recusam os visitantes com 503; o admin
// (senha 118111) passa direto. O estado e a saúde nunca são bloqueados. Falha na leitura do estado = deixa passar.
const site = siteStatus.createSiteStatus();
app.use(async (req, res, next) => {
  try {
    const p = req.path;
    if (p !== '/api' && !p.startsWith('/api/') && !p.startsWith('/hls/')) return next();
    await site.ready();
    const status = site.snapshot();
    if (!siteStatus.blockedByMaintenance(p, status, status.maintenance.on && statsKeyOK(req))) return next();
    const message = status.maintenance.message || siteStatus.DEFAULT_MESSAGE;
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Retry-After', '120');
    return res.status(503).json({ maintenance: true, error: message, message });
  } catch (err) {
    return next();
  }
});

// Config do frontend gerada no Render quando ADSHIELD_BASE_URL está definido.
// Sem a variável, cai no public/config.js estático.
// API_ONLY=1: o Render deixa de servir o site (HTML/JS/wasm) e só responde a API. O site passa a vir de um
// host estático (Cloudflare Pages/Netlify/Vercel), então os ~1 MB por visita não saem mais da banda do Render.
// FRONTEND_URL (opcional): quem abrir a URL do Render é redirecionado para lá.
const API_ONLY = /^(1|true|yes)$/i.test(String(process.env.API_ONLY || ''));
const FRONTEND_URL = String(process.env.FRONTEND_URL || '').trim().replace(/\/+$/, '');
if (API_ONLY) {
  app.use((req, res, next) => {
    if (req.path.startsWith('/api/') || req.path.startsWith('/hls/')) return next();
    if (FRONTEND_URL && (req.method === 'GET' || req.method === 'HEAD')) return res.redirect(302, FRONTEND_URL + req.originalUrl);
    return res.status(404).json({ error: 'Este servidor só entrega a API (API_ONLY=1).' });
  });
}

app.get('/config.js', (req, res, next) => {
  const adshieldBase = String(process.env.ADSHIELD_BASE_URL || '').trim().replace(/\/+$/, '');
  if (!adshieldBase) return next();
  res.type('application/javascript').send(
    'window.__FDSFLIX_CONFIG__ = ' +
      JSON.stringify({ apiBase: '', apiKey: '', embedProxyBase: adshieldBase }) +
      ';\n'
  );
});

// vendor/ quase não muda (7 dias) e cv/ é do app (1 dia): evita rebaixar ~1 MB (hls.js, wasm, mp4box) a cada
// visita e a cada deploy. O resto (index.html etc.) continua revalidando, então atualizações chegam.
// A página vai sem Referer: o CDN do acervo (TokyVideo) recusa qualquer Referer de fora (403)
// e o vídeo toca do CDN direto no navegador. Sem isso o player levaria 403 no MP4.
app.use((req, res, next) => {
  if (req.method === 'GET' && (req.path === '/' || /\.html$/i.test(req.path))) {
    res.setHeader('Referrer-Policy', 'no-referrer');
  }
  next();
});
app.use('/vendor', express.static(path.join(__dirname, 'public', 'vendor'), { maxAge: '7d' }));
app.use('/cv', express.static(path.join(__dirname, 'public', 'cv'), { maxAge: '1d' }));
app.use(express.static(path.join(__dirname, 'public')));

const TMDB_LANG = 'pt-BR';

function publicBase(req) {
  if (PUBLIC_BASE_URL) return PUBLIC_BASE_URL;
  return `${req.protocol}://${req.get('host')}`;
}

/** Devolve URLs absolutas — essenciais para clientes externos usarem a API. */
function absoluteUrl(req, urlPath) {
  if (!urlPath) return urlPath;
  if (/^https?:\/\//i.test(urlPath)) return urlPath;
  return publicBase(req) + (urlPath.charAt(0) === '/' ? urlPath : '/' + urlPath);
}

function requireApiKey(req, res, next) {
  if (!API_KEY) return next();
  const provided = String(req.get('x-api-key') || req.query.key || '');
  if (provided && provided === API_KEY) return next();
  return res.status(401).json({
    error: 'API key inválida. Envie o header x-api-key ou o parâmetro ?key=.'
  });
}

/** A borda (Worker) pode entregar esse vídeo? Liga + URL pública + sonda de 1 byte passou. */
async function edgeDecision(url, extra = {}) {
  if (!edgeEnabled() || !canUseEdge(url)) return { use: false, reason: null };
  const probe = await edgeReachable({ url, ...extra });
  return probe.ok ? { use: true, reason: null } : { use: false, reason: probe.reason };
}

function pickQualityKey(qualities, preferred) {
  const available = Object.keys(qualities || {})
    .map((key) => ({ key, height: Number(key) }))
    .filter((item) => Number.isFinite(item.height) && item.height > 0)
    .sort((a, b) => b.height - a.height);

  if (!available.length) return null;
  if (preferred > 0) {
    const exact = available.find((item) => item.height === preferred);
    if (exact) return exact.key;
    const lower = available.find((item) => item.height < preferred);
    if (lower) return lower.key;
  }
  return available[0].key;
}

/**
 * Para transcodificar, escolhe a menor qualidade de ORIGEM suficiente para o
 * alvo — assim o ffmpeg decodifica menos e sobra CPU para converter em tempo real.
 */
function pickQualityKeyAtMost(qualities, limit) {
  const available = Object.keys(qualities || {})
    .map((key) => ({ key, height: Number(key) }))
    .filter((item) => Number.isFinite(item.height) && item.height > 0)
    .sort((a, b) => b.height - a.height);

  if (!available.length) return null;
  const lower = available.find((item) => item.height <= limit);
  if (lower) return lower.key;
  return available[available.length - 1].key;
}

function makeRefresher({ id, type, season, episode, qualityKey, provider, title }) {
  return async () => {
    if (provider === 'VidLink Pro') {
      const fresh = await getVidLinkStream({ id, type, season, episode, force: true });
      if (!fresh) return null;
      if (qualityKey && fresh.qualities && fresh.qualities[qualityKey]) return fresh.qualities[qualityKey].url;
      return fresh.url;
    }
    const fresh = await getFallbackStream({ id, type, season, episode, title });
    if (!fresh) return null;
    if (qualityKey && fresh.qualities && fresh.qualities[qualityKey]) return fresh.qualities[qualityKey].url;
    return fresh.url;
  };
}

async function tmdbFetch(pathname, lang = TMDB_LANG) {
  if (!TMDB_API_KEY) return null;
  const url = `${TMDB_BASE}${pathname}${pathname.includes('?') ? '&' : '?'}api_key=${TMDB_API_KEY}&language=${lang}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) return null;
    return await response.json();
  } catch (err) {
    console.warn('[tmdb] erro:', err.message);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function mapTmdbItem(item, fallbackType) {
  if (!item) return null;
  // /movie/popular e /tv/popular não trazem media_type: quem chama informa o tipo.
  const kind = item.media_type || fallbackType;
  const type = kind === 'tv' ? 'tv' : kind === 'movie' ? 'movie' : null;
  if (!type) return null;
  return {
    id: item.id,
    title: item.title || item.name || 'Sem título',
    originalTitle: item.original_title || item.original_name || '',
    year: String(item.release_date || item.first_air_date || '').slice(0, 4),
    type,
    poster: item.poster_path || '',
    overview: String(item.overview || '').slice(0, 220),
    rating: item.vote_average ? Math.round(item.vote_average * 10) / 10 : 0
  };
}

/* ------------------------------------------------------------------ */
/* TMDB                                                                */
/* ------------------------------------------------------------------ */

app.get('/api/search', requireApiKey, async (req, res) => {
  const query = String(req.query.q || '').trim();
  if (!query) return res.status(400).json({ error: 'Parâmetro q é obrigatório' });
  if (!TMDB_API_KEY) return res.status(503).json({ error: 'TMDB_API_KEY não configurada no .env' });

  const data = await tmdbFetch(`/search/multi?include_adult=false&query=${encodeURIComponent(query)}`);
  if (!data) return res.status(502).json({ error: 'Falha ao consultar o TMDB' });

  const results = (data.results || []).map(mapTmdbItem).filter(Boolean);
  res.json({ results });
});


// Detalhes de um título para o modal: sinopse, elenco, temporadas e RECOMENDADOS.
const detailsCache = new Map();
const DETAILS_TTL_MS = 30 * 60 * 1000;

function pickCertification(data, type) {
  try {
    if (type === 'movie') {
      const list = (data.release_dates && data.release_dates.results) || [];
      const region = list.find((r) => r.iso_3166_1 === 'BR') || list.find((r) => r.iso_3166_1 === 'US');
      const hit = region && region.release_dates.find((r) => r.certification);
      return hit ? hit.certification : '';
    }
    const list = (data.content_ratings && data.content_ratings.results) || [];
    const region = list.find((r) => r.iso_3166_1 === 'BR') || list.find((r) => r.iso_3166_1 === 'US');
    return region ? region.rating : '';
  } catch (err) {
    return '';
  }
}

app.get('/api/details', requireApiKey, async (req, res) => {
  const id = String(req.query.id || '');
  const type = String(req.query.type || '');
  if (!/^\d+$/.test(id) || (type !== 'movie' && type !== 'tv')) {
    return res.status(400).json({ error: 'id/type inválidos' });
  }
  if (!TMDB_API_KEY) return res.status(503).json({ error: 'TMDB_API_KEY não configurada' });

  const key = `${type}:${id}`;
  const cached = detailsCache.get(key);
  if (cached && cached.expires > Date.now()) return res.json(cached.value);

  const extras = type === 'movie' ? 'credits,recommendations,similar,release_dates'
    : 'credits,recommendations,similar,content_ratings';
  const data = await tmdbFetch(`/${type}/${id}?append_to_response=${extras}`);
  if (!data) return res.status(502).json({ error: 'Falha ao consultar o TMDB' });

  // Sem sinopse em português? Usa a em inglês em vez de deixar vazio.
  let overview = data.overview || '';
  if (!overview) {
    const en = await tmdbFetch(`/${type}/${id}`, 'en-US');
    overview = (en && en.overview) || '';
  }

  const seen = new Set([key]);
  const recommendations = [];
  for (const list of [data.recommendations, data.similar]) {
    for (const raw of (list && list.results) || []) {
      const mapped = mapTmdbItem(raw, type);
      if (!mapped || !mapped.poster) continue;
      const k = `${mapped.type}:${mapped.id}`;
      if (seen.has(k)) continue;
      seen.add(k);
      recommendations.push(mapped);
      if (recommendations.length >= 24) break;
    }
    if (recommendations.length >= 24) break;
  }

  const crew = (data.credits && data.credits.crew) || [];
  const value = {
    id: data.id,
    type,
    title: data.title || data.name || '',
    originalTitle: data.original_title || data.original_name || '',
    tagline: data.tagline || '',
    overview,
    year: String(data.release_date || data.first_air_date || '').slice(0, 4),
    runtime: type === 'movie' ? (data.runtime || 0) : ((data.episode_run_time && data.episode_run_time[0]) || 0),
    genres: (data.genres || []).map((g) => g.name),
    rating: data.vote_average ? Math.round(data.vote_average * 10) / 10 : 0,
    votes: data.vote_count || 0,
    backdrop: data.backdrop_path || '',
    poster: data.poster_path || '',
    certification: pickCertification(data, type),
    status: data.status || '',
    seasons: type === 'tv'
      ? (data.seasons || []).filter((s) => s.season_number > 0).map((s) => ({ n: s.season_number, name: s.name, episodes: s.episode_count }))
      : [],
    directors: type === 'movie'
      ? crew.filter((c) => c.job === 'Director').map((c) => c.name).slice(0, 3)
      : (data.created_by || []).map((c) => c.name).slice(0, 3),
    cast: ((data.credits && data.credits.cast) || []).slice(0, 12)
      .map((c) => ({ name: c.name, character: c.character || '', photo: c.profile_path || '' })),
    recommendations
  };

  detailsCache.set(key, { value, expires: Date.now() + DETAILS_TTL_MS });
  if (detailsCache.size > 300) detailsCache.delete(detailsCache.keys().next().value);
  res.json(value);
});

// Episódios de uma temporada (nome, sinopse curta, duração, imagem) para a lista do player.
const seasonCache = new Map();

app.get('/api/season', requireApiKey, async (req, res) => {
  const id = String(req.query.id || '');
  const n = Number(req.query.n);
  if (!/^\d+$/.test(id) || !Number.isInteger(n) || n < 0 || n > 200) {
    return res.status(400).json({ error: 'id/n inválidos' });
  }
  if (!TMDB_API_KEY) return res.status(503).json({ error: 'TMDB_API_KEY não configurada' });

  const key = `${id}:${n}`;
  const cached = seasonCache.get(key);
  if (cached && cached.expires > Date.now()) return res.json(cached.value);

  const data = await tmdbFetch(`/tv/${id}/season/${n}`);
  if (!data) return res.status(502).json({ error: 'Falha ao consultar o TMDB' });

  let list = data.episodes || [];
  // Sinopse/nome que faltam em português: completa com o inglês (melhor que vazio).
  if (list.some((ep) => !ep.overview || !ep.name)) {
    const en = await tmdbFetch(`/tv/${id}/season/${n}`, 'en-US');
    const byNumber = new Map(((en && en.episodes) || []).map((ep) => [ep.episode_number, ep]));
    list = list.map((ep) => {
      const fb = byNumber.get(ep.episode_number) || {};
      return { ...ep, name: ep.name || fb.name || '', overview: ep.overview || fb.overview || '' };
    });
  }

  const value = {
    n,
    name: data.name || '',
    episodes: list.map((ep) => ({
      e: ep.episode_number,
      name: ep.name || '',
      overview: String(ep.overview || '').slice(0, 280),
      runtime: ep.runtime || 0,
      still: ep.still_path || '',
      air: ep.air_date || ''
    }))
  };

  seasonCache.set(key, { value, expires: Date.now() + DETAILS_TTL_MS });
  if (seasonCache.size > 400) seasonCache.delete(seasonCache.keys().next().value);
  res.json(value);
});

let popularCache = { expires: 0, results: [] };

app.get('/api/popular', requireApiKey, async (req, res) => {
  if (!TMDB_API_KEY) return res.json({ results: [] });
  if (popularCache.results.length && popularCache.expires > Date.now()) {
    return res.json({ results: popularCache.results });
  }

  const [trending, popularMovies, popularTv] = await Promise.all([
    tmdbFetch('/trending/all/week'),
    tmdbFetch('/movie/popular'),
    tmdbFetch('/tv/popular')
  ]);

  const seen = new Set();
  const results = [];

  const datasets = [[trending, undefined], [popularMovies, 'movie'], [popularTv, 'tv']];
  for (const [dataset, fallbackType] of datasets) {
    for (const item of (dataset && dataset.results) || []) {
      const mapped = mapTmdbItem(item, fallbackType);
      if (!mapped || seen.has(`${mapped.type}:${mapped.id}`)) continue;
      seen.add(`${mapped.type}:${mapped.id}`);
      results.push(mapped);
      if (results.length >= 36) break;
    }
    if (results.length >= 36) break;
  }

  if (results.length) {
    popularCache = { results, expires: Date.now() + 30 * 60 * 1000 };
  }

  res.json({ results });
});

/* ------------------------------------------------------------------ */
/* Home estilo Netflix: destaque + fileiras que carregam sob demanda     */
/* ------------------------------------------------------------------ */

const GENRE_NAMES = {
  28: 'Ação', 12: 'Aventura', 16: 'Animação', 35: 'Comédia', 80: 'Crime', 99: 'Documentário', 18: 'Drama',
  10751: 'Família', 14: 'Fantasia', 36: 'História', 27: 'Terror', 10402: 'Música', 9648: 'Mistério',
  10749: 'Romance', 878: 'Ficção científica', 10770: 'Cinema TV', 53: 'Suspense', 10752: 'Guerra', 37: 'Faroeste',
  10759: 'Ação e aventura', 10762: 'Infantil', 10763: 'Notícias', 10764: 'Reality', 10765: 'Sci-Fi e fantasia',
  10766: 'Novela', 10767: 'Talk show', 10768: 'Guerra e política'
};

// id da fileira -> título + caminho no TMDB. As fileiras de gênero usam /discover.
const ROW_DEFS = [
  { id: 'trending', title: 'Em alta esta semana', path: '/trending/all/week' },
  { id: 'popular-movies', title: 'Filmes populares', path: '/movie/popular', type: 'movie' },
  { id: 'popular-tv', title: 'Séries populares', path: '/tv/popular', type: 'tv' },
  { id: 'top-movies', title: 'Filmes mais bem avaliados', path: '/movie/top_rated', type: 'movie' },
  { id: 'now-playing', title: 'Nos cinemas agora', path: '/movie/now_playing', type: 'movie' },
  { id: 'top-tv', title: 'Séries mais bem avaliadas', path: '/tv/top_rated', type: 'tv' },
  { id: 'g-action', title: 'Ação', path: '/discover/movie?with_genres=28&sort_by=popularity.desc&vote_count.gte=200', type: 'movie' },
  { id: 'g-comedy', title: 'Comédia', path: '/discover/movie?with_genres=35&sort_by=popularity.desc&vote_count.gte=200', type: 'movie' },
  { id: 'airing', title: 'Séries no ar', path: '/tv/on_the_air', type: 'tv' },
  { id: 'g-horror', title: 'Terror', path: '/discover/movie?with_genres=27&sort_by=popularity.desc&vote_count.gte=200', type: 'movie' },
  { id: 'g-scifi', title: 'Ficção científica', path: '/discover/movie?with_genres=878&sort_by=popularity.desc&vote_count.gte=200', type: 'movie' },
  { id: 'upcoming', title: 'Em breve', path: '/movie/upcoming', type: 'movie' },
  { id: 'g-animation', title: 'Animação', path: '/discover/movie?with_genres=16&sort_by=popularity.desc&vote_count.gte=200', type: 'movie' },
  { id: 'tv-drama', title: 'Séries de drama', path: '/discover/tv?with_genres=18&sort_by=popularity.desc&vote_count.gte=200', type: 'tv' },
  { id: 'g-romance', title: 'Romance', path: '/discover/movie?with_genres=10749&sort_by=popularity.desc&vote_count.gte=200', type: 'movie' },
  { id: 'g-thriller', title: 'Suspense', path: '/discover/movie?with_genres=53&sort_by=popularity.desc&vote_count.gte=200', type: 'movie' },
  { id: 'tv-comedy', title: 'Séries de comédia', path: '/discover/tv?with_genres=35&sort_by=popularity.desc&vote_count.gte=200', type: 'tv' },
  { id: 'g-crime', title: 'Crime', path: '/discover/movie?with_genres=80&sort_by=popularity.desc&vote_count.gte=200', type: 'movie' },
  { id: 'tv-anime', title: 'Animes', path: '/discover/tv?with_genres=16&with_original_language=ja&sort_by=popularity.desc', type: 'tv' },
  { id: 'g-adventure', title: 'Aventura', path: '/discover/movie?with_genres=12&sort_by=popularity.desc&vote_count.gte=200', type: 'movie' },
  { id: 'g-family', title: 'Para a família', path: '/discover/movie?with_genres=10751&sort_by=popularity.desc&vote_count.gte=200', type: 'movie' },
  { id: 'g-docs', title: 'Documentários', path: '/discover/movie?with_genres=99&sort_by=popularity.desc&vote_count.gte=100', type: 'movie' },
  // Grade infinita do fim da página (alterna filmes e séries); não aparece na lista de fileiras.
  { id: 'explore-movie', title: 'Explorar', path: '/discover/movie?sort_by=popularity.desc&vote_count.gte=300', type: 'movie', hidden: true },
  { id: 'explore-tv', title: 'Explorar', path: '/discover/tv?sort_by=popularity.desc&vote_count.gte=300', type: 'tv', hidden: true }
];
const ROW_BY_ID = new Map(ROW_DEFS.map((row) => [row.id, row]));

function mapRowItem(item, fallbackType) {
  const base = mapTmdbItem(item, fallbackType);
  if (!base) return null;
  return {
    ...base,
    backdrop: item.backdrop_path || '',
    genres: (item.genre_ids || []).map((id) => GENRE_NAMES[id]).filter(Boolean).slice(0, 3)
  };
}

const rowCache = new Map();
const ROW_TTL_MS = 30 * 60 * 1000;

async function fetchRow(path, fallbackType, page) {
  const key = `${path}|${page}`;
  const hit = rowCache.get(key);
  if (hit && hit.expires > Date.now()) return hit.value;

  const data = await tmdbFetch(`${path}${path.includes('?') ? '&' : '?'}page=${page}`);
  if (!data) return null;
  const seen = new Set();
  const results = [];
  for (const item of data.results || []) {
    const mapped = mapRowItem(item, fallbackType);
    if (!mapped || !mapped.poster || seen.has(`${mapped.type}:${mapped.id}`)) continue;
    seen.add(`${mapped.type}:${mapped.id}`);
    results.push(mapped);
  }
  const value = { results, page: data.page || page, totalPages: Math.min(Number(data.total_pages) || 1, 500) };
  if (results.length) {
    rowCache.set(key, { value, expires: Date.now() + ROW_TTL_MS });
    if (rowCache.size > 400) rowCache.delete(rowCache.keys().next().value);   // não cresce sem limite
  }
  return value;
}

// Destaque (banner) + a lista de fileiras. Os itens de cada fileira vêm de /api/row, só quando a
// pessoa rola até ela (a página abre rápido e o TMDB não é consultado à toa).
app.get('/api/home', requireApiKey, async (req, res) => {
  if (!TMDB_API_KEY) return res.json({ hero: [], rows: [] });

  const [trending, topMovies] = await Promise.all([
    fetchRow('/trending/all/week', undefined, 1),
    fetchRow('/movie/popular', 'movie', 1)
  ]);

  const pool = [...((trending && trending.results) || []), ...((topMovies && topMovies.results) || [])];
  const seen = new Set();
  const hero = [];
  for (const item of pool) {
    const key = `${item.type}:${item.id}`;
    if (seen.has(key) || !item.backdrop || !item.overview) continue;
    seen.add(key);
    hero.push(item);
    if (hero.length >= 6) break;
  }

  res.json({ hero, rows: ROW_DEFS.filter((row) => !row.hidden).map((row) => ({ id: row.id, title: row.title })) });
});

// Uma fileira, paginada: /api/row?id=trending&page=2. "because:<tipo>:<id>" = recomendados de um título.
app.get('/api/row', requireApiKey, async (req, res) => {
  if (!TMDB_API_KEY) return res.json({ id: '', title: '', page: 1, totalPages: 1, results: [] });

  const id = String(req.query.id || '');
  const page = Math.max(1, Math.min(500, Math.floor(Number(req.query.page)) || 1));

  let def = ROW_BY_ID.get(id);
  if (!def) {
    const m = /^because:(movie|tv):(\d{1,9})$/.exec(id);
    if (!m) return res.status(400).json({ error: 'Fileira desconhecida' });
    def = { id, title: '', path: `/${m[1]}/${m[2]}/recommendations`, type: m[1] };
  }

  const row = await fetchRow(def.path, def.type, page);
  if (!row) return res.status(502).json({ error: 'Falha ao consultar o TMDB' });
  res.json({ id: def.id, title: def.title, ...row });
});

/* ------------------------------------------------------------------ */
/* Config / health                                                     */
/* ------------------------------------------------------------------ */

app.get('/api/config', (req, res) => {
  if (!statsKeyOK(req)) return res.json({ version: 2 });
  res.json({
    hasTmdbKey: Boolean(TMDB_API_KEY),
    ffmpeg: FFMPEG_OK,
    transcode: FFMPEG_OK,
    version: 2,
    fallbacks: getProviderList().map((p) => p.name)
  });
});

// Banda de saída por rota desde que o processo subiu (o que o Render Free conta).
app.get('/api/egress', requireStatsKey, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json(egress.snapshot());
});

// Painel "Carga" (admin): banda por DIA e no mês, com histórico durável (Supabase) — sobrevive a deploy e reinício.
app.get('/api/admin/egress', requireApiKey, requireStatsKey, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    res.json(await egress.report({ days: Math.max(1, Math.min(62, Number(req.query.days) || 31)) }));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Tela "Carga" do administrador: o servidor está aguentando? (números reais, alertas e histórico de ~30 min)
app.get('/api/admin/load', requireApiKey, requireStatsKey, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json(loadMonitor.snapshot({ lite: String(req.query.lite || '') === '1' }));
});

// Mapa de saúde do sistema: nós, ligações, jornadas, gargalos e rotas (painel do admin → Mapa).
app.get('/api/admin/system', requireApiKey, requireStatsKey, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try { res.json(serviceMap.snapshot()); } catch (err) { res.status(500).json({ error: err.message }); }
});

// "Testar agora": chamada leve a cada serviço (no máx. 1 a cada 15 s); não entra nas estatísticas.
app.post('/api/admin/system/probe', requireApiKey, requireStatsKey, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try { res.json(await serviceMap.probeAll()); } catch (err) { res.status(500).json({ error: err.message }); }
});

// Logs detalhados do processo (console + eventos de estado + Novelas). ?service=&level=warn|err&q=&limit=&since=
app.get('/api/admin/system/logs', requireApiKey, requireStatsKey, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json(serviceMap.queryLogs({
    service: String(req.query.service || ''), level: String(req.query.level || ''), q: String(req.query.q || '').slice(0, 80),
    limit: Number(req.query.limit) || 300, since: Number(req.query.since) || 0
  }));
});

// Testa TODAS as fontes da cascata para um título e devolve quem entregou o quê (painel "Outras
// fontes"). Roda em paralelo, com teto por fonte, e é só do administrador.
app.get('/api/admin/sources/test', requireApiKey, requireStatsKey, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const id = String(req.query.id || '');
  const type = String(req.query.type || 'movie');
  if (!/^\d{1,12}$/.test(id) || (type !== 'movie' && type !== 'tv')) {
    return res.status(400).json({ error: 'id/type inválidos.' });
  }
  const season = Math.max(1, Number(req.query.s) || 1);
  const episode = Math.max(1, Number(req.query.e) || 1);
  const title = String(req.query.title || '').slice(0, 120);
  const limit = 15000;

  const withTimeout = (promise) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('tempo esgotado')), limit);
    if (timer.unref) timer.unref();
    promise.then((value) => { clearTimeout(timer); resolve(value); },
      (err) => { clearTimeout(timer); reject(err); });
  });

  const results = await Promise.all(getProviderList().map(async (provider) => {
    const started = Date.now();
    const entry = { name: provider.name, ok: false, ms: 0 };
    try {
      const out = await withTimeout(provider.fn(id, type, season, episode, title, { note: () => {} }));
      entry.ms = Date.now() - started;
      if (out && out.url) {
        entry.ok = true;
        entry.kind = out.isHls || /\.m3u8(\?|$)/i.test(out.url) ? 'hls' : 'mp4';
        entry.url = out.url;
        entry.cors = out.cors === true;
        entry.quality = out.quality || 'auto';
        // Idioma do áudio ("dublado?"): lê a faixa, não o nome do site.
        try {
          const langs = await audioLang.audioLanguages(out.url, 7000);
          if (langs) {
            entry.audio = langs;
            entry.dubbed = audioLang.isPortuguese(langs);
          }
        } catch (err) { /* best effort */ }
        // Fonte que sabe o idioma por metadado (ex.: Internet Archive `language: por`).
        if (!entry.dubbed && out.audioLang === 'por') { entry.dubbed = true; entry.audio = entry.audio || ['por']; }
      }
    } catch (err) {
      entry.ms = Date.now() - started;
      entry.error = String(err.message || err).replace(/https?:\/\/\S+/g, '[url]').slice(0, 120);
    }
    return entry;
  }));

  // Diagnóstico: por onde o servidor tenta sair (direto → residencial → worker).
  res.json({ id, type, season, episode, title, relay: extractFetch.relayStatus(), results });
});

// Autoteste das saídas de rede (direto / residencial / worker): o admin vê em 15 s se o
// relay que ele subiu (Wasmer, casa, Worker) passa nos sites que barram datacenter.
app.get('/api/admin/relay/test', requireApiKey, requireStatsKey, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    res.json(await extractFetch.testAll());
  } catch (err) {
    console.warn('[relay] teste falhou:', err.message);
    res.status(502).json({ error: 'O teste dos relays falhou.' });
  }
});

// Catálogo de links resolvidos (Supabase): status, colheita em segundo plano, adicionar/remover.
// Só administrador. A colheita vai devagar de propósito e sai pela cadeia direto → relay → Worker.
app.get('/api/admin/catalog', requireApiKey, requireStatsKey, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    res.json({ catalog: await catalogStore.status({ refresh: req.query.refresh === '1' }), harvest: catalogHarvest.state(), relay: extractFetch.relayStatus() });
  } catch (err) {
    res.status(502).json({ error: 'Não consegui ler o catálogo agora.' });
  }
});

app.post('/api/admin/catalog/harvest', requireApiKey, requireStatsKey, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const r = catalogHarvest.start(req.body || {}, { onLog: (line) => console.log(`[catalogo] ${line}`) });
  res.status(r.started ? 202 : 409).json(r);
});

app.post('/api/admin/catalog/stop', requireApiKey, requireStatsKey, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json(catalogHarvest.stop());
});

// Adiciona um link à mão: { id: <tmdb>, url: <mp4>, title?, year?, audioLang?: "por" }.
app.post('/api/admin/catalog/add', requireApiKey, requireStatsKey, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const id = String((req.body && req.body.id) || '').trim();
  const url = String((req.body && req.body.url) || '').trim();
  if (!/^\d{1,9}$/.test(id)) return res.status(400).json({ error: 'Informe o id do TMDB (só números).' });
  if (!catalogStore.isStableUrl(url)) return res.status(400).json({ error: 'O link precisa ser https e sem token/assinatura.' });
  if (!(await catalogStore.reachable(url, 8000))) return res.status(422).json({ error: 'Esse link não abriu (precisa responder a Range).' });
  const dub = /^(por|pt|pt-br|dub)/i.test(String((req.body && req.body.audioLang) || ''));
  try {
    const where = await catalogStore.putMovie(id, {
      title: String((req.body && req.body.title) || '').slice(0, 120) || `TMDB ${id}`,
      year: String((req.body && req.body.year) || '').slice(0, 4),
      entries: [{ source: 'manual', url, quality: 'auto', cors: req.body && req.body.cors === true, ...(dub ? { audioLang: 'por' } : {}), harvestedAt: new Date().toISOString() }]
    });
    res.json({ ok: true, id, storage: where });
  } catch (err) {
    res.status(502).json({ error: `Não consegui gravar: ${err.message}` });
  }
});

app.delete('/api/admin/catalog/:id', requireApiKey, requireStatsKey, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const id = String(req.params.id || '');
  if (!/^\d{1,9}$/.test(id)) return res.status(400).json({ error: 'id inválido' });
  try {
    await catalogStore.removeMovie(id);
    res.json({ ok: true });
  } catch (err) {
    res.status(502).json({ error: `Não consegui remover: ${err.message}` });
  }
});

// Busca na web: faz "assistir <título> online grátis dublado" e sonda as páginas achadas.
// É o plano B quando nenhuma fonte de API entrega. Só administrador.
app.get('/api/admin/websearch', requireApiKey, requireStatsKey, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const title = String(req.query.title || '').trim().slice(0, 120);
  if (!title) return res.status(400).json({ error: 'Informe ?title=' });
  const type = req.query.type === 'tv' ? 'tv' : 'movie';
  try {
    res.json(await websearch.find({
      title,
      year: Number(req.query.year) || 0,
      type,
      id: req.query.id,
      season: Math.max(1, Number(req.query.s) || 1),
      episode: Math.max(1, Number(req.query.e) || 1)
    }));
  } catch (err) {
    console.warn('[websearch] falhou:', err.message);
    res.status(502).json({ error: 'A busca na web não respondeu agora.' });
  }
});

// Busca no acervo do TokyVideo (ferramenta do administrador: achar título que as outras fontes
// não têm). Nada disto aparece para o visitante — a rota exige a senha.
app.get('/api/admin/tokyo/search', requireApiKey, requireStatsKey, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const q = String(req.query.q || '').trim();
  if (!q) return res.status(400).json({ error: 'Informe ?q=título.' });
  try {
    res.json(await tokyoVideo.searchVideos(q, {
      limit: Number(req.query.limit) || 12,
      id: req.query.id,     // id do TMDB, quando a busca parte de um filme aberto
      type: req.query.type
    }));
  } catch (err) {
    console.warn('[tokyvideo] busca falhou:', err.message);
    res.status(502).json({ error: 'A busca no acervo não respondeu agora.' });
  }
});

// Abre um vídeo específico do acervo: devolve o MP4 assinado para tocar no navegador do admin.
app.get('/api/admin/tokyo/play', requireApiKey, requireStatsKey, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const id = String(req.query.id || '').trim();
  if (!/^\d{1,12}$/.test(id)) return res.status(400).json({ error: 'id inválido.' });
  try {
    const out = await tokyoVideo.streamById(id);
    if (out.error) return res.status(404).json({ error: out.error });
    res.json(out);
  } catch (err) {
    console.warn('[tokyvideo] abrir falhou:', err.message);
    res.status(502).json({ error: 'Não foi possível abrir este vídeo agora.' });
  }
});

app.get('/api/health', (req, res) => {
  if (!statsKeyOK(req)) return res.json({ ok: true }); // o Render só precisa do 200; o resto é do administrador
  res.json({
    ok: true,
    ffmpeg: FFMPEG_OK,
    tmdb: Boolean(TMDB_API_KEY),
    sessions: activeSessions(),
    fallbacks: getProviderList().map((p) => p.name),
    cinepro: cineproRunner.getStatus(),
    streamGuard: streamGuard.stats()
  });
});

// Documentação viva da API (para usar em outros projetos).
app.get('/api', (req, res) => {
  const base = publicBase(req);
  res.json({
    name: 'fdsFlix API',
    version: 2,
    base,
    auth: API_KEY
      ? 'Envie o header x-api-key (ou ?key=) em /api/search, /api/popular e /api/stream.'
      : 'Aberta (sem chave).',
    endpoints: [
      {
        method: 'GET',
        path: '/api/popular',
        description: 'Títulos em alta (TMDB), com cache de 30 min.'
      },
      {
        method: 'GET',
        path: '/api/search?q=matrix',
        description: 'Busca filmes e séries no TMDB.'
      },
      {
        method: 'GET',
        path: '/api/stream?id=603&type=movie&res=480&hevc=0',
        description:
          'Resolve o vídeo. type=movie|tv; s/e para séries; res=360|480|720|1080; ' +
          'hevc=1 aproveita HEVC nativo, hevc=0 força H.264; start=N começa em N segundos; ' +
          'direct=1 (extensão fdsFlix Direct) devolve a URL original do CDN para tocar no navegador. ' +
          'Retorna mode "hls" ou "direct" e uma URL absoluta pronta para tocar.'
      },
      {
        method: 'GET',
        path: '/api/subtitle?t=TOKEN',
        description: 'Legenda convertida para WebVTT (a URL já vem pronta no /api/stream).'
      },
      {
        method: 'GET',
        path: '/hls/:session/index.m3u8',
        description: 'Playlist HLS gerada pelo ffmpeg (usada pelo player/hls.js).'
      },
      {
        method: 'GET',
        path: '/api/health',
        description: 'Status do servidor, do ffmpeg e das sessões ativas.'
      }
    ],
    examples: {
      search: `${base}/api/search?q=matrix`,
      stream: `${base}/api/stream?id=603&type=movie&res=480&hevc=0`,
      streamSeries: `${base}/api/stream?id=1396&type=tv&s=1&e=1&res=480&hevc=0`
    },
    notes: [
      'As URLs de mídia são absolutas e podem ser usadas direto em <video> ou no hls.js.',
      'O modo "hls" transcodifica HEVC -> H.264 e leva alguns segundos para começar.',
      'Sessões HLS ociosas são encerradas após 5 minutos.',
      'Backend no Render gratuito pode levar ~1 min para acordar no primeiro acesso.'
    ]
  });
});

// Teste ativo do Vidsrc em CADA Vercel da pool, disparado pelo botão do painel.
app.get('/api/diag/vidsrc', requireStatsKey, async (req, res) => {
  const pool = usageLedger.getPool();
  if (!pool.length) return res.json({ ok: false, error: 'Nenhuma Vercel configurada (VIDSRC_PROXY_URL / VIDSRC_PROXY_URLS).' });
  const tmdb = /^\d+$/.test(String(req.query.id || '')) ? String(req.query.id) : '603';
  const results = await Promise.all(pool.map(async (base) => {
    const started = Date.now();
    try {
      const r = await fetch(`${base}/vidsrc/probe?tmdb=${tmdb}`, { signal: AbortSignal.timeout(40000) });
      const body = await r.json().catch(() => ({}));
      delete body.master; // leva o token JWT: não devolve
      return { ok: r.ok, base, http: r.status, ms: Date.now() - started, probe: body };
    } catch (err) {
      return { ok: false, base, error: err.message, ms: Date.now() - started };
    }
  }));
  res.json({ ok: results.every((item) => item.ok), tmdb, results });
});

/* ------------------------------------------------------------------ */
/* Consumo das Vercels (barras do painel)                              */
/* ------------------------------------------------------------------ */

app.get('/api/usage', requireStatsKey, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json(usageLedger.snapshot());
});

// O navegador informa quantos bytes/segundos de vídeo recebeu de cada Vercel.
app.post('/api/usage', (req, res) => {
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const items = Array.isArray(body.items) ? body.items.slice(0, 12) : [];
  let accepted = 0;
  let fallbackAccepted = 0;
  for (const item of items) {
    if (!item) continue;
    // O MESMO nó pode estar nas duas pools (reuso da infra: pool do Vidsrc + AdFallback). Aí o consumo
    // tem que entrar nos dois medidores — senão o rodízio do AdFallback acharia que o nó está zerado e
    // mandaria tudo para ele. Cada medidor ignora base que não é dele.
    const vidsrc = usageLedger.record(item.base, item.bytes, item.seconds).ok;
    const fallback = adshieldFallback.record(item.base, item.bytes, item.seconds).ok;
    // Nó só do AdFallback: grava também no histórico durável (Supabase), que sobrevive ao Render dormir.
    if (fallback && !vidsrc) usageLedger.recordExtra(item.base, item.bytes, item.seconds);
    if (vidsrc) accepted += 1;
    if (fallback) fallbackAccepted += 1;
  }
  res.json({ ok: true, accepted, fallbackAccepted });
});

// Histórico e médias (últimos N dias, só o medido). ?format=csv devolve planilha.
app.get('/api/usage/stats', requireStatsKey, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const days = Math.max(1, Math.min(120, Number(req.query.days) || 30));
  if (String(req.query.format || '') === 'csv') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="fdsflix-consumo-vercels.csv"');
    return res.send(usageLedger.toCsv(days));
  }
  res.json({ ...usageLedger.analytics(days), storage: usageLedger.storageStatus() });
});

// "Sincronizar agora": envia o que falta ao Supabase, relê o histórico e devolve o estado.
let lastUsageSync = 0;
app.post('/api/usage/sync', requireStatsKey, async (req, res) => {
  if (Date.now() - lastUsageSync < 5000) {
    return res.status(429).json({ ok: false, error: 'Espere alguns segundos.', storage: usageLedger.storageStatus() });
  }
  lastUsageSync = Date.now();
  res.setHeader('Cache-Control', 'no-store');
  res.json(await usageLedger.syncNow());
});

// SQL das tabelas (para colar no SQL Editor do Supabase).
app.get('/api/usage/schema', requireStatsKey, (req, res) => {
  try {
    res.type('text/plain; charset=utf-8').send(
      fs.readFileSync(path.join(__dirname, 'supabase', 'usage-schema.sql'), 'utf8')
    );
  } catch (err) {
    res.status(404).type('text').send('supabase/usage-schema.sql não está neste servidor.');
  }
});

// Acerta o contador com o número do painel da Vercel. Exige a senha de administrador.
app.post('/api/usage/calibrate', requireStatsKey, (req, res) => {
  const out = usageLedger.calibrate(req.body && req.body.base, req.body && req.body.usedGb);
  res.status(out.ok ? 200 : 400).json(out.ok ? usageLedger.snapshot() : out);
});

/* ------------------------------------------------------------------ */
/* Acessos por IP (painel /visitors.html)                              */
/* ------------------------------------------------------------------ */

// Área do administrador (estatísticas, Configs, diagnóstico, acessos por IP/região).
// Senha embutida de propósito (pedido do dono, só para ter uma barreira mínima): vale 118111 a menos que
// STATS_KEY esteja definida no ambiente, e aí vale a do ambiente. Aceita header x-stats-key (o site),
// x-api-key ou ?key=. A checagem é SEMPRE no servidor; esconder botões no front é só cosmético.
const BUILTIN_STATS_KEY = '118111';

function sameSecret(provided, expected) {
  const a = crypto.createHash('sha256').update(String(provided)).digest();
  const b = crypto.createHash('sha256').update(String(expected)).digest();
  return crypto.timingSafeEqual(a, b);
}

function requireStatsKey(req, res, next) {
  const key = String(process.env.STATS_KEY || BUILTIN_STATS_KEY).trim();
  const provided = String(req.get('x-stats-key') || req.get('x-api-key') || req.query.key || '');
  if (provided && sameSecret(provided, key)) return next();
  return res.status(401).json({ error: 'Área restrita: senha de administrador inválida.' });
}

/** Mesma senha do requireStatsKey, mas sem responder: usada para liberar o teste dentro de outra rota. */
function statsKeyOK(req) {
  const key = String(process.env.STATS_KEY || BUILTIN_STATS_KEY).trim();
  const provided = String(req.get('x-stats-key') || req.get('x-api-key') || req.query.key || '');
  return Boolean(provided) && sameSecret(provided, key);
}

// O site chama isto ao digitar a senha, só para saber se ela vale.
app.get('/api/admin/check', requireStatsKey, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ ok: true });
});

// Mais assistidos (filmes, séries, canais de TV) por dia, sem IP. ?days=30&limit=20
app.get('/api/watch/top', requireStatsKey, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    res.json(await watchStats.top({ days: Number(req.query.days) || 30, limit: Number(req.query.limit) || 20 }));
  } catch (err) {
    res.status(500).json({ error: 'Falha ao montar os mais assistidos.' });
  }
});

// Falhas de reprodução e uso de cada fonte (lib/playReports.js). O navegador avisa aqui o que só ele sabe (tocou, travou,
// erro do player); a resposta nunca traz detalhe nenhum.
app.post('/api/play-report', requireApiKey, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const out = playReports.onClientReport(req, { nameOfSrc, admin: statsKeyOK(req) });
    res.status(out.limited ? 429 : out.ok ? 200 : 400).json({ ok: out.ok });
  } catch (err) {
    res.status(500).json({ ok: false });
  }
});

app.get('/api/admin/play-report', requireApiKey, requireStatsKey, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    res.json(await playReports.report({ days: Number(req.query.days) || 7 }));
  } catch (err) {
    res.status(500).json({ error: 'Falha ao montar o relatório.' });
  }
});

app.get('/api/admin/play-report/schema', requireApiKey, requireStatsKey, (req, res) => {
  try {
    res.type('text/plain; charset=utf-8').send(
      fs.readFileSync(path.join(__dirname, 'supabase', 'play-reports-schema.sql'), 'utf8')
    );
  } catch (err) {
    res.status(404).type('text').send('supabase/play-reports-schema.sql não está neste servidor.');
  }
});

app.get('/api/visitors', requireStatsKey, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    res.json(await visitors.stats({ days: Number(req.query.days) || 7 }));
  } catch (err) {
    res.status(500).json({ error: 'Falha ao montar as estatísticas.' });
  }
});

// SQL da tabela (sem dados, pode ser aberto): para colar no SQL Editor do Supabase.
app.get('/api/visitors/schema', requireStatsKey, (req, res) => {
  try {
    res.type('text/plain; charset=utf-8').send(
      fs.readFileSync(path.join(__dirname, 'supabase', 'visitors-schema.sql'), 'utf8')
    );
  } catch (err) {
    res.status(404).type('text').send('supabase/visitors-schema.sql não está neste servidor.');
  }
});

/* ------------------------------------------------------------------ */
/* Kit "Vercel extra" (botão Configs): zip do adproxy                  */
/* ------------------------------------------------------------------ */

// GET -> .zip do adproxy pronto para subir noutra conta Vercel. Sem variáveis de ambiente:
// PROXY_SECRET e TARGET_ORIGIN vêm embutidos em adproxy/lib/config.js. Sem node_modules/.env.
app.get('/api/pool/kit', requireApiKey, requireStatsKey, (req, res) => {
  if (!poolKit.kitAvailable()) {
    return res.status(404).json({ error: 'A pasta adproxy/ não está neste servidor.' });
  }
  try {
    const kit = poolKit.buildKit();
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${kit.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Length', kit.zip.length);
    res.end(kit.zip);
  } catch (err) {
    res.status(500).json({ error: `Não consegui montar o kit: ${err.message}` });
  }
});

// Para o modal Configs: o kit existe aqui? Quantas Vercels já estão no pool?
app.get('/api/pool/info', requireApiKey, requireStatsKey, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    kit: poolKit.kitAvailable(),
    poolSize: usageLedger.getPool().length
  });
});

/* ------------------------------------------------------------------ */
/* Aparelhos (admin): apps para TV, começando pelo Roku                  */
/* ------------------------------------------------------------------ */

// Lista dos aparelhos com app. O app é um cliente fino da própria API: a lógica fica aqui, então o zip quase
// nunca precisa ser refeito (só quando a interface do app mudar). O .zip sai com o endereço deste servidor.
app.get('/api/admin/devices', requireApiKey, requireStatsKey, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const { api, local } = rokuKit.resolveApi(publicOrigin(req), PORT);
  res.json({
    devices: [
      {
        id: 'roku',
        name: 'Roku TV',
        available: rokuKit.kitAvailable(),
        file: 'fdsflix-roku.zip',
        download: '/api/admin/devices/roku.zip',
        api,
        local,
        https: /^https:\/\//i.test(api)
      }
    ]
  });
});

app.get('/api/admin/devices/roku.zip', requireApiKey, requireStatsKey, (req, res) => {
  if (!rokuKit.kitAvailable()) return res.status(404).json({ error: 'A pasta roku/ não está neste servidor.' });
  try {
    const kit = rokuKit.buildKit({ api: rokuKit.resolveApi(publicOrigin(req), PORT).api, key: API_KEY });
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${kit.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Length', kit.zip.length);
    res.setHeader('X-Roku-Api', kit.api);
    res.end(kit.zip);
  } catch (err) {
    res.status(400).json({ error: `Não consegui montar o canal: ${err.message}` });
  }
});

/* ------------------------------------------------------------------ */
/* Torrents (aba admin "Torrents", dentro de Outras fontes)             */
/* ------------------------------------------------------------------ */

// Busca torrents (magnet/.torrent) para o título. Só admin: é o caminho alternativo quando o link
// de vídeo falha. Não baixa nada aqui — devolve os links para o admin.
app.get('/api/admin/torrents', requireApiKey, requireStatsKey, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const out = await torrentSearch.search({
      title: req.query.title,
      alt: req.query.alt,
      year: req.query.year,
      type: req.query.type,
      limit: req.query.limit
    });
    res.json(out);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// .zip do kit (motor + CLI + README) para o admin rodar no próprio PC.
app.get('/api/admin/torrents/kit.zip', requireApiKey, requireStatsKey, (req, res) => {
  if (!torrentKit.kitAvailable()) return res.status(404).json({ error: 'Kit de torrents indisponível neste servidor.' });
  try {
    const kit = torrentKit.buildKit();
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${kit.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Length', kit.zip.length);
    res.end(kit.zip);
  } catch (err) {
    res.status(400).json({ error: `Não consegui montar o kit: ${err.message}` });
  }
});

// .zip do streamer (Dockerfile + torrent-stream) para subir no Koyeb free / Docker.
app.get('/api/admin/torrents/streamer.zip', requireApiKey, requireStatsKey, (req, res) => {
  if (!torrentStreamerKit.kitAvailable()) return res.status(404).json({ error: 'Streamer indisponível neste servidor.' });
  try {
    const kit = torrentStreamerKit.buildKit({ fdsflixUrl: publicOrigin(req), nodeKey: torrentNodes.nodeKey() });
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${kit.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Length', kit.zip.length);
    res.end(kit.zip);
  } catch (err) {
    res.status(400).json({ error: `Não consegui montar o streamer: ${err.message}` });
  }
});

/* ---- Banda dos nós de torrent (cada conta SnapDeploy = 1 nó). Ver lib/torrentNodes.js ---- */

// O PRÓPRIO nó avisa quanto passou por ele (saída/entrada/tempo ligado). Autenticado pela chave dos nós, não pela senha admin.
app.post('/api/torrent-nodes/report', (req, res) => {
  if (!torrentNodes.keyOK(req.get('x-node-key'))) return res.status(401).json({ ok: false, error: 'chave do nó inválida' });
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const out = torrentNodes.record(body.node, body);
  res.status(out.ok ? 200 : 400).json(out);
});

// Painel "Torrents": banda e horas por nó. ?nodes=url1,url2 inclui os nós salvos no navegador.
app.get('/api/admin/torrent-nodes', requireApiKey, requireStatsKey, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const extra = String(req.query.nodes || '').split(/[\s,;]+/).filter(Boolean);
  torrentNodes.rememberNodes(extra);   // o público só recebe nós que o admin já usou
  res.json(torrentNodes.snapshot(extra));
});

/* ---- Torrent como ÚLTIMO recurso para o público (só filmes). O front só chama depois que a cascata inteira falhou. ---- */

// Devolve candidatos + nós. Resposta enxuta: o público não recebe nome de fonte, tracker nem título de release.
// `enabled:false` (sem nó, nós sem banda, TORRENT_PUBLIC=0, série, nada achado) faz o front mostrar o erro de sempre.
app.get('/api/torrent/find', requireApiKey, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const id = String(req.query.id || '');
  const off = (why) => res.json({ enabled: false, why });
  try {
    if (!/^\d+$/.test(id) || String(req.query.type || 'movie') !== 'movie') return off('type');
    if (!torrentPublic.enabled()) return off('off');
    // Só o ADMIN pode informar nós (vêm do localStorage dele); o público recebe só os da env ou os já lembrados.
    if (statsKeyOK(req)) torrentNodes.rememberNodes(String(req.query.nodes || '').split(/[\s,;]+/).filter(Boolean));
    const nodes = torrentNodes.publicNodes();
    if (!nodes.length) return off('nodes');
    const snap = torrentNodes.snapshot(nodes);
    const rank = (snap.rank || []).filter((n) => nodes.includes(n));
    if (!rank.length) return off('quota');          // todos os nós esgotaram banda/horas: não liga a fila
    if (!statsKeyOK(req) && !torrentPublic.isCached(id) && !torrentPublic.allowIp(req.ip)) return res.status(429).json({ enabled: false, why: 'rate' });

    const [pt, en] = await Promise.all([tmdbFetch(`/movie/${id}`), tmdbFetch(`/movie/${id}`, 'en-US')]);
    const base = pt || en;
    if (!base) return off('tmdb');
    const title = (pt && pt.title) || (en && en.title) || '';
    // Mesmos nomes do admin (título + título original) e, se for outro, o inglês: release costuma ter o nome gringo.
    const alt = (base.original_title) || (en && en.title) || '';
    const alt2 = (en && en.title) || '';
    const year = String(base.release_date || '').slice(0, 4);
    if (!title) return off('tmdb');

    const out = await torrentPublic.find(id, { title, alt, alt2, year });
    if (!out.candidates.length) {
      console.warn('[torrent-public] sem candidatos para', id, JSON.stringify(out.debug || {}), out.error || '');
      return res.json({ enabled: false, why: out.error ? 'search' : 'none', debug: statsKeyOK(req) ? out.debug : undefined });
    }
    res.json({
      enabled: true,
      nodes,
      rank,
      runtimeMin: Number(base.runtime) || 0,
      candidates: torrentPublic.issue(out.candidates)
    });
  } catch (err) {
    console.warn('[torrent-public] find:', err.message);
    off('error');
  }
});

// Legendas em português do título que está tocando por torrent (opcionais; o player liga/desliga). Mesmo buscador do resto
// do site. Só saem faixas em português; sem referência do próprio vídeo, o tempo pode pedir ajuste manual no player.
app.get('/api/torrent/subtitles', requireApiKey, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const id = String(req.query.id || '');
  const type = req.query.type === 'tv' ? 'tv' : 'movie';
  if (!/^\d+$/.test(id)) return res.status(400).json({ error: 'id inválido' });
  const season = Math.max(1, Number(req.query.s) || 1);
  const episode = Math.max(1, Number(req.query.e) || 1);
  try {
    const budgetEnd = Date.now() + 20000;
    const brainJob = startSubtitleBrain({ id, type, season, episode });
    const companion = await Promise.race([
      companionCaptions(id, type, season, episode).catch(() => []),
      new Promise((resolve) => setTimeout(() => resolve([]), 8000).unref())
    ]);
    const captions = await smartCaptions({ own: [], companion, provider: 'torrent', shift: 0, brainJob, budgetEnd });
    res.json({
      subtitles: captions
        .filter((c) => c.srclang === 'pt' || c.srclang === 'pt-PT')
        .map((c) => ({ label: c.label, url: absoluteUrl(req, c.url) }))
    });
  } catch (err) {
    console.warn('[torrent-public] legendas:', err.message);
    res.json({ subtitles: [] });
  }
});

// O navegador conta quão rápido o torrent foi (ou que falhou). Só vale para hash que NÓS entregamos.
app.post('/api/torrent/learn', requireApiKey, (req, res) => {
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  res.json({ ok: torrentPublic.learn(b.hash, { kBs: b.kBs, ok: b.ok }) });
});

app.post('/api/admin/torrent-nodes/sync', requireApiKey, requireStatsKey, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json(await torrentNodes.syncNow());
});

app.get('/api/admin/torrent-nodes/schema', requireApiKey, requireStatsKey, (req, res) => {
  try {
    res.type('text/plain; charset=utf-8').send(fs.readFileSync(path.join(__dirname, 'supabase', 'torrent-nodes-schema.sql'), 'utf8'));
  } catch (err) {
    res.status(404).type('text').send('supabase/torrent-nodes-schema.sql não está neste servidor.');
  }
});

/* ------------------------------------------------------------------ */
/* AdFallback (rodízio de nós que entregam a mídia fora do Render)      */
/* ------------------------------------------------------------------ */

// .zip do nó do AdFallback: mesmo adproxy, com MEDIA_PROXY=1 e a chave de mídia embutidos.
// A chave sai no cabeçalho X-AdFallback-Key para o painel já mostrar a linha do Render.
app.get('/api/fallback/kit', requireApiKey, requireStatsKey, (req, res) => {
  if (!poolKit.kitAvailable()) {
    return res.status(404).json({ error: 'A pasta adproxy/ não está neste servidor.' });
  }
  try {
    const kit = poolKit.buildKit({ kind: 'fallback' });
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${kit.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Length', kit.zip.length);
    if (kit.mediaKey) res.setHeader('X-AdFallback-Key', kit.mediaKey);
    res.end(kit.zip);
  } catch (err) {
    res.status(500).json({ error: `Não consegui montar o kit do AdFallback: ${err.message}` });
  }
});

/* ------------------------------------------------------------------ */
/* Site: manutenção e "mudamos de URL" (switches do administrador)      */
/* ------------------------------------------------------------------ */

// Público: o site consulta isto ao abrir (e a cada ~45 s) para saber se mostra a tela de aviso.
app.get('/api/site/status', requireApiKey, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try { await site.ready(); res.json(site.publicView()); } catch (err) { res.json({ maintenance: { on: false }, moved: { on: false } }); }
});

app.get('/api/site/admin', requireApiKey, requireStatsKey, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try { await site.ready(); res.json(site.adminView()); } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/site/set', requireApiKey, requireStatsKey, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try { res.json(await site.set(req.body)); } catch (err) { res.status(400).json({ error: err.message || String(err) }); }
});

/* ------------------------------------------------------------------ */
/* Novelas (fonte NovelasFlix) — pública quando o admin liga           */
/* ------------------------------------------------------------------ */

// A aba só aparece no menu se o admin ligou. O admin vê de qualquer jeito (para testar).
function novelasPublicOn() {
  const state = site.snapshot();
  return Boolean(state && state.novelas && state.novelas.on);
}

function novelasAllowed(req) {
  return novelasPublicOn() || statsKeyOK(req);
}

async function requireNovelas(req, res, next) {
  // No primeiro acesso depois de acordar, o estado do site ainda pode estar carregando.
  try { await site.ready(); } catch (err) { /* sem Supabase: segue a memória */ }
  if (novelasAllowed(req)) return next();
  return res.status(403).json({ error: 'A aba Novelas está desligada.' });
}

app.get('/api/novelas/config', requireApiKey, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try { await site.ready(); } catch (err) { /* sem Supabase: segue a memória */ }
  res.json({
    ok: true,
    enabled: novelasPublicOn(),
    admin: statsKeyOK(req),
    // Só o admin precisa saber: sem nó, os visitantes não conseguem tocar (o admin ainda toca pelo Render).
    node: adshieldFallback.isEnabled(),
    renderAllowed: ALLOW_RENDER_VIDEO
  });
});

app.get('/api/novelas/list', requireApiKey, requireNovelas, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const out = await novelasflix.list(Number(req.query.page) || 1);
    res.json({ ok: true, page: out.page, pages: out.pages, items: out.items, hasMore: out.items.length >= 28 });
  } catch (err) { novelasLog.err('catálogo', err.message); res.status(502).json({ error: 'Não consegui falar com o NovelasFlix agora.' }); }
});

app.get('/api/novelas/search', requireApiKey, requireNovelas, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const items = await novelasflix.search(String(req.query.q || ''));
    res.json({ ok: true, items });
  } catch (err) { novelasLog.err('busca', err.message); res.status(502).json({ error: 'Não consegui falar com o NovelasFlix agora.' }); }
});

app.get('/api/novelas/novela', requireApiKey, requireNovelas, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const out = await novelasflix.novela(String(req.query.slug || ''));
    res.json({ ok: true, ...out });
  } catch (err) {
    novelasLog.err('novela', err.message);
    res.status(err.code === 'NOT_FOUND' ? 404 : 502).json({ error: err.code === 'NOT_FOUND' ? 'Novela não encontrada.' : 'Não consegui abrir esta novela agora.' });
  }
});

// Resolve o HLS do episódio: primeiro pelo nó do adproxy (0 byte no Render);
// a reserva local só existe quando o vídeo pelo Render está liberado.
app.get('/api/novelas/stream', requireApiKey, requireNovelas, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const slug = String(req.query.slug || '');
  const season = Number(req.query.s || 1);
  const episode = Number(req.query.e || 1);
  const audio = String(req.query.audio || 'dub') === 'orig' ? 'orig' : 'dub';
  const admin = statsKeyOK(req);
  const nocache = String(req.query.nocache || '') === '1';
  if (nocache) novelasflix.dropCache(slug, season, episode, audio);
  try {
    const info = await novelasflix.resolveEpisode(slug, season, episode, { audio });
    const base = {
      ok: true, mode: 'hls', title: info.title, poster: info.poster,
      audio: info.audio, audioType: info.audioType, audios: info.audios || []
    };

    // 1º: BORDA (Cloudflare Worker). 0 byte no Render e não depende de nó do AdFallback.
    // O Render só monta a playlist (~KB); os segmentos saem direto do Worker, com CORS.
    if (edgeEnabled() && canUseEdge(info.url)) {
      const edge = await novelasEdge.create(info.url, info.referer).catch((err) => ({ ok: false, error: err.message }));
      if (edge.ok) {
        novelasLog.info('entrega', `${slug} ${season}x${episode} · borda (${edge.segments} segmentos)`);
        return res.json({
          ...base,
          url: absoluteUrl(req, `/api/novelas/playlist?t=${encodeURIComponent(edge.id)}`),
          via: 'edge'
        });
      }
      novelasLog.warn('entrega', `${slug} ${season}x${episode} · borda falhou (${edge.error})`);
    }

    // 2º: nó do AdFallback SÓ de build novo (MEDIA_PROXY). Nó antigo usa /_adshield/r/, sem CORS.
    const prepared = await adshieldFallback.prepare({ url: info.url, referer: info.referer, timeoutMs: 20000, allowCompat: false })
      .catch(() => ({ ok: false }));
    let nodeHint = '';
    if (!prepared.ok && adshieldFallback.isEnabled()) {
      nodeHint = 'A borda não conseguiu montar a playlist e o nó do AdFallback é antigo (sem MEDIA_PROXY). O vídeo saiu pelo Render; detalhes na aba Logs.';
      novelasLog.warn('entrega', `${slug} ${season}x${episode} · nó sem MEDIA_PROXY · ${String(prepared.error || '').slice(0, 120)}`);
    }
    if (prepared.ok && prepared.url) {
      // Página https + nó http = o navegador bloqueia (mixed content) e o hls.js dá manifestLoadError.
      const pageHttps = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim() === 'https';
      const mixed = pageHttps && /^http:\/\//i.test(prepared.url);
      if (mixed) {
        novelasLog.warn('entrega', `${slug} ${season}x${episode} · nó em http numa página https (mixed content) — caindo para o Render`);
      } else {
        // O nó pode estar de pé mas devolver erro/challenge para ESTA mídia (IP, host expirado).
        // Confere a playlist antes de mandar para o navegador; se não abrir, cai para o Render.
        const check = await novelasflix.checkPlaylist(prepared.url);
        if (check.ok) {
          novelasLog.info('entrega', `${slug} ${season}x${episode} · nó ${prepared.host || 'adfallback'}`);
          return res.json({ ...base, url: prepared.url, via: 'node', node: prepared.host || null });
        }
        novelasLog.warn('entrega', `${slug} ${season}x${episode} · nó ${prepared.host || 'adfallback'} devolveu playlist inválida (HTTP ${check.status}) — caindo para o Render`);
      }
    }
    // Sem nó: o Render só pode entrar com ALLOW_RENDER_VIDEO=1. Para o admin, é permitido
    // (é a banda dele, e assim ele testa antes de existir nó) — o token carrega essa decisão.
    if (ALLOW_RENDER_VIDEO || admin) {
      const token = novelasMedia.register(info.url, info.referer, { renderOk: true });
      novelasLog.warn('entrega', `${slug} ${season}x${episode} · saindo pelo Render${admin ? ' (admin)' : ''}`);
      return res.json({ ...base, url: absoluteUrl(req, `/api/novelas/media?t=${encodeURIComponent(token)}`), via: 'render', warning: admin ? nodeHint || undefined : undefined });
    }
    novelasLog.warn('entrega', `${slug} ${season}x${episode} · sem nó do AdFallback e Render bloqueado`);
    return res.status(503).json({
      error: 'Não foi possível abrir este episódio agora. Tente outro.',
      reason: admin ? (nodeHint || 'Sem nó do AdFallback (MEDIA_PROXY) no ar e ALLOW_RENDER_VIDEO desligado.') : undefined
    });
  } catch (err) {
    const code = err && err.code;
    if (code === 'RATE_LIMIT') {
      const sec = novelasflix.rateLimitState().seconds;
      return res.status(429).json({
        error: 'O site de origem pediu uma pausa. Tente de novo em instantes.',
        reason: admin ? `Limite do NovelasFlix (429). Libera em ~${sec}s.` : undefined,
        retryAfter: sec
      });
    }
    if (code === 'NOT_FOUND' || code === 'UNAVAILABLE') {
      return res.status(404).json({ error: 'Episódio indisponível.' });
    }
    if (code === 'CHANGED') {
      return res.status(502).json({ error: 'Não foi possível abrir este episódio agora.', reason: admin ? 'O site de origem mudou o player (host não reconhecido).' : undefined });
    }
    return res.status(502).json({ error: 'Não consegui abrir este episódio agora.', reason: admin ? err.message : undefined });
  }
});

// Logs do painel (só administrador): o que aconteceu em cada tentativa.
app.get('/api/admin/novelas/log', requireApiKey, requireStatsKey, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ ok: true, items: novelasLog.list(Number(req.query.limit) || 150), now: Date.now(), rateLimit: novelasflix.rateLimitState() });
});

app.post('/api/admin/novelas/log/clear', requireApiKey, requireStatsKey, (req, res) => {
  novelasLog.clear();
  res.json({ ok: true });
});

// O navegador conta o que só ele sabe (erro do player, vídeo que não começou).
const novelasReportHits = new Map();
app.post('/api/novelas/report', requireApiKey, requireNovelas, (req, res) => {
  const ip = visitors.clientIp(req);
  const now = Date.now();
  const hit = novelasReportHits.get(ip) || { n: 0, reset: now + 60 * 60 * 1000 };
  if (hit.reset < now) { hit.n = 0; hit.reset = now + 60 * 60 * 1000; }
  hit.n += 1;
  novelasReportHits.set(ip, hit);
  if (hit.n > 60) return res.status(429).json({ error: 'Muitos relatos seguidos.' });

  const body = req.body || {};
  const slug = String(body.slug || '').slice(0, 120);
  const season = Number(body.s || 0);
  const episode = Number(body.e || 0);
  const stage = String(body.stage || 'player').slice(0, 20);
  const message = String(body.message || '').slice(0, 200);
  novelasLog.warn('navegador', `${slug} ${season}x${episode} · ${stage}${body.via ? ' · via ' + String(body.via).slice(0, 12) : ''} · ${message}`);
  res.json({ ok: true });
});

// Playlist pequena montada pela borda (só texto; os segmentos vão direto para o Worker).
app.get('/api/novelas/playlist', (req, res) => {
  const entry = novelasEdge.resolve(req.query.t);
  if (!entry) return res.status(404).json({ error: 'Sessão de vídeo expirada. Recarregue o episódio.' });
  res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-store');
  res.send(entry.text);
});

// Playlist/segmento pelo Render (reserva). O token é a autorização; não é proxy aberto.
app.get('/api/novelas/media', (req, res) => novelasMedia.serve(req, res));

/* ------------------------------------------------------------------ */
/* Dublados (RedeCanais) — aba em teste, admin liga no switch           */
/* ------------------------------------------------------------------ */

function dubladosPublicOn() {
  const state = site.snapshot();
  return Boolean(state && state.dublados && state.dublados.on);
}

async function requireDublados(req, res, next) {
  try { await site.ready(); } catch (err) { /* sem Supabase: memória */ }
  if (dubladosPublicOn() || statsKeyOK(req)) return next();
  return res.status(403).json({ error: 'A aba Dublados está desligada.' });
}

app.get('/api/dublados/config', requireApiKey, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try { await site.ready(); } catch (err) { /* memória */ }
  res.json({ ok: true, enabled: dubladosPublicOn(), admin: statsKeyOK(req) });
});

app.get('/api/dublados/list', requireApiKey, requireDublados, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const out = await tmdbLite.popular(Number(req.query.page) || 1);
    res.json({ ok: true, page: out.page, hasMore: out.hasMore, items: out.items });
  } catch (err) { res.status(502).json({ error: 'Não consegui listar os filmes agora.' }); }
});

// Extração do player do Vidsrc (o servidor 6 do redecanais): devolve a playlist assinada e
// entrega os bytes pelo proxy do Render (o token é preso ao IP de quem resolveu).
app.get('/api/dublados/stream', requireApiKey, requireDublados, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const id = Number(req.query.id) || 0;
  const option = Number(req.query.opt) || 0;
  const admin = statsKeyOK(req);
  if (!id) return res.status(400).json({ error: 'Filme sem id.' });
  try {
    const info = await dublados.extractStream(id, option);
    const probe = await fetch(info.url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0', Accept: '*/*', Referer: info.referer },
      signal: AbortSignal.timeout(12000)
    }).catch(() => null);
    const text = probe && probe.ok ? (await probe.text()).slice(0, 120) : '';
    if (!probe || !probe.ok || !/^#EXTM3U/.test(text.trim())) {
      novelasLog.warn('dub', `vidsrc ${id}: playlist não abriu (HTTP ${probe ? probe.status : 0})`);
      return res.status(502).json({ error: 'A playlist extraída não abriu agora.' });
    }
    const token = novelasMedia.register(info.url, info.referer, { renderOk: true });
    novelasLog.info('dub', `vidsrc ${id}: tocando pelo proxy do fdsFlix`);
    res.json({
      ok: true,
      mode: 'hls',
      url: absoluteUrl(req, `/api/dublados/media?t=${encodeURIComponent(token)}`),
      title: info.title,
      options: info.options
    });
  } catch (err) {
    const msg = String(err.message || '');
    novelasLog.err('dub', `vidsrc ${id}: ${msg}`);
    // Gate de datacenter: o servidor não é o navegador do dono. Só um IP residencial resolve.
    if (/turnstile|gate de ip|apiToken não emitido/i.test(msg)) {
      return res.status(502).json({
        error: 'Não consegui extrair: o servidor está saindo por IP de datacenter (Turnstile do Vidsrc).',
        reason: admin ? 'Rode o servidor na sua máquina (IP residencial, sem VPN) ou ligue o relay residencial. No Render a extração não passa.' : undefined
      });
    }
    res.status(502).json({ error: 'Não consegui extrair o vídeo desta fonte agora.', reason: admin ? msg : undefined });
  }
});

app.get('/api/dublados/media', (req, res) => novelasMedia.serve(req, res));

app.get('/api/dublados/web', requireApiKey, requireDublados, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const id = Number(req.query.id) || 0;
  const title = String(req.query.title || '').slice(0, 120);
  const year = Number(req.query.year) || 0;
  if (!title) return res.status(400).json({ error: 'Sem título para buscar.' });
  try {
    const items = await dublados.webSources({ id, title, year });
    res.json({ ok: true, items });
  } catch (err) {
    novelasLog.err('dub', err.message);
    res.status(502).json({ error: 'A busca de outras fontes falhou agora.' });
  }
});

app.get('/api/dublados/servers', requireApiKey, requireDublados, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const id = Number(req.query.id) || 0;
  const title = String(req.query.title || '').slice(0, 120);
  const year = Number(req.query.year) || 0;
  const link = String(req.query.url || '').slice(0, 300);
  try {
    const out = link ? await dublados.resolveUrl(link) : await dublados.resolve({ id, title, year });
    if (!out.ok) return res.status(404).json({ error: out.error || 'Filme não encontrado.' });
    novelasLog.info('dub', `${title} (${year}) · ${out.servers.length} servidor(es) no RedeCanais`);
    res.json({ ok: true, id: out.id || 0, film: out.film, title: out.title, year: out.year, poster: out.poster, sinopse: out.sinopse || '', servers: out.servers });
  } catch (err) {
    novelasLog.err('dub', err.message);
    res.status(502).json({ error: 'Não consegui falar com o RedeCanais agora.' });
  }
});

/* ------------------------------------------------------------------ */
/* Pix (teste de permissão por pagamento; só o administrador)           */
/* ------------------------------------------------------------------ */

const pix = pixAuth.createPix();

function pixWho(req) {
  return { device: visitors.parseDevice(req.headers['user-agent']), visitor: visitors.visitorId(visitors.clientIp(req)) };
}
const pixDeviceId = (req) => String((req.body && req.body.deviceId) || req.query.deviceId || '').slice(0, 64);
const pixFail = (res, err) => res.status(400).json({ error: err.message || String(err) });

app.get('/api/pix/state', requireApiKey, requireStatsKey, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try { res.json(await pix.getState(pixDeviceId(req))); } catch (err) { pixFail(res, err); }
});

app.post('/api/pix/settings', requireApiKey, requireStatsKey, async (req, res) => {
  try { res.json({ settings: await pix.saveSettings({ microUrl: req.body.microUrl, pixCode: req.body.pixCode }) }); } catch (err) { pixFail(res, err); }
});

app.post('/api/pix/charge', requireApiKey, requireStatsKey, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try { res.json(await pix.createCharge({ deviceId: pixDeviceId(req), ...pixWho(req) })); } catch (err) { pixFail(res, err); }
});

app.get('/api/pix/status', requireApiKey, requireStatsKey, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const out = await pix.poll(String(req.query.id || ''), pixDeviceId(req));
    if (!out) return res.status(404).json({ error: 'Cobrança não encontrada.' });
    res.json(out);
  } catch (err) { pixFail(res, err); }
});

app.post('/api/pix/ping', requireApiKey, requireStatsKey, async (req, res) => {
  try { res.json(await pix.pingMicro()); } catch (err) { pixFail(res, err); }
});

app.get('/api/pix/kit', requireApiKey, requireStatsKey, async (req, res) => {
  try {
    await pix.ready();
    const kit = pixKit.buildKit({ secret: pix.getSecret() });
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${kit.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Length', kit.zip.length);
    res.end(kit.zip);
  } catch (err) { pixFail(res, err); }
});

app.get('/api/pix/script', requireApiKey, requireStatsKey, async (req, res) => {
  try {
    await pix.ready();
    const text = pixKit.buildGmailScript({ microUrl: pix.getMicroUrl(), secret: pix.getSecret() });
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="gmail-pix.gs"');
    res.setHeader('Cache-Control', 'no-store');
    res.end(text);
  } catch (err) { pixFail(res, err); }
});

// Saúde da fonte principal: disjuntor + sucessos/falhas de cada nó (para o painel Configs).
app.get('/api/vidsrc/health', requireApiKey, requireStatsKey, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json(vidsrcHealth());
});

// Testa um nó CANDIDATO antes de somar ao rodízio: pega uma URL real do VidLink (sem baixar vídeo)
// e pede ao candidato para preparar. Se o CDN bloqueia aquele IP, aparece aqui em ~10 s.
app.get('/api/fallback/probe', requireApiKey, requireStatsKey, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const base = String(req.query.base || '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(base)) return res.status(400).json({ ok: false, error: 'Informe ?base=https://no-candidato' });
  const id = /^\d+$/.test(String(req.query.id || '')) ? String(req.query.id) : '1368337';
  try {
    const sample = await getVidLinkStream({ id, type: 'movie', season: 1, episode: 1 });
    if (!sample || !sample.url) {
      return res.status(502).json({ ok: false, error: 'Não consegui uma URL de teste no VidLink agora (tente de novo).' });
    }
    const started = Date.now();
    const result = await adshieldFallback.probe(base, { url: sample.url });
    return res.status(result.ok ? 200 : 502).json({
      ...result,
      base,
      ms: result.ms || Date.now() - started,
      hint: result.ok
        ? 'Pode somar esta URL em ADSHIELD_FALLBACK_URLS (e, se quiser, também em VIDSRC_PROXY_URLS).'
        : /fetch failed|ECONN|ENOTFOUND|EAI_AGAIN|tempo esgotado|socket/i.test(String(result.error || ''))
          ? 'O nó não respondeu (fora do ar, DNS ou lento). Confira a URL de produção.'
          : 'O CDN recusou este IP agora. Não vale somar; tente outro provedor/região.'
    });
  } catch (error) {
    return res.status(502).json({ ok: false, error: error.message });
  }
});

// Estado do rodízio: quantos nós, quanto cada um já entregou no ciclo e se está em cooldown.
app.get('/api/fallback/info', requireApiKey, requireStatsKey, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  // Nós que também estão no pool do Vidsrc entram no rodízio como "compat", mas o consumo deles já aparece na
  // barra do pool: marcamos `shared` para o painel não mostrar o mesmo nó (e a mesma banda) duas vezes.
  const snap = adshieldFallback.snapshot();
  const pool = new Set(usageLedger.getPool());
  const nodes = snap.nodes.map((n) => ({ ...n, shared: pool.has(n.base) }));
  const own = nodes.filter((n) => !n.shared);
  const ownUsedBytes = own.reduce((sum, n) => sum + n.usedBytes, 0);
  res.json({
    kit: poolKit.kitAvailable(),
    keyConfigured: Boolean(String(process.env.ADSHIELD_FALLBACK_KEY || '').trim()),
    ...snap,
    nodes,
    sharedCount: nodes.length - own.length,
    ownCount: own.length,
    ownUsedBytes,
    ownQuotaGb: own.reduce((sum, n) => sum + n.quotaGb, 0)
  });
});

// Área dev (senha de administrador): força os filmes pelo AdFallback por alguns minutos.
// GET devolve o estado; POST {minutes: 15} liga e {minutes: 0} desliga.
app.get('/api/dev/adfallback', requireApiKey, requireStatsKey, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json(devForceSnapshot());
});

app.post('/api/dev/adfallback', requireApiKey, requireStatsKey, (req, res) => {
  const snapshot = devForceSnapshot();
  if (!snapshot.fallbackConfigured) return res.status(400).json({ ...snapshot, error: snapshot.reason });

  const asked = Math.floor(Number(req.body && req.body.minutes) || 0);
  const minutes = Math.max(0, Math.min(DEV_FORCE_MAX_MIN, asked));
  if (!minutes) {
    devForce.until = 0;
    devForce.minutes = 0;
    devForce.startedAt = 0;
    console.log('[dev] teste do AdFallback desligado');
  } else {
    devForce.until = Date.now() + minutes * 60000;
    devForce.minutes = minutes;
    devForce.startedAt = Date.now();
    console.log(`[dev] MODO DEV: forçando AdFallback por ${minutes} min (só filmes)`);
  }
  res.setHeader('Cache-Control', 'no-store');
  res.json(devForceSnapshot());
});

/* ------------------------------------------------------------------ */
/* Stream                                                              */
/* ------------------------------------------------------------------ */

/** Estado do servidor para o painel de diagnóstico (sem segredos: só hosts e flags). */
function hostOnly(value) {
  try { return new URL(value).host; } catch (err) { return String(value || ''); }
}

function buildStreamDebug(trace, startedAt) {
  const hostOf = (value) => {
    try { return value ? new URL(value).origin : null; } catch (err) { return String(value || '') || null; }
  };
  return {
    build: String(process.env.RENDER_GIT_COMMIT || process.env.VERCEL_GIT_COMMIT_SHA || 'local').slice(0, 7),
    vidsrcProxy: hostOf(usageLedger.getPool()[0]),
    vidsrcPool: usageLedger.rankedPool(),
    adshield: hostOf(process.env.ADSHIELD_BASE_URL),
    adshieldFallback: adshieldFallback.hosts(),
    adshieldFallbackOwn: adshieldFallback.hosts().filter((h) => !usageLedger.getPool().some((b) => hostOnly(b) === h)),
    adshieldFallbackEnabled: adshieldFallback.isEnabled(),
    vidsrcBreaker: breakerState(),
    devForce: devForceSnapshot(),
    relay: Boolean(process.env.VIDEO_RELAY_URL),
    fallbackOrder: process.env.FALLBACK_ORDER || '(padrão)',
    providers: getProviderList().map((p) => p.name),
    totalMs: Date.now() - startedAt,
    trace
  };
}

/* ------------------------------------------------------------------ */
/* Trava da banda do Render: o vídeo NÃO sai por aqui (5 GB/mês)       */
/* ------------------------------------------------------------------ */

// Por padrão o Render nunca entrega vídeo: se a única fonte disponível exigir passar os bytes por ele
// (/api/proxy, /api/hls-proxy, conversão ffmpeg em /hls), essa fonte é PULADA e a cascata segue para a próxima.
// Para voltar ao comportamento antigo (aceitar gastar a banda do Render): ALLOW_RENDER_VIDEO=1.
const ALLOW_RENDER_VIDEO = /^(1|true|yes)$/i.test(String(process.env.ALLOW_RENDER_VIDEO || ''));
const RENDER_VIDEO_MSG =
  'Todas as fontes disponíveis agora passariam o vídeo pelo servidor (Render), e isso está bloqueado para poupar a banda ' +
  'grátis de 5 GB/mês. Tente de novo em instantes (o Vidsrc costuma voltar) ou libere com ALLOW_RENDER_VIDEO=1 no Render.';

/* ------------------------------------------------------------------ */
/* Área dev: forçar o AdFallback (teste)                               */
/* ------------------------------------------------------------------ */

// É a ÁREA DEV do painel Configs (a mesma senha de administrador, 118111 por padrão): nada de variável
// de ambiente. Serve para ver o caminho novo funcionando no site real: os FILMES passam a sair sempre
// pelo AdFallback, com a pool do Vidsrc ignorada (é o cenário de apagão, sem esperar por ele).
// Expira sozinho (padrão 15 min, máx. 60), nunca afeta séries e reiniciar o Render desliga.
const DEV_FORCE_MAX_MIN = 60;
const devForce = { until: 0, minutes: 0, startedAt: 0 };

function devToolsEnabled() {
  return adshieldFallback.isEnabled();
}

function devForceActive() {
  return devToolsEnabled() && Date.now() < devForce.until;
}

/** Estado do teste para o painel (sem segredos). O acesso é protegido pela senha de administrador. */
function devForceSnapshot() {
  const remainingSec = Math.max(0, Math.ceil((devForce.until - Date.now()) / 1000));
  return {
    fallbackConfigured: adshieldFallback.isEnabled(),
    active: devForceActive(),
    until: devForce.until > Date.now() ? new Date(devForce.until).toISOString() : null,
    remainingSec,
    maxMinutes: DEV_FORCE_MAX_MIN,
    reason: adshieldFallback.isEnabled()
      ? null
      : 'O AdFallback não está configurado (ADSHIELD_FALLBACK_URLS vazio): não há por onde forçar.'
  };
}

/**
 * Mensagem do 503 com o motivo REAL. A trava do Render só entra quando a fonte principal (Vidsrc pelas Vercels) não
 * respondeu e as outras só entregariam pelo Render; dizer só "bloqueado" escondia que o problema era a fonte principal.
 * Se a pool nem chegou a ser tentada (vazia, exceção), a mensagem antiga virava "culpa da trava": agora o motivo
 * anotado aparece em vez de sumir.
 */
function outageMessage(trace) {
  const vp = (trace || []).find((t) => t.provider === 'Vidsrc Proxy');
  const notes = vp && Array.isArray(vp.notes) ? vp.notes.map((n) => String(n)) : [];
  const resumo = notes.find((n) => n.startsWith('RESUMO:'));
  const skipped = (trace || []).filter((t) => t.outcome === 'PULADA').map((t) => t.provider);
  const skippedText = skipped.length
    ? `As outras fontes (${skipped.join(', ')}) só entregariam pelo Render, bloqueado para poupar os 5 GB/mês. `
    : '';

  if (resumo) {
    return `A fonte principal (Vidsrc, pelas Vercels) não respondeu agora (${resumo.slice(7).trim()}). ` +
      skippedText +
      'Isso costuma passar em instantes: tente de novo em alguns segundos.';
  }

  // Sem RESUMO: a pool não foi percorrida (vazia) ou a consulta deu exceção. Diz o último motivo anotado.
  const why = notes.filter((n) => !/^pool de /.test(n)).pop();
  if (why) {
    const reason = /[.!?]$/.test(why.trim()) ? why.trim() : `${why.trim()}.`;
    return `A fonte principal (Vidsrc, pelas Vercels) não entregou: ${reason} ` +
      skippedText +
      'Se a pool existe, veja o diagnóstico abaixo do player (ou /api/health) e confira VIDSRC_PROXY_URL(S).';
  }
  return RENDER_VIDEO_MSG;
}

/**
 * Identificador OPACO da fonte (6 hex). O público não pode ver nome de provedor, mas o botão "Outra versão" precisa
 * dizer ao servidor qual versão já foi tentada: o navegador devolve estes ids em `?skip=` e o servidor os traduz.
 */
function srcId(name) {
  return crypto.createHash('sha1').update('fdsflix-src:' + String(name || '')).digest('hex').slice(0, 6);
}
/** Identificador opaco do ARQUIVO de vídeo (host + caminho, sem token): o mesmo filme vindo de duas fontes tem o mesmo id. */
function urlId(url) {
  try {
    const u = new URL(url);
    return crypto.createHash('sha1').update('fdsflix-url:' + u.host + u.pathname).digest('hex').slice(0, 6);
  } catch (err) {
    return '';
  }
}
function skipIdsOf(list) {
  return new Set(String(list || '').split(',').map((x) => x.trim()).filter((x) => /^[0-9a-f]{6}$/.test(x)).slice(0, 24));
}
function namesFromSrcIds(list) {
  const wanted = skipIdsOf(list);
  if (!wanted.size) return [];
  const names = getProviderList().map((p) => p.name).concat(['AdFallback']);
  return names.filter((n) => wanted.has(srcId(n)));
}

/** Nome da fonte a partir do id opaco (para os relatórios do administrador). */
function nameOfSrc(id) {
  return namesFromSrcIds(id)[0] || '';
}

/** true se entregar esta fonte ao navegador gastaria banda de saída do Render. */
async function renderBound(info, { hevcOk, direct }) {
  if (direct) return false; // extensão fdsFlix Direct: o navegador busca no CDN
  // Fonte que já vem pronta para o navegador (CDN aceita qualquer origem e não exige Referer,
  // ex.: TokyVideo): o navegador busca sozinho, sem proxy e sem Worker.
  if (info && info.browserDirect) return false;
  const isHls = info.provider !== 'VidLink Pro' && (info.isHls || /\.m3u8(\?|$)/i.test(info.url));
  if (isHls) {
    const profile = info.viaCinePro ? { kind: 'cinepro' } : (info.bridge || null);
    if (!profile) return false; // URL direta (ex.: Vercel): o navegador baixa de lá
    const edgeOk = profile.kind === 'domain' && !profile.allowLocal && edgeEnabled() && canUseEdge(info.url);
    if (!edgeOk) return true;
    const probe = await edgeReachable({ url: info.url, headers: profile.headers, root: profile.root });
    return !probe.ok;
  }
  let codec = String(info.codec || '').toLowerCase();
  if (!codec) {
    try {
      codec = String((await probeVideo(info.url)).codec || '').toLowerCase();
      // Guarda o resultado: o resgate do AdFallback reaproveita e não precisa sondar de novo (o ffprobe
      // baixa alguns bytes do filme no Render).
      if (codec) info.codec = codec;
    } catch (err) { codec = ''; }
  }
  if (/hevc|h265|hvc1|hev1/.test(codec) && !hevcOk) return true; // viraria ffmpeg no Render
  return !(await edgeDecision(info.url)).use;                   // arquivo direto: só a borda poupa o Render
}

// Rede de segurança: mesmo que alguma rota escape da checagem acima, o Render não serve vídeo a clientes
// externos. A única chamada interna legítima é o ffmpeg lendo o próprio /api/proxy, e ela leva um segredo
// gerado a cada boot (`_i`). NÃO se confia no endereço da conexão: em produção o pedido de um visitante
// externo passava por "loopback" (medido: /api/proxy respondeu 404 e /hls 400, em vez de 403, sem a variável
// ALLOW_RENDER_VIDEO definida), então a trava antiga não barrava nada.
const INTERNAL_VIDEO_SECRET = crypto.randomBytes(16).toString('hex');
function isInternalVideoCall(req) {
  const given = Buffer.from(String((req.query && req.query._i) || ''));
  const want = Buffer.from(INTERNAL_VIDEO_SECRET);
  return given.length === want.length && crypto.timingSafeEqual(given, want);
}
function blockRenderVideo(req, res, next) {
  if (ALLOW_RENDER_VIDEO) { egress.noteGuard('env', req); return next(); }
  if (isInternalVideoCall(req)) { egress.noteGuard('internal', req); return next(); }
  egress.noteGuard('rejected', req);
  return res.status(403).json({ error: RENDER_VIDEO_MSG });
}

/**
 * Pista de codec na própria URL do arquivo (…/h265/…, …/hevc/…, …/h264/…). Nunca baixa nada.
 * Usada para decidir o resgate do AdFallback sem chamar ffprobe no Render (que leria bytes do filme).
 */
function codecHint(url) {
  const value = String(url || '').toLowerCase();
  if (/\/(?:h265|hevc|hvc1)(?:\/|\b)/.test(value)) return 'hevc';
  if (/\/(?:h264|avc)(?:\/|\b)/.test(value)) return 'h264';
  return '';
}

/**
 * ÚLTIMO RECURSO (FILMES E SÉRIES) — o AdFallback (rodízio de AdShields).
 *
 * A cascata achou uma fonte, mas entregá-la gastaria a banda do Render (VidLink Pro, AnimeFire sem
 * borda, …). Em vez de responder 503, pedimos a um nó do AdFallback (adproxy com MEDIA_PROXY=1) para
 * buscar a mídia com o token dele e devolver uma URL assinada que o navegador consome direto.
 *
 * Só é chamado depois que a cascata normal terminou sem nada entregável, então não altera em nada o
 * caminho que já funciona. Desligado por padrão (sem ADSHIELD_FALLBACK_URLS).
 *
 * @returns {Promise<boolean>} true se já respondeu ao cliente.
 */
async function rescueMovieWithAdShield(req, res, { candidates, trace, hevcOk, forced = false, captionsFor = null }) {
  const entry = { provider: 'AdFallback', outcome: 'sem resultado', ms: 0, notes: [] };
  if (trace) trace.push(entry);
  const started = Date.now();
  const poolSize = adshieldFallback.nodes().length;
  entry.notes.push(`nós: ${adshieldFallback.hosts().join(' · ') || '(ADSHIELD_FALLBACK_URLS não definida)'}`);
  if (forced) entry.notes.push('MODO DEV: este filme foi forçado pelo AdFallback (teste).');

  const seen = new Set();
  for (const info of candidates) {
    if (!info || !info.url || seen.has(info.url)) continue;
    seen.add(info.url);

    // O CinePro embutido roda em 127.0.0.1 (dentro do Render): um nó externo não alcança.
    if (info.viaCinePro) {
      entry.notes.push(`${info.provider}: roda em 127.0.0.1 no Render, fora do alcance do nó`);
      continue;
    }

    const headers = (info.bridge && info.bridge.headers) || {};
    // Pela PISTA DO ARQUIVO (não pelo navegador): se a fonte diz que é HEVC, o nó troca hev1->hvc1 no voo (Safari/iPhone só
    // tocam hvc1; Chrome/Firefox tocam os dois). Arquivo H.264 ou HLS nunca é tocado pelo nó.
    const hevcHint = /hevc|h265|hvc1|hev1/.test(String(info.codec || '').toLowerCase() || codecHint(info.url));
    const prepared = await adshieldFallback.prepare({ url: info.url, headers, hvc1: hevcHint });
    if (!prepared.ok) {
      entry.notes.push(`${info.provider}: ${prepared.error}`);
      continue;
    }

    // Nada de ffprobe aqui: prober no Render baixaria bytes do filme (é justamente o que não pode).
    // O codec vem do provedor (o VidLink traz) ou de uma pista na URL; sem isso, entrega como está.
    let codec = String(info.codec || '').toLowerCase();
    if (!codec && prepared.kind === 'file') codec = codecHint(info.url);
    // HEVC: ENTREGA SEMPRE pelo nó, para qualquer navegador (o nó não gasta a banda do Render e muitos aparelhos que dizem
    // "sem HEVC" tocam mesmo assim). Nunca devolvemos 503 por causa do codec; se o aparelho não decodificar, o player avisa.
    if (prepared.kind === 'file' && /hevc|h265|hvc1|hev1/.test(codec)) {
      entry.notes.push(`${info.provider}: HEVC entregue pelo nó` + (hevcOk ? '' : ' (o navegador disse "sem HEVC", entrega assim mesmo)') + (prepared.hvc1 ? ' · hvc1' : ''));
    }

    const captions = (captionsFor ? await captionsFor(info.captions, info.provider, 0, []) : buildCaptions(info.captions, 0)).map((caption) => ({
      ...caption,
      url: absoluteUrl(req, caption.url)
    }));

    entry.outcome = 'USADO';
    entry.ms = Date.now() - started;
    entry.notes.push(`${info.provider}: entregue por ${prepared.host || prepared.node} como ${prepared.kind} em ${prepared.ms} ms`);
    console.log(`[stream] AdFallback: ${info.provider} via ${prepared.host || prepared.node} (${prepared.kind}) · pool com ${poolSize} nó(s)`);

    const fallbackCodec = codec || (prepared.kind === 'hls' ? 'h264' : 'desconhecido');
    res.json({
      mode: prepared.kind === 'hls' ? 'hls' : 'direct',
      via: 'adshield',
      url: prepared.url,
      quality: info.quality || 'auto',
      codec: fallbackCodec,
      sourceCodec: fallbackCodec,
      transcoded: false,
      provider: info.provider,
      captions,
      note: `${forced ? '🧪 MODO DEV: ' : ''}Fonte entregue pelo AdFallback (${prepared.host || prepared.node}): o vídeo não passa pelo Render.`
    });
    return true;
  }

  entry.ms = Date.now() - started;
  console.warn(`[stream] AdFallback não conseguiu: ${entry.notes.join(' · ')}`);
  return false;
}

// Junta pedidos idênticos em voo e limita buscas simultâneas (ver lib/streamGuard.js). Sem variável de ambiente; o admin passa direto.
const streamGuard = createStreamGuard({ isAdmin: statsKeyOK });

// "Dublado ou original?": descobre as versões do título ANTES de tocar (ver lib/streamOptions.js).
// Devolve só o que o ouvinte precisa decidir; o `pick` é um token curto que o /api/stream reaproveita.
// Começa a achar/conferir as legendas pt-BR do título. `prepare` divide o trabalho entre chamadas iguais (em voo e em cache),
// então começar já na escolha dublado/original dá vários segundos de vantagem ao /api/stream, que só colhe o resultado.
function startSubtitleBrain({ id, type, season, episode }) {
  return (async () => {
    const info = type === 'movie' ? await tokyoVideo.tmdbInfo(id, 'movie').catch(() => null) : null;
    const runtimeSec = info && info.runtimeSec ? info.runtimeSec : 0;
    return { prep: await subtitleBrain.prepare({ id, type, season, episode, runtimeSec }), runtimeSec };
  })().catch(() => null);
}

app.get('/api/stream/options', requireApiKey, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const id = String(req.query.id || '');
  const type = String(req.query.type || '');
  if (!/^\d+$/.test(id) || (type !== 'movie' && type !== 'tv')) {
    return res.status(400).json({ error: 'id/type inválidos' });
  }
  const season = Math.max(1, Number(req.query.s) || 1);
  const episode = Math.max(1, Number(req.query.e) || 1);
  const title = String(req.query.title || '').trim().slice(0, 160);
  const admin = statsKeyOK(req);
  const hevcOk = String(req.query.hevc || '') === '1';
  const direct = String(req.query.direct || '') === '1';
  startSubtitleBrain({ id, type, season, episode });   // aquece as legendas pt-BR enquanto a pessoa escolhe dublado/original
  try {
    const found = await streamOptions.discover({
      id, type, season, episode, title,
      fresh: String(req.query.fresh || '') === '1',
      providers: getProviderList(),
      log: admin ? (row) => console.log('[opcoes] ' + JSON.stringify(row)) : null
    });
    const options = [];
    // Com o AdFallback ligado, o /api/stream entrega fonte "renderBound" pelo nó (resgate), então
    // ela conta como opção válida. Sem o AdFallback, continua valendo o filtro antigo.
    const canRescue = adshieldFallback.isEnabled();
    for (const lang of ['dub', 'orig']) {
      // Tenta os candidatos do melhor para o pior: se o melhor gastaria a banda do Render (ex.: VidLink
      // HEVC), ainda sobra o segundo (ex.: VixSrc HLS direto) em vez de devolver "nenhuma versão".
      const candidates = found.all && Array.isArray(found.all[lang]) && found.all[lang].length
        ? found.all[lang]
        : [found[lang]].filter(Boolean);
      const seen = new Set();
      let chosen = null;
      for (const info of candidates) {
        if (!info || !info.url || seen.has(info.url)) continue;
        seen.add(info.url);
        // Só oferece o que o /api/stream realmente vai entregar: fonte que gastaria a banda do Render é
        // pulada lá (e a cascata rodaria de novo), então escolher esta versão não levaria a nada.
        let bound = false;
        try { bound = await renderBound(info, { hevcOk, direct }); } catch (err) { bound = true; }
        if (bound && !ALLOW_RENDER_VIDEO && !canRescue) continue;
        chosen = info;
        break;
      }
      if (!chosen) continue;
      options.push({
        lang,
        pick: registry.register('pick', chosen, 8 * 60 * 1000),
        quality: chosen.quality || 'auto',
        ...(admin ? { provider: chosen.provider } : {})
      });
    }
    return res.json({ options });
  } catch (err) {
    // Falha aqui nunca impede de assistir: o front segue pelo caminho normal.
    return res.json({ options: [] });
  }
});

app.get('/api/stream', requireApiKey, playReports.observeStream({ nameOfSrc, isAdmin: statsKeyOK }), streamGuard.middleware, async (req, res) => {
  const id = String(req.query.id || '');
  const type = String(req.query.type || '');

  if (!/^\d+$/.test(id)) return res.status(400).json({ error: 'id inválido' });
  if (type !== 'movie' && type !== 'tv') {
    return res.status(400).json({ error: 'type deve ser "movie" ou "tv"' });
  }

  const season = Math.max(1, Number(req.query.s) || 1);
  const episode = Math.max(1, Number(req.query.e) || 1);
  const hevcOk = String(req.query.hevc || '') === '1';
  const direct = String(req.query.direct || '') === '1';
  const preferred = Number(req.query.res) || 0;
  const startAt = Math.max(0, Math.min(6 * 3600, Math.floor(Number(req.query.start) || 0)));
  const title = String(req.query.title || '').trim();
  // Versão escolhida pelo ouvinte (dublado/original) em /api/stream/options; vale para a 1ª tentativa.
  const picked = registry.resolve('pick', String(req.query.pick || ''));
  const fresh = String(req.query.fresh || '') === '1';
  // Duração esperada do filme (min), para o navegador reparar se abriu o vídeo errado e trocar sozinho.
  let expectMin = 0;
  if (type === 'movie') {
    tokyoVideo.tmdbInfo(id, 'movie').then((info) => { expectMin = info && info.runtimeSec ? Math.round(info.runtimeSec / 60) : 0; }).catch(() => {});
  }
  // "Outra versão": o navegador manda os ids das versões já tentadas; elas ficam fora desta busca.
  const userSkip = namesFromSrcIds(req.query.skip);
  const userSkipIds = skipIdsOf(req.query.skip);
  // Legendas de companhia (VidLink): começam a buscar já, junto com a cascata. Fontes sem legenda
  // própria (Internet Archive, BitChute, TokyVideo, catálogo…) ganham estas — sem isso o filme
  // original ficaria sem legenda nenhuma.
  const capsStartedAt = Date.now();
  const capsPromise = companionCaptions(id, type, season, episode).catch(() => []);
  // "Cérebro" de legendas: acha, confere e compara as pt-BR (OpenSubtitles legado/Stremio/…) em paralelo com a cascata.
  // Título repetido vem da biblioteca (Supabase) sem rede. Nunca atrasa o vídeo além do orçamento de 8 s do pedido.
  const captionBudgetEnd = capsStartedAt + 8000;
  const brainJob = startSubtitleBrain({ id, type, season, episode });
  const captionsFor = (own, provider, shift, companion) =>
    smartCaptions({ own, companion, provider, shift, brainJob, budgetEnd: captionBudgetEnd, trace });

  console.log(
    `[stream] id=${id} type=${type} s=${season} e=${episode} res=${preferred || 'auto'} hevc=${hevcOk ? 'sim' : 'não'} start=${startAt}s${title ? ` title="${title}"` : ''}`
  );

  // Diagnóstico mostrado no painel abaixo do player: caminho exato da cascata.
  const trace = [];
  const startedAt = Date.now();
  const jsonWithDebug = res.json.bind(res);
  // O diagnóstico (nós, fontes, tempos) e os detalhes técnicos só saem para o administrador (senha 118111). O público
  // recebe o mínimo para tocar: nada de nome de provedor, nota técnica nem motivo de falha.
  const adminCall = statsKeyOK(req);
  res.json = (body) => {
    if (!body || typeof body !== 'object' || Array.isArray(body)) return jsonWithDebug(body);
    res.locals.play = { provider: body.provider, error: body.error, trace }; // para o relatório (antes de esconder do público)
    if (adminCall) return jsonWithDebug({ ...body, ...(body.provider && body.url ? { src: srcId(body.provider), sv: urlId(body.url) } : {}), ...(body.url && expectMin ? { expectMin } : {}), debug: buildStreamDebug(trace, startedAt) });
    const { provider, note, edgeSkipped, debug, ...rest } = body;
    if (res.statusCode >= 500 && rest.error) rest.error = 'Não foi possível carregar este vídeo agora.';
    if (provider && rest.url) { rest.src = srcId(provider); rest.sv = urlId(rest.url); }
    if (rest.url && expectMin) rest.expectMin = expectMin;
    return jsonWithDebug(rest);
  };

  try {
    // Área dev (senha admin no painel): força os filmes pelo AdFallback, com a pool do Vidsrc
    // ignorada — é o cenário de apagão, sem depender de ele acontecer. `?force=fallback` faz o mesmo
    // para um título só (útil no curl). Nada disso existe sem a variável.
    const forceDev =
      type === 'movie' &&
      (devForceActive() || (String(req.query.force || '') === 'fallback' && statsKeyOK(req)));

    let streamInfo = null;
    const skip = (forceDev ? ['Vidsrc Proxy'] : []).concat(userSkip);
    if (forceDev) {
      console.log('[stream] MODO DEV: forçando AdFallback (pool do Vidsrc ignorada)');
      trace.push({
        provider: 'Vidsrc Proxy',
        outcome: 'IGNORADA',
        ms: 0,
        notes: ['MODO DEV: a fonte principal foi ignorada de propósito para testar o AdFallback.']
      });
    }
    // Fontes que a cascata achou mas que gastariam a banda do Render. Guardadas para o último recurso
    // (AdShield de fallback), que só roda se nada mais entregar.
    const boundCandidates = [];
    // A cascata roda em paralelo (lib/fallbackCascade.js). Fonte que gastaria a banda do Render é VETADA aqui
    // dentro (`accept`) e guardada para o AdFallback; as demais fontes seguem na mesma corrida, sem reiniciar.
    if (picked && picked.url && !forceDev) {
      streamInfo = { ...picked };
      trace.push({ provider: streamInfo.provider, outcome: 'USADO', ms: 0, notes: ['Versão escolhida pelo ouvinte (dublado/original).'] });
      let bound = false;
      try { bound = ALLOW_RENDER_VIDEO ? false : await renderBound(streamInfo, { hevcOk, direct }); } catch (err) { bound = true; }
      if (bound) {
        boundCandidates.push(streamInfo);
        trace[trace.length - 1].outcome = 'PULADA';
        trace[trace.length - 1].notes.push('Passaria o vídeo pelo Render; tentando o AdFallback antes da cascata.');
        skip.push(streamInfo.provider);
        // O ouvinte ESCOLHEU esta versão: se o AdFallback está ligado, entrega por ele agora, em vez
        // de cair na cascata e devolver outra (ex.: escolheu VidLink 1080p e recebia o VixSrc).
        if (!forceDev && adshieldFallback.isEnabled()) {
          if (await rescueMovieWithAdShield(req, res, { candidates: [streamInfo], trace, hevcOk, forced: false, captionsFor })) return;
        }
        streamInfo = null;
      }
    }
    if (!streamInfo) {
      streamInfo = await getFallbackStream({
        id, type, season, episode, title, trace, skip, fresh,
        accept: async (info, entry) => {
          // O mesmo arquivo que a pessoa descartou, vindo por outra fonte (ex.: catálogo e busca ao vivo do BitChute).
          if (userSkipIds.size && userSkipIds.has(urlId(info.url))) {
            entry.notes.push('é o mesmo vídeo que foi descartado; seguindo para a próxima');
            return false;
          }
          if (ALLOW_RENDER_VIDEO && !forceDev) return true;
          let bound = false;
          try { bound = forceDev ? true : await renderBound(info, { hevcOk, direct }); } catch (err) { bound = true; }
          if (!bound) return true;
          console.log(`[stream] ${info.provider} ${forceDev ? 'forçado para o AdFallback (modo dev)' : 'passaria o vídeo pelo Render: pulada (ALLOW_RENDER_VIDEO desligado)'}`);
          entry.notes.push(forceDev
            ? 'MODO DEV: forçado para o AdFallback (o caminho normal foi ignorado neste teste).'
            : 'Passaria o vídeo pelo Render e gastaria a banda de 5 GB/mês; seguindo para a próxima fonte.');
          return false;
        },
        onReject: (info) => {
          if (userSkipIds.size && userSkipIds.has(urlId(info.url))) return undefined; // descartado pela pessoa: nem como resgate
          boundCandidates.push(info);
          skip.push(info.provider);
          // Disjuntor aberto + AdFallback configurado: não espera as outras fontes (corta a abertura de ~23 s para ~1-2 s).
          if (forceDev !== true && breakerOpen() && adshieldFallback.isEnabled()) {
            trace.push({
              provider: 'Disjuntor Vidsrc',
              outcome: 'ABERTO',
              ms: 0,
              notes: ['Vidsrc pulado (falha sistêmica recente). Indo direto ao AdFallback para não esperar a cascata inteira.']
            });
            return 'stop';
          }
          return undefined;
        }
      });
    }

    if (!streamInfo && boundCandidates.length && adshieldFallback.isEnabled()) {
      if (await rescueMovieWithAdShield(req, res, { candidates: boundCandidates, trace, hevcOk, forced: forceDev, captionsFor })) return;
    }

    if (!streamInfo && skip.length) {
      console.log('[stream] nenhuma fonte sem gastar o Render: ' + skip.join(', '));
      if (forceDev) {
        return res.status(503).json({
          error: 'MODO DEV (AdFallback forçado): nenhuma fonte entregou pelo AdFallback. ' +
            'Veja o diagnóstico e desligue o teste no painel Configs.',
          retryable: false,
          devForce: devForceSnapshot()
        });
      }
      // Mostra o motivo real do AdFallback (cold start, 429 do CDN, sem rota…) em vez de "veja o diagnóstico".
      const fbEntry = (trace || []).find((t) => t.provider === 'AdFallback');
      const fbWhy = fbEntry && fbEntry.outcome !== 'USADO'
        ? (fbEntry.notes.filter((n) => !/^nós:/.test(n)).slice(-1)[0] || '')
        : '';
      const tried = boundCandidates.length && adshieldFallback.isEnabled()
        ? ' O AdFallback também foi tentado e não entregou' + (fbWhy ? ` (${fbWhy})` : '') + '.'
        : '';
      return res.status(503).json({ error: outageMessage(trace) + tried, retryable: true });
    }

    if (!streamInfo || !streamInfo.url) {
      console.log('[stream] nenhuma fonte encontrou esse título');
      return res.status(404).json({
        error: 'Nenhuma fonte encontrou o stream para este título. Tente outro filme/episódio ou verifique os serviços locais.'
      });
    }

    // Sem legenda da própria fonte? Usa as de companhia (espera só o que falta dos 7 s da busca).
    let companionAttached = false;
    if (!Array.isArray(streamInfo.captions) || !streamInfo.captions.length) {
      try {
        const left = Math.max(0, 7000 - (Date.now() - capsStartedAt));
        const extra = await Promise.race([capsPromise, new Promise((resolve) => setTimeout(() => resolve([]), left))]);
        if (extra && extra.length) {
          streamInfo = { ...streamInfo, captions: formatCaptions(extra) };
          companionAttached = true;
          trace.push({ provider: 'Legendas', outcome: 'USADO', ms: Date.now() - capsStartedAt, notes: [`${extra.length} faixa(s) de companhia anexada(s)`] });
        }
      } catch (err) { /* sem legenda extra: segue */ }
    }
    // A fonte trouxe legenda própria (feita para ESTE vídeo) ou é de companhia (só vale como referência de tempo no VidLink)?
    const ownCaps = () => (companionAttached ? [] : streamInfo.captions);
    const companionCaps = () => (companionAttached ? streamInfo.captions : []);

    // VidLink Pro mantém sempre o fluxo original (proxy + sonda de codec + transcodificação).
    // O atalho HLS direto é só para as fontes externas da cascata.
    const isHlsUrl =
      streamInfo.provider !== 'VidLink Pro' &&
      (streamInfo.isHls || /\.m3u8(\?|$)/i.test(streamInfo.url));

    if (isHlsUrl) {
      console.log(`[stream] modo HLS nativo (${streamInfo.provider})`);
      // Fontes que exigem servidor (CinePro em 127.0.0.1, CDN com Referer do site) saem
      // pela nossa ponte com token, nunca por proxy aberto.
      const bridgeProfile = streamInfo.viaCinePro ? { kind: 'cinepro' } : (streamInfo.bridge || null);
      if (streamInfo.viaCinePro) {
        probeVideo(streamInfo.url)
          .then((probe) => hlsEvent({ kind: 'sonda', codec: probe.codec, largura: probe.width, altura: probe.height, navegadorHevc: hevcOk }))
          .catch(() => {});
      }
      // Fonte de domínio público (ex.: AnimeFire): os bytes saem pelo Worker, não pelo Render.
      // CinePro fica no Render porque só existe em 127.0.0.1 (o Worker não alcança).
      let viaEdge =
        Boolean(bridgeProfile) &&
        bridgeProfile.kind === 'domain' &&
        !bridgeProfile.allowLocal &&
        edgeEnabled() &&
        canUseEdge(streamInfo.url);
      if (viaEdge) {
        const probe = await edgeReachable({ url: streamInfo.url, headers: bridgeProfile.headers, root: bridgeProfile.root });
        if (!probe.ok) {
          viaEdge = false;
          console.warn(`[stream] Worker não alcança o provedor (${probe.reason}); HLS sai pelo Render`);
        }
      }
      const hlsUrl = viaEdge
        ? edgeUrl({ url: streamInfo.url, headers: bridgeProfile.headers, root: bridgeProfile.root })
        : bridgeProfile
          ? absoluteUrl(req, `/api/hls-proxy?t=${registry.register('hls', { url: streamInfo.url, profile: bridgeProfile })}`)
          : absoluteUrl(req, streamInfo.url);
      if (viaEdge) console.log('[stream] HLS entregue pela borda (Worker)');
      const captions = (await captionsFor(ownCaps(), streamInfo.provider, 0, companionCaps())).map((caption) => ({
        ...caption,
        url: absoluteUrl(req, caption.url)
      }));

      return res.json({
        mode: 'hls',
        via: viaEdge ? 'edge' : (bridgeProfile ? 'origin' : 'direct'),
        url: hlsUrl,
        quality: streamInfo.quality || 'auto',
        codec: streamInfo.codec || 'h264',
        sourceCodec: streamInfo.codec || 'h264',
        transcoded: false,
        provider: streamInfo.provider,
        captions,
        note: null
      });
    }

    let codec = String(streamInfo.codec || '').toLowerCase();
    if (!codec) {
      const probe = await probeVideo(streamInfo.url);
      codec = String(probe.codec || '').toLowerCase();
    }

    const isHevc = /hevc|h265|hvc1|hev1/.test(codec);
    const transcode = isHevc && !hevcOk;
    const target = Math.min(preferred > 0 ? preferred : 480, MAX_TRANSCODE_HEIGHT);

    let qualityKey;
    let outHeight = 0;

    if (transcode) {
      qualityKey = pickQualityKeyAtMost(streamInfo.qualities, target);
      const sourceHeight = Number(qualityKey) || (streamInfo.height ? Number(streamInfo.height) : 1080);
      outHeight = Math.max(240, Math.round(Math.min(target, sourceHeight) / 2) * 2);
    } else {
      qualityKey = pickQualityKey(streamInfo.qualities, preferred);
    }

    const qualityUrl = (qualityKey && streamInfo.qualities && streamInfo.qualities[qualityKey] && streamInfo.qualities[qualityKey].url) || streamInfo.url;

    const refresher = makeRefresher({ id, type, season, episode, qualityKey, provider: streamInfo.provider, title });
    const token = registry.register(
      'video',
      { url: qualityUrl, refresh: refresher, expiresAt: Date.now() + TOKEN_TTL_MS },
      TOKEN_TTL_MS
    );

    // No modo HLS o ffmpeg começa em `startAt` e o player rebobina a linha do
    // tempo para 0; então as legendas precisam voltar `startAt` segundos.
    // No modo direct o vídeo é o arquivo original (o cliente só faz seek),
    // logo a legenda já está alinhada.
    const captions = (await captionsFor(ownCaps(), streamInfo.provider, transcode ? -startAt : 0, companionCaps())).map((caption) => ({
      ...caption,
      url: absoluteUrl(req, caption.url)
    }));

    if (!transcode) {
      // Modo direto no navegador: a extensão fdsFlix Direct troca o UA, remove
      // Referer/Origin e adiciona CORS via declarativeNetRequest. O vídeo vai do
      // CDN direto para o navegador; o Render só devolve este JSON (~1 KB).
      if (direct) {
        console.log(`[stream] modo direto no navegador ${qualityKey || 'auto'} (${streamInfo.provider})`);
        return res.json({
          mode: 'direct',
          via: 'browser',
          url: qualityUrl,
          quality: Number(qualityKey) || streamInfo.quality || 'auto',
          codec: codec || 'desconhecido',
          sourceCodec: codec || 'desconhecido',
          transcoded: false,
          provider: streamInfo.provider,
          captions,
          note: 'Reprodução direta no navegador pela extensão fdsFlix Direct — 0 bytes de vídeo no Render.'
        });
      }

      // Arquivo original sem recodificar: se der, o Worker entrega e o Render só assina o token.
      // Fontes `browserDirect` (ex.: TokyVideo) já são servidas pelo CDN para qualquer origem:
      // não precisa de Worker, de proxy nem de token — o navegador busca direto.
      if (streamInfo.browserDirect) {
        console.log(`[stream] modo direto no navegador ${qualityKey || 'auto'} (${streamInfo.provider}, CDN liberado)`);
        return res.json({
          mode: 'direct',
          via: 'direct',
          url: qualityUrl,
          quality: Number(qualityKey) || streamInfo.quality || 'auto',
          codec: codec || 'desconhecido',
          sourceCodec: codec || 'desconhecido',
          transcoded: false,
          // true = <video crossorigin> (o CDN exige CORS); false = sem crossorigin (CDN sem CORS).
          ...(typeof streamInfo.cors === 'boolean' ? { cors: streamInfo.cors } : {}),
          provider: streamInfo.provider,
          captions,
          note: null
        });
      }

      const edge = await edgeDecision(qualityUrl);
      const viaEdge = edge.use;
      const edgeNote = edge.reason;
      if (edgeNote) console.warn(`[stream] Worker não alcança o provedor (${edgeNote}); vídeo sai pelo Render`);
      console.log(
        `[stream] modo direto ${qualityKey || 'auto'} (${streamInfo.provider}, codec ${codec || '?'}) ` +
        (viaEdge ? 'via borda (Worker)' : 'via Render')
      );
      return res.json({
        mode: 'direct',
        via: viaEdge ? 'edge' : 'origin',
        url: viaEdge ? edgeUrl({ url: qualityUrl }) : absoluteUrl(req, `/api/proxy?t=${token}`),
        quality: Number(qualityKey) || streamInfo.quality || 'auto',
        codec: codec || 'desconhecido',
        sourceCodec: codec || 'desconhecido',
        transcoded: false,
        provider: streamInfo.provider,
        edgeSkipped: edgeNote,
        captions,
        note: null
      });
    }

    if (!FFMPEG_OK) {
      return res.status(503).json({
        error:
          'Seu navegador não reproduz HEVC e o ffmpeg não foi encontrado. ' +
          'Instale com "sudo apt install ffmpeg" (ou equivalente) e reinicie o servidor.'
      });
    }

    // A origem é HEVC: converte para H.264 em HLS (respeitando MAX_TRANSCODE_HEIGHT).
    const inputUrl = `http://127.0.0.1:${PORT}/api/proxy?t=${token}&_i=${INTERNAL_VIDEO_SECRET}`;
    const session = await startHlsSession({ source: inputUrl, height: outHeight, startAt });

    console.log(`[stream] HLS ${session.id} ${outHeight}p (${streamInfo.provider}, origem ${codec} ${qualityKey || 'auto'})`);

    res.json({
      mode: 'hls',
      url: absoluteUrl(req, `/hls/${session.id}/index.m3u8`),
      sessionId: session.id,
      quality: outHeight,
      sourceQuality: Number(qualityKey) || streamInfo.quality || 'auto',
      codec: 'h264',
      sourceCodec: codec,
      transcoded: true,
      provider: streamInfo.provider,
      captions,
      note:
        `O provedor entrega HEVC e seu navegador não decodifica esse codec. ` +
        `Convertendo para H.264 em ${outHeight}p — pode levar alguns segundos para começar e usa CPU.`
    });
  } catch (err) {
    console.error('[stream] erro:', err);
    res.status(502).json({ error: 'Falha ao preparar o vídeo: ' + err.message });
  }
});

app.all('/api/stream/stop', (req, res) => {
  const sid = (req.body && req.body.sid) || req.query.sid;
  if (sid) stopSession(String(sid));
  res.json({ ok: true });
});

/* ------------------------------------------------------------------ */
/* TV ao vivo (cascata própria; o vídeo NUNCA passa pelo Render)       */
/* ------------------------------------------------------------------ */

// Os nós (Vercel/Wasmer, os da Wasmer saem dos EUA) também servem para sondar fontes que só entregam para os EUA.
liveTv.setPoolProvider(() => {
  const ranked = usageLedger.rankedPool().filter((p) => !p.exhausted).map((p) => p.base);
  return ranked.length ? ranked : usageLedger.getPool();
});

app.get('/api/live/channels', requireApiKey, (req, res) => {
  liveTv.warmIfStale();
  res.setHeader('Cache-Control', 'no-store');
  res.json(liveTv.channelsSnapshot());
});

// Programação da TV (guia XMLTV baixado pelo servidor e guardado em memória; só JSON pequeno sai daqui).
//   /api/live/epg           -> o que passa agora e o próximo de cada canal
//   /api/live/epg?ch=<id>   -> grade das próximas ~24 h do canal
app.get('/api/live/epg', requireApiKey, (req, res) => {
  liveEpg.ensure();
  res.setHeader('Cache-Control', 'no-store');
  const ch = String(req.query.ch || '');
  if (ch) {
    if (!liveTv.CHANNELS.some((c) => c.id === ch)) return res.status(404).json({ ok: false, error: 'Canal desconhecido.' });
    return res.json({ ...liveEpg.status(), ok: true, ch, now: Date.now(), items: liveEpg.schedule(ch) });
  }
  res.json({ ...liveEpg.status(), ok: true, now: Date.now(), channels: liveEpg.nowNext() });
});

// Área nerd (administrador): estado interno da TV ao vivo. ?full=1 mostra as URLs inteiras (com credenciais);
// ?retest=<canal> força novo teste das fontes do canal antes de responder.
app.get('/api/live/diag', requireStatsKey, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const retest = String(req.query.retest || '');
    if (retest && liveTv.CHANNELS.some((c) => c.id === retest)) await liveTv.retest(retest);
    const out = liveTv.diagnostics({ full: /^(1|true)$/.test(String(req.query.full || '')) });
    out.pool = usageLedger.getPool();
    out.servidor = { node: process.version, uptimeMin: Math.round(process.uptime() / 60), memoriaMB: Math.round(process.memoryUsage().rss / 1048576) };
    res.json(out);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Player de TV que a PRÓPRIA Vercel serve (via AdShield) para fontes HTTP sem CORS. Público de propósito: quem busca é o AdShield,
// sem cabeçalhos. Só gera ~5 KB de HTML com o token recebido; o vídeo não passa pelo Render.
app.get('/api/live/player', (req, res) => {
  try {
    const html = require('./lib/livePlayer').playerHtml(String(req.query.p || ''), String(req.query.k || 'hls'));
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.send(html);
  } catch (err) {
    res.status(400).type('text').send('Pedido inválido.');
  }
});

// Endereço público do Render (o AdShield da Vercel busca o player aqui). RENDER_EXTERNAL_URL é definido pelo próprio Render.
function publicOrigin(req) {
  const fixed = String(process.env.RENDER_EXTERNAL_URL || process.env.PUBLIC_URL || '').trim().replace(/\/+$/, '');
  if (/^https?:\/\//i.test(fixed)) return fixed;
  const proto = String(req.get('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim();
  return `${proto}://${req.get('host')}`;
}

app.get('/api/live/stream', requireApiKey, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const id = String(req.query.ch || '');
  const channel = liveTv.CHANNELS.find((c) => c.id === id);
  if (!channel) return res.status(404).json({ ok: false, error: 'Canal desconhecido.' });
  liveTv.touch();

  const sids = (value) => String(value || '').split(',').filter((v) => /^[0-9a-f]{10}$/.test(v)).slice(0, 40);
  // O navegador avisa quando uma fonte que parecia boa não tocou (geobloqueio, token preso ao IP...).
  const badWhy = ['direct', 'novideo'].includes(String(req.query.why)) ? String(req.query.why) : '';
  for (const bad of sids(req.query.bad)) liveTv.reportBad(id, bad, badWhy);
  const skip = sids(req.query.skip);

  try {
    const pool = usageLedger.rankedPool().filter((p) => !p.exhausted).map((p) => p.base);
    // Os nós do AdFallback (ADSHIELD_FALLBACK_URLS, que já estão configuradas) também entregam a TV: entram DEPOIS do pool,
    // sem env nova e sem redeploy, porque o kit deles já traz /live e o AdShield. Só os que ainda têm cota.
    const inPool = new Set(usageLedger.getPool());
    const extra = adshieldFallback.isEnabled()
      ? adshieldFallback.nodes().filter((b) => !inPool.has(b) && adshieldFallback.usedBytes(b) < adshieldFallback.quotaGb(b) * 1073741824)
      : [];
    const fallbackPool = [...(pool.length ? pool : usageLedger.getPool()), ...extra];
    let tried = 0;
    let lastReason = '';
    const skipped = []; // fontes que tocam, mas que não têm como chegar ao navegador sem gastar o Render
    for (let round = 0; round < 4; round += 1) {
      const found = await liveTv.resolveChannel(id, { skip, noTs: String(req.query.nots || '') === '1' });
      tried += found.tried;
      // Se já havia fonte boa e foi a ENTREGA que falhou, o motivo útil é o da entrega, não "nenhuma fonte respondeu".
      if (!found.ok) { if (!skipped.length) lastReason = found.error; break; }
      const plan = await liveTv.planDelivery(found.source, { pool: fallbackPool, verify: true, spread: true, origin: publicOrigin(req) });
      if (plan.mode === 'none') {
        // Esta fonte não tem como chegar ao navegador sem gastar o Render; tenta a próxima.
        lastReason = plan.reason;
        liveTv.logEvent('entrega', `${channel.name}: fonte ${found.source.sid} pulada: ${plan.reason}`);
        skipped.push({ sid: found.source.sid, reason: plan.reason });
        skip.push(found.source.sid);
        continue;
      }
      liveTv.logEvent('entrega', `${channel.name}: ${plan.mode} via ${plan.via}${skipped.length ? ` (${skipped.length} fonte(s) puladas)` : ''}`);
      return res.json({
        ok: true,
        channel: { id: channel.id, name: channel.name, group: channel.group },
        sid: found.source.sid,
        mode: plan.mode,
        url: plan.url,
        kind: found.source.kind,
        via: plan.via,
        // Origem, tentativas e fontes puladas: só o administrador (a área nerd da TV); o público não precisa.
        tried: statsKeyOK(req) ? tried : 0,
        origin: statsKeyOK(req) ? found.source.origin : '',
        skipped: statsKeyOK(req) ? skipped : []
      });
    }
    const why = skipped.length
      ? `Há fonte no ar, mas nenhuma conseguiu chegar ao navegador: ${lastReason}`
      : (lastReason || 'Nenhuma fonte deste canal respondeu agora.');
    if (!statsKeyOK(req)) return res.status(503).json({ ok: false, error: 'Este canal não está disponível agora.', tried: 0, skipped: [] });
    return res.status(503).json({ ok: false, error: why, tried, skipped });
  } catch (err) {
    return res.status(502).json({ ok: false, error: statsKeyOK(req) ? 'Falha ao achar o canal: ' + err.message : 'Este canal não está disponível agora.' });
  }
});

/* ------------------------------------------------------------------ */
/* Proxy de vídeo / legendas                                           */
/* ------------------------------------------------------------------ */

app.get('/api/proxy', blockRenderVideo, (req, res) => {
  const entry = registry.resolve('video', String(req.query.t || ''));
  if (!entry) {
    return res.status(404).json({ error: 'Sessão de vídeo expirada. Recarregue o player.' });
  }
  proxyVideo(req, res, entry);
});


/* ------------------------------------------------------------------ */
/* Ponte HLS do CinePro (tokens próprios; nunca expõe o /v1/proxy)     */
/* ------------------------------------------------------------------ */

// O /v1/proxy do CinePro aceita um JSON {url, headers} SEM assinatura. Expô-lo
// direto seria um proxy aberto (SSRF). Aqui só buscamos URLs que apareceram em
// playlists que NÓS pedimos, e só dos hosts do "perfil" do token:
//   - { kind: 'cinepro' }                         -> a máquina/porta do CinePro embutido
//   - { kind: 'domain', root, headers, allowLocal } -> o domínio do CDN (ex.: AnimeFire), só https,
//                                                    sem IP literal nem localhost, com os cabeçalhos exigidos.
function allowByProfile(raw, relativeTo, profile) {
  if (!profile || profile.kind === 'cinepro') return normalizeCineProUrl(raw, relativeTo);
  if (profile.kind !== 'domain' || !profile.root) return null;

  let u;
  try {
    u = new URL(raw, relativeTo);
  } catch (err) {
    return null;
  }
  const host = u.hostname.toLowerCase();
  if (profile.allowLocal === true) {
    if (!/^https?:$/.test(u.protocol)) return null; // só testes locais
  } else {
    if (u.protocol !== 'https:') return null;
    if (host === 'localhost' || /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':')) return null;
  }
  return host === profile.root || host.endsWith('.' + profile.root) ? u.toString() : null;
}

function profileHeaders(profile) {
  return profile && profile.kind === 'domain' ? profile.headers || {} : {};
}

/** Busca com redirecionamento manual: cada salto precisa passar pelo mesmo filtro de host. */
async function fetchBridged(url, headers, signal, profile) {
  let current = url;
  for (let hop = 0; hop < 4; hop++) {
    const res = await relayFetch(current, { headers, signal, redirect: 'manual' });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (res.body) res.body.cancel().catch(() => {});
      const next = loc && allowByProfile(loc, current, profile);
      if (!next) return { blocked: true, status: res.status };
      current = next;
      continue;
    }
    return { res, finalUrl: current };
  }
  return { blocked: true, status: 310 };
}

function rewritePlaylist(text, upstreamUrl, req, profile) {
  const cache = new Map();

  const toBridge = (raw) => {
    const inside = allowByProfile(raw, upstreamUrl, profile);
    if (!inside) {
      // Fora do permitido: não tocamos (o navegador resolve por conta dele).
      try { return new URL(raw, upstreamUrl).toString(); } catch (err) { return raw; }
    }
    if (!cache.has(inside)) {
      cache.set(inside, absoluteUrl(req, `/api/hls-proxy?t=${registry.register('hls', { url: inside, profile })}`));
    }
    return cache.get(inside);
  };

  return text
    .split(/\r?\n/)
    .map((line) => {
      if (!line.trim()) return line;
      if (line.startsWith('#')) {
        return line.replace(/URI="([^"]+)"/g, (m, uri) => `URI="${toBridge(uri)}"`);
      }
      return toBridge(line.trim());
    })
    .join('\n');
}

// Últimos eventos da ponte HLS (sem URLs nem tokens) para diagnóstico: GET /api/debug/hls
const hlsDebug = [];
function hlsEvent(event) {
  hlsDebug.push({ at: new Date().toISOString(), ...event });
  if (hlsDebug.length > 60) hlsDebug.shift();
}

app.get('/api/debug/hls', requireStatsKey, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const cpBase = String(process.env.CINEPRO_API_BASE || 'http://127.0.0.1:3001').replace(/\/+$/, '');
  const probe = async (path, ms = 2500) => {
    const started = Date.now();
    try {
      const r = await fetch(cpBase + path, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(ms) });
      const text = await r.text().catch(() => '');
      return { path, status: r.status, contentType: r.headers.get('content-type') || '', ms: Date.now() - started, body: text.slice(0, 900) };
    } catch (err) {
      return { path, error: err && err.name === 'TimeoutError' ? 'tempo esgotado' : ((err && err.message) || 'falha'), ms: Date.now() - started };
    }
  };
  // O CinePro fala OMSS: / é o "home e capacidades" (diz a versão/rotas), /v1/movies e /v1/tv são
  // os endpoints. O 404 em /v1 vinha do CinePro embutido (build x rota), não do fdsFlix.
  const [capabilities, movie, tv] = await Promise.all([
    probe('/'),
    probe('/v1/movies/603'),
    probe('/v1/tv/1399/seasons/1/episodes/1')
  ]);
  res.json({
    cinepro: Object.assign({}, cineproRunner.getStatus(), { base: cpBase, capabilities, movie, tv }),
    ultimaConsulta: getCineProReport(),
    ultimaConsultaAnime: getAnimeReport(),
    events: hlsDebug.slice(-40)
  });
});

let hlsBridgeLogged = 0;

app.get('/api/hls-proxy', blockRenderVideo, async (req, res) => {
  const entry = registry.resolve('hls', String(req.query.t || ''));
  if (!entry) return res.status(404).json({ error: 'Sessão de vídeo expirada. Recarregue o player.' });

  // Defesa extra: mesmo com token válido, só falamos com os hosts do perfil.
  const profile = entry.profile || { kind: 'cinepro' };
  const targetUrl = allowByProfile(entry.url, undefined, profile);
  if (!targetUrl) return res.status(403).json({ error: 'Origem não permitida' });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  res.on('close', () => controller.abort());

  try {
    // identity: sem gzip, para o Content-Length repassado bater com o corpo.
    const headers = { 'User-Agent': USER_AGENT, Accept: '*/*', 'Accept-Encoding': 'identity', ...profileHeaders(profile) };
    if (req.headers.range) headers.Range = req.headers.range;

    const fetched = await fetchBridged(targetUrl, headers, controller.signal, profile);
    clearTimeout(timer);

    if (fetched.blocked) {
      console.warn(`[hls-proxy] redirecionamento ${fetched.status} bloqueado`);
      hlsEvent({ kind: 'erro', status: fetched.status, note: 'redirecionamento bloqueado' });
      return res.status(502).json({ error: 'Redirecionamento do provedor bloqueado.' });
    }
    const upstream = fetched.res;
    if (!upstream.ok && upstream.status !== 206) {
      console.warn(`[hls-proxy] provedor respondeu HTTP ${upstream.status}`);
      hlsEvent({ kind: 'erro', status: upstream.status, ct: upstream.headers.get('content-type'), note: 'upstream com erro' });
      return res.status(502).json({ error: `O provedor respondeu HTTP ${upstream.status}.` });
    }

    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'no-store');

    if (!upstream.body) return res.end();

    // Espia o início do corpo: playlist começa com #EXTM3U; qualquer outra coisa
    // (segmento, chave AES) segue como BYTES, sem passar por texto.
    const reader = upstream.body.getReader();
    const first = await reader.read();
    const head = first.value ? Buffer.from(first.value) : Buffer.alloc(0);
    const isPlaylist = /^(﻿)?\s*#EXTM3U/.test(head.subarray(0, 64).toString('utf8'));

    if (isPlaylist) {
      const chunks = [head];
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        chunks.push(Buffer.from(part.value));
      }
      const text = Buffer.concat(chunks).toString('utf8');
      const body = rewritePlaylist(text, fetched.finalUrl, req, profile);
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
      hlsEvent({
        kind: 'playlist',
        status: upstream.status,
        ct: upstream.headers.get('content-type'),
        itens: text.split('\n').filter((l) => l && !l.startsWith('#')).length,
        criptografada: /#EXT-X-KEY:(?!METHOD=NONE)/.test(text),
        fmp4: /#EXT-X-MAP/.test(text),
        variantes: (text.match(/#EXT-X-STREAM-INF/g) || []).length
      });
      if (hlsBridgeLogged < 20) {
        hlsBridgeLogged += 1;
        console.log(`[hls-proxy] playlist ${text.split('\n').filter((l) => l && !l.startsWith('#')).length} itens`);
      }
      return res.send(body);
    }

    res.status(upstream.status);
    for (const name of ['content-type', 'content-range', 'accept-ranges']) {
      const value = upstream.headers.get(name);
      if (value) res.setHeader(name, value);
    }
    // Só repassa o tamanho se o corpo não veio codificado.
    if (!upstream.headers.get('content-encoding') && upstream.headers.get('content-length')) {
      res.setHeader('Content-Length', upstream.headers.get('content-length'));
    }
    if (!res.getHeader('content-type')) res.setHeader('Content-Type', 'application/octet-stream');

    if (hlsBridgeLogged < 20) {
      hlsBridgeLogged += 1;
      console.log(`[hls-proxy] mídia ${upstream.status} ${upstream.headers.get('content-type') || '?'} ${upstream.headers.get('content-length') || '?'}b`);
    }

    const startedAt = Date.now();
    let sent = head.length;
    let finished = false;
    res.on('close', () => {
      reader.cancel().catch(() => {});
      if (!finished) hlsEvent({ kind: 'midia-interrompida', status: upstream.status, bytes: sent, ms: Date.now() - startedAt });
    });
    if (head.length && !res.write(head)) await new Promise((resolve) => res.once('drain', resolve));
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      sent += part.value.length;
      if (!res.write(Buffer.from(part.value))) await new Promise((resolve) => res.once('drain', resolve));
    }
    finished = true;
    hlsEvent({
      kind: 'midia',
      status: upstream.status,
      ct: upstream.headers.get('content-type'),
      bytes: sent,
      ms: Date.now() - startedAt,
      comeca: head.subarray(0, 4).toString('hex') // 47xxxxxx = MPEG-TS; 000000xx = fMP4
    });
    res.end();
  } catch (err) {
    clearTimeout(timer);
    console.warn('[hls-proxy] falha:', err.message);
    hlsEvent({ kind: 'erro', note: err.message });
    if (!res.headersSent) res.status(502).json({ error: 'Falha na ponte HLS: ' + err.message });
    else res.destroy();
  }
});

// Baixa, decodifica (UTF-8 ou página de código legada), limpa propaganda e converte para
// WebVTT uma vez; trocar o atraso depois não refaz o download. Guardado por URL de origem:
// a faixa original e a traduzida (e recarregar o player) compartilham o mesmo download.
const SOURCE_TTL_MS = 30 * 60 * 1000;
const SOURCE_MAX = 80;
const subtitleSources = new Map(); // url -> { promise, at }

function fetchSubtitleSource(url, lang) {
  const hit = subtitleSources.get(url);
  if (hit && Date.now() - hit.at < SOURCE_TTL_MS) return hit.promise;

  const promise = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(url, {
        signal: controller.signal,
        headers: { 'User-Agent': USER_AGENT }
      });
      if (!response.ok) {
        const err = new Error(`Falha ao baixar legenda (HTTP ${response.status})`);
        err.status = 502;
        throw err;
      }
      const text = decodeSubtitle(Buffer.from(await response.arrayBuffer()), lang);
      const vtt = /^\s*\uFEFF?WEBVTT/.test(text) ? text : srtToVtt(text);
      const cleaned = stripSpamCues(vtt);
      return {
        vtt: cleaned.vtt,
        spamRemoved: cleaned.removed,
        info: { ...analyzeVtt(cleaned.vtt), spamRemoved: cleaned.removed }
      };
    } finally {
      clearTimeout(timer);
    }
  })();

  subtitleSources.set(url, { promise, at: Date.now() });
  promise.catch(() => { if (subtitleSources.get(url)?.promise === promise) subtitleSources.delete(url); });
  while (subtitleSources.size > SOURCE_MAX) subtitleSources.delete(subtitleSources.keys().next().value);
  return promise;
}

// O texto NÃO fica preso ao token (os tokens de legenda vivem 3 h): vem do cache compartilhado por URL de
// origem (`fetchSubtitleSource`: 30 min, máx. 80, pedidos simultâneos dividem o mesmo download).
async function loadSubtitleVtt(entry) {
  // Legenda do cérebro (lib/subtitleBrain.js) já vem com o texto; vem de fonte externa só se não houver.
  const src = entry.local || await fetchSubtitleSource(entry.url, entry.lang);
  // Correção de base (atraso/fps medidos contra uma referência do próprio vídeo): vale ANTES de qualquer ajuste
  // do navegador, que continua enxergando esta versão como "o arquivo" (a conta de sincronia dele não muda).
  const shift = Number(entry.baseShift) || 0;
  const scale = Number(entry.baseScale) || 1;
  if (!shift && scale === 1) return src;
  if (!entry._based) {
    const vtt = shiftVtt(src.vtt, shift, scale);
    entry._based = { vtt, spamRemoved: src.spamRemoved || 0, info: { ...analyzeVtt(vtt), spamRemoved: src.spamRemoved || 0 } };
  }
  return entry._based;
}

// Tradução pronta (por conteúdo da legenda + idioma). Pedidos simultâneos da mesma legenda
// esperam a mesma tradução em vez de disparar outra. Só guarda se saiu completa.
const TRANSLATION_MAX = 60;
const translations = new Map(); // chave -> { vtt }
const translating = new Map();  // chave -> Promise

function translatedVtt(sourceVtt, to) {
  const key = to + ':' + crypto.createHash('sha1').update(sourceVtt).digest('hex');
  const ready = translations.get(key);
  if (ready) {
    translations.delete(key);
    translations.set(key, ready); // LRU
    return Promise.resolve({ vtt: ready.vtt, complete: true, cached: true });
  }
  if (translating.has(key)) return translating.get(key);

  const job = translateVtt(sourceVtt, { to })
    .then((result) => {
      if (result.complete) {
        translations.set(key, { vtt: result.vtt });
        while (translations.size > TRANSLATION_MAX) translations.delete(translations.keys().next().value);
      }
      console.log(`[legenda] traduzida para ${to}: ${result.translated}/${result.total} falas` + (result.failed ? ` (${result.failed} falharam)` : ''));
      return result;
    })
    .finally(() => translating.delete(key));
  translating.set(key, job);
  return job;
}

// `.srt` é para o Roku (legenda externa só em SRT); o resto é WebVTT para o <track> do navegador.
app.get(['/api/subtitle', '/api/subtitle.srt'], async (req, res) => {
  const entry = registry.resolve('subtitle', String(req.query.t || ''));
  if (!entry) return res.status(404).json({ error: 'Legenda expirada. Recarregue o player.' });

  try {
    const source = await loadSubtitleVtt(entry);

    // Faixa de tradução automática: troca só o texto; os tempos seguem os da origem.
    let baseVtt = source.vtt;
    let complete = true;
    if (entry.translateTo) {
      const tr = await translatedVtt(source.vtt, entry.translateTo);
      baseVtt = tr.vtt;
      complete = tr.complete;
    }

    // autoShift compensa o "Início (min)"; shift é o ajuste manual do usuário;
    // scale corrige legenda de outro fps (escorrega ao longo do filme).
    const autoShift = Number(entry.autoShift) || 0;
    const manual = Math.max(-600, Math.min(600, Number(req.query.shift) || 0));
    const scale = Math.max(0.8, Math.min(1.25, Number(req.query.scale) || 1));
    const total = autoShift + manual;
    const body = Math.abs(total) > 0.001 || Math.abs(scale - 1) > 1e-6
      ? shiftVtt(baseVtt, total, scale)
      : baseVtt;

    const asSrt = req.path.endsWith('.srt');
    res.setHeader('Content-Type', asSrt ? 'application/x-subrip; charset=utf-8' : 'text/vtt; charset=utf-8');
    res.setHeader('Access-Control-Allow-Origin', '*');
    // Tradução incompleta (provedor limitado): não deixa o navegador guardar, para tentar de novo.
    res.setHeader('Cache-Control', complete ? 'public, max-age=3600' : 'no-store');
    if (entry.translateTo) res.setHeader('X-Subtitle-Translation', complete ? 'ok' : 'partial');
    res.send(asSrt ? vttToSrt(body) : body);
  } catch (err) {
    res.status(err.status || 502).json({ error: err.status ? err.message : 'Falha ao baixar legenda: ' + err.message });
  }
});

// Resumo (nº de falas, onde termina, % de caracteres quebrados) para o player avisar
// de legenda incompleta/corrompida em vez de o usuário achar que "não está sincronizada".
app.get('/api/subtitle/info', async (req, res) => {
  const entry = registry.resolve('subtitle', String(req.query.t || ''));
  if (!entry) return res.status(404).json({ error: 'Legenda expirada. Recarregue o player.' });
  try {
    const source = await loadSubtitleVtt(entry);
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.json(source.info);
  } catch (err) {
    res.status(err.status || 502).json({ error: err.message });
  }
});

/* ------------------------------------------------------------------ */
/* HLS (ffmpeg)                                                        */
/* ------------------------------------------------------------------ */

app.get('/hls/:id/:file', blockRenderVideo, (req, res) => {
  const { id, file } = req.params;

  if (!/^[a-f0-9]{16}$/.test(id)) return res.status(400).end('id inválido');
  if (!/^(index\.m3u8|seg_\d{5}\.ts)$/.test(file)) return res.status(400).end('arquivo inválido');

  const session = getSession(id);
  if (!session) return res.status(404).end('sessão expirada');

  touchSession(id);

  const filePath = path.join(session.dir, file);
  if (!fs.existsSync(filePath)) return res.status(404).end('ainda não gerado');

  res.setHeader('Access-Control-Allow-Origin', '*');
  if (file.endsWith('.m3u8')) {
    res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
    res.setHeader('Cache-Control', 'no-store');
  } else {
    res.setHeader('Content-Type', 'video/mp2t');
    res.setHeader('Cache-Control', 'public, max-age=3600');
  }

  const stream = fs.createReadStream(filePath);
  stream.on('error', () => res.destroy());
  stream.pipe(res);
});

/* ------------------------------------------------------------------ */
/* Start / shutdown                                                    */
/* ------------------------------------------------------------------ */

egress.startLogging();

// Mantém os nós do AdFallback acordados (serverless frio = 503 na cara do usuário).
if (adshieldFallback.isEnabled()) {
  adshieldFallback.startKeepAlive(Number(process.env.ADSHIELD_FALLBACK_WARM_MINUTES) || 3);
}
liveTv.startWarmer();
liveEpg.ensure(); // já deixa a programação pronta antes do primeiro espectador

const server = app.listen(PORT, () => {
  console.log('');
  console.log('🎬 fdsFlix rodando em http://localhost:' + PORT);
  // Monta o índice dos canais do TokyVideo em segundo plano (a busca do site não acha filme).
  try { tokyoVideo.prewarm(); } catch (err) { /* melhor esforço */ }
  console.log('   TMDB API : ' + (TMDB_API_KEY ? 'configurada' : 'NÃO configurada'));
  console.log('   ffmpeg   : ' + (FFMPEG_OK ? 'disponível (transcodificação ativa)' : 'NÃO encontrado'));
  console.log('   Fallbacks: ' + getProviderList().map((p) => p.name).join(' → '));
  const relayCfg = getRelayConfig();
  console.log('   Relay CF : ' + (relayCfg.enabled ? 'ativo (' + relayCfg.url + ')' : 'desativado (requisições diretas)'));
  console.log('   Vídeo/Render: ' + (ALLOW_RENDER_VIDEO ? 'LIBERADO (ALLOW_RENDER_VIDEO=1): fontes que exigem o Render gastam a banda dele' : 'BLOQUEADO: o vídeo nunca sai pelo Render (fontes que exigiriam isso são puladas)'));
  console.log('   Borda    : ' + (edgeEnabled() ? 'vídeo entregue pelo Worker (não gasta banda do Render)' : 'desligada (vídeo passa pelo Render)'));
  console.log('   Serviços auxiliares (opcionais para catálogo expandido/novelas):');
  console.log('     - CinePro:    ' + (process.env.CINEPRO_API_BASE || 'http://localhost:3001'));
  console.log('     - CineWinx:   ' + (process.env.CINEWINX_API_BASE || 'http://localhost:3002'));
  console.log('     - Consumet:   ' + (process.env.CONSUMET_API_BASE || 'http://localhost:3003'));
  embeddedCinePro = cineproRunner.maybeStart({ tmdbKey: TMDB_API_KEY });
  const embedded = embeddedCinePro;
  console.log('   CinePro  : ' + (embedded.started ? 'embutido em ' + embedded.base : 'não iniciado — ' + embedded.reason));
  if (!FFMPEG_OK) {
    console.log('   ⚠️  Sem ffmpeg o player não consegue converter HEVC para H.264.');
  }
  console.log('');
});

let embeddedCinePro = null;

function gracefulExit() {
  if (embeddedCinePro) embeddedCinePro.stop();
  shutdown();
  // Envia os acessos que ainda não subiram ao Supabase antes de sair (o teto de 3 s continua valendo).
  const closing = () => server.close(() => process.exit(0));
  Promise.allSettled([visitors.flush(), watchStats.flush(), playReports.flush(), egress.flush()]).then(closing, closing);
  setTimeout(() => process.exit(0), 3000).unref();
}

process.on('SIGINT', gracefulExit);
process.on('SIGTERM', gracefulExit);
