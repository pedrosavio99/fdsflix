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
