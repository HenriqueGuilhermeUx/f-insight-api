'use strict';

/**
 * F-Insight → NexOffice (pack "advisory").
 *
 * F-Insight keeps markets, portfolios, signals and reports. NexOffice runs the office routine:
 * clients, periodic reviews, suitability expiry, documents and fees.
 * Only the office/advisor identity and a business name cross the bridge — never positions or recommendations.
 */

const SOURCE_PRODUCT = 'f-insight';

class LaunchError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function launchConfig(env = process.env) {
  const baseUrl = String(env.NEXOFFICE_API_BASE_URL || '').trim().replace(/\/$/, '');
  const internalKey = String(env.NEXOFFICE_INTERNAL_KEY || '').trim();
  return { baseUrl, internalKey, configured: Boolean(baseUrl && internalKey) };
}

/** Who opens which NexOffice workspace. Office admins own the office workspace; solo advisors own their own. */
function resolveIdentity(authUser, body = {}) {
  if (!authUser?.id || !authUser?.email) throw new LaunchError(401, 'AUTH_REQUIRED', 'Faça login para continuar.');
  const email = String(authUser.email).trim().toLowerCase();
  const role = authUser.role;
  const tenantId = authUser.tenantId ? String(authUser.tenantId) : null;
  if (role === 'client') throw new LaunchError(403, 'FORBIDDEN', 'A gestão do escritório é exclusiva para assessores e administradores.');
  if (tenantId && role !== 'admin') {
    throw new LaunchError(403, 'TENANT_ADMIN_REQUIRED', 'Peça ao administrador do escritório para ativar a gestão NexOffice.');
  }
  const requestedName = String(body.businessName || '').trim().slice(0, 180);
  const fallbackName = tenantId ? `Escritório ${tenantId}` : `Assessoria ${email.split('@')[0]}`;
  return {
    externalWorkspaceRef: tenantId ? `f-insight:tenant:${tenantId}` : `f-insight:advisor:${authUser.id}`,
    externalUserSubject: `f-insight:user:${authUser.id}`,
    email,
    ownerName: email.split('@')[0].slice(0, 160),
    businessName: requestedName.length >= 2 ? requestedName : fallbackName,
  };
}

async function callNexOffice(config, path, body, fetchImpl) {
  const response = await fetchImpl(`${config.baseUrl}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json', 'x-nexoffice-key': config.internalKey },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(12000),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    console.warn('[nexoffice] launch call failed', path, response.status, payload && payload.error);
    throw new LaunchError(502, 'NEXOFFICE_UNAVAILABLE', 'Não foi possível abrir a gestão NexOffice agora. Tente novamente em instantes.');
  }
  return payload;
}

async function launchNexOffice({ authUser, body, env = process.env, fetchImpl = fetch }) {
  const config = launchConfig(env);
  const identity = resolveIdentity(authUser, body);
  if (!config.configured) throw new LaunchError(503, 'NEXOFFICE_NOT_CONFIGURED', 'A gestão NexOffice ainda não foi ativada neste ambiente.');
  // No `vertical`: NexOffice applies the default pack for f-insight (advisory) and its starter kit.
  const provision = await callNexOffice(config, '/v1/platform/provision', {
    sourceProduct: SOURCE_PRODUCT,
    externalWorkspaceRef: identity.externalWorkspaceRef,
    businessName: identity.businessName,
    ownerEmail: identity.email,
    ownerName: identity.ownerName,
    memberRole: 'owner',
    externalUserSubject: identity.externalUserSubject,
    entitlements: ['addon.f-insight'],
  }, fetchImpl);
  const handoff = await callNexOffice(config, '/v1/platform/handoff', {
    sourceProduct: SOURCE_PRODUCT,
    externalWorkspaceRef: identity.externalWorkspaceRef,
    externalUserSubject: identity.externalUserSubject,
    email: identity.email,
  }, fetchImpl);
  if (!handoff.url) throw new LaunchError(502, 'HANDOFF_URL_MISSING', 'O NexOffice não devolveu o endereço de acesso.');
  return {
    url: handoff.url,
    expiresAt: handoff.expiresAt || null,
    created: Boolean(provision.created),
    pack: (provision.workspace && provision.workspace.vertical) || null,
  };
}

module.exports = { launchNexOffice, launchConfig, resolveIdentity, LaunchError, SOURCE_PRODUCT };
