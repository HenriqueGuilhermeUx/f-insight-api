const express = require('express');
const router = express.Router();
const {
  requireAuthenticatedUser,
  optionalAuthenticatedUser,
  requireRoles,
} = require('../services/authMiddleware');
const { dataSupabase, isDataSupabaseEnabled } = require('../services/dataSupabaseClient');
const {
  defaultBranding,
  isUuid,
  validateBrandingPayload,
  loadBranding,
  saveBranding,
} = require('../services/brandingService');

// White-label persistente: leitura e gravação no Supabase
// (finsight_tenant_branding + finsight_tenants). O Map em memória que
// perdia a marca a cada restart/deploy foi removido.

// Só o admin do próprio escritório altera a marca dele.
function requireOwnTenant(req, res, next) {
  const target = String(req.params.tenantId || req.body?.tenantId || '').trim();
  if (!target || !req.authUser?.tenantId || target !== String(req.authUser.tenantId)) {
    return res.status(403).json({ ok: false, error: 'FORBIDDEN_TENANT' });
  }
  return next();
}

function requireBrandingBackend(req, res, next) {
  if (!isDataSupabaseEnabled() || !dataSupabase) {
    return res.status(503).json({ ok: false, error: 'BRANDING_BACKEND_UNAVAILABLE' });
  }
  return next();
}

async function handleGetBranding(req, res, tenantId) {
  try {
    const branding = await loadBranding(dataSupabase, tenantId);
    if (!branding) return res.status(404).json({ ok: false, error: 'BRANDING_NOT_FOUND' });
    return res.json(branding);
  } catch (error) {
    console.error('Branding load failed:', error.message);
    return res.status(500).json({ ok: false, error: 'BRANDING_LOAD_FAILED' });
  }
}

async function handleSaveBranding(req, res) {
  const tenantId = String(req.authUser.tenantId);
  const { branding, error } = validateBrandingPayload(req.body, tenantId);
  if (error) {
    return res.status(400).json({ ok: false, error });
  }
  try {
    const saved = await saveBranding(dataSupabase, branding);
    return res.json({ success: true, tenant: saved });
  } catch (saveError) {
    if (saveError.code === 'TENANT_NOT_FOUND') {
      return res.status(404).json({ ok: false, error: 'TENANT_NOT_FOUND' });
    }
    console.error('Branding save failed:', saveError.message);
    return res.status(500).json({ ok: false, error: 'BRANDING_SAVE_FAILED' });
  }
}

// Marca do escritório da sessão atual. Sem sessão (visitante/página pública),
// devolve a marca demo neutra — nunca a marca de um escritório real.
router.get('/current', optionalAuthenticatedUser, async (req, res) => {
  const tenantId = req.authUser?.tenantId;
  if (!tenantId || !isUuid(tenantId) || !isDataSupabaseEnabled()) {
    return res.json(defaultBranding);
  }
  return handleGetBranding(req, res, tenantId);
});

router.post(
  '/current',
  requireAuthenticatedUser,
  requireRoles('admin'),
  requireOwnTenant,
  requireBrandingBackend,
  handleSaveBranding
);

// Marca pública de um escritório pelo id (nome/logo/cores são a vitrine dele;
// nenhum dado de cliente sai daqui). Id fora do formato uuid não consulta banco.
router.get('/:tenantId', requireBrandingBackend, async (req, res) => {
  if (!isUuid(req.params.tenantId)) {
    return res.status(404).json({ ok: false, error: 'BRANDING_NOT_FOUND' });
  }
  return handleGetBranding(req, res, req.params.tenantId);
});

router.post(
  '/:tenantId',
  requireAuthenticatedUser,
  requireRoles('admin'),
  requireOwnTenant,
  requireBrandingBackend,
  handleSaveBranding
);

module.exports = router;
