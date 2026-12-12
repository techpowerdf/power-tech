const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { createRequire } = require('module');
const { rolldown } = require('rolldown');

const ROOT = path.resolve(__dirname, '..');
const rootRequire = createRequire(path.join(ROOT, 'package.json'));
const React = rootRequire('react');
const ReactDOMServer = rootRequire('react-dom/server');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'powertech-p16-fiscal-'));

for (const key of [
  'SUPABASE_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
  'SUPABASE_ANON_KEY',
  'SUPABASE_KEY',
  'DATABASE_URL',
  'POSTGRES_URL',
  'POSTGRES_PRISMA_URL',
  'SUPABASE_DB_URL',
  'PGHOST',
  'PGUSER',
  'PGDATABASE',
  'PGPASSWORD',
]) {
  delete process.env[key];
}

process.env.NODE_ENV = 'test';
process.env.DOTENV_CONFIG_PATH = '';
process.env.DATA_DIR = tempDir;
process.env.JWT_SECRET = 'isolated_p16_fiscal_secret_99887766';
process.env.DISABLE_AUTO_LISTEN = 'true';
process.env.DISABLE_BACKGROUND_JOBS = 'true';

const dbModule = require('../server/db.js');
const authService = require('../server/authService.js');
const app = require('../server/index.js');

const SECRET_API_TOKEN = 'SEGREDO_REAL_API_FISCAL_NAO_EXPOR_987654';
const SECRET_CSC_TOKEN = 'SEGREDO_REAL_CSC_TOKEN_NAO_EXPOR_123456';
const SECRET_FUTURE_DB_ONLY = 'SEGREDO_EXTRA_INTERNO_NAO_EXPOR_000111';

function startEphemeralServer(expressApp) {
  return new Promise((resolve) => {
    const server = expressApp.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}

function apiRequest(port, method, reqPath, { token, body } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : JSON.stringify(body);
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: reqPath,
        method,
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(payload
            ? {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(payload),
              }
            : {}),
        },
      },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => {
          raw += chunk;
        });
        res.on('end', () => {
          let parsed = raw;
          try {
            parsed = JSON.parse(raw);
          } catch {}
          resolve({ status: res.statusCode, raw, json: parsed });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function bundleCjs(entryRelPath, externals = []) {
  const safeName = entryRelPath.replace(/[^a-zA-Z0-9_-]/g, '_');
  const outDir = path.join(tempDir, 'bundle_' + safeName);
  const bundle = await rolldown({
    input: path.join(ROOT, entryRelPath),
    external: (id) => externals.some((ext) => id === ext || id.startsWith(ext + '/')),
  });
  await bundle.write({ dir: outDir, format: 'cjs' });
  const jsFile = fs.readdirSync(outDir).find((f) => f.endsWith('.js'));
  const filePath = path.join(outDir, jsFile);
  const code = fs.readFileSync(filePath, 'utf8');
  const mod = { exports: {} };
  const customRequire = (id) => rootRequire(id);
  const winStub = {
    location: { origin: 'http://127.0.0.1' },
    addEventListener: () => {},
    removeEventListener: () => {},
    print: () => {},
    confirm: () => true,
    alert: () => {},
    atob,
    btoa,
  };
  vm.runInNewContext(code, {
    module: mod,
    exports: mod.exports,
    require: customRequire,
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    window: winStub,
    self: winStub,
    atob,
    btoa,
    document: { addEventListener: () => {}, removeEventListener: () => {} },
    navigator: { clipboard: { writeText: async () => {} } },
    URLSearchParams,
    TextEncoder,
    TextDecoder,
    __filename: filePath,
    __dirname: outDir,
    console,
    process,
    Buffer,
    setTimeout,
    clearTimeout,
  });
  return mod.exports;
}

function assertNoSecretsInString(str, secrets, contextLabel) {
  for (const s of secrets) {
    assert.strictEqual(
      String(str || '').includes(s),
      false,
      `${contextLabel}: segredo fiscal não deve aparecer em texto/JSON/erro/log`
    );
  }
}

async function main() {
  const passwordHash = authService.hashPassword('senha1234');
  const nowIso = new Date().toISOString();

  const initialDb = {
    storeSettings: {
      storeName: 'Power Tech Teste P1.6',
      tradeName: 'Power Tech',
      adminPasswordHash: passwordHash,
      nextWorkOrderNumber: 5000,
      nextSaleNumber: 6000,
    },
    fiscalConfig: {
      companyName: 'POWER TECH INFORMATICA LTDA',
      tradeName: 'POWER TECH',
      cnpj: '12.345.678/0001-90',
      stateRegistration: 'ISENTO',
      municipalRegistration: '12345',
      taxRegime: 'simples_nacional',
      cscId: '000001',
      cscToken: SECRET_CSC_TOKEN,
      apiProvider: 'simulador',
      apiToken: SECRET_API_TOKEN,
      environment: 'homologacao',
      defaultNfeCfop: '5102',
      defaultNfseCnae: '9511-8/00',
      defaultNfseServiceCode: '01.07',
      issRate: 2.5,
      certificatePassword: SECRET_FUTURE_DB_ONLY,
    },
    fiscalInvoices: [
      {
        id: 'inv-p16-1',
        type: 'nfe',
        referenceType: 'venda',
        referenceId: 'sale-p16-1',
        number: 101,
        series: 1,
        accessKey: '35260112345678000190550010000001011000001010',
        protocol: '135260000123456',
        status: 'autorizada',
        total: 350,
        recipientName: 'CLIENTE FISCAL TESTE',
        recipientDocument: '12345678909',
        xmlUrl: '#',
        danfeUrl: '#',
        issuedAt: nowIso,
      },
    ],
    users: [
      {
        id: 'u-admin',
        username: 'admin',
        name: 'Administrador',
        role: 'admin',
        active: true,
        passwordHash,
      },
      {
        id: 'u-fiscal',
        username: 'fiscal_user',
        name: 'Operador Fiscal',
        role: 'operador',
        active: true,
        passwordHash,
        permissions: {
          dashboard: true,
          workOrders: true,
          pos: true,
          quotes: true,
          inventory: true,
          services: true,
          customers: true,
          fiscal: true,
          reports: false,
          expenses: false,
        },
      },
      {
        id: 'u-nofiscal',
        username: 'operador_sem_fiscal',
        name: 'Operador Sem Fiscal',
        role: 'operador',
        active: true,
        passwordHash,
        permissions: {
          dashboard: true,
          workOrders: true,
          pos: true,
          quotes: true,
          inventory: true,
          services: true,
          customers: true,
          fiscal: false,
          reports: false,
          expenses: false,
        },
      },
    ],
    products: [
      {
        id: 'prod-p16-1',
        name: 'FONTE ATX 500W',
        price: 250,
        costPrice: 140,
        stock: 10,
        isActive: true,
      },
    ],
    services: [
      {
        id: 'serv-p16-1',
        name: 'DIAGNOSTICO TECNICO',
        price: 100,
        costPrice: 30,
      },
    ],
    customers: [{ id: 'cust-p16-1', name: 'CLIENTE OPERACIONAL', document: '12345678909' }],
    workOrders: [
      {
        id: 'os-p16-1',
        number: 5001,
        customerId: 'cust-p16-1',
        customerName: 'CLIENTE OPERACIONAL',
        status: 'aberta',
        total: 100,
        items: [],
        createdAt: nowIso,
      },
    ],
    sales: [
      {
        id: 'sale-p16-1',
        number: 6001,
        customerId: 'cust-p16-1',
        customerName: 'CLIENTE FISCAL TESTE',
        status: 'concluida',
        items: [
          {
            id: 'si-1',
            productId: 'prod-p16-1',
            description: 'FONTE ATX 500W',
            quantity: 1,
            unitPrice: 350,
            costPrice: 140,
            total: 350,
          },
        ],
        subtotal: 350,
        discount: 0,
        total: 350,
        createdAt: nowIso,
      },
    ],
    quotes: [],
    sellers: [],
    expenses: [],
    receivables: [],
    stockMovements: [],
    stockOperations: [],
  };

  fs.writeFileSync(dbModule.DB_FILE, JSON.stringify(initialDb, null, 2));
  dbModule.invalidateDatabaseCache();
  await app.ensureAppInitialized();

  const { server, port } = await startEphemeralServer(app);
  const login = async (username) => {
    const r = await apiRequest(port, 'POST', '/api/auth/login', {
      body: { username, password: 'senha1234' },
    });
    assert.strictEqual(r.status, 200, `Login ${username} falhou`);
    return r.json.token;
  };
  const adminToken = await login('admin');
  const fiscalToken = await login('fiscal_user');
  const noFiscalToken = await login('operador_sem_fiscal');

  const capturedLogs = [];
  const originalConsoleLog = console.log;
  const originalConsoleError = console.error;
  console.log = (...args) => capturedLogs.push(args.map((a) => String(a)).join(' '));
  console.error = (...args) => capturedLogs.push(args.map((a) => String(a)).join(' '));
  const allKnownSecrets = [SECRET_API_TOKEN, SECRET_CSC_TOKEN, SECRET_FUTURE_DB_ONLY];

  try {
    // 1. Usuário sem permissão recebe 403 em GET de notas fiscais
    const resInvDenied = await apiRequest(port, 'GET', '/api/fiscal/invoices', { token: noFiscalToken });
    assert.strictEqual(resInvDenied.status, 403);
    assert.strictEqual(resInvDenied.json.code, 'FORBIDDEN_FISCAL_PERMISSION');
    assertNoSecretsInString(resInvDenied.raw, allKnownSecrets, 'GET /api/fiscal/invoices 403');

    // 2. Usuário sem permissão recebe 403 em GET de configuração fiscal
    const resCfgDenied = await apiRequest(port, 'GET', '/api/fiscal/config', { token: noFiscalToken });
    assert.strictEqual(resCfgDenied.status, 403);
    assert.strictEqual(resCfgDenied.json.code, 'FORBIDDEN_FISCAL_PERMISSION');
    assertNoSecretsInString(resCfgDenied.raw, allKnownSecrets, 'GET /api/fiscal/config 403');

    // 3. Usuário sem permissão recebe 403 em PUT de configuração fiscal (e emissão)
    const resPutDenied = await apiRequest(port, 'PUT', '/api/fiscal/config', {
      token: noFiscalToken,
      body: { issRate: 9.9, apiToken: 'TENTATIVA_INJECAO' },
    });
    assert.strictEqual(resPutDenied.status, 403);
    assert.strictEqual(resPutDenied.json.code, 'FORBIDDEN_FISCAL_PERMISSION');
    assert.strictEqual(dbModule.getDatabase().fiscalConfig.issRate, 2.5);
    assert.strictEqual(dbModule.getDatabase().fiscalConfig.apiToken, SECRET_API_TOKEN);

    // 4 & 5. Admin e usuário autorizado (fiscal: true) acessam GET sem receber segredos e sem alterar o banco
    for (const [label, tok] of [
      ['admin', adminToken],
      ['fiscal_user', fiscalToken],
    ]) {
      const invOk = await apiRequest(port, 'GET', '/api/fiscal/invoices', { token: tok });
      assert.strictEqual(invOk.status, 200, `${label}: GET /api/fiscal/invoices deve retornar 200`);
      assert.strictEqual(Array.isArray(invOk.json), true);
      assert.strictEqual(invOk.json.length, 1);

      const cfgOk = await apiRequest(port, 'GET', '/api/fiscal/config', { token: tok });
      assert.strictEqual(cfgOk.status, 200, `${label}: GET /api/fiscal/config deve retornar 200`);
      assert.strictEqual('apiToken' in cfgOk.json, false, `${label}: GET nunca pode retornar apiToken`);
      assert.strictEqual('cscToken' in cfgOk.json, false, `${label}: GET nunca pode retornar cscToken`);
      assert.strictEqual('certificatePassword' in cfgOk.json, false, `${label}: GET nunca pode retornar outros segredos`);
      assert.strictEqual(cfgOk.json.hasApiToken, true);
      assert.strictEqual(cfgOk.json.hasCscToken, true);
      assert.strictEqual(cfgOk.json.cscId, '000001');
      assert.strictEqual(cfgOk.json.companyName, 'POWER TECH INFORMATICA LTDA');
      assertNoSecretsInString(cfgOk.raw, allKnownSecrets, `${label} GET /api/fiscal/config`);
    }

    // Garante que leitura (GET) não sobrescreveu nem mascarou os segredos persistidos no banco
    assert.strictEqual(dbModule.getDatabase().fiscalConfig.apiToken, SECRET_API_TOKEN);
    assert.strictEqual(dbModule.getDatabase().fiscalConfig.cscToken, SECRET_CSC_TOKEN);

    // Emitir em modo simulador como usuário autorizado continua funcionando
    const emitOk = await apiRequest(port, 'POST', '/api/fiscal/emit', {
      token: fiscalToken,
      body: {
        type: 'nfe',
        referenceType: 'venda',
        referenceId: 'sale-p16-1',
        recipient: { name: 'CLIENTE FISCAL TESTE', document: '12345678909' },
        items: initialDb.sales[0].items,
        total: 350,
      },
    });
    assert.strictEqual(emitOk.status, 200);
    assert.strictEqual(emitOk.json.success, true);
    assertNoSecretsInString(emitOk.raw, allKnownSecrets, 'POST /api/fiscal/emit');

    // 6 & 7. PUT sem tokens não devolve segredos e preserva valores existentes no banco
    const putWithoutTokens = await apiRequest(port, 'PUT', '/api/fiscal/config', {
      token: fiscalToken,
      body: { issRate: 3.75, defaultNfeCfop: '5405' },
    });
    assert.strictEqual(putWithoutTokens.status, 200);
    assert.strictEqual(putWithoutTokens.json.issRate, 3.75);
    assert.strictEqual(putWithoutTokens.json.defaultNfeCfop, '5405');
    assert.strictEqual('apiToken' in putWithoutTokens.json, false, 'PUT nunca pode retornar apiToken');
    assert.strictEqual('cscToken' in putWithoutTokens.json, false, 'PUT nunca pode retornar cscToken');
    assert.strictEqual(putWithoutTokens.json.hasApiToken, true);
    assert.strictEqual(putWithoutTokens.json.hasCscToken, true);
    assertNoSecretsInString(putWithoutTokens.raw, allKnownSecrets, 'PUT sem tokens');
    assert.strictEqual(dbModule.getDatabase().fiscalConfig.apiToken, SECRET_API_TOKEN);
    assert.strictEqual(dbModule.getDatabase().fiscalConfig.cscToken, SECRET_CSC_TOKEN);

    // 8. Enviar tokens vazios preserva os valores existentes no banco
    const putEmptyTokens = await apiRequest(port, 'PUT', '/api/fiscal/config', {
      token: adminToken,
      body: { tradeName: 'POWER TECH HD', apiToken: '', cscToken: '   ' },
    });
    assert.strictEqual(putEmptyTokens.status, 200);
    assert.strictEqual(putEmptyTokens.json.tradeName, 'POWER TECH HD');
    assert.strictEqual('apiToken' in putEmptyTokens.json, false);
    assert.strictEqual('cscToken' in putEmptyTokens.json, false);
    assert.strictEqual(putEmptyTokens.json.hasApiToken, true);
    assert.strictEqual(putEmptyTokens.json.hasCscToken, true);
    assert.strictEqual(dbModule.getDatabase().fiscalConfig.apiToken, SECRET_API_TOKEN);
    assert.strictEqual(dbModule.getDatabase().fiscalConfig.cscToken, SECRET_CSC_TOKEN);

    // 9. Enviar novo token válido substitui somente a credencial correspondente
    const NEW_API_TOKEN = 'NOVO_API_TOKEN_SUBSTITUIDO_777';
    const NEW_CSC_TOKEN = 'NOVO_CSC_TOKEN_SUBSTITUIDO_888';
    const putOnlyApi = await apiRequest(port, 'PUT', '/api/fiscal/config', {
      token: adminToken,
      body: { apiToken: NEW_API_TOKEN },
    });
    assert.strictEqual(putOnlyApi.status, 200);
    assert.strictEqual('apiToken' in putOnlyApi.json, false);
    assert.strictEqual('cscToken' in putOnlyApi.json, false);
    assertNoSecretsInString(putOnlyApi.raw, [...allKnownSecrets, NEW_API_TOKEN, NEW_CSC_TOKEN], 'PUT novo apiToken');
    assert.strictEqual(dbModule.getDatabase().fiscalConfig.apiToken, NEW_API_TOKEN);
    assert.strictEqual(dbModule.getDatabase().fiscalConfig.cscToken, SECRET_CSC_TOKEN);

    const putOnlyCsc = await apiRequest(port, 'PUT', '/api/fiscal/config', {
      token: adminToken,
      body: { cscToken: NEW_CSC_TOKEN },
    });
    assert.strictEqual(putOnlyCsc.status, 200);
    assert.strictEqual('apiToken' in putOnlyCsc.json, false);
    assert.strictEqual('cscToken' in putOnlyCsc.json, false);
    assertNoSecretsInString(putOnlyCsc.raw, [...allKnownSecrets, NEW_API_TOKEN, NEW_CSC_TOKEN], 'PUT novo cscToken');
    assert.strictEqual(dbModule.getDatabase().fiscalConfig.apiToken, NEW_API_TOKEN);
    assert.strictEqual(dbModule.getDatabase().fiscalConfig.cscToken, NEW_CSC_TOKEN);

    // 10. Campos não permitidos enviados no PUT são ignorados de forma segura (e tipos inválidos rejeitados com 400 sem vazar tokens)
    const putDisallowedFields = await apiRequest(port, 'PUT', '/api/fiscal/config', {
      token: adminToken,
      body: {
        issRate: 4.0,
        hasApiToken: false,
        hasCscToken: false,
        adminOverride: true,
        role: 'admin',
        users: [],
        arbitrarySecretField: 'INJETADO',
        certificatePassword: 'ROUBAR_SENHA',
      },
    });
    assert.strictEqual(putDisallowedFields.status, 200);
    assert.strictEqual(putDisallowedFields.json.hasApiToken, true);
    assert.strictEqual(putDisallowedFields.json.hasCscToken, true);
    assert.strictEqual('adminOverride' in putDisallowedFields.json, false);
    assert.strictEqual('arbitrarySecretField' in putDisallowedFields.json, false);
    const persistedCfg = dbModule.getDatabase().fiscalConfig;
    assert.strictEqual('adminOverride' in persistedCfg, false);
    assert.strictEqual('arbitrarySecretField' in persistedCfg, false);
    assert.strictEqual('role' in persistedCfg, false);
    assert.strictEqual('users' in persistedCfg, false);
    assert.strictEqual('certificatePassword' in persistedCfg, false);
    assert.strictEqual(persistedCfg.apiToken, NEW_API_TOKEN);
    assert.strictEqual(persistedCfg.cscToken, NEW_CSC_TOKEN);

    const putInvalidType = await apiRequest(port, 'PUT', '/api/fiscal/config', {
      token: adminToken,
      body: { apiToken: { injected: true } },
    });
    assert.strictEqual(putInvalidType.status, 400);
    assert.strictEqual(putInvalidType.json.code, 'INVALID_FISCAL_SECRET_VALUE');
    assertNoSecretsInString(putInvalidType.raw, [...allKnownSecrets, NEW_API_TOKEN, NEW_CSC_TOKEN], 'PUT erro 400');

    // 11. Inicialização do frontend não chama endpoints fiscais para usuário sem permissão
    const fiscalHelpersMod = await bundleCjs('src/utils/fiscalHelpers.ts');
    assert.strictEqual(fiscalHelpersMod.canAccessFiscalForUser(initialDb.users[0]), true, 'Admin acessa fiscal');
    assert.strictEqual(fiscalHelpersMod.canAccessFiscalForUser(initialDb.users[1]), true, 'Operador fiscal:true acessa');
    assert.strictEqual(fiscalHelpersMod.canAccessFiscalForUser(initialDb.users[2]), false, 'Operador fiscal:false bloqueado');

    let fiscalCallsNoPerm = 0;
    const noPermStartup = await fiscalHelpersMod.loadFiscalStartupData(initialDb.users[2], {
      getFiscalInvoices: async () => {
        fiscalCallsNoPerm++;
        return (await apiRequest(port, 'GET', '/api/fiscal/invoices', { token: noFiscalToken })).json;
      },
      getFiscalConfig: async () => {
        fiscalCallsNoPerm++;
        return (await apiRequest(port, 'GET', '/api/fiscal/config', { token: noFiscalToken })).json;
      },
    });
    assert.strictEqual(fiscalCallsNoPerm, 0, 'Usuário sem permissão fiscal não deve disparar requisições /api/fiscal/*');
    assert.strictEqual(JSON.stringify(noPermStartup), JSON.stringify({ invoices: [], config: null }));
    assert.strictEqual(
      fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8').includes('loadFiscalStartupData('),
      true,
      'App.tsx deve utilizar loadFiscalStartupData para condicionar chamadas fiscais'
    );

    let fiscalCallsAuthorized = 0;
    const authStartup = await fiscalHelpersMod.loadFiscalStartupData(initialDb.users[1], {
      getFiscalInvoices: async () => {
        fiscalCallsAuthorized++;
        const r = await apiRequest(port, 'GET', '/api/fiscal/invoices', { token: fiscalToken });
        assert.strictEqual(r.status, 200);
        return r.json;
      },
      getFiscalConfig: async () => {
        fiscalCallsAuthorized++;
        const r = await apiRequest(port, 'GET', '/api/fiscal/config', { token: fiscalToken });
        assert.strictEqual(r.status, 200);
        return r.json;
      },
    });
    assert.strictEqual(fiscalCallsAuthorized, 2, 'Usuário com permissão fiscal deve carregar notas e config');
    assert.strictEqual('apiToken' in authStartup.config, false);
    assert.strictEqual(authStartup.config.hasApiToken, true);

    // FiscalView.tsx renderiza normalmente com configuração sanitizada (sem apiToken/cscToken)
    const { FiscalView } = await bundleCjs('src/views/FiscalView.tsx', ['react', 'lucide-react']);
    const fiscalViewHtml = ReactDOMServer.renderToStaticMarkup(
      React.createElement(FiscalView, {
        invoices: authStartup.invoices,
        config: authStartup.config,
        customers: initialDb.customers,
        products: initialDb.products,
        services: initialDb.services,
        onEmitInvoice: async () => ({ success: true }),
        onUpdateConfig: async () => {},
      })
    );
    assert.strictEqual(fiscalViewHtml.includes('Módulo Fiscal Ativo'), true);
    assertNoSecretsInString(fiscalViewHtml, [...allKnownSecrets, NEW_API_TOKEN, NEW_CSC_TOKEN], 'Render FiscalView');

    // 12. Demais áreas do sistema continuam carregando normalmente para usuários sem permissão fiscal
    const otherAreaResults = await Promise.all([
      apiRequest(port, 'GET', '/api/dashboard', { token: noFiscalToken }),
      apiRequest(port, 'GET', '/api/work-orders', { token: noFiscalToken }),
      apiRequest(port, 'GET', '/api/products', { token: noFiscalToken }),
      apiRequest(port, 'GET', '/api/services', { token: noFiscalToken }),
      apiRequest(port, 'GET', '/api/customers', { token: noFiscalToken }),
      apiRequest(port, 'GET', '/api/sales', { token: noFiscalToken }),
      apiRequest(port, 'GET', '/api/quotes', { token: noFiscalToken }),
      apiRequest(port, 'GET', '/api/settings', { token: noFiscalToken }),
      apiRequest(port, 'GET', '/api/backup', { token: noFiscalToken }),
    ]);
    for (const r of otherAreaResults) {
      assert.strictEqual(r.status, 200, 'Demais módulos devem responder 200 para operador sem fiscal');
      assertNoSecretsInString(r.raw, [...allKnownSecrets, NEW_API_TOKEN, NEW_CSC_TOKEN], 'Demais rotas');
    }

    // Verifica também que nenhum log capturado expôs segredos
    assertNoSecretsInString(capturedLogs.join('\n'), [...allKnownSecrets, NEW_API_TOKEN, NEW_CSC_TOKEN], 'Logs do servidor');
  } finally {
    console.log = originalConsoleLog;
    console.error = originalConsoleError;
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }

  console.log('ALL P1.6 FISCAL SECURITY TESTS PASSED (12/12 scenarios verified)');
}

main().catch((err) => {
  console.error('P1.6 TEST FAILED:', err);
  process.exit(1);
});
