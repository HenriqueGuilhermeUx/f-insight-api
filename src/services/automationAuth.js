'use strict';

const crypto = require('crypto');

function safeEqual(a, b) {
  const left = Buffer.from(String(a || ''));
  const right = Buffer.from(String(b || ''));
  if (!left.length || left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

/**
 * Rotas chamadas pelo n8n: exigem o header x-finsight-automation-secret igual a AUTOMATION_SHARED_SECRET.
 * Sem a variável configurada a rota fica fechada (falha fechada), em vez de aberta para qualquer um.
 */
function requireAutomationSecret(req, res, next) {
  const expected = process.env.AUTOMATION_SHARED_SECRET;
  if (!expected) {
    return res.status(503).json({ ok: false, error: 'AUTOMATION_SECRET_NOT_CONFIGURED' });
  }
  if (!safeEqual(req.get('x-finsight-automation-secret'), expected)) {
    return res.status(401).json({ ok: false, error: 'AUTOMATION_UNAUTHORIZED' });
  }
  return next();
}

module.exports = { requireAutomationSecret, safeEqual };
