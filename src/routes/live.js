const express = require('express');
const router = express.Router();
const {
  DEFAULT_SYMBOLS,
  getLiveStatus,
  getCachedIndicators,
  refreshIndicators,
  refreshMacroAndPersist,
  refreshNews,
} = require('../services/liveDataService');
const { dataSupabase: supabase, isDataSupabaseEnabled: isSupabaseEnabled } = require('../services/dataSupabaseClient');
const { requireAuthenticatedUser, requireRoles } = require('../services/authMiddleware');
const { refreshRateLimit, publicReadRateLimit } = require('../services/rateLimit');

// Refresh manual queima cota de provedor externo (brapi/Finnhub): só
// admin/assessor logado, com teto por usuário. Antes era público e sem
// limite — qualquer pessoa derrubava o frescor dos dados de todo mundo.
const manualRefreshGuards = [
  requireAuthenticatedUser,
  requireRoles('admin', 'advisor'),
  refreshRateLimit,
];

function mapIndicatorRow(row) {
  return {
    symbol: row.symbol,
    provider: row.provider,
    lastPrice: Number(row.last_price || 0),
    change: Number(row.change || 0),
    changePercent: Number(row.change_percent || 0),
    avgVolume: Number(row.avg_volume || 0),
    candles: row.candles || {},
    fetchedAt: row.fetched_at,
  };
}

router.get('/status', async (req, res) => {
  try {
    res.json(await getLiveStatus());
  } catch (error) {
    console.error('Live status failed:', error.message);
    res.status(500).json({ error: 'Failed to get live status' });
  }
});

router.get('/indicators', publicReadRateLimit, async (req, res) => {
  const symbols = String(req.query.symbols || '')
    .split(',')
    .map((item) => item.trim().toUpperCase())
    .filter(Boolean);

  if (isSupabaseEnabled()) {
    try {
      let query = supabase
        .from('market_indicator_snapshots')
        .select('symbol,provider,last_price,change,change_percent,avg_volume,candles,fetched_at')
        .order('fetched_at', { ascending: false })
        // Sem limite, a tabela de snapshots cresce e a resposta fica lenta (e pesada) a cada consulta.
        .limit(symbols.length > 0 ? symbols.length * 3 : 120);

      if (symbols.length > 0) {
        query = query.in('symbol', symbols);
      }

      const { data, error } = await query;
      if (error) throw error;

      const unique = Array.from(
        new Map((data || []).map((row) => [row.symbol, mapIndicatorRow(row)])).values()
      );

      if (unique.length > 0) {
        return res.json({
          source: 'supabase-cache',
          count: unique.length,
          updatedAt: new Date().toISOString(),
          data: unique,
        });
      }
    } catch (error) {
      console.warn('Supabase indicator cache unavailable; falling back to runtime/provider data:', error.message);
    }
  }

  const cached = getCachedIndicators(symbols);
  if (cached.length > 0) {
    return res.json({
      source: 'runtime-cache',
      count: cached.length,
      updatedAt: new Date().toISOString(),
      data: cached,
    });
  }

  try {
    const refreshed = await refreshIndicators(symbols.length > 0 ? symbols : DEFAULT_SYMBOLS);
    return res.json({
      source: 'provider-refresh',
      count: refreshed.data.length,
      updatedAt: new Date().toISOString(),
      failures: refreshed.failures,
      data: refreshed.data,
    });
  } catch (error) {
    console.error('Live indicators failed:', error.message);
    return res.status(503).json({
      error: 'Live indicator providers unavailable',
      message: error.message,
      data: [],
    });
  }
});

router.post('/refresh', ...manualRefreshGuards, async (req, res) => {
  try {
    const symbols = Array.isArray(req.body?.symbols) ? req.body.symbols : DEFAULT_SYMBOLS;
    const [news, indicators, macro] = await Promise.allSettled([
      refreshNews(),
      refreshIndicators(symbols),
      refreshMacroAndPersist(),
    ]);

    res.json({
      ok: true,
      news: news.status === 'fulfilled' ? news.value : { ok: false, error: news.reason?.message },
      indicators: indicators.status === 'fulfilled' ? indicators.value : { ok: false, error: indicators.reason?.message },
      macro: macro.status === 'fulfilled' ? macro.value : { ok: false, error: macro.reason?.message },
    });
  } catch (error) {
    console.error('Manual refresh failed:', error.message);
    res.status(500).json({ error: 'Failed to refresh live data' });
  }
});

router.post('/refresh/news', ...manualRefreshGuards, async (req, res) => {
  try {
    res.json(await refreshNews());
  } catch (error) {
    console.error('Manual news refresh failed:', error.message);
    res.status(500).json({ error: 'Failed to refresh news' });
  }
});

router.post('/refresh/indicators', ...manualRefreshGuards, async (req, res) => {
  try {
    const symbols = Array.isArray(req.body?.symbols) ? req.body.symbols : DEFAULT_SYMBOLS;
    res.json(await refreshIndicators(symbols));
  } catch (error) {
    console.error('Manual indicators refresh failed:', error.message);
    res.status(500).json({ error: 'Failed to refresh indicators' });
  }
});

router.post('/refresh/macro', ...manualRefreshGuards, async (req, res) => {
  try {
    res.json(await refreshMacroAndPersist());
  } catch (error) {
    console.error('Manual macro refresh failed:', error.message);
    res.status(500).json({ error: 'Failed to refresh macro' });
  }
});

module.exports = router;
