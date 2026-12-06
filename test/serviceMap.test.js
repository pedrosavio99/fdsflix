'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createServiceMap, groupOf, redact, hostOfUrl, SERVICES, EDGES, PATHS } = require('../lib/serviceMap');

function make(extra = {}) {
  let t = Date.UTC(2026, 0, 1, 12, 0, 0);
  const clock = { now: () => t, advance: (ms) => { t += ms; } };
  const map = createServiceMap({ now: clock.now, env: { TMDB_API_KEY: 'x' }, fetch: async () => ({ status: 200, headers: { get: () => '' }, body: null }), ...extra });
  return { map, clock };
}
const node = (snap, id) => snap.nodes.find((n) => n.id === id);

test('catálogo: toda aresta e caminho aponta para nó que existe', () => {
  const ids = new Set(SERVICES.map((s) => s.id));
  for (const [a, b] of EDGES) { assert.ok(ids.has(a), a); assert.ok(ids.has(b), b); }
  for (const p of PATHS) for (const s of p.steps) for (const id of s.nodes) assert.ok(ids.has(id), `${p.id}:${id}`);
});

test('host vira serviço e a falha é contada (5xx, 403 e rede), 404 não', () => {
  const { map } = make();
  for (let i = 0; i < 6; i++) map.record('vixsrc.to', { ms: 200, status: 200 });
  map.record('vixsrc.to', { ms: 90, status: 404 });
  map.record('vixsrc.to', { ms: 90, status: 403 });
  map.record('vixsrc.to', { ms: 90, error: 'tempo esgotado' });
  const n = node(map.snapshot(), 'vixsrc');
  assert.equal(n.metrics.calls5, 9);
  assert.equal(n.metrics.fail5, 2);
  assert.equal(n.metrics.blocked5, 1);
  assert.equal(n.status, 'ok'); // 22% < 25%
});

test('muita falha vira atenção/fora e aparece nos gargalos', () => {
  const { map } = make();
  for (let i = 0; i < 5; i++) map.record('api.themoviedb.org', { ms: 100, status: 502 });
  const snap = map.snapshot();
  assert.equal(node(snap, 'tmdb').status, 'bad');
  assert.ok(snap.findings.some((f) => f.node === 'tmdb' && f.level === 'bad'));
  const movie = snap.paths.find((p) => p.id === 'movie');
  assert.equal(movie.status, 'bad');
  assert.equal(movie.bottleneck.step, 'Catálogo');
});

test('caminho com redundância: uma fonte boa basta', () => {
  const { map } = make();
  for (let i = 0; i < 5; i++) map.record('vidsrc.sh', { ms: 100, status: 403 });
  for (let i = 0; i < 5; i++) map.record('vixsrc.to', { ms: 100, status: 200 });
  const snap = map.snapshot();
  assert.equal(node(snap, 'vidsrc').status, 'bad');
  const step = snap.paths.find((p) => p.id === 'movie').steps.find((s) => s.label === 'Alguma fonte');
  assert.equal(step.status, 'ok');
});

test('disjuntor aberto derruba o Vidsrc', () => {
  const { map } = make({ breaker: () => ({ open: true, reason: 'turnstile', windowMinutes: 5 }) });
  const n = node(map.snapshot(), 'vidsrc');
  assert.equal(n.status, 'bad');
  assert.match(n.why, /turnstile/);
});

test('os balde de 1 minuto expiram: tráfego velho some da janela de 5 min', () => {
  const { map, clock } = make();
  for (let i = 0; i < 5; i++) map.record('archive.org', { ms: 10, status: 500 });
  assert.equal(node(map.snapshot(), 'archive').status, 'bad');
  clock.advance(6 * 60 * 1000);
  assert.equal(node(map.snapshot(), 'archive').status, 'idle');
});

test('transição de estado vira linha de log', () => {
  const { map, clock } = make();
  map.snapshot();
  for (let i = 0; i < 5; i++) map.record('api.themoviedb.org', { ms: 100, status: 500 });
  map.snapshot();
  clock.advance(6 * 60 * 1000);
  map.snapshot();
  const msgs = map.queryLogs({ service: 'tmdb' }).items.map((i) => i.message);
  assert.ok(msgs.some((m) => /Caiu/.test(m)));
  assert.ok(msgs.some((m) => /Voltou ao normal/.test(m)));
});

test('logs: filtro por nível e busca, e segredos saem mascarados', () => {
  const { map } = make();
  map.pushLog('info', 'render', 'subiu');
  map.pushLog('err', 'tmdb', 'falhou https://x/y?token=abc123&key=zzz');
  const err = map.queryLogs({ level: 'err' });
  assert.equal(err.items.length, 1);
  assert.ok(!/abc123|zzz/.test(err.items[0].message));
  assert.equal(map.queryLogs({ q: 'subiu' }).items.length, 1);
});

test('tapFetch observa sem mudar o resultado nem engolir erro', async () => {
  const saved = globalThis.fetch; const savedFlag = globalThis.__fdsFetchTapped;
  try {
    globalThis.__fdsFetchTapped = false;
    globalThis.fetch = async (url) => { if (String(url).includes('boom')) throw new Error('boom'); return { status: 200 }; };
    const map = createServiceMap({ fetch: globalThis.fetch });
    assert.equal(map.tapFetch(), true);
    const res = await fetch('https://archive.org/x');
    assert.equal(res.status, 200);
    await assert.rejects(() => fetch('https://archive.org/boom'), /boom/);
    const n = node(map.snapshot(), 'archive');
    assert.equal(n.metrics.calls5, 2);
    assert.equal(n.metrics.fail5, 1);
  } finally { globalThis.fetch = saved; globalThis.__fdsFetchTapped = savedFlag; }
});

test('rotas atendidas entram por grupo', () => {
  assert.equal(groupOf('/api/stream'), 'stream');
  assert.equal(groupOf('/api/stream/options'), 'stream-options');
  assert.equal(groupOf('/api/novelas/list'), 'novelas');
  assert.equal(groupOf('/api/admin/system'), 'admin');
  assert.equal(groupOf('/'), 'static');
  assert.equal(redact('a?token=secret'), 'a?token=***');
  assert.equal(hostOfUrl('https://www.Example.com/x'), 'example.com');
});

test('teste ativo: marca quem respondeu e quem recusou, sem contar como tráfego', async () => {
  const calls = [];
  const fakeFetch = async (url) => {
    calls.push(String(url));
    if (String(url).includes('mgeb')) return { status: 403, headers: { get: () => '' }, body: null };
    return { status: 200, headers: { get: () => '' }, body: null };
  };
  const { map } = make({ fetch: fakeFetch });
  const out = await map.probeAll();
  assert.ok(out.ok);
  const snap = map.snapshot();
  assert.equal(node(snap, 'tmdb').status, 'ok');
  assert.match(node(snap, 'tmdb').why, /teste/i);
  assert.equal(node(snap, 'mgeb').status, 'warn');
  assert.equal(node(snap, 'tmdb').metrics.calls5, 0);
});
