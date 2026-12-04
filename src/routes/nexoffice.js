const express = require('express');
const { requireAuthenticatedUser } = require('../services/authMiddleware');
const { launchNexOffice, launchConfig, LaunchError } = require('../services/nexofficeLaunch');

const router = express.Router();

router.get('/launch/status', requireAuthenticatedUser, (req, res) => {
  res.json({ ok: true, configured: launchConfig().configured, pack: 'advisory', sharesPortfolioData: false });
});

router.post('/launch', requireAuthenticatedUser, async (req, res) => {
  try {
    const result = await launchNexOffice({ authUser: req.authUser, body: req.body || {} });
    res.json({ ok: true, ...result });
  } catch (error) {
    if (error instanceof LaunchError) return res.status(error.status).json({ ok: false, error: error.code, message: error.message });
    console.warn('[nexoffice] unexpected launch error:', error.message);
    return res.status(502).json({ ok: false, error: 'NEXOFFICE_UNAVAILABLE', message: 'Não foi possível abrir a gestão NexOffice agora.' });
  }
});

module.exports = router;
