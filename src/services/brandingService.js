'use strict';

// White-label persistente: a marca do escritório mora no Supabase
// (public.finsight_tenant_branding + nome/marca em public.finsight_tenants),
// não mais num Map em memória do processo da API (que sumia a cada restart).
//
// A tabela já existe no schema do produto (supabase/finsight_setup_do_zero.sql
// no repo f-insight): tenant_id único, logo_url, primary_color,
// secondary_color, disclosure, updated_at. A coluna report_footer é nova
// (migration supabase/finsight_branding_report_footer.sql no repo f-insight);
// enquanto ela não for aplicada, a gravação tenta com ela e, se o banco
// recusar por coluna inexistente, grava sem ela — nada quebra antes da
// migration, e o rodapé passa a persistir assim que ela rodar.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
// Logo: data URL de imagem (upload da tela white-label) ou URL https.
// Teto de tamanho para não virar depósito de arquivo na tabela.
const MAX_LOGO_CHARS = 700000;
const LOGO_DATA_URL_RE = /^data:image\/(png|jpeg|jpg|webp|svg\+xml);base64,[a-zA-Z0-9+/=]+$/;

const defaultBranding = {
  tenantId: 'demo',
  tenantName: 'Escritório Demo',
  brandName: 'Escritório Demo Investimentos',
  logoDataUrl: '',
  primaryColor: '#22d3ee',
  secondaryColor: '#10b981',
  reportFooter: 'Relatório gerado pela plataforma F-Insight White Label.',
  disclosure: 'Material informativo. Não constitui recomendação individual de investimento.',
  updatedAt: null,
};

function isUuid(value) {
  return UUID_RE.test(String(value || '').trim());
}

function cleanText(value, maxLength) {
  return String(value || '').trim().slice(0, maxLength);
}

// Valida e normaliza o payload da tela white-label. Retorna
// { branding } ou { error } — nunca grava payload cru no banco.
function validateBrandingPayload(payload, tenantId) {
  const data = payload || {};
  const tenantName = cleanText(data.tenantName || data.brandName, 120);
  const brandName = cleanText(data.brandName || data.tenantName, 120);
  if (!tenantName || !brandName) {
    return { error: 'BRAND_NAME_REQUIRED' };
  }

  const primaryColor = String(data.primaryColor || defaultBranding.primaryColor).trim();
  const secondaryColor = String(data.secondaryColor || defaultBranding.secondaryColor).trim();
  if (!HEX_COLOR_RE.test(primaryColor) || !HEX_COLOR_RE.test(secondaryColor)) {
    return { error: 'INVALID_COLOR' };
  }

  const logoDataUrl = String(data.logoDataUrl || data.logoUrl || '').trim();
  if (logoDataUrl) {
    const isHttpsUrl = /^https:\/\/[^\s]+$/.test(logoDataUrl) && logoDataUrl.length <= 2048;
    const isDataUrl = LOGO_DATA_URL_RE.test(logoDataUrl) && logoDataUrl.length <= MAX_LOGO_CHARS;
    if (!isHttpsUrl && !isDataUrl) {
      return { error: 'INVALID_LOGO' };
    }
  }

  return {
    branding: {
      tenantId: String(tenantId),
      tenantName,
      brandName,
      logoDataUrl,
      primaryColor,
      secondaryColor,
      reportFooter: cleanText(data.reportFooter, 300) || defaultBranding.reportFooter,
      disclosure: cleanText(data.disclosure, 500) || defaultBranding.disclosure,
    },
  };
}

function mapBrandingRows(tenantRow, brandingRow) {
  if (!tenantRow) return null;
  return {
    tenantId: tenantRow.id,
    tenantName: tenantRow.name || defaultBranding.tenantName,
    brandName: tenantRow.brand_name || tenantRow.name || defaultBranding.brandName,
    logoDataUrl: brandingRow?.logo_url || '',
    primaryColor: brandingRow?.primary_color || defaultBranding.primaryColor,
    secondaryColor: brandingRow?.secondary_color || defaultBranding.secondaryColor,
    reportFooter: brandingRow?.report_footer || defaultBranding.reportFooter,
    disclosure: brandingRow?.disclosure || defaultBranding.disclosure,
    updatedAt: brandingRow?.updated_at || null,
  };
}

async function loadBranding(supabase, tenantId) {
  const [tenantRes, brandingRes] = await Promise.all([
    supabase.from('finsight_tenants').select('id,name,brand_name').eq('id', tenantId).maybeSingle(),
    supabase.from('finsight_tenant_branding').select('*').eq('tenant_id', tenantId).maybeSingle(),
  ]);
  if (tenantRes.error) throw tenantRes.error;
  if (brandingRes.error) throw brandingRes.error;
  return mapBrandingRows(tenantRes.data, brandingRes.data);
}

async function saveBranding(supabase, branding) {
  const tenantUpdate = await supabase
    .from('finsight_tenants')
    .update({ name: branding.tenantName, brand_name: branding.brandName })
    .eq('id', branding.tenantId)
    .select('id,name,brand_name')
    .maybeSingle();
  if (tenantUpdate.error) throw tenantUpdate.error;
  if (!tenantUpdate.data) {
    const notFound = new Error('TENANT_NOT_FOUND');
    notFound.code = 'TENANT_NOT_FOUND';
    throw notFound;
  }

  const row = {
    tenant_id: branding.tenantId,
    logo_url: branding.logoDataUrl || null,
    primary_color: branding.primaryColor,
    secondary_color: branding.secondaryColor,
    disclosure: branding.disclosure,
    report_footer: branding.reportFooter,
    updated_at: new Date().toISOString(),
  };

  let upsert = await supabase
    .from('finsight_tenant_branding')
    .upsert(row, { onConflict: 'tenant_id' })
    .select('*')
    .single();

  // Banco ainda sem a coluna report_footer (migration não aplicada):
  // grava o restante em vez de falhar a tela inteira.
  if (upsert.error && /report_footer/.test(String(upsert.error.message || ''))) {
    const { report_footer: _ignored, ...rowWithoutFooter } = row;
    upsert = await supabase
      .from('finsight_tenant_branding')
      .upsert(rowWithoutFooter, { onConflict: 'tenant_id' })
      .select('*')
      .single();
  }
  if (upsert.error) throw upsert.error;

  return mapBrandingRows(tenantUpdate.data, upsert.data);
}

module.exports = {
  defaultBranding,
  isUuid,
  validateBrandingPayload,
  mapBrandingRows,
  loadBranding,
  saveBranding,
};
