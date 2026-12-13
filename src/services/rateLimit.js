'use strict';

// Rate limit simples em memória (janela fixa) para fechar endpoints que queimam
// cota de provedor externo (brapi/Finnhub). Sem dependência nova de propósito.
// Limitação conhecida: vale por instância do processo. Hoje a API roda numa
// instância só (Render); se um dia escalar horizontalmente, trocar por um
// armazenamento compartilhado (Redis/Upstash) mantendo esta mesma interface.

function createRateLimiter({ windowMs, max, bucket }) {
  const hits = new Map();

  return function rateLimit(req, res, next) {
    const now = Date.now();
    const identity = req.authUser?.id || req.ip || req.socket?.remoteAddress || 'unknown';
    const key = `${bucket}:${identity}`;
    const entry = hits.get(key);

    if (!entry || now >= entry.resetAt) {
      hits.set(key, { count: 1, resetAt: now + windowMs });
      // Limpeza oportunista para o Map não crescer sem limite.
      if (hits.size > 10000) {
        for (const [k, v] of hits) {
          if (now >= v.resetAt) hits.delete(k);
        }
      }
      return next();
    }

    if (entry.count >= max) {
      const retryAfterSeconds = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSeconds));
      return res.status(429).json({
        ok: false,
        error: 'RATE_LIMITED',
        message: 'Muitas requisições. Aguarde um pouco e tente de novo.',
        retryAfterSeconds,
      });
    }

    entry.count += 1;
    return next();
  };
}

// Refresh manual de cotações/notícias/macro: operação cara (provedor externo
// com cota apertada no plano atual). Poucas por janela, por usuário logado.
const refreshRateLimit = createRateLimiter({
  windowMs: 10 * 60 * 1000,
  max: 6,
  bucket: 'manual-refresh',
});

// Leitura pública de indicadores (cache): teto generoso só contra abuso óbvio.
const publicReadRateLimit = createRateLimiter({
  windowMs: 60 * 1000,
  max: 120,
  bucket: 'public-read',
});

module.exports = { createRateLimiter, refreshRateLimit, publicReadRateLimit };
