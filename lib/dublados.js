'use strict';

/**
 * Aba "Dublados" — filmes dublados do RedeCanais (/filme/<slug>/), em teste.
 *
 * Catálogo: TMDB (popular, pt-BR) — o app já tem os pôsteres e o ano; o RedeCanais
 * não tem lista acessível (a grade é montada por JS e a busca /search/ leva 403).
 *
 * Para o filme escolhido:
 *   1) adivinha o slug (título pt-BR/original/inglês, com/sem artigo, com/sem ano);
 *   2) GET /filme/<slug>/ (responde 200 até de datacenter) -> data-post + data-nume;
 *   3) API do tema Dooplay: /wp-json/dooplayer/v1/<post>/movie/<n> -> 6 embed_url,
 *      todos por id do TMDB; o 6º é o vidsrc.sh com ds_lang=pob (dublado).
 *
 * Os players são iframes de terceiros (Turnstile no SuperFlix, token preso ao IP no
 * vidsrc.sh, proxy HLS do mgeb devolvendo HTML). Por isso, nesta primeira versão, a
 * aba TOCA O EMBED dentro do painel (como o "Outras fontes" já faz) e mantém a
 * extração pronta para quando uma fonte abrir.
 */

const tmdb = require('./tmdbLite');
const websearch = require('./websearch');
const { fetchSmart } = require('./extractFetch');
const { edgeUrl, edgeEnabled, canUseEdge } = require('./edgeMedia');
const log = require('./novelasLog');

const BASE = String(process.env.REDECANAIS_BASE || 'https://www18.redecanais.in').replace(/\/+$/, '');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const TIMEOUT_MS = 12000;
const SERVERS_TTL_MS = 10 * 60 * 1000;
const STREAM_TTL_MS = 20 * 60 * 1000;
const streamCache = new Map();

/** Extrator do Vidsrc (o player do redecanais que toca): devolve o HLS já descriptografado. */
function vidsrcModule() {
  try { return require('../adproxy/lib/vidsrc'); } catch (err) { return null; }
}

async function extractStream(id, option = 0) {
  const key = `${id}:${option}`;
  const hit = streamCache.get(key);
  if (hit && hit.until > Date.now()) return hit.value;
  const mod = vidsrcModule();
  if (!mod) throw new Error('extrator do Vidsrc não está neste servidor');
  const found = await mod.resolveVidsrc({ id: String(id), type: 'movie', dsLang: 'pob,pt,en' });
  const urls = (found && found.urls) || [];
  if (!urls.length) throw new Error('nenhuma playlist no Vidsrc');
  const url = urls[Math.min(Math.max(0, Number(option) || 0), urls.length - 1)];
  const value = {
    url,
    referer: 'https://stellarconductornexus.com/',
    title: found.title || '',
    options: urls.length
  };
  streamCache.set(key, { value, until: Date.now() + STREAM_TTL_MS });
  log.info('dub', `vidsrc ${id} · playlist extraída (${urls.length} opção(ões))`);
  return value;
}
const serversCache = new Map();
const webCache = new Map();

// A API do Dooplay limita (429 / "error code: 1015") quando leva rajada. Um ritmo global
// e uma pausa quando o limite aparece evitam a aba inteira ficar sem servidores.
let lastApiAt = 0;
let apiLimitedUntil = 0;
let lastFilmFail = null;
let lastFailVia = '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function apiPace() {
  if (apiLimitedUntil > Date.now()) return false;
  const wait = Math.max(0, 800 - (Date.now() - lastApiAt));
  if (wait) await sleep(wait);
  lastApiAt = Date.now();
  return true;
}

function normTitle(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Variações de slug do Dooplay (mesma ideia do lib/websearch.js). */
function slugVariants(names, year) {
  const out = [];
  const push = (s) => { const v = normTitle(s).replace(/ /g, '-'); if (v && !out.includes(v)) out.push(v); };
  for (const name of names.filter(Boolean)) {
    const base = normTitle(name);
    if (!base) continue;
    push(base);
    push(base.replace(/^(o|a|os|as|um|uma|the|an)\s+/, ''));
    if (year) { push(`${base} ${year}`); push(`${base.replace(/^(o|a|os|as|um|uma|the|an)\s+/, '')} ${year}`); }
  }
  return out;
}

/**
 * Busca com a cadeia do projeto (direto → relay residencial → Worker). No Render o direto
 * leva 403/desafio do Cloudflare; o Worker passa (medido: página, API do Dooplay e as
 * páginas de "outras fontes" respondem 200 por ele).
 */
async function fetchText(url, referer) {
  // A BORDA (Worker /m/<token>) passa pelo Cloudflare do redecanais de onde o relay normal
  // leva 403 — é o caminho que funciona no Render. Cai para direto/relay se a borda falhar.
  if (edgeEnabled() && canUseEdge(url)) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
      const res = await fetch(edgeUrl({
        url,
        headers: {
          'User-Agent': UA,
          Accept: 'text/html,application/json;q=0.9,*/*;q=0.8',
          'Accept-Language': 'pt-BR,pt;q=0.9',
          ...(referer ? { Referer: referer } : {})
        }
      }), { signal: controller.signal });
      clearTimeout(timer);
      const text = await res.text();
      if (res.ok) return { ok: true, status: res.status, text, via: 'edge' };
      lastFailVia = 'edge:' + res.status;
    } catch (err) { lastFailVia = 'edge:erro'; }
  }

  const res = await fetchSmart(url, {
    timeoutMs: TIMEOUT_MS,
    headers: {
      'User-Agent': UA,
      Accept: 'text/html,application/json;q=0.9,*/*;q=0.8',
      'Accept-Language': 'pt-BR,pt;q=0.9',
      ...(referer ? { Referer: referer } : {})
    }
  });
  return { ok: Boolean(res && res.ok), status: (res && res.status) || 0, text: (res && res.text) || '', via: (res && res.via) || 'nenhum' };
}

function parseFilmPage(html) {
  const text = String(html || '');
  const post = (/data-post=["'](\d+)["']/.exec(text) || [])[1] || '';
  const numes = [...new Set([...text.matchAll(/data-nume=["'](\d+)["']/g)].map((m) => m[1]))];
  const rawTitle = (text.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '';
  const title = rawTitle.replace(/^Assistir\s+/i, '').replace(/\s*-\s*RedeCanais.*$/i, '').trim();
  const year = Number((rawTitle.match(/\(((?:19|20)\d{2})\)/) || [])[1]) || 0;
  const poster = (text.match(/og:image" content="([^"]+)"/) || [])[1] || '';
  const sinopse = (text.match(/name="description" content="([^"]+)"/) || [])[1] || '';
  // Rótulos do próprio site: "Servidor BR 1 [Mais Completo]" … "Servidor EUA (CC para Legendas)".
  const labels = {};
  for (const m of text.matchAll(/id=['"]player-option-(\d+)['"][\s\S]{0,400}?<span class=['"]title['"]>([^<]+)<\/span>/g)) {
    labels[m[1]] = m[2].replace(/[▶️\u25b6\ufe0f]/g, '').trim();
  }
  return { post, numes, title, year, poster, sinopse, labels };
}

async function filmPage(slug) {
  const url = `${BASE}/filme/${slug}/`;
  const res = await fetchText(url, `${BASE}/`);
  if (!res.ok) { lastFilmFail = { slug, status: res.status, via: res.via }; return null; }
  log.info('dub', `página ${slug} via ${res.via}`);
  const info = parseFilmPage(res.text);
  return info.post ? { slug, url, ...info } : null;
}

/** 6 servidores do Dooplay, devagar (a API responde 429/1015 em rajada). */
async function serversOf(film) {
  const hit = serversCache.get(film.url);
  if (hit && Date.now() - hit.at < SERVERS_TTL_MS) return hit.servers;
  const servers = [];
  const numes = film.numes.slice(0, 6);
  for (let i = 0; i < numes.length; i += 1) {
    if (!(await apiPace())) break;
    const api = `${BASE}/wp-json/dooplayer/v1/${film.post}/movie/${numes[i]}`;
    let res = await fetchText(api, film.url);
    if (res.status === 429 || /1015/i.test(res.text)) {
      // Uma segunda chance depois de uma pausa; se insistir, para por 3 min.
      await sleep(2500);
      res = await fetchText(api, film.url);
      if (res.status === 429 || /1015/i.test(res.text)) {
        apiLimitedUntil = Date.now() + 3 * 60 * 1000;
        log.warn('dub', 'API do Dooplay limitou (1015); pausando 3 min');
        break;
      }
    }
    if (!res.ok) continue;
    try {
      const data = JSON.parse(res.text);
      if (data && data.embed_url) {
        const siteLabel = film.labels && film.labels[numes[i]] ? film.labels[numes[i]] : '';
        const label = siteLabel || ('Servidor ' + numes[i]);
        // O rótulo do site manda: "Servidor BR n" é dublado; "Servidor EUA (CC...)" é legendado.
        const dubbed = siteLabel
          ? /\bBR\b|dublado/i.test(siteLabel)
          : /ds_lang=[^&]*(pob|pt)/i.test(String(data.embed_url));
        servers.push({
          n: numes[i],
          label,
          url: String(data.embed_url),
          dub: dubbed
        });
      }
    } catch (err) { /* servidor sem resposta */ }
  }
  if (servers.length) serversCache.set(film.url, { servers, at: Date.now() });
  return servers;
}

function hostOf(url) {
  try { return new URL(url).host.replace(/^www\./, ''); } catch (err) { return ''; }
}

// Sites que nunca são fonte de filme (marketing, rede social, loja, trailer).
const BAD_HOST = /(^|\.)(youtube|youtu|facebook|instagram|tiktok|twitter|x|google|gstatic|marketup|mercadolivre|amazon|shopee|spotify|vimeo|dailymotion|blogspot|wordpress|medium|linkedin|pinterest)\b/i;
const MEDIA_EXT = /\.(mp4|m3u8|webm)(\?|$)/i;

function pageMatches(page, title) {
  if (!page || !page.title) return false;
  return websearch.matchesTitle({ title: page.title }, title);
}

/**
 * Busca simples (DDG/Bing) com a cadeia de relays, para quando o motor do websearch
 * não devolve nada. Sonda as páginas e tira data-url/iframe/mídia.
 */
async function simpleWeb(title, year) {
  const q = encodeURIComponent(`assistir ${title} online grátis dublado${year ? ' ' + year : ''}`);
  const engines = [
    ['ddg', `https://html.duckduckgo.com/html/?q=${q}`, websearch.parseDdg],
    ['bing', `https://www.bing.com/search?q=${q}&setlang=pt-BR&cc=BR`, websearch.parseBing]
  ];
  const links = [];
  for (const [name, url, parse] of engines) {
    const res = await fetchText(url);
    if (!res.ok) { log.warn('dub', `${name} HTTP ${res.status} (${res.via})`); continue; }
    let items = [];
    try { items = parse(res.text) || []; } catch (err) { items = []; }
    log.info('dub', `${name} · ${items.length} link(s) (${res.via})`);
    for (const item of items) if (/^https?:/i.test(item.url)) links.push(item);
  }
  const uniq = [...new Map(links.map((i) => [i.url, i])).values()].slice(0, 8);
  const out = [];
  for (const item of uniq) {
    if (BAD_HOST.test(hostOf(item.url))) continue;
    const page = await websearch.probePage(item.url);
    if (!pageMatches(page, title)) continue;
    const site = hostOf(item.url);
    for (const o of page.options || []) out.push({ site, url: o.url, label: o.label || 'Canal', audio: o.audio || '', kind: 'iframe' });
    for (const f of page.iframes || []) { if (!BAD_HOST.test(hostOf(f))) out.push({ site, url: f, label: 'Player', audio: '', kind: 'iframe' }); }
    for (const st of page.streams || []) { if (MEDIA_EXT.test(st)) out.push({ site, url: st, label: 'Vídeo direto', audio: '', kind: 'media' }); }
  }
  return out;
}

/**
 * Outras fontes: busca na web ("assistir <título> online grátis dublado") e devolve o que
 * as páginas entregam para tocar (data-url dublado/legendado, iframe, m3u8/mp4).
 */
async function webSources({ id, title, year }) {
  const key = `${id}|${normTitle(title)}|${year}`;
  const hit = webCache.get(key);
  if (hit && hit.until > Date.now()) return hit.value;

  const found = await websearch.find({ id, title, year, type: 'movie' });
  const out = [];
  const push = (site, url, label, audio, kind) => {
    if (!url || out.some((x) => x.url === url)) return;
    out.push({ site, url, label, audio: audio || '', kind: kind || 'iframe' });
  };
  // O próprio websearch já tentou o RedeCanais (outro domínio/cache): aproveita os servidores dele.
  for (const site of found.sites || []) {
    if (site.site !== 'redecanais' || !site.ok) continue;
    for (const srv of site.servers || []) {
      push('redecanais', srv.url, 'RedeCanais · ' + (srv.label || 'Servidor'), srv.audio || 'dublado', 'iframe');
    }
  }
  for (const r of found.results || []) {
    const p = r.page || {};
    if (!p.ok || BAD_HOST.test(hostOf(r.url))) continue;
    // Só entra página que fala do filme (senão vira "marketup.com · vídeo direto").
    if (!pageMatches(p, title)) continue;
    const site = hostOf(r.url);
    for (const o of p.options || []) push(site, o.url, o.label, o.audio, 'iframe');
    for (const f of p.iframes || []) { if (!BAD_HOST.test(hostOf(f))) push(site, f, 'Player', '', 'iframe'); }
    for (const st of p.streams || []) { if (MEDIA_EXT.test(st)) push(site, st, 'Vídeo direto', '', 'media'); }
  }
  if (!out.length) {
    log.warn('dub', 'motor do websearch sem resultados; tentando busca simples');
    for (const src of await simpleWeb(title, year)) push(src.site, src.url, src.label, src.audio, src.kind);
  }
  out.sort((a, b) => (b.audio === 'dublado') - (a.audio === 'dublado'));
  const value = out.slice(0, 12);
  webCache.set(key, { value, until: Date.now() + 10 * 60 * 1000 });
  log.info('dub', `busca web "${title}" · ${value.length} fonte(s)`);
  return value;
}

/**
 * Abre um link do RedeCanais colado pelo admin (ex.: .../filme/megamente/).
 * Usa o slug do link, mas busca na BASE configurada (os espelhos mudam).
 */
async function resolveUrl(raw) {
  let slug = '';
  try {
    const u = new URL(String(raw || '').trim());
    if (!/(^|\.)redecanais\.[a-z.]+$/i.test(u.hostname)) return { ok: false, error: 'Link do RedeCanais inválido.' };
    slug = (u.pathname.match(/\/filme\/([a-z0-9-]+)/i) || [])[1] || '';
  } catch (err) {
    return { ok: false, error: 'Link do RedeCanais inválido.' };
  }
  if (!slug) return { ok: false, error: 'O link precisa ser de um filme (/filme/<slug>/).' };

  const film = await filmPage(slug);
  if (!film) return { ok: false, error: 'Página não encontrada no RedeCanais (veja os Logs: direto/worker).' };
  const servers = await serversOf(film);
  log.info('dub', `link ${slug} · ${film.title} · ${servers.length} servidor(es)`);
  if (!servers.length) return { ok: false, error: 'Esta página não devolveu servidores.' };
  // O id do TMDB sai das próprias URLs dos servidores (…/filme/38055), necessário para extrair.
  const tmdbId = (servers.map((s) => (s.url.match(/\/(\d{3,})\b/) || [])[1]).find(Boolean)) || 0;
  return { ok: true, id: Number(tmdbId), film: film.url, title: film.title, year: film.year, poster: film.poster, sinopse: film.sinopse, servers };
}

/**
 * Acha o filme no RedeCanais pelo título/ano e devolve os servidores.
 * @returns {Promise<{ok:boolean, film?:string, servers?:Array, error?:string}>}
 */
async function resolve({ id, title, year }) {
  const names = [title];
  try {
    const alt = await tmdb.altTitles(id);
    names.push(...alt);
  } catch (err) { /* TMDB opcional */ }
  const slugs = slugVariants([...new Set(names.filter(Boolean))], year);
  if (!slugs.length) return { ok: false, error: 'Filme sem título para procurar.' };

  for (const slug of slugs.slice(0, 8)) {
    const film = await filmPage(slug);
    if (!film) continue;
    if (year && film.year && Math.abs(film.year - Number(year)) > 1) continue;
    const servers = await serversOf(film);
    if (!servers.length) continue;
    log.info('dub', `redecanais ${film.title} (${film.year}) · ${servers.length} servidor(es)`);
    return { ok: true, film: film.url, title: film.title, year: film.year, poster: film.poster, servers };
  }
  const fail = lastFilmFail || {};
  const detail = fail.status ? `HTTP ${fail.status} via ${fail.via || '?'}` : 'sem resposta';
  log.warn('dub', `"${title}" (${year}) não achou a página no RedeCanais (${detail})`);
  return { ok: false, error: `Não encontrei o filme no RedeCanais (${detail}).` };
}

module.exports = { resolve, resolveUrl, webSources, extractStream, slugVariants, parseFilmPage, BASE, _cache: serversCache };
