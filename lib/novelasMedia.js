'use strict';

/**
 * Entrega local (Render) da mídia do NovelasFlix — só como RESERVA.
 *
 * O caminho normal é o nó do adproxy (`media/prepare`): o navegador busca playlist
 * e segmentos direto no nó, sem gastar a banda do Render. Este módulo existe para
 * quando nenhum nó responde (dev, ou AdFallback desligado): assina a URL num token
 * opaco, busca com o Referer do player, reescreve as playlists e repassa os bytes.
 *
 * Como no /api/hls-proxy, quem decide se pode gastar a banda do Render é o
 * `blockRenderVideo` do server.js (ALLOW_RENDER_VIDEO). Sem isso a rota recusa.
 */

const { Readable } = require('stream');
const registry = require('./registry');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const TTL_MS = 3 * 60 * 60 * 1000;

function register(url, referer, options = {}) {
  return registry.register('novelas', { url, referer: referer || '', renderOk: options.renderOk !== false }, TTL_MS);
}

function safeTarget(raw) {
  let u;
  try { u = new URL(raw); } catch (err) { return null; }
  if (u.protocol !== 'https:') return null;
  const host = u.hostname.toLowerCase();
  if (!host.includes('.') || host === 'localhost') return null;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':')) return null;
  return u.toString();
}

function publicBase(req) {
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.get('host') || '').trim();
  return `${proto === 'http' ? 'http' : 'https'}://${host}`;
}

function proxyUrl(req, url, referer) {
  const token = register(url, referer);
  return `${publicBase(req)}/api/novelas/media?t=${encodeURIComponent(token)}`;
}

/** Reescreve as URIs da playlist (linhas soltas, EXT-X-KEY/MAP/MEDIA) para o proxy. */
function rewritePlaylist(text, baseUrl, req, referer) {
  const mapped = new Map();
  // Playlists que carregam o token na query (ex.: Vidsrc) exigem o MESMO token em cada
  // filho; a resolução de URL relativa descarta a query do pai, então recolocamos.
  let inheritToken = '';
  try { inheritToken = new URL(baseUrl).searchParams.get('token') || ''; } catch (err) { inheritToken = ''; }

  const toProxy = (raw) => {
    if (!raw) return raw;
    let abs;
    try { abs = new URL(raw, baseUrl); } catch (err) { return raw; }
    if (abs.protocol !== 'https:') return raw;
    if (inheritToken && !abs.searchParams.has('token')) abs.searchParams.set('token', inheritToken);
    const key = abs.toString();
    if (!mapped.has(key)) mapped.set(key, proxyUrl(req, key, referer));
    return mapped.get(key);
  };

  return text.split(/\r?\n/).map((line) => {
    const trimmed = line.trim();
    if (!trimmed) return line;
    if (trimmed.startsWith('#')) {
      return line.replace(/URI="([^"]+)"/g, (all, uri) => `URI="${toProxy(uri)}"`);
    }
    return toProxy(trimmed);
  }).join('\n');
}

function copyHeaders(upstream, res) {
  const ct = upstream.headers.get('content-type');
  if (ct) res.setHeader('Content-Type', ct);
  const len = upstream.headers.get('content-length');
  if (len) res.setHeader('Content-Length', len);
  const range = upstream.headers.get('content-range');
  if (range) res.setHeader('Content-Range', range);
  const ranges = upstream.headers.get('accept-ranges');
  if (ranges) res.setHeader('Accept-Ranges', ranges);
}

async function serve(req, res) {
  const entry = registry.resolve('novelas', String(req.query.t || ''));
  if (!entry) return res.status(404).json({ error: 'Sessão de vídeo expirada. Recarregue o episódio.' });
  const target = safeTarget(entry.url);
  if (!target) return res.status(403).json({ error: 'Origem não permitida.' });
  // A reserva local gasta banda do Render: só vale para token emitido quando isso era permitido
  // (ALLOW_RENDER_VIDEO=1) ou quando quem pediu é o administrador.
  if (!entry.renderOk) return res.status(403).json({ error: 'Esta fonte está desligada no servidor.' });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  res.on('close', () => { clearTimeout(timer); controller.abort(); });

  try {
    const headers = {
      'User-Agent': UA,
      Accept: '*/*',
      'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.6',
      'Accept-Encoding': 'identity'
    };
    if (entry.referer) headers.Referer = entry.referer;
    if (req.headers.range) headers.Range = req.headers.range;

    const upstream = await fetch(target, { headers, redirect: 'follow', signal: controller.signal });
    clearTimeout(timer);
    if (!upstream.ok && upstream.status !== 206) {
      return res.status(502).json({ error: `A origem respondeu HTTP ${upstream.status}.` });
    }

    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'no-store');

    if (!upstream.body) return res.end();

    // Espia os primeiros bytes num clone: playlist HLS (#EXTM3U) vira texto reescrito;
    // segmento segue como bytes, direto para o navegador.
    let firstText = '';
    try {
      const probe = upstream.clone();
      const probeReader = probe.body.getReader();
      const first = await probeReader.read();
      firstText = first.value ? Buffer.from(first.value).subarray(0, 64).toString('utf8') : '';
      probeReader.cancel().catch(() => {});
    } catch (err) { firstText = ''; }

    if (/^(?:\uFEFF)?\s*#EXTM3U/.test(firstText)) {
      const text = await upstream.text();
      const body = rewritePlaylist(text, upstream.url || target, req, entry.referer);
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
      return res.send(body);
    }

    copyHeaders(upstream, res);
    res.status(upstream.status === 206 ? 206 : 200);
    // O player fecha/abre conexões o tempo todo (seek, troca de qualidade). Se o cliente
    // cair no meio do segmento, o corpo aborta: sem estes tratamentos o processo morre.
    const body = Readable.fromWeb(upstream.body);
    res.on('close', () => body.destroy());
    body.on('error', () => { try { res.destroy(); } catch (e) { /* conexão já foi */ } });
    body.pipe(res);
  } catch (err) {
    if (err && err.name === 'AbortError') { try { res.destroy(); } catch (e) { /* já foi */ } return; }
    if (!res.headersSent) res.status(502).json({ error: 'Não foi possível buscar o vídeo agora.' });
    else res.end();
  }
}

module.exports = { register, serve, rewritePlaylist, _safeTarget: safeTarget };
