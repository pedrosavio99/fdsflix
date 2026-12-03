'use strict';

/**
 * Entrega da mídia do NovelasFlix pela BORDA (Cloudflare Worker, o mesmo do relay).
 *
 * Por que existe: os nós do AdFallback do dono são antigos (sem MEDIA_PROXY) e NÃO
 * podem ser mexidos. O caminho compat (/_adshield/r/) não manda CORS, então o
 * hls.js no navegador nunca abriria a playlist.
 *
 * A borda resolve isso: o Render só ASSINA tokens (`edgeMedia.edgeUrl`), monta uma
 * playlist pequena e o Worker busca os segmentos direto no CDN com o Referer que o
 * navegador não consegue mandar. Cada segmento vira uma URL <worker>/m/<token> com
 * `Access-Control-Allow-Origin: *`. Resultado: 0 byte de vídeo no Render e nenhum
 * nó novo para subir.
 *
 * O que o servidor faz aqui:
 *   1) busca a master do player (com Referer);
 *   2) escolhe a melhor variante (BANDWIDTH);
 *   3) busca a playlist de mídia;
 *   4) reescreve cada URI (segmento e chave/map) para a borda;
 *   5) guarda o texto num token opaco e devolve /api/novelas/playlist?t=...
 *
 * O token dos segmentos expira em 6 h; `/api/novelas/stream?nocache=1` refaz tudo.
 */

const registry = require('./registry');
const { edgeUrl, edgeEnabled, canUseEdge } = require('./edgeMedia');
const log = require('./novelasLog');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const TTL_MS = 6 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 12000;

async function fetchText(url, referer) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': UA,
        Accept: '*/*',
        'Accept-Language': 'pt-BR,pt;q=0.9',
        ...(referer ? { Referer: referer } : {})
      },
      redirect: 'follow',
      signal: controller.signal
    });
    const text = await res.text();
    return { ok: res.ok, status: res.status, text };
  } catch (err) {
    return { ok: false, status: 0, text: '', error: err.name === 'AbortError' ? 'timeout' : err.message };
  } finally {
    clearTimeout(timer);
  }
}

/** Melhor variante da master (maior BANDWIDTH). */
function pickVariant(text, baseUrl) {
  const lines = text.split(/\r?\n/);
  let best = null;
  for (let i = 0; i < lines.length; i++) {
    if (!/^#EXT-X-STREAM-INF/i.test(lines[i].trim())) continue;
    const bw = Number((lines[i].match(/BANDWIDTH=(\d+)/i) || [])[1] || 0);
    let j = i + 1;
    while (j < lines.length && (!lines[j].trim() || lines[j].trim().startsWith('#'))) j++;
    const uri = j < lines.length ? lines[j].trim() : '';
    if (!uri) continue;
    let abs;
    try { abs = new URL(uri, baseUrl).toString(); } catch (err) { continue; }
    if (!best || bw > best.bw) best = { bw, url: abs };
  }
  return best ? best.url : null;
}

function edgeFor(uri, baseUrl, referer) {
  let abs;
  try { abs = new URL(uri, baseUrl); } catch (err) { return uri; }
  if (!/^https?:$/.test(abs.protocol)) return uri;
  const href = abs.toString();
  if (!canUseEdge(href)) return uri; // a borda só busca https público
  return edgeUrl({ url: href, headers: { Referer: referer, 'User-Agent': UA }, root: '' });
}

/** Reescreve as URIs da playlist de mídia para a borda. */
function rewrite(text, baseUrl, referer) {
  let segments = 0;
  const out = text.split(/\r?\n/).map((line) => {
    const trimmed = line.trim();
    if (!trimmed) return line;
    if (trimmed.startsWith('#')) {
      return line.replace(/URI="([^"]+)"/g, (all, uri) => `URI="${edgeFor(uri, baseUrl, referer)}"`);
    }
    segments += 1;
    return edgeFor(trimmed, baseUrl, referer);
  }).join('\n');
  return { text: out, segments };
}

/**
 * Monta a playlist pela borda.
 * @returns {Promise<{ok:boolean, id?:string, segments?:number, error?:string}>}
 */
async function create(masterUrl, referer) {
  if (!edgeEnabled()) return { ok: false, error: 'borda desligada (sem VIDEO_RELAY_URL/KEY)' };
  if (!canUseEdge(masterUrl)) return { ok: false, error: 'URL de mídia fora do alcance da borda' };

  const master = await fetchText(masterUrl, referer);
  if (!master.ok || !/^#EXTM3U/.test(master.text.trim())) {
    return { ok: false, error: `master HTTP ${master.status}` };
  }

  const variantUrl = pickVariant(master.text, masterUrl);
  const media = variantUrl ? await fetchText(variantUrl, referer) : master;
  if (!media.ok || !/^#EXTM3U/.test(media.text.trim())) {
    return { ok: false, error: `playlist HTTP ${media.status}` };
  }

  const base = variantUrl || masterUrl;
  const done = rewrite(media.text, base, referer);
  if (!done.segments) return { ok: false, error: 'playlist sem segmentos' };

  const id = registry.register('novelas-pl', { text: done.text }, TTL_MS);
  log.info('borda', `${done.segments} segmento(s) assinado(s) para ${new URL(masterUrl).host}`);
  return { ok: true, id, segments: done.segments };
}

function resolve(token) {
  return registry.resolve('novelas-pl', String(token || ''));
}

module.exports = { create, resolve, pickVariant, rewrite, _edgeFor: edgeFor };
