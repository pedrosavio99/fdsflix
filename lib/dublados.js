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
const log = require('./novelasLog');

const BASE = String(process.env.REDECANAIS_BASE || 'https://www18.redecanais.in').replace(/\/+$/, '');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const TIMEOUT_MS = 12000;
const SERVERS_TTL_MS = 10 * 60 * 1000;
const serversCache = new Map();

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

async function fetchText(url, referer) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': UA,
        Accept: 'text/html,application/json;q=0.9,*/*;q=0.8',
        'Accept-Language': 'pt-BR,pt;q=0.9',
        ...(referer ? { Referer: referer } : {})
      },
      redirect: 'follow',
      signal: controller.signal
    });
    return { ok: res.ok, status: res.status, text: await res.text() };
  } catch (err) {
    return { ok: false, status: 0, text: '', error: err.name === 'AbortError' ? 'timeout' : err.message };
  } finally {
    clearTimeout(timer);
  }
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
  if (!res.ok) return null;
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
    if (i) await new Promise((r) => setTimeout(r, 250));
    const api = `${BASE}/wp-json/dooplayer/v1/${film.post}/movie/${numes[i]}`;
    const res = await fetchText(api, film.url);
    if (res.status === 429 || /1015/i.test(res.text)) break;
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
  if (!film) return { ok: false, error: 'Página não encontrada no RedeCanais.' };
  const servers = await serversOf(film);
  log.info('dub', `link ${slug} · ${film.title} · ${servers.length} servidor(es)`);
  if (!servers.length) return { ok: false, error: 'Esta página não devolveu servidores.' };
  return { ok: true, film: film.url, title: film.title, year: film.year, poster: film.poster, sinopse: film.sinopse, servers };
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
  log.warn('dub', `sem servidores para "${title}" (${year})`);
  return { ok: false, error: 'Este filme não foi encontrado no RedeCanais.' };
}

module.exports = { resolve, resolveUrl, slugVariants, parseFilmPage, BASE, _cache: serversCache };
