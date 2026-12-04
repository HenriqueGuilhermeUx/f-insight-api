'use strict';
const assert = require('node:assert/strict');
const { launchNexOffice, resolveIdentity, LaunchError } = require('../src/services/nexofficeLaunch');

const env = { NEXOFFICE_API_BASE_URL: 'https://api.nex.test/', NEXOFFICE_INTERNAL_KEY: 'k' };
function fakeFetch(calls) {
  return async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body), key: init.headers['x-nexoffice-key'] });
    const payload = url.endsWith('/provision')
      ? { created: true, workspace: { vertical: 'advisory' } }
      : { url: 'https://nexoffices.com.br/#handoff=abc', expiresAt: '2026-12-04T19:00:00Z' };
    return { ok: true, status: 200, json: async () => payload };
  };
}

(async () => {
  const admin = { id: 'u1', email: 'Admin@Escritorio.com', role: 'admin', tenantId: 'acme' };
  const calls = [];
  const result = await launchNexOffice({ authUser: admin, body: { businessName: 'Acme Investimentos' }, env, fetchImpl: fakeFetch(calls) });
  assert.equal(result.pack, 'advisory');
  assert.match(result.url, /#handoff=/);
  assert.deepEqual(calls.map((c) => c.url), ['https://api.nex.test/v1/platform/provision', 'https://api.nex.test/v1/platform/handoff']);
  assert.equal(calls[0].body.vertical, undefined);
  assert.equal(calls[0].body.externalWorkspaceRef, 'f-insight:tenant:acme');
  assert.equal(calls[0].body.ownerEmail, 'admin@escritorio.com');
  assert.equal(calls[0].body.businessName, 'Acme Investimentos');
  assert.equal(calls[0].key, 'k');

  const solo = resolveIdentity({ id: 'u2', email: 'ana@x.com', role: 'advisor', tenantId: null });
  assert.equal(solo.externalWorkspaceRef, 'f-insight:advisor:u2');

  assert.throws(() => resolveIdentity({ id: 'u3', email: 'c@x.com', role: 'client' }), (e) => e instanceof LaunchError && e.status === 403);
  assert.throws(() => resolveIdentity({ id: 'u4', email: 'adv@x.com', role: 'advisor', tenantId: 'acme' }), (e) => e.code === 'TENANT_ADMIN_REQUIRED');
  await assert.rejects(launchNexOffice({ authUser: admin, body: {}, env: {}, fetchImpl: fakeFetch([]) }), (e) => e.status === 503);

  const failing = async () => ({ ok: false, status: 500, json: async () => ({ error: 'boom' }) });
  await assert.rejects(launchNexOffice({ authUser: admin, body: {}, env, fetchImpl: failing }), (e) => e.code === 'NEXOFFICE_UNAVAILABLE');

  console.log('NexOffice launch tests OK');
})().catch((error) => { console.error(error); process.exit(1); });
