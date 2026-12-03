'use strict';

/**
 * Cliente TMDB mínimo para a aba Novelas/Dublados (o server.js tem o dele, mas
 * estes módulos não podem importar o server). Sem TMDB_API_KEY devolve vazio.
 */

const KEY = String(process.env.TMDB_API_KEY || '').trim();
const BASE = 'https://api.themoviedb.org/3';
const LANG = 'pt-BR';
const cache = new Map();

function enabled() {
  return Boolean(KEY);
}

async function get(pathname) {
  if (!KEY) return null;
  const hit = cache.get(pathname);
  if (hit && hit.until > Date.now()) return hit.value;
  const url = `${BASE}${pathname}${pathname.includes('?') ? '&' : '?'}api_key=${KEY}&language=${LANG}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;
    const data = await res.json();
    cache.set(pathname, { value: data, until: Date.now() + 10 * 60 * 1000 });
    return data;
  } catch (err) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function mapMovie(item) {
  return {
    id: Number(item.id),
    title: String(item.title || item.name || '').trim(),
    poster: item.poster_path ? `https://image.tmdb.org/t/p/w342${item.poster_path}` : '',
    year: Number(String(item.release_date || item.first_air_date || '').slice(0, 4)) || 0,
    overview: String(item.overview || '').trim()
  };
}

/** Populares (pt-BR) para a grade. */
async function popular(page = 1) {
  const n = Math.max(1, Math.min(20, Number(page) || 1));
  const data = await get(`/movie/popular?page=${n}&region=BR`);
  const items = (data && Array.isArray(data.results) ? data.results : []).map(mapMovie).filter((m) => m.id);
  return { page: n, items, hasMore: Boolean(data && n < (data.total_pages || 1)) };
}

/** Títulos alternativos (pt-BR + original) para adivinhar o slug do site. */
async function altTitles(id) {
  const n = Number(id);
  if (!n) return [];
  const data = await get(`/movie/${n}/alternative_titles`);
  const out = [];
  if (data) {
    for (const t of data.titles || []) {
      if (/^(BR|PT|US)$/i.test(t.iso_3166_1 || '') && t.title) out.push(t.title);
    }
    if (data.titles && data.titles[0] && data.titles[0].title) out.push(data.titles[0].title);
  }
  const main = await get(`/movie/${n}`);
  if (main) out.push(main.title, main.original_title);
  return [...new Set(out.filter(Boolean))].slice(0, 6);
}

module.exports = { enabled, get, popular, altTitles, mapMovie };
