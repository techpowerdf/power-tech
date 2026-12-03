/**
 * Suíte Isolada da Fase 1 (Etapa 1.2) — Módulo Empresas B2B & CNPJ Alfanumérico
 *
 * Garantias de isolamento:
 * - Executa em subprocesso isolado com DATA_DIR temporário em os.tmpdir().
 * - Utiliza massa 100% fictícia gerada em memória (ZERO cópia de data/database.json).
 * - Neutraliza .env via DOTENV_CONFIG_PATH vazio e zera todas as variáveis cloud/Postgres.
 * - Impede auto-listen (DISABLE_AUTO_LISTEN=true, porta 80 e 4567 nunca são abertas) e jobs de backup.
 * - Comprova programaticamente isSupabaseConfigured() === false, getPgPool() === null e getSupabaseClient() === null.
 * - Sobe servidor controlado exclusivamente em porta efêmera (127.0.0.1:0).
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const assert = require('assert');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const WORKER_FLAG = '--isolated-worker';

function createFictionalPasswordHash(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.pbkdf2Sync(password, salt, 100000, 64, 'sha512').toString('hex');
  return `${salt}:${hash}`;
}

function httpRequest(port, options, payload) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: options.path,
        method: options.method || 'GET',
        headers: options.headers || {}
      },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => (raw += chunk));
        res.on('end', () => {
          let body = null;
          try {
            body = raw ? JSON.parse(raw) : null;
          } catch {
            body = null;
          }
          resolve({ status: res.statusCode, headers: res.headers, body, raw });
        });
      }
    );
    req.on('error', reject);
    if (payload !== undefined) {
      req.write(typeof payload === 'string' ? payload : JSON.stringify(payload));
    }
    req.end();
  });
}

async function runIsolatedWorker() {
  const tempDir = process.env.ISOLATED_TEST_DIR;
  assert(tempDir && fs.existsSync(tempDir), 'Diretório temporário isolado obrigatório.');

  // 1. Verificações estritas ANTES de importar server/index.js ou subir servidor
  assert.strictEqual(process.env.SUPABASE_URL || '', '', 'SUPABASE_URL deve permanecer vazio no worker');
  assert.strictEqual(process.env.POSTGRES_URL || '', '', 'POSTGRES_URL deve permanecer vazio no worker');
  assert.strictEqual(process.env.DATABASE_URL || '', '', 'DATABASE_URL deve permanecer vazio no worker');
  assert.strictEqual(process.env.JWT_SECRET || '', '', 'JWT_SECRET real não deve vazar para o worker');

  const supabaseService = require('../server/supabaseService');
  const dbModule = require('../server/db');
  const { createToken } = require('../server/authService');

  assert.strictEqual(supabaseService.isSupabaseConfigured(), false, 'isSupabaseConfigured() deve ser estritamente false');
  assert.strictEqual(supabaseService.getPgPool(), null, 'getPgPool() deve ser null');
  assert.strictEqual(supabaseService.getSupabaseClient(), null, 'getSupabaseClient() deve ser null');
  assert(
    path.resolve(dbModule.DB_FILE).startsWith(path.resolve(tempDir)),
    `DB_FILE (${dbModule.DB_FILE}) deve residir dentro de tempDir (${tempDir})`
  );

  // Importa o app Express sem iniciar portas padrão (DISABLE_AUTO_LISTEN=true, require.main !== module)
  const app = require('../server/index');
  if (typeof app.ensureAppInitialized === 'function') {
    await app.ensureAppInitialized();
  }

  // Inicializa servidor controlado exclusivamente em porta efêmera vinculada a 127.0.0.1
  const server = await new Promise((resolve, reject) => {
    const srv = app.listen(0, '127.0.0.1', () => resolve(srv));
    srv.on('error', reject);
  });

  const { port } = server.address();
  assert(port > 0 && port !== 80 && port !== 4567, `Servidor de teste deve rodar em porta efêmera (porta atual: ${port})`);

  const token = createToken({ id: 'usr-test-admin', username: 'admin_teste', role: 'admin' });
  const authHeaders = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`
  };
  const adminHeaders = {
    ...authHeaders,
    'x-admin-password': encodeURIComponent('admin123')
  };

  let passed = 0;
  let total = 0;
  async function runCase(title, fn) {
    total++;
    try {
      await fn();
      passed++;
      console.log(`[PASS] ${total}. ${title}`);
    } catch (err) {
      console.error(`[FAIL] ${total}. ${title}`);
      console.error(`       Erro: ${err.message}`);
      throw err;
    }
  }

  const originalFetch = global.fetch;

  try {
    console.log('================================================================');
    console.log('  TESTES ISOLADOS — FASE 1 / ETAPA 1.2 (MÓDULO EMPRESAS B2B)');
    console.log('================================================================\n');

    await runCase('Comprovação de isolamento (Supabase OFF, DB temporário, porta efêmera)', async () => {
      assert.strictEqual(supabaseService.isSupabaseConfigured(), false);
      assert.strictEqual(supabaseService.getPgPool(), null);
      assert.strictEqual(supabaseService.getSupabaseClient(), null);
      assert(path.resolve(dbModule.DB_FILE).startsWith(path.resolve(tempDir)));
      console.log(`       -> DB_FILE: ${dbModule.DB_FILE} | Porta efêmera: ${port}`);
    });

    await runCase('Preservação de dados históricos e leitura segura de registro órfão fictício', async () => {
      const maintRes = await httpRequest(port, { path: '/api/company-maintenances', headers: authHeaders });
      assert.strictEqual(maintRes.status, 200);
      const orphan = maintRes.body.find((m) => m.id === 'maint-orphan-sim');
      assert(orphan, 'Registro órfão simulado deve permanecer acessível');
      assert.strictEqual(orphan.isOrphanCompany, true);
      assert.strictEqual(orphan.isOrphanEquipment, true);
      assert.strictEqual(orphan.patrimonio, 'PAT-0001');
    });

    await runCase('GET /api/cnpj/:cnpj — Rejeição de inválidos, caracteres especiais, letras nos 2 DVs e tamanhos <> 14 (HTTP 400)', async () => {
      const invalidCases = [
        '12ABC34501DEA5',       // letra na 13ª posição (1º DV)
        '12ABC34501DE3A',       // letra na 14ª posição (2º DV)
        '12.ABC.345/01DE-359',  // > 14 chars (não truncado)
        '12.ABC.345/01DE-3',    // < 14 chars
        '12.ABC.345/01DE-@5',   // caractere inválido @
        '12.ABC.345/01DE-#5',   // caractere inválido #
        '12.ABC.345/01DE-!5',   // caractere inválido !
        '11.222.333/0001-80',   // DV numérico inválido
        '00000000000000'        // zeros repetidos
      ];
      for (const sample of invalidCases) {
        const res = await httpRequest(port, {
          path: `/api/cnpj/${encodeURIComponent(sample)}`,
          headers: authHeaders
        });
        assert.strictEqual(res.status, 400, `Esperado HTTP 400 para ${sample}, veio ${res.status}`);
        assert.strictEqual(res.body.code, 'INVALID_CNPJ');
      }
    });

    await runCase('GET /api/cnpj/:cnpj — Diferenciação entre indisponibilidade (503), não encontrado (404) e sucesso (200) para CNPJ alfanumérico e espaços permitidos', async () => {
      // 1. Simula indisponibilidade externa (erro de rede) -> 503 EXTERNAL_UNAVAILABLE, validCnpj=true
      global.fetch = async () => { throw new Error('ECONNREFUSED'); };
      const unavail = await httpRequest(port, { path: `/api/cnpj/${encodeURIComponent('12.ABC.345/01DE-35')}`, headers: authHeaders });
      assert.strictEqual(unavail.status, 503);
      assert.strictEqual(unavail.body.code, 'EXTERNAL_UNAVAILABLE');
      assert.strictEqual(unavail.body.validCnpj, true);

      // 2. Simula 404 na base externa -> 404 CNPJ_NOT_FOUND, validCnpj=true
      global.fetch = async () => ({ ok: false, status: 404 });
      const notFound = await httpRequest(port, { path: '/api/cnpj/12abc34501de35', headers: authHeaders });
      assert.strictEqual(notFound.status, 404);
      assert.strictEqual(notFound.body.code, 'CNPJ_NOT_FOUND');
      assert.strictEqual(notFound.body.validCnpj, true);

      // 3. Simula retorno bem-sucedido da Minha Receita com CNPJ alfanumérico (incluindo espaços permitidos) -> 200
      global.fetch = async (url) => {
        if (String(url).includes('minhareceita.org')) {
          return {
            ok: true,
            json: async () => ({
              razao_social: 'ALPHA TECH ALFANUMERICA LTDA',
              nome_fantasia: 'ALPHA TECH',
              logradouro: 'RUA TESTE',
              numero: '100',
              municipio: 'BRASILIA',
              uf: 'DF'
            })
          };
        }
        return { ok: false, status: 404 };
      };
      const okRes = await httpRequest(port, { path: '/api/cnpj/12abc34501de35', headers: authHeaders });
      assert.strictEqual(okRes.status, 200);
      assert.strictEqual(okRes.body.cnpj, '12ABC34501DE35');
      assert.strictEqual(okRes.body.formattedCnpj, '12.ABC.345/01DE-35');
      assert.strictEqual(okRes.body.razaoSocial, 'ALPHA TECH ALFANUMERICA LTDA');

      const spacedRes = await httpRequest(port, {
        path: `/api/cnpj/${encodeURIComponent(' 12.ABC.345 / 01DE-35 ')}`,
        headers: authHeaders
      });
      assert.strictEqual(spacedRes.status, 200);
      assert.strictEqual(spacedRes.body.cnpj, '12ABC34501DE35');
      assert.strictEqual(spacedRes.body.formattedCnpj, '12.ABC.345/01DE-35');
      global.fetch = originalFetch;
    });

    let companyAlnumId = null;
    let companyNumId = null;
    let companyEmpty1Id = null;
    let companyEmpty2Id = null;

    await runCase('POST/PUT /api/companies — CNPJ alfanumérico, numérico, vazio, unicidade (409) e preservação de customerId', async () => {
      // 1. Rejeita CNPJ inválido com 400
      const badPost = await httpRequest(
        port,
        { path: '/api/companies', method: 'POST', headers: authHeaders },
        { corporateName: 'EMPRESA INVALIDA', cnpj: '12.ABC.345/01DE-359' }
      );
      assert.strictEqual(badPost.status, 400);
      assert.strictEqual(badPost.body.code, 'INVALID_CNPJ');

      // 2. Cria empresa com CNPJ alfanumérico oficial e vínculo PJ (customerId)
      const okAlnum = await httpRequest(
        port,
        { path: '/api/companies', method: 'POST', headers: authHeaders },
        {
          corporateName: 'EMPRESA ALFA INFORMATICA LTDA',
          tradeName: 'ALFA TECH',
          cnpj: '12.abc.345/01de-35',
          customerId: 'cust-pj-fict',
          planId: 'plan-fict-1',
          planValue: 500,
          planStatus: 'ativo'
        }
      );
      assert.strictEqual(okAlnum.status, 201);
      assert.strictEqual(okAlnum.body.cnpj, '12ABC34501DE35');
      assert.strictEqual(okAlnum.body.customerId, 'cust-pj-fict');
      assert.strictEqual(okAlnum.body.active, true);
      companyAlnumId = okAlnum.body.id;

      // 3. Rejeita duplicidade no POST (sem máscara vs com máscara) -> 409
      const dupPost = await httpRequest(
        port,
        { path: '/api/companies', method: 'POST', headers: authHeaders },
        { corporateName: 'CLONE ALFA LTDA', cnpj: '12ABC34501DE35' }
      );
      assert.strictEqual(dupPost.status, 409);
      assert.strictEqual(dupPost.body.code, 'DUPLICATE_CNPJ');

      // 4. Permite múltiplas empresas com CNPJ vazio (em prospecção)
      const empty1 = await httpRequest(
        port,
        { path: '/api/companies', method: 'POST', headers: authHeaders },
        { corporateName: 'LEAD PROSPECCAO 1', cnpj: '', planStatus: 'em_negociacao' }
      );
      const empty2 = await httpRequest(
        port,
        { path: '/api/companies', method: 'POST', headers: authHeaders },
        { corporateName: 'LEAD PROSPECCAO 2', cnpj: '', planStatus: 'em_negociacao' }
      );
      assert.strictEqual(empty1.status, 201);
      assert.strictEqual(empty2.status, 201);
      companyEmpty1Id = empty1.body.id;
      companyEmpty2Id = empty2.body.id;

      // 5. Cria empresa com CNPJ numérico tradicional
      const okNum = await httpRequest(
        port,
        { path: '/api/companies', method: 'POST', headers: authHeaders },
        { corporateName: 'BETA SERVICOS LTDA', cnpj: '11.222.333/0001-81', planId: 'plan-fict-1', planValue: 450 }
      );
      assert.strictEqual(okNum.status, 201);
      assert.strictEqual(okNum.body.cnpj, '11222333000181');
      companyNumId = okNum.body.id;

      // 6. No PUT: rejeita trocar CNPJ para o de outra empresa (409), mas permite editar mantendo o próprio e preserva customerId
      const dupPut = await httpRequest(
        port,
        { path: `/api/companies/${companyNumId}`, method: 'PUT', headers: authHeaders },
        { cnpj: '12.ABC.345/01DE-35' }
      );
      assert.strictEqual(dupPut.status, 409);

      const selfPut = await httpRequest(
        port,
        { path: `/api/companies/${companyAlnumId}`, method: 'PUT', headers: authHeaders },
        { cnpj: '12.ABC.345/01DE-35', contactRole: 'DIRETORIA TI' }
      );
      assert.strictEqual(selfPut.status, 200);
      assert.strictEqual(selfPut.body.customerId, 'cust-pj-fict', 'PUT deve preservar customerId quando omitido');
    });

    let equipId = null;
    let maintId = null;

    await runCase('Regras de inativação, precedência de status, MRR ativo e filtros de seletores', async () => {
      // Cria equipamento na empresa ativa
      const eqRes = await httpRequest(
        port,
        { path: '/api/company-equipments', method: 'POST', headers: authHeaders },
        { companyId: companyAlnumId, patrimonio: 'PAT-9001', type: 'Notebook', brand: 'Lenovo', model: 'ThinkPad' }
      );
      assert.strictEqual(eqRes.status, 201);
      assert.strictEqual(eqRes.body.active, true);
      assert.strictEqual(eqRes.body.status, 'operacional');
      equipId = eqRes.body.id;

      // Abre manutenção no equipamento ativo
      const mRes = await httpRequest(
        port,
        { path: '/api/company-maintenances', method: 'POST', headers: authHeaders },
        { companyId: companyAlnumId, equipmentId: equipId, reportedIssue: 'Limpeza preventiva' }
      );
      assert.strictEqual(mRes.status, 201);
      maintId = mRes.body.id;

      // Baixa / inativação de equipamento sincroniza active=false e status='baixado'
      const eqInact = await httpRequest(
        port,
        { path: `/api/company-equipments/${equipId}`, method: 'PUT', headers: authHeaders },
        { active: false, deactivationReason: 'OBSOLESCENCIA' }
      );
      assert.strictEqual(eqInact.status, 200);
      assert.strictEqual(eqInact.body.active, false);
      assert.strictEqual(eqInact.body.status, 'baixado');

      // Equipamento baixado NÃO aparece em activeOnly=true, mas permanece em consulta geral
      const eqActiveOnly = await httpRequest(port, { path: '/api/company-equipments?activeOnly=true', headers: authHeaders });
      assert(!eqActiveOnly.body.some((e) => e.id === equipId));
      const eqAll = await httpRequest(port, { path: '/api/company-equipments', headers: authHeaders });
      assert(eqAll.body.some((e) => e.id === equipId));

      // Bloqueia abrir manutenção para equipamento baixado
      const blockedMaint = await httpRequest(
        port,
        { path: '/api/company-maintenances', method: 'POST', headers: authHeaders },
        { companyId: companyAlnumId, equipmentId: equipId, reportedIssue: 'Tentativa indevida' }
      );
      assert.strictEqual(blockedMaint.status, 400);
      assert.strictEqual(blockedMaint.body.code, 'EQUIPMENT_INACTIVE');

      // Reativa equipamento
      const eqReact = await httpRequest(
        port,
        { path: `/api/company-equipments/${equipId}`, method: 'PUT', headers: authHeaders },
        { active: true }
      );
      assert.strictEqual(eqReact.status, 200);
      assert.strictEqual(eqReact.body.active, true);
      assert.strictEqual(eqReact.body.status, 'operacional');

      // Precedência explícita: { active: true, status: 'baixado' } -> 'baixado' deve prevalecer
      const eqPrecedence = await httpRequest(
        port,
        { path: `/api/company-equipments/${equipId}`, method: 'PUT', headers: authHeaders },
        { active: true, status: 'baixado' }
      );
      assert.strictEqual(eqPrecedence.status, 200);
      assert.strictEqual(eqPrecedence.body.active, false);
      assert.strictEqual(eqPrecedence.body.status, 'baixado');
      const eqActiveOnlyAfterPrec = await httpRequest(port, { path: '/api/company-equipments?activeOnly=true', headers: authHeaders });
      assert(!eqActiveOnlyAfterPrec.body.some((e) => e.id === equipId));

      // Reativa novamente o equipamento (fica operacional)
      const eqReactAgain = await httpRequest(
        port,
        { path: `/api/company-equipments/${equipId}`, method: 'PUT', headers: authHeaders },
        { active: true }
      );
      assert.strictEqual(eqReactAgain.status, 200);
      assert.strictEqual(eqReactAgain.body.active, true);
      assert.strictEqual(eqReactAgain.body.status, 'operacional');

      // Contrato suspenso sai do MRR ativo mesmo com active=true
      const susp = await httpRequest(
        port,
        { path: `/api/companies/${companyAlnumId}`, method: 'PUT', headers: authHeaders },
        { planStatus: 'suspenso' }
      );
      assert.strictEqual(susp.body.active, true);
      assert.strictEqual(susp.body.planStatus, 'suspenso');
      assert.strictEqual(susp.body.countsForActiveMrr, false);

      // Volta para ativo e depois testa ciclo padrão Ativo -> Inativo (vira cancelado) -> Reativado (volta para ativo)
      const backAtivo = await httpRequest(
        port,
        { path: `/api/companies/${companyAlnumId}`, method: 'PUT', headers: authHeaders },
        { planStatus: 'ativo' }
      );
      assert.strictEqual(backAtivo.body.countsForActiveMrr, true);

      // Inativação de empresa sincroniza active=false e planStatus='cancelado', oculta de activeOnly=true
      const compInact = await httpRequest(
        port,
        { path: `/api/companies/${companyAlnumId}`, method: 'PUT', headers: authHeaders },
        { active: false, inactivationReason: 'ENCERRAMENTO CONTRATUAL' }
      );
      assert.strictEqual(compInact.body.active, false);
      assert.strictEqual(compInact.body.planStatus, 'cancelado');
      assert.strictEqual(compInact.body.countsForActiveMrr, false);

      const activeComps = await httpRequest(port, { path: '/api/companies?activeOnly=true', headers: authHeaders });
      assert(!activeComps.body.some((c) => c.id === companyAlnumId));
      const allComps = await httpRequest(port, { path: '/api/companies', headers: authHeaders });
      assert(allComps.body.some((c) => c.id === companyAlnumId));

      // Bloqueia cadastrar equipamento em empresa inativa
      const blockedEq = await httpRequest(
        port,
        { path: '/api/company-equipments', method: 'POST', headers: authHeaders },
        { companyId: companyAlnumId, patrimonio: 'PAT-9999' }
      );
      assert.strictEqual(blockedEq.status, 400);
      assert.strictEqual(blockedEq.body.code, 'COMPANY_INACTIVE');

      // Bloqueia abrir manutenção para empresa inativa mesmo quando o equipamento NÃO está baixado
      const blockedMaintCompInact = await httpRequest(
        port,
        { path: '/api/company-maintenances', method: 'POST', headers: authHeaders },
        { companyId: companyAlnumId, equipmentId: equipId, reportedIssue: 'Tentativa com empresa inativa e equip operacional' }
      );
      assert.strictEqual(blockedMaintCompInact.status, 400);
      assert.strictEqual(blockedMaintCompInact.body.code, 'COMPANY_INACTIVE');

      // Reativa empresa (sai de cancelado para ativo automaticamente)
      const compReact = await httpRequest(
        port,
        { path: `/api/companies/${companyAlnumId}`, method: 'PUT', headers: authHeaders },
        { active: true }
      );
      assert.strictEqual(compReact.body.active, true);
      assert.strictEqual(compReact.body.planStatus, 'ativo');
      assert.strictEqual(compReact.body.countsForActiveMrr, true);

      // Atualização do nome da empresa propaga companyName para equipamentos vinculados
      const compRename = await httpRequest(
        port,
        { path: `/api/companies/${companyAlnumId}`, method: 'PUT', headers: authHeaders },
        { tradeName: 'ALFA TECH RENOMEADA' }
      );
      assert.strictEqual(compRename.status, 200);
      assert.strictEqual(compRename.body.tradeName, 'ALFA TECH RENOMEADA');
      const eqAfterRename = await httpRequest(port, { path: '/api/company-equipments', headers: authHeaders });
      const linkedEq = eqAfterRename.body.find((e) => e.id === equipId);
      assert(linkedEq, 'Equipamento vinculado deve existir');
      assert.strictEqual(linkedEq.companyName, 'ALFA TECH RENOMEADA', 'Nome atualizado da empresa deve propagar para companyName do equipamento');

      // Inativação de plano
      const planInact = await httpRequest(
        port,
        { path: '/api/company-plans/plan-fict-1', method: 'PUT', headers: authHeaders },
        { active: false }
      );
      assert.strictEqual(planInact.status, 200);
      assert.strictEqual(planInact.body.active, false);
      const activePlans = await httpRequest(port, { path: '/api/company-plans?activeOnly=true', headers: authHeaders });
      assert(!activePlans.body.some((p) => p.id === 'plan-fict-1'));
    });

    await runCase('Bloqueio de exclusões com dependências (HTTP 409) e exclusão limpa com senha admin', async () => {
      // Tenta excluir plano vinculado à empresa -> 409
      const delPlanFail = await httpRequest(port, { path: '/api/company-plans/plan-fict-1', method: 'DELETE', headers: adminHeaders });
      assert.strictEqual(delPlanFail.status, 409);
      assert.strictEqual(delPlanFail.body.code, 'HAS_DEPENDENCIES');

      // Tenta excluir empresa com equipamento/manutenção -> 409
      const delCompFail = await httpRequest(port, { path: `/api/companies/${companyAlnumId}`, method: 'DELETE', headers: adminHeaders });
      assert.strictEqual(delCompFail.status, 409);
      assert.strictEqual(delCompFail.body.code, 'HAS_DEPENDENCIES');

      // Tenta excluir equipamento com manutenção -> 409
      const delEqFail = await httpRequest(port, { path: `/api/company-equipments/${equipId}`, method: 'DELETE', headers: adminHeaders });
      assert.strictEqual(delEqFail.status, 409);
      assert.strictEqual(delEqFail.body.code, 'HAS_DEPENDENCIES');

      // Exclusão sem senha admin deve ser barrada com 403
      const noPwdDel = await httpRequest(port, { path: `/api/company-maintenances/${maintId}`, method: 'DELETE', headers: authHeaders });
      assert.strictEqual(noPwdDel.status, 403);

      // Exclusão em ordem limpa (manutenção -> equipamento -> empresa -> plano) com senha admin -> 200
      assert.strictEqual((await httpRequest(port, { path: `/api/company-maintenances/${maintId}`, method: 'DELETE', headers: adminHeaders })).status, 200);
      assert.strictEqual((await httpRequest(port, { path: `/api/company-equipments/${equipId}`, method: 'DELETE', headers: adminHeaders })).status, 200);
      assert.strictEqual((await httpRequest(port, { path: `/api/companies/${companyAlnumId}`, method: 'DELETE', headers: adminHeaders })).status, 200);
      assert.strictEqual((await httpRequest(port, { path: `/api/companies/${companyNumId}`, method: 'DELETE', headers: adminHeaders })).status, 200);
      assert.strictEqual((await httpRequest(port, { path: `/api/companies/${companyEmpty1Id}`, method: 'DELETE', headers: adminHeaders })).status, 200);
      assert.strictEqual((await httpRequest(port, { path: `/api/companies/${companyEmpty2Id}`, method: 'DELETE', headers: adminHeaders })).status, 200);
      assert.strictEqual((await httpRequest(port, { path: '/api/company-plans/plan-fict-1', method: 'DELETE', headers: adminHeaders })).status, 200);

      // Registro órfão histórico fictício continua íntegro
      const maintCheck = await httpRequest(port, { path: '/api/company-maintenances', headers: authHeaders });
      assert(maintCheck.body.some((m) => m.id === 'maint-orphan-sim'));
    });

    await runCase('Compatibilidade de registros legados sem campo active e duplicidade contra CNPJ mascarado no JSON', async () => {
      // 1. Planos legados sem campo `active` devem ser tratados como ativos (`active !== false`)
      const activePlans = await httpRequest(port, { path: '/api/company-plans?activeOnly=true', headers: authHeaders });
      assert.strictEqual(activePlans.status, 200);
      const legacyPlan = activePlans.body.find((p) => p.id === 'plan-legacy-no-active');
      assert(legacyPlan, 'Plano legado sem campo active deve aparecer em activeOnly=true');
      assert.strictEqual(legacyPlan.active, true);

      // 2. Empresas legadas sem campo `active` devem aparecer em activeOnly=true e manter countsForActiveMrr=true
      const activeComps = await httpRequest(port, { path: '/api/companies?activeOnly=true', headers: authHeaders });
      assert.strictEqual(activeComps.status, 200);
      const legacyComp = activeComps.body.find((c) => c.id === 'comp-legacy-no-active');
      assert(legacyComp, 'Empresa legada sem campo active deve aparecer em activeOnly=true');
      assert.strictEqual(legacyComp.active, true);
      assert.strictEqual(legacyComp.planStatus, 'ativo');
      assert.strictEqual(legacyComp.countsForActiveMrr, true);

      // 3. Equipamentos legados sem campos `active`/`status` devem normalizar para active=true e status='operacional'
      const activeEqs = await httpRequest(port, { path: '/api/company-equipments?activeOnly=true', headers: authHeaders });
      assert.strictEqual(activeEqs.status, 200);
      const legacyEq = activeEqs.body.find((e) => e.id === 'eq-legacy-no-active');
      assert(legacyEq, 'Equipamento legado sem campo active deve aparecer em activeOnly=true');
      assert.strictEqual(legacyEq.active, true);
      assert.strictEqual(legacyEq.status, 'operacional');

      // 4. Verificação de duplicidade contra empresa legada gravada COM máscara ("00.000.000/0001-91") no JSON
      const dupPostUnmasked = await httpRequest(
        port,
        { path: '/api/companies', method: 'POST', headers: authHeaders },
        { corporateName: 'DUPLICADA SEM MASCARA LTDA', cnpj: '00000000000191' }
      );
      assert.strictEqual(dupPostUnmasked.status, 409);
      assert.strictEqual(dupPostUnmasked.body.code, 'DUPLICATE_CNPJ');

      const dupPostMasked = await httpRequest(
        port,
        { path: '/api/companies', method: 'POST', headers: authHeaders },
        { corporateName: 'DUPLICADA COM MASCARA LTDA', cnpj: '00.000.000/0001-91' }
      );
      assert.strictEqual(dupPostMasked.status, 409);
      assert.strictEqual(dupPostMasked.body.code, 'DUPLICATE_CNPJ');

      // Também no PUT tentando adotar o CNPJ do registro legado mascarado
      const dupPut = await httpRequest(
        port,
        { path: '/api/companies/comp-only-maint', method: 'PUT', headers: authHeaders },
        { cnpj: '00000000000191' }
      );
      assert.strictEqual(dupPut.status, 409);
      assert.strictEqual(dupPut.body.code, 'DUPLICATE_CNPJ');
    });

    await runCase('Bloqueio DELETE /api/companies/:id (409) para empresa com apenas manutenção ou apenas equipamento baixado', async () => {
      // 1. Empresa pré-semeada com APENAS manutenção vinculada (zero equipamentos) -> 409 HAS_DEPENDENCIES
      const delOnlyMaint = await httpRequest(
        port,
        { path: '/api/companies/comp-only-maint', method: 'DELETE', headers: adminHeaders }
      );
      assert.strictEqual(delOnlyMaint.status, 409);
      assert.strictEqual(delOnlyMaint.body.code, 'HAS_DEPENDENCIES');

      // 2. Empresa com APENAS equipamento no estado 'baixado' -> 409 HAS_DEPENDENCIES
      const compBaixadoRes = await httpRequest(
        port,
        { path: '/api/companies', method: 'POST', headers: authHeaders },
        { corporateName: 'EMPRESA EQUIPAMENTO BAIXADO LTDA', cnpj: '' }
      );
      assert.strictEqual(compBaixadoRes.status, 201);
      const compBaixadoId = compBaixadoRes.body.id;

      const eqBaixadoCreate = await httpRequest(
        port,
        { path: '/api/company-equipments', method: 'POST', headers: authHeaders },
        { companyId: compBaixadoId, patrimonio: 'PAT-BAIX-1', type: 'Desktop' }
      );
      assert.strictEqual(eqBaixadoCreate.status, 201);
      const eqBaixadoId = eqBaixadoCreate.body.id;

      const eqBaixadoUpdate = await httpRequest(
        port,
        { path: `/api/company-equipments/${eqBaixadoId}`, method: 'PUT', headers: authHeaders },
        { status: 'baixado' }
      );
      assert.strictEqual(eqBaixadoUpdate.status, 200);
      assert.strictEqual(eqBaixadoUpdate.body.active, false);
      assert.strictEqual(eqBaixadoUpdate.body.status, 'baixado');

      const delOnlyBaixado = await httpRequest(
        port,
        { path: `/api/companies/${compBaixadoId}`, method: 'DELETE', headers: adminHeaders }
      );
      assert.strictEqual(delOnlyBaixado.status, 409);
      assert.strictEqual(delOnlyBaixado.body.code, 'HAS_DEPENDENCIES');

      // Limpeza do caso temporário na base isolada
      assert.strictEqual(
        (await httpRequest(port, { path: `/api/company-equipments/${eqBaixadoId}`, method: 'DELETE', headers: adminHeaders })).status,
        200
      );
      assert.strictEqual(
        (await httpRequest(port, { path: `/api/companies/${compBaixadoId}`, method: 'DELETE', headers: adminHeaders })).status,
        200
      );
    });

    console.log('\n================================================================');
    console.log(`   RESULTADO: ${passed} de ${total} BLOCOS PASSARAM COM SUCESSO!`);
    console.log('================================================================');
  } finally {
    global.fetch = originalFetch;
    await new Promise((res) => server.close(res));
  }
}

function runCoordinator() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'powertech-companies-phase1-'));
  const emptyEnvFile = path.join(tempDir, '.env.empty');
  fs.writeFileSync(emptyEnvFile, '', 'utf8');

  // Massa 100% fictícia em memória — NUNCA copia data/database.json e NUNCA importa authService/db no coordenador
  const syntheticDb = {
    storeSettings: { storeName: 'Loja Ficticia Teste', tradeName: 'Loja Teste' },
    users: [
      {
        id: 'usr-test-admin',
        username: 'admin_teste',
        name: 'Admin Teste',
        role: 'admin',
        active: true,
        passwordHash: createFictionalPasswordHash('admin123'),
        createdAt: new Date().toISOString()
      }
    ],
    customers: [
      {
        id: 'cust-pj-fict',
        name: 'CLIENTE PJ FICTICIO LTDA',
        tradeName: 'CLIENTE PJ FICTICIO',
        document: '12345678000199',
        phone: '(61) 3333-0000',
        whatsapp: '(61) 99999-0000',
        createdAt: new Date().toISOString()
      }
    ],
    products: [],
    services: [],
    workOrders: [],
    sales: [],
    quotes: [],
    expenses: [],
    sellers: [],
    companies: [
      {
        id: 'comp-legacy-no-active',
        corporateName: 'EMPRESA LEGADA SEM ACTIVE LTDA',
        tradeName: 'LEGADA SEM ACTIVE',
        cnpj: '00.000.000/0001-91',
        planId: 'plan-legacy-no-active',
        planValue: 300,
        planStatus: 'ativo',
        createdAt: '2026-10-01T10:00:00.000Z'
      },
      {
        id: 'comp-only-maint',
        corporateName: 'EMPRESA APENAS MANUTENCAO LTDA',
        tradeName: 'APENAS MANUTENCAO',
        cnpj: '',
        planId: 'plan-legacy-no-active',
        planValue: 200,
        planStatus: 'ativo',
        active: true,
        createdAt: '2026-10-05T10:00:00.000Z'
      }
    ],
    companyPlans: [
      {
        id: 'plan-fict-1',
        name: 'PLANO BRONZE FICTICIO',
        code: 'BRZ-FICT',
        monthlyFee: 450,
        billingCycle: 'mensal',
        slaHours: 24,
        equipmentLimit: 10,
        preventiveVisitsPerMonth: 1,
        includesRemoteSupport: true,
        includesParts: false,
        active: true,
        createdAt: new Date().toISOString()
      },
      {
        id: 'plan-legacy-no-active',
        name: 'PLANO LEGADO SEM ACTIVE',
        code: 'LEG-01',
        monthlyFee: 300,
        billingCycle: 'mensal',
        slaHours: 24,
        equipmentLimit: 5,
        preventiveVisitsPerMonth: 1,
        includesRemoteSupport: true,
        includesParts: false,
        createdAt: '2026-10-01T10:00:00.000Z'
      }
    ],
    companyEquipments: [
      {
        id: 'eq-legacy-no-active',
        companyId: 'comp-legacy-no-active',
        companyName: 'LEGADA SEM ACTIVE',
        patrimonio: 'PAT-LEG-1',
        type: 'Notebook',
        brand: 'Dell',
        model: 'Latitude',
        createdAt: '2026-10-01T10:00:00.000Z'
      }
    ],
    companyMaintenances: [
      {
        id: 'maint-orphan-sim',
        orderNumber: 1,
        companyId: 'comp-removed-legacy',
        companyName: 'EMPRESA LEGADA FICTICIA',
        equipmentId: 'eq-removed-legacy',
        patrimonio: 'PAT-0001',
        equipmentDescription: 'EQUIPAMENTO LEGADO FICTICIO',
        type: 'preventiva',
        reportedIssue: 'Manutenção histórica preservada',
        status: 'aberta',
        coveredByPlan: true,
        items: [],
        partsTotal: 0,
        servicesTotal: 0,
        discount: 0,
        total: 0,
        warrantyDays: 90,
        entryDate: '2026-11-24',
        technicianName: 'TECNICO TESTE',
        createdAt: '2026-11-24T12:00:00.000Z'
      },
      {
        id: 'maint-only-comp',
        orderNumber: 2,
        companyId: 'comp-only-maint',
        companyName: 'APENAS MANUTENCAO',
        equipmentId: 'eq-antigo-removido',
        patrimonio: 'PAT-0002',
        equipmentDescription: 'IMPRESSORA HISTORICA',
        type: 'corretiva',
        reportedIssue: 'Vínculo apenas por manutenção',
        status: 'concluida',
        coveredByPlan: true,
        items: [],
        partsTotal: 0,
        servicesTotal: 0,
        discount: 0,
        total: 0,
        warrantyDays: 90,
        entryDate: '2026-11-20',
        technicianName: 'TECNICO TESTE',
        createdAt: '2026-11-20T12:00:00.000Z'
      }
    ]
  };

  fs.writeFileSync(path.join(tempDir, 'database.json'), JSON.stringify(syntheticDb, null, 2), 'utf8');

  try {
    // Constrói ambiente estritamente sanitizado sem herdar variáveis sensíveis ou de conexão via ...process.env
    const safeRuntimeKeys = [
      'PATH', 'Path',
      'SYSTEMROOT', 'SystemRoot',
      'COMSPEC', 'ComSpec',
      'WINDIR', 'windir',
      'PATHEXT', 'OS',
      'TEMP', 'TMP', 'TMPDIR',
      'USERPROFILE', 'HOME',
      'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE',
      'APPDATA', 'LOCALAPPDATA',
      'LANG', 'LC_ALL'
    ];
    const childEnv = {};
    for (const key of safeRuntimeKeys) {
      if (process.env[key] !== undefined) {
        childEnv[key] = process.env[key];
      }
    }
    Object.assign(childEnv, {
      ISOLATED_TEST_DIR: tempDir,
      DATA_DIR: tempDir,
      DOTENV_CONFIG_PATH: emptyEnvFile,
      DISABLE_AUTO_LISTEN: 'true',
      DISABLE_BACKGROUND_JOBS: 'true',
      NODE_ENV: 'test',
      JWT_SECRET: '',
      PORT: '',
      VERCEL: '',
      POSTGRES_URL: '',
      DATABASE_URL: '',
      POSTGRES_PRISMA_URL: '',
      SUPABASE_DB_URL: '',
      SUPABASE_URL: '',
      NEXT_PUBLIC_SUPABASE_URL: '',
      VITE_SUPABASE_URL: '',
      SUPABASE_ANON_KEY: '',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: '',
      SUPABASE_SERVICE_ROLE_KEY: ''
    });

    const result = spawnSync(process.execPath, [__filename, WORKER_FLAG], {
      env: childEnv,
      stdio: 'inherit'
    });

    if (result.status !== 0) {
      process.exit(result.status || 1);
    }
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

if (process.argv.includes(WORKER_FLAG)) {
  runIsolatedWorker().catch((err) => {
    console.error('Erro fatal no worker isolado:', err);
    process.exit(1);
  });
} else {
  runCoordinator();
}
