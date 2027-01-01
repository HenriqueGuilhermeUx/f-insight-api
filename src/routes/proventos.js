// Cunha PF: calendario de proventos (dividendos/JCP) por ticker.
// GATED: so responde com PROVENTOS_ENABLED=true no painel. Sem a flag,
// 503 — nada muda para quem usa a API hoje.
// Fonte: brapi (mesma integracao existente; plano gratuito, sequencial,
// pode estar atrasada — NUNCA prometer "tempo real"). Sem recomendacao:
// so fato (data, tipo, valor) com fonte e data de coleta na resposta.
const express = require('express');
const axios = require('axios');

const router = express.Router();
const BRAPI_BASE = process.env.BRAPI_BASE_URL || 'https://brapi.dev/api';
const cache = new Map(); // ticker -> {at, data}
const CACHE_MS = 6 * 60 * 60 * 1000;

function normalizeDividends(result) {
  const raw = result?.dividendsData?.cashDividends || result?.cashDividends || [];
  if (!Array.isArray(raw)) return [];
  return raw
    .map((d) => ({
      type: d?.label || d?.type || 'Provento',
      rate: typeof d?.rate === 'number' ? d.rate : null,
      paymentDate: d?.paymentDate || null,
      lastDatePrior: d?.lastDatePrior || null,
      approvedOn: d?.approvedOn || null,
    }))
    .filter((d) => d.rate !== null || d.paymentDate)
    .sort((a, b) => String(b.paymentDate || '').localeCompare(String(a.paymentDate || '')))
    .slice(0, 50);
}

router.get('/:ticker', async (req, res) => {
  if (process.env.PROVENTOS_ENABLED !== 'true') {
    return res.status(503).json({ error: 'proventos_desativado' });
  }
  const ticker = String(req.params.ticker || '').trim().toUpperCase().replace(/\.SA$/i, '');
  if (!/^[A-Z]{4}\d{1,2}$/.test(ticker)) return res.status(400).json({ error: 'ticker_invalido' });
  const token = process.env.BRAPI_TOKEN;
  if (!token) return res.status(503).json({ error: 'fonte_nao_configurada' });

  const hit = cache.get(ticker);
  if (hit && Date.now() - hit.at < CACHE_MS) return res.json(hit.data);

  try {
    const response = await axios.get(`${BRAPI_BASE}/quote/${encodeURIComponent(ticker)}`, {
      params: { dividends: true },
      headers: { Authorization: `Bearer ${token}` },
      timeout: 12000,
    });
    const result = response.data?.results?.[0];
    if (!result) return res.status(404).json({ error: 'ticker_sem_dados' });
    const data = {
      ticker,
      source: 'brapi',
      fetchedAt: new Date().toISOString(),
      notice: 'Dados podem estar atrasados em relacao a B3. Informacao factual, nao e recomendacao de investimento.',
      dividends: normalizeDividends(result),
    };
    cache.set(ticker, { at: Date.now(), data });
    return res.json(data);
  } catch (e) {
    return res.status(502).json({ error: 'fonte_indisponivel' });
  }
});

module.exports = router;
module.exports.normalizeDividends = normalizeDividends;
