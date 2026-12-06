'use strict';
// Painel admin unificado, mapa do sistema, aba Novelas e favicon: ligações estáticas que não podem quebrar.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const PUB = path.join(__dirname, '..', 'public');
const read = (f) => fs.readFileSync(path.join(PUB, f), 'utf8');

test('index.html carrega sysmap.js antes de admin.js e tem o favicon', () => {
  const html = read('index.html');
  const a = html.indexOf('<script src="/sysmap.js">');
  const b = html.indexOf('<script src="/admin.js">');
  assert.ok(a > 0 && b > a, 'sysmap.js deve vir antes de admin.js');
  assert.ok(html.includes('rel="icon" href="/favicon.svg"'));
  for (const f of ['favicon.svg', 'favicon-32.png', 'favicon.ico', 'apple-touch-icon.png', 'icon-512.png']) {
    assert.ok(fs.existsSync(path.join(PUB, f)), f + ' existe');
  }
});

test('os módulos novos são JavaScript válido', () => {
  for (const f of ['admin.js', 'sysmap.js', 'novelas.js']) {
    assert.doesNotThrow(() => new vm.Script(read(f), { filename: f }), f);
  }
});

test('o painel só incorpora botões/diálogos que existem na página', () => {
  const html = read('index.html');
  const admin = read('admin.js');
  const ids = ['loadOpen', 'siteOpen', 'pixOpen', 'cfgOpen', 'devOpen', 'tokyoOpen', 'adminLogout'];
  const all = html + ['load.js', 'site.js', 'devices.js', 'tokyo.js', 'configs.js', 'pix.js'].map((f) => { try { return read(f); } catch (e) { return ''; } }).join('\n');
  for (const id of ids) {
    assert.ok(admin.includes(id), 'admin.js cita ' + id);
    assert.ok(all.includes(id), id + ' existe em algum módulo do site');
  }
});

test('Novelas: texto técnico só atrás de admin e nada de nome de provedor para o público', () => {
  const js = read('novelas.js');
  // detalhe técnico só dentro de isAdmin()
  assert.ok(/isAdmin\(\)\s*&&\s*err\.reason/.test(js));
  assert.ok(/isAdmin\(\)\s*\?\s*'Detalhe \(admin\)/.test(js));
  // o aviso de administração fica em .admin-only
  assert.ok(js.includes("'nv-admin admin-only'"));
  // frases fixas que o visitante pode ver não citam infraestrutura
  const publicStrings = js.match(/'[^'\n]{12,}'/g) || [];
  const banned = /render|vercel|worker|cloudflare|ffmpeg|adshield|relay|servidor|supabase/i;
  for (const s of publicStrings) {
    if (/admin|Painel|Estado e logs|Detalhe/i.test(s)) continue;
    if (/^'(\.|#|@|html|\/api|fdsflix|http)/.test(s) || /[{};:|\/]/.test(s)) continue; // css/seletores/urls/código
    assert.ok(!banned.test(s), 'texto público com termo técnico: ' + s);
  }
});
