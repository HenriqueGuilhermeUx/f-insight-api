'use strict';
const assert = require('assert');
const { requireAutomationSecret } = require('../src/services/automationAuth');

function run(secretEnv, header) {
  if (secretEnv === undefined) delete process.env.AUTOMATION_SHARED_SECRET;
  else process.env.AUTOMATION_SHARED_SECRET = secretEnv;
  const result = { status: 200, nextCalled: false };
  const req = { get: (name) => (name.toLowerCase() === 'x-finsight-automation-secret' ? header : undefined) };
  const res = { status(code) { result.status = code; return this; }, json() { return this; } };
  requireAutomationSecret(req, res, () => { result.nextCalled = true; });
  return result;
}

assert.strictEqual(run(undefined, 'x').status, 503, 'sem segredo configurado a rota fica fechada');
assert.strictEqual(run('segredo-teste', undefined).status, 401, 'sem header é recusado');
assert.strictEqual(run('segredo-teste', 'errado').status, 401, 'segredo errado é recusado');
assert.strictEqual(run('segredo-teste', 'segredo-teste').nextCalled, true, 'segredo correto passa');
console.log('automationAuth: 4 testes ok');
