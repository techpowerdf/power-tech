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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'powertech-etapa21-'));
for (const k of [
  'SUPABASE_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
  'SUPABASE_ANON_KEY',
  'SUPABASE_KEY',
  'DATABASE_URL',
  'POSTGRES_URL',
  'POSTGRES_PRISMA_URL',
  'SUPABASE_DB_URL',
  'DIRECT_URL',
  'PGHOST',
  'PGUSER',
  'PGDATABASE',
  'PGPASSWORD',
  'VERCEL',
]) {
  delete process.env[k];
}
process.env.NODE_ENV = 'test';
process.env.DOTENV_CONFIG_PATH = '';
process.env.DATA_DIR = tempDir;
process.env.JWT_SECRET = 'isolated_etapa21_secret_123456';
process.env.DISABLE_AUTO_LISTEN = 'true';
process.env.DISABLE_BACKGROUND_JOBS = 'true';

const dbModule = require('../server/db.js');
const authService = require('../server/authService.js');
const app = require('../server/index.js');

async function bundleCjs(relPath, outSubdir) {
  const outDir = path.join(tempDir, outSubdir);
  const bundle = await rolldown({
    input: path.join(ROOT, relPath),
    external: (id) =>
      id === 'react' ||
      id.startsWith('react/') ||
      id === 'lucide-react' ||
      id.startsWith('lucide-react/'),
  });
  await bundle.write({ dir: outDir, format: 'cjs' });
  const jsFile = fs.readdirSync(outDir).find((f) => f.endsWith('.js'));
  const filePath = path.join(outDir, jsFile);
  const mod = { exports: {} };
  const winStub = {
    location: { origin: 'http://127.0.0.1' },
    addEventListener: () => {},
    removeEventListener: () => {},
    alert: () => {},
    confirm: () => true,
  };
  vm.runInNewContext(fs.readFileSync(filePath, 'utf8'), {
    module: mod,
    exports: mod.exports,
    require: (id) => (id === 'react' ? React : rootRequire(id)),
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    window: winStub,
    self: winStub,
    document: { addEventListener: () => {}, removeEventListener: () => {} },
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

async function main() {
  const helpers = await bundleCjs('src/utils/productFormHelpers.ts', 'bundle_helpers');

  // 1. 6 categorias centralizadas (incluindo outro) e nomes amigáveis
  assert.strictEqual(helpers.SERVICE_CATEGORIES.length, 6);
  const expectedIds = ['formatacao', 'limpeza', 'hardware', 'tela_teclado', 'impressora', 'outro'];
  assert.strictEqual(
    JSON.stringify(helpers.SERVICE_CATEGORIES.map((c) => c.id)),
    JSON.stringify(expectedIds)
  );
  assert.strictEqual(helpers.formatServiceCategoryLabel('outro'), 'Outro Serviço');
  console.log('[PASS] 1. Seis categorias centralizadas em productFormHelpers.ts (incluindo outro)');

  // 2. buildServiceSavePayload: preço operacional ativo sob hideRevenue/!canViewCost, custo protegido, preço zero e campos fiscais
  const existingSrv = {
    id: 'srv-21-1',
    code: 'SRV100',
    name: 'LIMPEZA TECNICA',
    description: 'LIMPEZA COMPLETA INTERNA',
    category: 'limpeza',
    costPrice: 45,
    price: 150,
    estimatedHours: 2,
    defaultWarrantyDays: 90,
    serviceCode: '1.07',
    cnae: '6209-1/00',
    issRate: 2.0,
    issRetention: true,
    municipalTaxCode: '107001',
  };

  // 2A. Admin com hideRevenue=true: price editável/salvo (inclusive 0 cortesia), costPrice omitido, fiscal preservado
  const payloadHideAdmin = helpers.buildServiceSavePayload({
    editingService: existingSrv,
    hideRevenue: true,
    canViewCost: true,
    clientRequestId: 'srv-21-req-1',
    draft: {
      code: 'srv100',
      name: '  Limpeza Tecnica Cortesia ',
      description: 'Atendimento cortesia',
      category: 'limpeza',
      costPrice: 0,
      price: 0,
      estimatedHours: 1.5,
      defaultWarrantyDays: 0,
      serviceCode: '1.07',
      cnae: '6209-1/00',
      issRate: '2',
      issRetention: true,
      municipalTaxCode: '107001',
    },
  });
  assert.strictEqual('costPrice' in payloadHideAdmin, false, 'costPrice deve ser omitido com hideRevenue=true');
  assert.strictEqual(payloadHideAdmin.price, 0, 'Preço zero (cortesia) deve ser permitido mesmo com hideRevenue=true');
  assert.strictEqual(payloadHideAdmin.name, 'LIMPEZA TECNICA CORTESIA');
  assert.strictEqual(payloadHideAdmin.description, 'ATENDIMENTO CORTESIA');
  assert.strictEqual(payloadHideAdmin.serviceCode, '1.07');
  assert.strictEqual(payloadHideAdmin.cnae, '6209-1/00');
  assert.strictEqual(payloadHideAdmin.issRate, 2);
  assert.strictEqual(payloadHideAdmin.issRetention, true);
  assert.strictEqual(payloadHideAdmin.municipalTaxCode, '107001');

  // 2B. Usuário sem canViewCost (sem reports) com hideRevenue=false: altera price, omite costPrice e preserva fiscais vazios
  const payloadNoReports = helpers.buildServiceSavePayload({
    editingService: existingSrv,
    hideRevenue: false,
    canViewCost: false,
    clientRequestId: 'srv-21-req-2',
    draft: {
      code: 'SRV100',
      name: 'Limpeza Tecnica',
      category: 'limpeza',
      costPrice: 0,
      price: 185,
      estimatedHours: 2,
      defaultWarrantyDays: 90,
      serviceCode: '',
      cnae: '',
      issRate: '',
      issRetention: false,
      municipalTaxCode: '',
    },
  });
  assert.strictEqual('costPrice' in payloadNoReports, false, 'Sem permissão reports, costPrice deve ser omitido');
  assert.strictEqual(payloadNoReports.price, 185);
  assert.strictEqual('serviceCode' in payloadNoReports, false, 'LC 116 vazio omitido na edição');
  assert.strictEqual('cnae' in payloadNoReports, false, 'CNAE vazio omitido na edição');
  assert.strictEqual('issRate' in payloadNoReports, false, 'ISS vazio omitido na edição');
  assert.strictEqual(payloadNoReports.municipalTaxCode, '');

  // 2C. Admin autorizado com hideRevenue=false e canViewCost=true: envia costPrice e price
  const payloadVisibleAdmin = helpers.buildServiceSavePayload({
    editingService: existingSrv,
    hideRevenue: false,
    canViewCost: true,
    clientRequestId: 'srv-21-req-3',
    draft: {
      code: 'SRV100',
      name: 'Limpeza Tecnica',
      category: 'limpeza',
      costPrice: 52.5,
      price: 199,
      estimatedHours: 2,
      defaultWarrantyDays: 90,
    },
  });
  assert.strictEqual(payloadVisibleAdmin.costPrice, 52.5);
  assert.strictEqual(payloadVisibleAdmin.price, 199);
  console.log('[PASS] 2. buildServiceSavePayload valida preço operacional, proteção de custo, cortesia e campos fiscais opcionais');

  // 3. Renderização visual de ServicesView (KPIs, 6 categorias, ordenação, Cortesia, Fiscal NFS-e, desktop + mobile, permissões)
  const { ServicesView } = await bundleCjs('src/views/ServicesView.tsx', 'bundle_services_view');
  const sampleServices = [
    existingSrv,
    {
      id: 'srv-21-2',
      code: 'SRV200',
      name: 'AVALIACAO CORTESIA',
      description: 'DIAGNOSTICO GRATUITO',
      category: 'outro',
      costPrice: 0,
      price: 0,
      estimatedHours: 0.5,
      defaultWarrantyDays: 0,
      serviceCode: '14.01',
      cnae: '9511-8/00',
      issRate: 3.5,
      issRetention: false,
      municipalTaxCode: '',
    },
  ];

  const htmlAdmin = ReactDOMServer.renderToStaticMarkup(
    React.createElement(ServicesView, {
      services: sampleServices,
      canViewReports: true,
      canManageServices: true,
      hideRevenue: false,
      onSaveService: async () => {},
      onDeleteService: async () => {},
    })
  );

  assert.ok(htmlAdmin.includes('Mão de Obra &amp; Serviços') || htmlAdmin.includes('Mão de Obra & Serviços'));
  assert.ok(htmlAdmin.includes('Total de Serviços'));
  assert.ok(htmlAdmin.includes('Cortesia / Preço Zero'));
  assert.ok(htmlAdmin.includes('Dados Fiscais NFS-e'));
  assert.ok(htmlAdmin.includes('Outro Serviço'));
  assert.ok(htmlAdmin.includes('Cortesia'));
  assert.ok(htmlAdmin.includes('LC 116: 1.07'));
  assert.ok(htmlAdmin.includes('107001'));
  assert.ok(htmlAdmin.includes('hidden md:block'), 'Deve renderizar tabela desktop');
  assert.ok(htmlAdmin.includes('md:hidden'), 'Deve renderizar cards mobile');
  assert.ok(htmlAdmin.includes('150.00') && htmlAdmin.includes('0.00'));
  assert.ok(htmlAdmin.includes('45.00'));

  const htmlReadOnlyNoReportsHide = ReactDOMServer.renderToStaticMarkup(
    React.createElement(ServicesView, {
      services: sampleServices,
      canViewReports: false,
      canManageServices: false,
      hideRevenue: true,
      onSaveService: async () => {},
      onDeleteService: async () => {},
    })
  );
  assert.ok(htmlReadOnlyNoReportsHide.includes('150.00'), 'Preço operacional visível mesmo sem reports e hideRevenue=true');
  assert.strictEqual(htmlReadOnlyNoReportsHide.includes('45.00'), false, 'Custo oculto sem reports');
  assert.ok(htmlReadOnlyNoReportsHide.includes('Somente consulta'), 'Sem canManageServices entra em modo consulta');
  console.log('[PASS] 3. ServicesView renderiza KPIs, 6 categorias, ordenação, badges NFS-e/Cortesia, desktop/mobile e RBAC');

  // 4. Integração isolada com API: criação cortesia, preservação de custo/fiscais, RBAC e bloqueio 409 com referência
  await dbModule.saveDatabase({
    users: [
      {
        id: 'usr-adm',
        username: 'admin',
        name: 'Admin',
        role: 'admin',
        active: true,
        permissions: { services: true, reports: true },
        passwordHash: authService.hashPassword('Admin@123'),
      },
      {
        id: 'usr-op',
        username: 'op_serv',
        name: 'Operador Servicos',
        role: 'operador',
        active: true,
        permissions: { services: true, reports: false },
        passwordHash: authService.hashPassword('Op@12345'),
      },
      {
        id: 'usr-nosrv',
        username: 'op_noserv',
        name: 'Operador Sem Servicos',
        role: 'operador',
        active: true,
        permissions: { services: false, reports: false },
        passwordHash: authService.hashPassword('NoSrv@123'),
      },
    ],
    services: [existingSrv],
    workOrders: [],
    sales: [],
    quotes: [
      {
        id: 'q-ref-21',
        number: 601,
        status: 'pendente',
        items: [{ type: 'servico', serviceId: existingSrv.id, description: existingSrv.name, quantity: 1, unitPrice: 150, total: 150 }],
      },
    ],
    companyPlans: [],
    companyContracts: [],
    stockOperations: [],
  });

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = server.address().port;

  const apiCall = (method, reqPath, token, body, extraHeaders = {}) =>
    new Promise((resolve, reject) => {
      const data = body ? JSON.stringify(body) : null;
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port,
          path: reqPath,
          method,
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...(data ? { 'Content-Length': Buffer.byteLength(data) } : {}),
            ...extraHeaders,
          },
        },
        (res) => {
          let raw = '';
          res.on('data', (c) => (raw += c));
          res.on('end', () => resolve({ status: res.statusCode, json: raw ? JSON.parse(raw) : null }));
        }
      );
      req.on('error', reject);
      if (data) req.write(data);
      req.end();
    });

  try {
    const admLogin = await apiCall('POST', '/api/auth/login', null, { username: 'admin', password: 'Admin@123' });
    const opLogin = await apiCall('POST', '/api/auth/login', null, { username: 'op_serv', password: 'Op@12345' });
    const noSrvLogin = await apiCall('POST', '/api/auth/login', null, { username: 'op_noserv', password: 'NoSrv@123' });
    const admToken = admLogin.json.token;
    const opToken = opLogin.json.token;
    const noSrvToken = noSrvLogin.json.token;

    // 4A. Operador sem reports edita via buildServiceSavePayload (sem costPrice e com LC 116 preservado)
    const editPayload = helpers.buildServiceSavePayload({
      editingService: existingSrv,
      hideRevenue: false,
      canViewCost: false,
      clientRequestId: 'etapa21-op-edit',
      draft: {
        code: existingSrv.code,
        name: existingSrv.name,
        description: existingSrv.description,
        category: existingSrv.category,
        costPrice: 0,
        price: 175,
        estimatedHours: existingSrv.estimatedHours,
        defaultWarrantyDays: existingSrv.defaultWarrantyDays,
        serviceCode: existingSrv.serviceCode,
        cnae: existingSrv.cnae,
        issRate: existingSrv.issRate,
        issRetention: existingSrv.issRetention,
        municipalTaxCode: existingSrv.municipalTaxCode,
      },
    });
    const putRes = await apiCall('PUT', `/api/services/${existingSrv.id}`, opToken, editPayload);
    assert.strictEqual(putRes.status, 200);
    assert.strictEqual(putRes.json.price, 175);
    assert.strictEqual('costPrice' in putRes.json, false);

    // 4B. Criar serviço cortesia preço zero com dados fiscais opcionais vazios
    const courtesyPayload = helpers.buildServiceSavePayload({
      editingService: null,
      hideRevenue: true,
      canViewCost: true,
      clientRequestId: 'etapa21-courtesy-create',
      draft: {
        code: 'SRV-CORT',
        name: 'ORCAMENTO CORTESIA',
        description: '',
        category: 'outro',
        costPrice: 0,
        price: 0,
        estimatedHours: 1,
        defaultWarrantyDays: 0,
        serviceCode: '',
        cnae: '',
        issRate: '',
        issRetention: false,
        municipalTaxCode: '',
      },
    });
    const createRes = await apiCall('POST', '/api/services', admToken, courtesyPayload);
    assert.strictEqual(createRes.status, 201);
    assert.strictEqual(createRes.json.price, 0);

    // 4C. Usuário sem permissão services recebe 403 e serviço referenciado recebe 409
    const deniedCreate = await apiCall('POST', '/api/services', noSrvToken, { code: 'X', name: 'X', price: 10 });
    assert.strictEqual(deniedCreate.status, 403);
    assert.strictEqual(deniedCreate.json.code, 'FORBIDDEN_SERVICES_PERMISSION');

    const deniedDeleteRef = await apiCall(
      'DELETE',
      `/api/services/${existingSrv.id}`,
      admToken,
      null,
      { 'x-admin-password': encodeURIComponent('Admin@123') }
    );
    assert.strictEqual(deniedDeleteRef.status, 409);
    assert.strictEqual(deniedDeleteRef.json.code, 'SERVICE_HAS_REFERENCES');

    const inDb = dbModule.getDatabase().services.find((s) => s.id === existingSrv.id);
    assert.strictEqual(inDb.costPrice, 45, 'Custo real 45 deve ser preservado após edição operacional');
    assert.strictEqual(inDb.price, 175);
    assert.strictEqual(inDb.serviceCode, '1.07');
    assert.strictEqual(inDb.cnae, '6209-1/00');
    assert.strictEqual(inDb.issRate, 2);
    assert.strictEqual(inDb.issRetention, true);
    assert.strictEqual(inDb.municipalTaxCode, '107001');
    console.log('[PASS] 4. Preservação real de costPrice, preço zero, campos fiscais, RBAC 403 e bloqueio 409 em API isolada');
  } finally {
    await new Promise((r) => server.close(r));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }

  console.log('\nResumo Etapa 2.1 (Mão de Obra Oficial): 4/4 blocos aprovados.');
}

main().catch((err) => {
  console.error('TEST_ETAPA21_FAILED:', err);
  process.exit(1);
});
