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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'powertech-etapa22-'));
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
process.env.JWT_SECRET = 'isolated_etapa22_secret_123456';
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

function collectButtonClicks(node, list = []) {
  if (!node || typeof node !== 'object') return list;
  if (Array.isArray(node)) {
    node.forEach((n) => collectButtonClicks(n, list));
    return list;
  }
  if (node.type === 'button' && typeof node.props?.onClick === 'function') {
    list.push(node.props.onClick);
  }
  if (node.props?.children) {
    collectButtonClicks(node.props.children, list);
  }
  return list;
}

async function main() {
  // 1. Verificação estrutural: CRUD duplicado removido de InventoryView e App.tsx protege acesso a servicos
  const invSrc = fs.readFileSync(path.join(ROOT, 'src/views/InventoryView.tsx'), 'utf8');
  const headerSrc = fs.readFileSync(path.join(ROOT, 'src/components/inventory/InventoryHeader.tsx'), 'utf8');
  const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');

  for (const forbidden of [
    'buildServiceSavePayload',
    'openNewServiceModal',
    'openEditServiceModal',
    'handleServiceSubmit',
    'handleDeleteServiceClick',
    'isServiceModalOpen',
    'servServiceCode',
    'onSaveService',
    'onDeleteService',
  ]) {
    assert.strictEqual(invSrc.includes(forbidden), false, `InventoryView.tsx não deve mais conter "${forbidden}"`);
  }
  assert.strictEqual(headerSrc.includes('onOpenCreateService'), false, 'InventoryHeader não deve ter botão de criar serviço');
  assert.ok(headerSrc.includes('onOpenServicesModule'), 'InventoryHeader deve ter atalho onOpenServicesModule');

  assert.ok(appSrc.includes("if (!canAccessTabForUser(currentUser, tab)) return;"), 'Sidebar onSelectTab bloqueia aba sem permissão');
  assert.ok(appSrc.includes("currentTab === 'servicos' && canAccessTabForUser(currentUser, 'servicos')"), 'App.tsx protege renderização de ServicesView');
  assert.ok(appSrc.includes("canAccessServices={canAccessTabForUser(currentUser, 'servicos')}"), 'App.tsx repassa canAccessServices');
  console.log('[PASS] 1. CRUD duplicado removido de InventoryView e navegação protegida em App.tsx');

  // 2. Renderização e acionamento do atalho no InventoryHeader (com e sem permissão services)
  const { InventoryHeader } = await bundleCjs('src/components/inventory/InventoryHeader.tsx', 'bundle_header');
  let navigated = 0;
  const onOpenServices = () => {
    navigated += 1;
  };

  const treeAllowed = React.createElement(InventoryHeader, {
    totalProducts: 7,
    lowStockAttentionCount: 1,
    totalServices: 2,
    canManageInventory: true,
    canAccessServices: true,
    canViewFinancial: true,
    hideRevenue: false,
    onOpenGeneralHistory: () => {},
    onOpenCreateProduct: () => {},
    onOpenServicesModule: onOpenServices,
  });
  const htmlAllowed = ReactDOMServer.renderToStaticMarkup(treeAllowed);
  assert.ok(htmlAllowed.includes('Mão de Obra (Módulo Oficial)'));
  assert.ok(htmlAllowed.includes('Centralizado'));
  assert.ok(htmlAllowed.includes('Mão de Obra'));

  // Simular clique no botão atalho dentro do VDOM de InventoryHeader
  const renderedTree = InventoryHeader({
    totalProducts: 7,
    lowStockAttentionCount: 1,
    totalServices: 2,
    canManageInventory: true,
    canAccessServices: true,
    canViewFinancial: true,
    hideRevenue: false,
    onOpenGeneralHistory: () => {},
    onOpenCreateProduct: () => {},
    onOpenServicesModule: onOpenServices,
  });
  const clicks = collectButtonClicks(renderedTree);
  clicks.forEach((fn) => fn());
  assert.strictEqual(navigated, 1, 'Atalho deve acionar onOpenServicesModule exatamente 1 vez');

  const htmlDenied = ReactDOMServer.renderToStaticMarkup(
    React.createElement(InventoryHeader, {
      totalProducts: 7,
      lowStockAttentionCount: 1,
      totalServices: 2,
      canManageInventory: true,
      canAccessServices: false,
      canViewFinancial: true,
      hideRevenue: false,
      onOpenGeneralHistory: () => {},
      onOpenCreateProduct: () => {},
      onOpenServicesModule: onOpenServices,
    })
  );
  assert.strictEqual(htmlDenied.includes('Mão de Obra (Módulo Oficial)'), false, 'Sem permissão services não exibe atalho');
  assert.strictEqual(htmlDenied.includes('Centralizado'), false, 'Sem permissão services não exibe badge do atalho');
  console.log('[PASS] 2. Atalho de Mão de Obra exibido e funcional somente com permissão services');

  // 3. Produtos antigos com categoria mao_de_obra preservados na listagem do Estoque
  const { InventoryView } = await bundleCjs('src/views/InventoryView.tsx', 'bundle_inventory');
  const legacyLaborProduct = {
    id: 'prod-mo-legacy-1',
    code: 'HOM-MO-FA55',
    name: 'LIMPEZA PREVENTIVA LEGADO',
    category: 'mao_de_obra',
    brand: '',
    costPrice: 15,
    sellingPrice: 90,
    stock: 0,
    minStock: 0,
    unit: 'UN',
    isActive: true,
  };
  const invHtmlWithLegacyLabor = ReactDOMServer.renderToStaticMarkup(
    React.createElement(InventoryView, {
      products: [legacyLaborProduct],
      servicesCount: 2,
      hideRevenue: false,
      canViewFinancial: true,
      canManageInventory: true,
      canAccessServices: false,
      onSaveProduct: async () => {},
      onDeleteProduct: async () => {},
    })
  );
  assert.ok(invHtmlWithLegacyLabor.includes('LIMPEZA PREVENTIVA LEGADO'), 'Produto antigo mao_de_obra preservado em InventoryView');
  assert.ok(invHtmlWithLegacyLabor.includes('Mão de obra'), 'Categoria amigável Mão de obra exibida para produto antigo');
  assert.strictEqual(invHtmlWithLegacyLabor.includes('Mão de Obra (Módulo Oficial)'), false, 'Estoque sem permissão services não mostra atalho');
  console.log('[PASS] 3. Produtos antigos com categoria mao_de_obra preservados no Estoque');

  // 4. Integração backend: permissão inventory=true NÃO concede services, e integrações com OS/Orçamentos/Vendas/Planos/Contratos seguem consumindo /api/services
  await dbModule.saveDatabase({
    users: [
      {
        id: 'usr-inv-no-srv',
        username: 'estoquista',
        name: 'Estoquista Sem Servicos',
        role: 'operador',
        active: true,
        permissions: { inventory: true, services: false, quotes: true, workOrders: true, pos: true, reports: false },
        passwordHash: authService.hashPassword('Est@123'),
      },
      {
        id: 'usr-adm',
        username: 'admin',
        name: 'Admin',
        role: 'admin',
        active: true,
        permissions: { inventory: true, services: true, quotes: true, workOrders: true, pos: true, reports: true },
        passwordHash: authService.hashPassword('Admin@123'),
      },
    ],
    products: [legacyLaborProduct],
    services: [
      {
        id: 'srv-unif-1',
        code: 'SRV-UNIF',
        name: 'REVISAO INTEGRADA',
        category: 'limpeza',
        costPrice: 30,
        price: 140,
        estimatedHours: 1,
        defaultWarrantyDays: 90,
        serviceCode: '14.01',
        cnae: '9511-8/00',
        issRate: 3.5,
      },
    ],
    workOrders: [],
    sales: [],
    quotes: [],
    companyPlans: [{ id: 'plan-1', name: 'PLANO TESTE', includedServices: [{ serviceId: 'srv-unif-1', name: 'REVISAO INTEGRADA' }] }],
    companyContracts: [],
    stockOperations: [],
  });

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = server.address().port;

  const apiCall = (method, reqPath, token, body) =>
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
    const estLogin = await apiCall('POST', '/api/auth/login', null, { username: 'estoquista', password: 'Est@123' });
    const admLogin = await apiCall('POST', '/api/auth/login', null, { username: 'admin', password: 'Admin@123' });
    const estToken = estLogin.json.token;
    const admToken = admLogin.json.token;

    // Estoquista acessa produtos, mas é bloqueado (403) ao tentar criar/editar serviços
    const getProds = await apiCall('GET', '/api/products', estToken);
    assert.strictEqual(getProds.status, 200);
    assert.strictEqual(getProds.json[0].category, 'mao_de_obra');

    const denySrv = await apiCall('POST', '/api/services', estToken, { code: 'S-BLK', name: 'BLOQUEADO', price: 50 });
    assert.strictEqual(denySrv.status, 403);
    assert.strictEqual(denySrv.json.code, 'FORBIDDEN_SERVICES_PERMISSION');

    // Admin cria serviço oficial e converte orçamento utilizando o catálogo oficial /api/services
    const postQuote = await apiCall('POST', '/api/quotes', admToken, {
      customerName: 'CLIENTE INTEGRACAO',
      items: [{ type: 'servico', serviceId: 'srv-unif-1', description: 'REVISAO INTEGRADA', quantity: 1, unitPrice: 140 }],
      clientRequestId: 'etapa22-quote-1',
    });
    assert.strictEqual(postQuote.status, 201);
    const approveQuote = await apiCall('PUT', `/api/quotes/${postQuote.json.id}`, admToken, { status: 'aprovado' });
    assert.strictEqual(approveQuote.status, 200);
    const convOs = await apiCall('POST', `/api/quotes/${postQuote.json.id}/convert-to-os`, admToken, { clientRequestId: 'etapa22-conv-1' });
    assert.strictEqual(convOs.status, 201);
    assert.strictEqual(convOs.json.workOrder.items[0].serviceId, 'srv-unif-1');
    console.log('[PASS] 4. Separação inventory vs services e integridade dos vínculos preservados no backend');
  } finally {
    await new Promise((r) => server.close(r));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }

  console.log('\nResumo Etapa 2.2 (Unificação Mão de Obra): 4/4 blocos aprovados.');
}

main().catch((err) => {
  console.error('TEST_ETAPA22_FAILED:', err);
  process.exit(1);
});
