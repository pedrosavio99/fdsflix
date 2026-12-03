'use strict';

/**
 * NovelasFlix (novelasflix.lol) — catálogo de novelas e resolução do HLS.
 *
 * O site não tem API pública de catálogo de novelas, mas tem:
 *   - GET /api/search?search=<termo>            -> [{ id, title, slug, url, poster, sinopse }]
 *   - GET /novelas?page=N                        -> grade paginada (28 por página)
 *   - GET /novela/<slug>                         -> sinopse + temporadas + episódios
 *
 * O vídeo não está na página: o player é um iframe de novelascdn.link, que só
 * monta a URL final depois de três chamadas (todas sem cookie, testadas em 2026-12):
 *
 *   1) GET  https://novelascdn.link/serie/<serieId>/<s>/<e>
 *      HTML com <div class="episodeOption active" data-contentid="...">.
 *   2) POST https://novelascdn.link/api/options
 *      {"content_id":<id>,"content_type":2} -> {"options":[{"ID":n,"type":1|2}]}
 *      (type 1 = dublado, 2 = legendado)
 *   3) POST https://novelascdn.link/api/players
 *      {"content_info":"<id>","content_type":"2","video_id":<option.ID>}
 *      -> {"video_url":"https://novelascdn.link/video/<token>"}
 *   4) GET  <video_url> -> HTML com window.location.href =
 *      "https://<player-host>/player/index.php?data=<md5>"
 *   5) O player monta o HLS em https://<player-host>/hls/<md5>/master.txt
 *      (playlist .txt; a variante vem em /m3/<token> e os segmentos em
 *       https://venom|.00000410.xyz/.../seg-N-v1-a1.jpg)
 *
 * O host do player (ex.: 112234152.xyz) e os hosts dos segmentos mudam; por isso
 * tudo é lido da resposta, nunca fixo. Os segmentos exigem Referer do player,
 * então quem entrega o vídeo é o nó do adproxy (media/prepare) ou, na falta dele,
 * o proxy local do Render.
 *
 * CUIDADO IMPORTANTE: o `/api/players` responde 429 "Limite atingido" quando o IP
 * pede muitos episódios em pouco tempo. Por isso: master fica em cache por 6 h
 * (as URLs de mídia continuam válidas), resoluções simultâneas do mesmo episódio
 * são juntadas (dedupe) e há um intervalo mínimo entre resoluções. Ao levar 429,
 * a fonte para por alguns minutos em vez de insistir.
 */

const cheerio = require('cheerio');
const log = require('./novelasLog');
const { relayFetch, getRelayConfig } = require('./relayFetch');

const BASE = 'https://novelasflix.lol';
const CDN = 'https://novelascdn.link';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const TIMEOUT_MS = 15000;

const CATALOG_TTL_MS = 10 * 60 * 1000;
const SEARCH_TTL_MS = 5 * 60 * 1000;
const RESOLVE_TTL_MS = 6 * 60 * 60 * 1000;
const RATE_LIMIT_MS = 5 * 60 * 1000;
const MIN_GAP_MS = 1500;

class SourceError extends Error {
  constructor(message, code, extra) {
    super(message);
    this.name = 'SourceError';
    this.code = code || 'ERROR';
    if (extra) Object.assign(this, extra);
  }
}

const cache = new Map();
const inflight = new Map();
const CACHE_MAX = 400;

let lastResolveAt = 0;
let rateLimitedUntil = 0;

function cacheGet(key) {
  const hit = cache.get(key);
  if (!hit) return null;
  if (hit.expires < Date.now()) { cache.delete(key); return null; }
  return hit.value;
}

function cacheSet(key, value, ttlMs) {
  cache.set(key, { value, expires: Date.now() + ttlMs });
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
}

function normalizeSlug(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 120);
}

function hostOf(url) {
  try { return new URL(url).host; } catch (err) { return ''; }
}

function ms(start) { return Date.now() - start; }

function sleep(msValue) {
  return new Promise((resolve) => setTimeout(resolve, msValue));
}

async function fetchOnce(url, options, useRelay) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs || TIMEOUT_MS);
  try {
    const run = useRelay ? relayFetch : fetch;
    const res = await run(url, {
      method: options.method || 'GET',
      headers: {
        'User-Agent': UA,
        Accept: options.accept || 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
        'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.6',
        ...(options.headers || {})
      },
      body: options.body,
      redirect: 'follow',
      signal: controller.signal
    });
    const text = await res.text();
    return { ok: res.ok, status: res.status, text, headers: res.headers, via: useRelay ? 'relay' : 'direct' };
  } catch (err) {
    if (err.name === 'AbortError') throw new SourceError('O NovelasFlix demorou demais para responder.', 'TIMEOUT');
    throw new SourceError('Não consegui falar com o NovelasFlix.', 'NETWORK');
  } finally {
    clearTimeout(timer);
  }
}

/**
 * GET/POST com uma segunda chance pelo relay (Cloudflare Worker) quando o site
 * responde 429/403 ao IP do servidor. O relay tem outro IP, e testamos que a
 * mídia resolvida por ele continua tocando no navegador (não é presa ao IP).
 */
async function request(url, options = {}) {
  const first = await fetchOnce(url, options, false);
  const blocked = first.status === 429 || first.status === 403 || /limite atingido/i.test(first.text);
  if (blocked && getRelayConfig().enabled) {
    try {
      const relayed = await fetchOnce(url, options, true);
      if (relayed.ok && relayed.status !== 429 && !/limite atingido/i.test(relayed.text)) {
        log.info('relay', `${hostOf(url)} respondeu ${first.status} no IP do servidor; resolvido pelo relay`);
        return relayed;
      }
    } catch (err) { /* relay também falhou: segue o erro original */ }
  }
  if (blocked) throw new SourceError('O NovelasFlix limitou os pedidos por agora.', 'RATE_LIMIT');
  return first;
}

function asJson(text) {
  try { return JSON.parse(text); } catch (err) { return null; }
}

/** Busca no site (API deles). */
async function search(term) {
  const q = String(term || '').trim().slice(0, 80);
  if (!q) return [];
  const key = 'search:' + q.toLowerCase();
  const hit = cacheGet(key);
  if (hit) return hit;
  const started = Date.now();
  const res = await request(`${BASE}/api/search?search=${encodeURIComponent(q)}`, { accept: 'application/json' });
  const data = asJson(res.text);
  const items = (data && Array.isArray(data.data) ? data.data : []).map((item) => ({
    id: Number(item.id) || null,
    slug: normalizeSlug(item.slug),
    title: String(item.title || '').trim(),
    poster: String(item.poster || '').trim(),
    sinopse: String(item.sinopse || '').trim()
  })).filter((item) => item.slug);
  cacheSet(key, items, SEARCH_TTL_MS);
  log.info('busca', `"${q}" · ${items.length} resultado(s) · ${ms(started)}ms`);
  return items;
}

/** Grade de novelas (/novelas?page=N). */
async function list(page = 1) {
  const n = Math.max(1, Math.min(30, Number(page) || 1));
  const key = 'list:' + n;
  const hit = cacheGet(key);
  if (hit) return hit;
  const started = Date.now();
  const res = await request(`${BASE}/novelas?page=${n}`);
  const $ = cheerio.load(res.text);
  const items = [];
  $('article').each((i, el) => {
    const link = $(el).find('a[href*="/novela/"]').first().attr('href') || '';
    const m = link.match(/\/novela\/([a-z0-9-]+)/i);
    if (!m) return;
    const img = $(el).find('img').first();
    const title = $(el).find('.data h3, h3').first().text().trim();
    items.push({
      slug: normalizeSlug(m[1]),
      title,
      poster: img.attr('data-src') || img.attr('src') || ''
    });
  });
  const pages = [];
  $('a[href*="/novelas?page="]').each((i, el) => {
    const m = ($(el).attr('href') || '').match(/page=(\d+)/);
    if (m) pages.push(Number(m[1]));
  });
  const out = { page: n, pages: pages.length ? Math.max(...pages) : n, items };
  cacheSet(key, out, CATALOG_TTL_MS);
  log.info('grade', `página ${n} · ${items.length} novela(s) · ${ms(started)}ms`);
  return out;
}

/** Detalhe da novela: sinopse, temporadas e episódios. */
async function novela(slug) {
  const clean = normalizeSlug(slug);
  if (!clean) throw new SourceError('Novela inválida.', 'BAD_REQUEST');
  const key = 'novela:' + clean;
  const hit = cacheGet(key);
  if (hit) return hit;

  const started = Date.now();
  const res = await request(`${BASE}/novela/${clean}`);
  if (res.status === 404) throw new SourceError('Novela não encontrada.', 'NOT_FOUND');
  if (!res.ok) throw new SourceError('Não consegui abrir esta novela agora.', 'UPSTREAM');
  const $ = cheerio.load(res.text);

  const ld = (() => {
    let found = null;
    $('script[type="application/ld+json"]').each((i, el) => {
      const data = asJson($(el).text());
      if (data && data['@type'] === 'TVSeries') found = data;
    });
    return found;
  })();

  const title = String((ld && ld.name) || $('h1').first().text() || clean).trim();
  const poster = String((ld && ld.image) || $('meta[property="og:image"]').attr('content') || '').trim();
  const sinopse = String((ld && ld.description) || $('.sinopse').first().text() || '').trim();

  const seasons = [];
  $('.seasonOption').each((i, el) => {
    const n = Number($(el).attr('data-season'));
    if (n) seasons.push(n);
  });

  const episodes = [];
  $('a.episodio').each((i, el) => {
    const href = $(el).attr('href') || '';
    const m = href.match(/\/episodio\/[a-z0-9-]+-(\d+)x(\d+)/i);
    if (!m) return;
    episodes.push({
      season: Number(m[1]),
      episode: Number(m[2]),
      title: String($(el).attr('data-title') || $(el).find('.episodeNum, .item-title').first().text() || '').trim()
    });
  });

  const bySeason = new Map();
  episodes.forEach((ep) => {
    if (!bySeason.has(ep.season)) bySeason.set(ep.season, []);
    bySeason.get(ep.season).push(ep);
  });

  const seasonList = (seasons.length ? seasons : [...bySeason.keys()]).sort((a, b) => a - b).map((n) => ({
    season: n,
    episodes: (bySeason.get(n) || []).sort((a, b) => a.episode - b.episode)
  }));

  const out = { slug: clean, title, poster, sinopse, seasons: seasonList, totalEpisodes: episodes.length };
  cacheSet(key, out, CATALOG_TTL_MS);
  log.info('novela', `${clean} · ${episodes.length} episódio(s) · ${seasonList.length} temporada(s) · ${ms(started)}ms`);
  return out;
}

/** content_id do episódio (o "active" da página do CDN). */
async function contentId(serieId, season, episode) {
  const url = `${CDN}/serie/${serieId}/${season}/${episode}`;
  const res = await request(url);
  if (!res.ok) throw new SourceError('Episódio não encontrado no NovelasFlix.', 'NOT_FOUND');
  const $ = cheerio.load(res.text);
  let id = Number($('.episodeOption.active').first().attr('data-contentid'));
  if (!id) {
    const all = $('.episodeOption');
    const el = all.eq(Math.max(0, episode - 1));
    id = Number(el.attr('data-contentid'));
  }
  if (!id) throw new SourceError('Episódio sem player no NovelasFlix.', 'NOT_FOUND');
  return id;
}

/** URL do iframe do player a partir da página do episódio. */
async function serieIdFromEpisode(slug, season, episode) {
  const url = `${BASE}/episodio/${slug}-${season}x${episode}`;
  const res = await request(url);
  if (res.status === 404) throw new SourceError('Episódio não encontrado.', 'NOT_FOUND');
  if (!res.ok) throw new SourceError('Não consegui abrir este episódio agora.', 'UPSTREAM');
  const m = res.text.match(/novelascdn\.link\/serie\/(\d+)\//);
  if (!m) throw new SourceError('NovelasFlix sem player para este episódio.', 'NOT_FOUND');
  return Number(m[1]);
}

/** Espera o intervalo mínimo entre resoluções (evita o 429 do site). */
async function pace() {
  const wait = Math.max(0, lastResolveAt + MIN_GAP_MS - Date.now());
  if (wait > 0) await sleep(wait);
  lastResolveAt = Date.now();
}

async function resolveOnce(clean, s, e, audio) {
  if (Date.now() < rateLimitedUntil) {
    const sec = Math.ceil((rateLimitedUntil - Date.now()) / 1000);
    throw new SourceError(`O site de origem pediu uma pausa. Tente de novo em ${sec}s.`, 'RATE_LIMIT', { retryAfterSec: sec });
  }

  const started = Date.now();
  const serieId = await serieIdFromEpisode(clean, s, e);
  await pace();
  const content = await contentId(serieId, s, e);

  const referer = `${CDN}/serie/${serieId}/${s}/${e}`;
  const optRes = await request(`${CDN}/api/options`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: CDN, Referer: referer },
    body: JSON.stringify({ content_id: content, content_type: 2 }),
    accept: 'application/json'
  });
  const optData = asJson(optRes.text);
  const options_ = (optData && Array.isArray(optData.options) ? optData.options : []).filter((o) => o && o.ID);
  if (!options_.length) throw new SourceError('NovelasFlix não liberou nenhum áudio para este episódio.', 'UNAVAILABLE');

  const wanted = audio === 'orig' ? 2 : 1;
  const chosen = options_.find((o) => Number(o.type) === wanted) || options_[0];
  const audioLabel = Number(chosen.type) === 2 ? 'legendado' : 'dublado';
  const audios = options_
    .map((o) => ({ type: Number(o.type), label: Number(o.type) === 2 ? 'Legendado' : 'Dublado' }))
    .filter((o, i, all) => all.findIndex((x) => x.type === o.type) === i);

  const playRes = await request(`${CDN}/api/players`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: CDN, Referer: referer },
    body: JSON.stringify({ content_info: String(content), content_type: '2', video_id: chosen.ID }),
    accept: 'application/json'
  });
  const playData = asJson(playRes.text);
  const videoUrl = playData && playData.video_url;
  if (!videoUrl) throw new SourceError('NovelasFlix não devolveu o player deste episódio.', 'UPSTREAM');

  const embed = await request(videoUrl, { headers: { Referer: `${CDN}/` } });
  if (/<title>\s*Aviso/i.test(embed.text)) {
    throw new SourceError('Episódio indisponível no NovelasFlix.', 'UNAVAILABLE');
  }
  const target = embed.text.match(/window\.location\.href\s*=\s*"([^"]+)"/);
  const playerUrl = target ? target[1] : '';
  const pm = playerUrl.match(/^https?:\/\/([^/]+)\/player\/index\.php\?data=([a-f0-9]{16,64})/i);
  if (!pm) throw new SourceError('NovelasFlix mudou o player (host não reconhecido).', 'CHANGED');

  const playerOrigin = `https://${pm[1]}`;
  const hash = pm[2];
  const masterUrl = `${playerOrigin}/hls/${hash}/master.txt`;

  // Sanidade: a master tem que responder #EXTM3U. O Accept precisa ser */* —
  // com Accept de navegação o player responde "security error".
  const head = await request(masterUrl, { accept: '*/*', headers: { Referer: `${playerOrigin}/` } });
  const playlistOk = head.status === 200 && /#EXTM3U/.test(head.text.trim().slice(0, 64));
  if (!playlistOk && /Aviso/i.test(head.text)) {
    throw new SourceError('Episódio indisponível no NovelasFlix.', 'UNAVAILABLE');
  }
  if (!playlistOk) throw new SourceError('NovelasFlix não entregou a playlist deste episódio.', 'UNAVAILABLE');

  const detail = await novela(clean).catch(() => null);
  const epTitle = `Episódio ${e}`;
  const out = {
    url: masterUrl,
    referer: `${playerOrigin}/`,
    isHls: true,
    provider: 'NovelasFlix',
    audio: audioLabel,
    audioType: Number(chosen.type) === 2 ? 2 : 1,
    audios,
    title: detail ? `${detail.title} — ${epTitle}` : epTitle,
    poster: detail ? detail.poster : '',
    source: pm[1],
    hash,
    fetchedAt: Date.now()
  };
  log.ok('resolver', `${clean} ${s}x${e} · ${audioLabel} · ${pm[1]} · ${ms(started)}ms`, { slug: clean, s, e });
  return out;
}

/**
 * Resolve o HLS de um episódio (com cache de 6 h, dedupe e pausa entre chamadas).
 * @returns {Promise<{url:string, referer:string, isHls:true, title:string, poster:string,
 *   audio:string, audioType:number, audios:{type:number,label:string}[], source:string}>}
 */
async function resolveEpisode(slug, season, episode, options = {}) {
  const clean = normalizeSlug(slug);
  const s = Math.max(1, Number(season) || 1);
  const e = Math.max(1, Number(episode) || 1);
  const audio = options.audio === 'orig' ? 'orig' : 'dub';
  const key = `resolve:${clean}:${s}:${e}:${audio}`;

  const hit = cacheGet(key);
  if (hit) return hit;

  if (inflight.has(key)) return inflight.get(key);

  const job = (async () => {
    const started = Date.now();
    try {
      const out = await resolveOnce(clean, s, e, audio);
      rateLimitedUntil = 0; // o relay (ou o próprio site) voltou a responder
      cacheSet(key, out, RESOLVE_TTL_MS);
      return out;
    } catch (err) {
      if (err.code === 'RATE_LIMIT') {
        if (!rateLimitedUntil || rateLimitedUntil < Date.now()) {
          rateLimitedUntil = Date.now() + RATE_LIMIT_MS;
          log.warn('limite', `o site limitou os pedidos (429) — pausando ${Math.round(RATE_LIMIT_MS / 60000)} min`);
        }
      } else {
        log.err('resolver', `${clean} ${s}x${e}: ${err.message}`, { slug: clean, s, e, code: err.code });
      }
      throw err;
    } finally {
      inflight.delete(key);
      log.info('tempo', `${clean} ${s}x${e} · ${ms(started)}ms`);
    }
  })();

  inflight.set(key, job);
  return job;
}

/** HEAD/GET curto para conferir se a URL entregue (nó ou proxy) abre uma playlist HLS. */
async function checkPlaylist(url, timeoutMs = 6000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': UA, Accept: '*/*', 'Accept-Language': 'pt-BR,pt;q=0.9' },
      redirect: 'follow',
      signal: controller.signal
    });
    const text = res.ok ? (await res.text()).slice(0, 200) : '';
    return { ok: res.ok && /^#EXTM3U/.test(text.trim()), status: res.status };
  } catch (err) {
    return { ok: false, status: 0, error: err.name === 'AbortError' ? 'timeout' : err.message };
  } finally {
    clearTimeout(timer);
  }
}

/** Esquece o cache de um episódio (usado quando o player falha e pede de novo). */
function dropCache(slug, season, episode, audio) {
  const clean = normalizeSlug(slug);
  const key = `resolve:${clean}:${Math.max(1, Number(season) || 1)}:${Math.max(1, Number(episode) || 1)}:${audio === 'orig' ? 'orig' : 'dub'}`;
  cache.delete(key);
}

function rateLimitState() {
  return { until: rateLimitedUntil, seconds: Math.max(0, Math.ceil((rateLimitedUntil - Date.now()) / 1000)) };
}

module.exports = {
  BASE,
  CDN,
  SourceError,
  search,
  list,
  novela,
  resolveEpisode,
  checkPlaylist,
  dropCache,
  normalizeSlug,
  rateLimitState,
  _cache: cache
};
