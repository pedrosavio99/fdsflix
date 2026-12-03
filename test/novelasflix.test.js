'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');

const novelasflix = require('../lib/novelasflix');
const novelasMedia = require('../lib/novelasMedia');

const REQ = {
  protocol: 'https',
  headers: { host: 'fdsflix.test' },
  get(name) { return String(name).toLowerCase() === 'host' ? 'fdsflix.test' : ''; }
};

test('novelas: slug só com letras, números e hífen', () => {
  assert.equal(novelasflix.normalizeSlug('Eta-Mundo-Melhor'), 'eta-mundo-melhor');
  assert.equal(novelasflix.normalizeSlug('../../etc/passwd'), 'etcpasswd');
  assert.equal(novelasflix.normalizeSlug('a nobreza do amor'), 'anobrezadoamor');
  assert.equal(novelasflix.normalizeSlug(''), '');
});

test('novelas: playlist é reescrita com URLs absolutas do proxy e mantém a chave', () => {
  const playlist = [
    '#EXTM3U',
    '#EXT-X-TARGETDURATION:8',
    '#EXT-X-KEY:METHOD=AES-128,URI="key.bin"',
    'seg-1-v1-a1.jpg',
    'https://cdn.exemplo/seg-2.ts'
  ].join('\n');

  const out = novelasMedia.rewritePlaylist(playlist, 'https://cdn.exemplo/hls/abc/master.txt', REQ, 'https://player.exemplo/');
  const lines = out.split('\n');

  assert.equal(lines[0], '#EXTM3U');
  assert.equal(lines[1], '#EXT-X-TARGETDURATION:8');
  assert.match(lines[2], /^#EXT-X-KEY:METHOD=AES-128,URI="https:\/\/fdsflix\.test\/api\/novelas\/media\?t=/);
  assert.match(lines[3], /^https:\/\/fdsflix\.test\/api\/novelas\/media\?t=/);
  assert.match(lines[4], /^https:\/\/fdsflix\.test\/api\/novelas\/media\?t=/);
});

test('novelas: proxy só aceita https público', () => {
  assert.equal(novelasMedia._safeTarget('https://player.exemplo/hls/x/master.txt'), 'https://player.exemplo/hls/x/master.txt');
  assert.equal(novelasMedia._safeTarget('http://player.exemplo/x'), null);
  assert.equal(novelasMedia._safeTarget('https://127.0.0.1/x'), null);
  assert.equal(novelasMedia._safeTarget('https://localhost/x'), null);
  assert.equal(novelasMedia._safeTarget('javascript:alert(1)'), null);
});

test('site: a aba Novelas só liga com true (e o padrão é desligada)', () => {
  const site = require('../lib/siteStatus');
  assert.equal(site.normalize({}, 1).novelas.on, false);
  assert.equal(site.normalize({ novelas: { on: 'false' } }, 1).novelas.on, false);
  assert.equal(site.normalize({ novelas: { on: true } }, 1).novelas.on, true);
  assert.equal(site.normalize({ novelas: { on: true } }, 1).maintenance.on, false, 'não mexe nos outros switches');
});

test('novelas: logs guardam os últimos eventos e limpam', () => {
  const log = require('../lib/novelasLog');
  log.clear();
  log.info('passo', 'primeiro');
  log.err('passo', 'segundo');
  const items = log.list(10);
  assert.equal(items.length, 2);
  assert.equal(items[1].level, 'err');
  assert.equal(items[1].message, 'segundo');
  for (let i = 0; i < log.MAX + 20; i++) log.info('x', 'linha ' + i);
  assert.equal(log.list(1000).length, log.MAX, 'não cresce sem limite');
  log.clear();
  assert.equal(log.count(), 0);
});

test('novelas: erro de fonte carrega código e mensagem', () => {
  const err = new novelasflix.SourceError('pausa', 'RATE_LIMIT');
  assert.equal(err.code, 'RATE_LIMIT');
  assert.equal(err.name, 'SourceError');
});

test('novelas: borda assina segmentos e escolhe a melhor variante', () => {
  process.env.VIDEO_RELAY_URL = 'https://relay.test';
  process.env.VIDEO_RELAY_KEY = 'chave-teste';
  delete process.env.MEDIA_RELAY_URL;
  const novelasEdge = require('../lib/novelasEdge');

  const master = [
    '#EXTM3U',
    '#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360',
    'low/index.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=4000000,RESOLUTION=1920x1080',
    'https://player.exemplo/m3/abc'
  ].join('\n');
  assert.equal(novelasEdge.pickVariant(master, 'https://player.exemplo/hls/1/master.txt'), 'https://player.exemplo/m3/abc');

  const media = [
    '#EXTM3U',
    '#EXT-X-VERSION:3',
    '#EXT-X-KEY:METHOD=AES-128,URI="key.bin"',
    '#EXTINF:8.000,',
    'seg-1-v1-a1.jpg'
  ].join('\n');
  const out = novelasEdge.rewrite(media, 'https://venom.exemplo/cdn/index.json', 'https://player.exemplo/');
  assert.equal(out.segments, 1);
  assert.match(out.text, /URI="https:\/\/relay\.test\/m\//);
  const lines = out.text.split('\n');
  assert.match(lines[lines.length - 1], /^https:\/\/relay\.test\/m\//);

  delete process.env.VIDEO_RELAY_URL;
  delete process.env.VIDEO_RELAY_KEY;
});

test('dublados: slugs do RedeCanais e leitura da página do filme', () => {
  const d = require('../lib/dublados');
  const slugs = d.slugVariants(['O Rei Leão'], 1994);
  assert.ok(slugs.includes('o-rei-leao'), slugs.join(','));
  assert.ok(slugs.includes('rei-leao'), 'sem artigo');
  assert.ok(slugs.includes('o-rei-leao-1994'), 'com ano');

  const info = d.parseFilmPage('<html><head><title>Assistir Megamente (2010) - RedeCanais .in</title></head>' +
    '<body><div data-post="8470"><span data-nume="1"></span><span data-nume="2"></span></div></body></html>');
  assert.equal(info.post, '8470');
  assert.equal(info.year, 2010);
  assert.deepEqual(info.numes, ['1', '2']);
  assert.match(info.title, /Megamente/);

  const withLabels = d.parseFilmPage('<div data-post="1"><span data-nume="1"></span></div>' +
    '<li id="player-option-1"><span class="title">▶️ Servidor BR 1 [Mais Completo]</span></li>' +
    '<li id="player-option-6"><span class="title">▶️ Servidor EUA (CC para Legendas)</span></li>');
  assert.equal(withLabels.labels['1'], 'Servidor BR 1 [Mais Completo]');
  assert.match(withLabels.labels['6'], /EUA/);
});

test('site: a aba Dublados só liga com true', () => {
  const site = require('../lib/siteStatus');
  assert.equal(site.normalize({}, 1).dublados.on, false);
  assert.equal(site.normalize({ dublados: { on: true } }, 1).dublados.on, true);
  assert.equal(site.normalize({ dublados: { on: 'true' } }, 1).dublados.on, false, 'só boolean true');
});

test('websearch: lê as abas dublado/legendado (data-url) das páginas de filme', () => {
  const ws = require('../lib/websearch');
  const html = '<div class="canal-opcoes" id="canais-dublado">' +
    '<button class="btn-canal" data-url="https://plenoflu.com/movie/tt1">Canal 1</button></div>' +
    '<div class="canal-opcoes" id="canais-legendado">' +
    '<button class="btn-canal" data-url="https://vaiquecol.com/embed2/tt1">Canal 1</button></div>';
  const page = ws.probeHtml(html, 'https://seriesflixpro.com/filmes/assistir-x-online');
  assert.equal(page.options.length, 2);
  assert.equal(page.options[0].url, 'https://plenoflu.com/movie/tt1');
  assert.equal(page.options[0].audio, 'dublado');
  assert.equal(page.options[1].audio, 'legendado');
});
