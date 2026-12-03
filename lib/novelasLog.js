'use strict';

/**
 * Logs da aba Novelas (memória do processo, últimas ~400 linhas).
 *
 * Serve para o administrador ver, no próprio painel, por que um episódio não abriu:
 * cada passo da resolução (página, CDN, opções, player, playlist), o tempo, o nó do
 * AdFallback e os erros do navegador (via POST /api/novelas/report). Sem PII: só
 * slug, temporada/episódio e mensagem. Zera quando o Render reinicia.
 */

const MAX = 400;

const items = [];
let seq = 0;

function clean(value, max) {
  return String(value == null ? '' : value)
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function push(level, step, message, extra) {
  const item = {
    id: ++seq,
    t: Date.now(),
    level: ['ok', 'warn', 'err', 'info'].includes(level) ? level : 'info',
    step: clean(step, 40) || 'geral',
    message: clean(message, 300),
    extra: extra && typeof extra === 'object' ? extra : undefined
  };
  items.push(item);
  if (items.length > MAX) items.splice(0, items.length - MAX);
  return item;
}

function list(limit) {
  const n = Math.max(1, Math.min(MAX, Number(limit) || 120));
  return items.slice(-n);
}

function clear() {
  items.length = 0;
}

module.exports = {
  MAX,
  push,
  ok: (step, message, extra) => push('ok', step, message, extra),
  warn: (step, message, extra) => push('warn', step, message, extra),
  err: (step, message, extra) => push('err', step, message, extra),
  info: (step, message, extra) => push('info', step, message, extra),
  list,
  clear,
  count: () => items.length
};
