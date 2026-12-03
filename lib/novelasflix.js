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
 */

const cheerio = require('cheerio');

const BASE = 'https://novelasflix.lol';
const CDN = 'https://novelascdn.link';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const TIMEOUT_MS = 15000;

const cache = new Map();
const CACHE_MAX = 300;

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

async function request(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs || TIMEOUT_MS);
  try {
    const res = await fetch(url, {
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
    return { ok: res.ok, status: res.status, text, headers: res.headers };
  } finally {
    clearTimeout(timer);
  }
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
  const res = await request(`${BASE}/api/search?search=${encodeURIComponent(q)}`, { accept: 'application/json' });
  const data = asJson(res.text);
  const items = (data && Array.isArray(data.data) ? data.data : []).map((item) => ({
    id: Number(item.id) || null,
    slug: normalizeSlug(item.slug),
    title: String(item.title || '').trim(),
    poster: String(item.poster || '').trim(),
    sinopse: String(item.sinopse || '').trim()
  })).filter((item) => item.slug);
  cacheSet(key, items, 5 * 60 * 1000);
  return items;
}

/** Grade de novelas (/novelas?page=N). */
async function list(page = 1) {
  const n = Math.max(1, Math.min(30, Number(page) || 1));
  const key = 'list:' + n;
  const hit = cacheGet(key);
  if (hit) return hit;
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
  cacheSet(key, out, 10 * 60 * 1000);
  return out;
}

/** Detalhe da novela: sinopse, temporadas e episódios. */
async function novela(slug) {
  const clean = normalizeSlug(slug);
  if (!clean) throw new Error('Novela inválida.');
  const key = 'novela:' + clean;
  const hit = cacheGet(key);
  if (hit) return hit;

  const res = await request(`${BASE}/novela/${clean}`);
  if (!res.ok) throw Object.assign(new Error('Novela não encontrada.'), { status: res.status });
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
  cacheSet(key, out, 10 * 60 * 1000);
  return out;
}

/** content_id do episódio (o "active" da página do CDN). */
async function contentId(serieId, season, episode) {
  const url = `${CDN}/serie/${serieId}/${season}/${episode}`;
  const res = await request(url);
  if (!res.ok) throw new Error('Episódio não encontrado no NovelasFlix.');
  const $ = cheerio.load(res.text);
  let id = Number($('.episodeOption.active').first().attr('data-contentid'));
  if (!id) {
    const all = $('.episodeOption');
    const el = all.eq(Math.max(0, episode - 1));
    id = Number(el.attr('data-contentid'));
  }
  if (!id) throw new Error('Episódio sem player no NovelasFlix.');
  return id;
}

/** URL do iframe do player a partir da página do episódio. */
async function serieIdFromEpisode(slug, season, episode) {
  const url = `${BASE}/episodio/${slug}-${season}x${episode}`;
  const res = await request(url);
  if (!res.ok) throw Object.assign(new Error('Episódio não encontrado.'), { status: res.status });
  const m = res.text.match(/novelascdn\.link\/serie\/(\d+)\//);
  if (!m) throw new Error('NovelasFlix sem player para este episódio.');
  return Number(m[1]);
}

/**
 * Resolve o HLS de um episódio.
 * @returns {Promise<{url:string, referer:string, isHls:true, title:string, poster:string, audio:string, source:string}>}
 */
async function resolveEpisode(slug, season, episode, options = {}) {
  const clean = normalizeSlug(slug);
  const s = Math.max(1, Number(season) || 1);
  const e = Math.max(1, Number(episode) || 1);
  const audio = options.audio === 'orig' ? 'orig' : 'dub';
  const key = `resolve:${clean}:${s}:${e}:${audio}`;
  const hit = cacheGet(key);
  if (hit) return hit;

  const serieId = await serieIdFromEpisode(clean, s, e);
  const content = await contentId(serieId, s, e);

  const optRes = await request(`${CDN}/api/options`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: CDN, Referer: `${CDN}/serie/${serieId}/${s}/${e}` },
    body: JSON.stringify({ content_id: content, content_type: 2 }),
    accept: 'application/json'
  });
  const optData = asJson(optRes.text);
  const options_ = (optData && Array.isArray(optData.options) ? optData.options : []).filter((o) => o && o.ID);
  if (!options_.length) throw new Error('NovelasFlix não liberou nenhum áudio para este episódio.');

  const wanted = audio === 'orig' ? 2 : 1;
  const chosen = options_.find((o) => Number(o.type) === wanted) || options_[0];
  const audioLabel = Number(chosen.type) === 2 ? 'legendado' : 'dublado';

  const playRes = await request(`${CDN}/api/players`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: CDN, Referer: `${CDN}/serie/${serieId}/${s}/${e}` },
    body: JSON.stringify({ content_info: String(content), content_type: '2', video_id: chosen.ID }),
    accept: 'application/json'
  });
  const playData = asJson(playRes.text);
  const videoUrl = playData && playData.video_url;
  if (!videoUrl) throw new Error('NovelasFlix não devolveu o player deste episódio.');

  const embed = await request(videoUrl, { headers: { Referer: `${CDN}/` } });
  const target = embed.text.match(/window\.location\.href\s*=\s*"([^"]+)"/);
  const playerUrl = target ? target[1] : '';
  const pm = playerUrl.match(/^https?:\/\/([^/]+)\/player\/index\.php\?data=([a-f0-9]{16,64})/i);
  if (!pm) throw new Error('NovelasFlix mudou o player (host não reconhecido).');

  const playerOrigin = `https://${pm[1]}`;
  const hash = pm[2];
  const masterUrl = `${playerOrigin}/hls/${hash}/master.txt`;

  // Sanidade: a master tem que responder #EXTM3U (o host às vezes troca de nome).
  const head = await request(masterUrl, { accept: '*/*', headers: { Referer: `${playerOrigin}/` } });
  if (!head.ok || !/^#EXTM3U/.test(head.text.trim())) {
    throw new Error('NovelasFlix não entregou a playlist deste episódio.');
  }

  const detail = await novela(clean).catch(() => null);
  const epTitle = `Episódio ${e}`;
  const out = {
    url: masterUrl,
    referer: `${playerOrigin}/`,
    isHls: true,
    provider: 'NovelasFlix',
    audio: audioLabel,
    audioType: Number(chosen.type) === 2 ? 2 : 1,
    title: detail ? `${detail.title} — ${epTitle}` : epTitle,
    poster: detail ? detail.poster : '',
    source: playerOrigin,
    hash
  };
  cacheSet(key, out, 8 * 60 * 1000);
  return out;
}

module.exports = {
  BASE,
  CDN,
  search,
  list,
  novela,
  resolveEpisode,
  normalizeSlug,
  _cache: cache
};
