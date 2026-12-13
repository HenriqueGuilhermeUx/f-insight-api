const express = require('express');
const router = express.Router();
const { getMacroData, refreshMacroData } = require('../services/macroService');
const {
  requireAuthenticatedUser,
  optionalAuthenticatedUser,
  requireRoles,
} = require('../services/authMiddleware');
const { refreshRateLimit, publicReadRateLimit } = require('../services/rateLimit');

// Leitura pública serve o cache. O parâmetro ?refresh=true (que força busca
// no provedor) só é honrado para admin/assessor logado — visitante anônimo
// não queima cota externa com um GET.
router.get('/overview', publicReadRateLimit, optionalAuthenticatedUser, async (req, res) => {
  try {
    const wantsForce = req.query.refresh === 'true' || req.query.force === 'true';
    const canForce = ['admin', 'advisor'].includes(req.authUser?.role);
    const data = await getMacroData({ force: wantsForce && canForce });
    res.json(data);
  } catch (error) {
    console.error('Error fetching macro overview:', error.message);
    res.status(500).json({ error: 'Failed to fetch macro overview' });
  }
});

// Refresh manual: só admin/assessor logado, com teto por usuário.
router.post(
  '/refresh',
  requireAuthenticatedUser,
  requireRoles('admin', 'advisor'),
  refreshRateLimit,
  async (req, res) => {
    try {
      const data = await refreshMacroData();
      res.json(data);
    } catch (error) {
      console.error('Error refreshing macro overview:', error.message);
      res.status(500).json({ error: 'Failed to refresh macro overview' });
    }
  }
);

module.exports = router;
