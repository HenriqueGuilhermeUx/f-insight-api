'use strict';

// Testes focados das correções de 13/12/2026:
// 1) white-label persiste no banco (não em memória);
// 2) payload de marca é validado antes de gravar;
// 3) rate-limit barra abuso de refresh.
// Roda sem rede e sem Supabase real: usa um cliente fake em memória.

const assert = require('node:assert/strict');
const {
  isUuid,
  validateBrandingPayload,
  mapBrandingRows,
  loadBranding,
  saveBranding,
} = require('../src/services/brandingService');
const { createRateLimiter } = require('../src/services/rateLimit');

const TENANT_ID = '11111111-2222-3333-4444-555555555555';

// Cliente Supabase fake, só com as cadeias que brandingService usa.
function createFakeSupabase({ withReportFooterColumn = true } = {}) {
  const db = {
    finsight_tenants: [{ id: TENANT_ID, name: 'Antigo', brand_name: 'Antigo Invest' }],
    finsight_tenant_branding: [],
  };

  function builder(table) {
    const state = { table, filters: [], updatePayload: null, upsertPayload: null };
    const api = {
      select() { return api; },
      eq(column, value) { state.filters.push([column, value]); return api; },
      update(payload) { state.updatePayload = payload; return api; },
      upsert(payload) { state.upsertPayload = payload; return api; },
      maybeSingle() { return Promise.resolve(run(true)); },
      single() { return Promise.resolve(run(false)); },
    };

    function matches(row) {
      return state.filters.every(([column, value]) => String(row[column]) === String(value));
    }

    function run(maybe) {
      if (state.updatePayload) {
        const row = db[table].find(matches);
        if (!row) return { data: null, error: null };
        Object.assign(row, state.updatePayload);
        return { data: row, error: null };
      }
      if (state.upsertPayload) {
        if (!withReportFooterColumn && 'report_footer' in state.upsertPayload) {
          return {
            data: null,
            error: { message: "Could not find the 'report_footer' column of 'finsight_tenant_branding'" },
          };
        }
        const existing = db[table].find((row) => row.tenant_id === state.upsertPayload.tenant_id);
        if (existing) {
          Object.assign(existing, state.upsertPayload);
          return { data: existing, error: null };
        }
        const row = { id: 'branding-1', ...state.upsertPayload };
        db[table].push(row);
        return { data: row, error: null };
      }
      const row = db[table].find(matches) || null;
      if (!row && !maybe) return { data: null, error: { message: 'not found' } };
      return { data: row, error: null };
    }

    return api;
  }

  return { db, from: builder };
}

async function testBrandingPersists() {
  const supabase = createFakeSupabase();
  const { branding, error } = validateBrandingPayload(
    {
      tenantName: 'Escritório Alfa',
      brandName: 'Alfa Investimentos',
      logoDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
      primaryColor: '#112233',
      secondaryColor: '#445566',
      reportFooter: 'Rodapé Alfa',
      disclosure: 'Material informativo Alfa.',
    },
    TENANT_ID
  );
  assert.equal(error, undefined);

  const saved = await saveBranding(supabase, branding);
  assert.equal(saved.brandName, 'Alfa Investimentos');
  assert.equal(saved.reportFooter, 'Rodapé Alfa');

  // "Restart" simulado: nova leitura direto do banco devolve a mesma marca.
  const loaded = await loadBranding(supabase, TENANT_ID);
  assert.equal(loaded.tenantName, 'Escritório Alfa');
  assert.equal(loaded.primaryColor, '#112233');
  assert.equal(loaded.logoDataUrl, 'data:image/png;base64,iVBORw0KGgo=');
  console.log('ok - branding persiste e relê do banco');
}

async function testBrandingWithoutFooterColumn() {
  const supabase = createFakeSupabase({ withReportFooterColumn: false });
  const { branding } = validateBrandingPayload(
    { brandName: 'Beta Invest', primaryColor: '#000000', secondaryColor: '#ffffff', reportFooter: 'Rodapé Beta' },
    TENANT_ID
  );
  const saved = await saveBranding(supabase, branding);
  assert.equal(saved.brandName, 'Beta Invest');
  console.log('ok - sem coluna report_footer (migration pendente) grava o restante');
}

function testValidation() {
  assert.equal(isUuid(TENANT_ID), true);
  assert.equal(isUuid('demo'), false);
  assert.equal(validateBrandingPayload({}, TENANT_ID).error, 'BRAND_NAME_REQUIRED');
  assert.equal(
    validateBrandingPayload({ brandName: 'X', primaryColor: 'red' }, TENANT_ID).error,
    'INVALID_COLOR'
  );
  assert.equal(
    validateBrandingPayload({ brandName: 'X', logoDataUrl: 'javascript:alert(1)' }, TENANT_ID).error,
    'INVALID_LOGO'
  );
  assert.equal(
    validateBrandingPayload({ brandName: 'X', logoDataUrl: 'http://inseguro.example/logo.png' }, TENANT_ID).error,
    'INVALID_LOGO'
  );
  assert.equal(mapBrandingRows(null, null), null);
  console.log('ok - validação de payload de marca');
}

function testRateLimit() {
  const limiter = createRateLimiter({ windowMs: 60000, max: 2, bucket: 'teste' });
  const req = { ip: '203.0.113.10', socket: {} };
  let status = null;
  const res = {
    setHeader() {},
    status(code) { status = code; return this; },
    json() { return this; },
  };
  let nextCalls = 0;
  const next = () => { nextCalls += 1; };

  limiter(req, res, next);
  limiter(req, res, next);
  limiter(req, res, next);
  assert.equal(nextCalls, 2);
  assert.equal(status, 429);

  // Outro usuário/IP não é afetado pelo teto do primeiro.
  limiter({ ip: '203.0.113.11', socket: {} }, res, next);
  assert.equal(nextCalls, 3);
  console.log('ok - rate-limit barra na terceira chamada e isola por identidade');
}

(async () => {
  testValidation();
  await testBrandingPersists();
  await testBrandingWithoutFooterColumn();
  testRateLimit();
  console.log('branding + rate-limit: todos os testes passaram');
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
