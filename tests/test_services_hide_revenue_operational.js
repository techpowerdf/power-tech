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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'powertech-srv-hiderev-'));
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
process.env.JWT_SECRET = 'isolated_srv_hiderev_test_secret_12345';
process.env.DISABLE_AUTO_LISTEN = 'true';
process.env.DISABLE_BACKGROUND_JOBS = 'true';

const dbModule = require('../server/db.js');
const authService = require('../server/authService.js');
const app = require('../server/index.js');

function startEphemeralServer(expressApp) {
  return new Promise((resolve) => {
    const server = expressApp.listen(0, '127.0.0.1', () => {
      resolve({ server, port: server.address().port });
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
          resolve({ status: res.statusCode, json: parsed });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

let cachedBundle = null;
async function loadServicesView(reactMock) {
  if (!cachedBundle) {
    const outDir = path.join(tempDir, 'bundle_services_view');
    const bundle = await rolldown({
      input: path.join(ROOT, 'src/views/ServicesView.tsx'),
      external: (id) =>
        id === 'react' ||
        id.startsWith('react/') ||
        id === 'lucide-react' ||
        id.startsWith('lucide-react/'),
    });
    await bundle.write({ dir: outDir, format: 'cjs' });
    const jsFile = fs.readdirSync(outDir).find((f) => f.endsWith('.js'));
    const filePath = path.join(outDir, jsFile);
    cachedBundle = { code: fs.readFileSync(filePath, 'utf8'), filePath, outDir };
  }
  const mod = { exports: {} };
  const winStub = {
    location: { origin: 'http://127.0.0.1' },
    addEventListener: () => {},
    removeEventListener: () => {},
    alert: () => {},
    confirm: () => true,
  };
  vm.runInNewContext(cachedBundle.code, {
    module: mod,
    exports: mod.exports,
    require: (id) => (id === 'react' ? reactMock || React : rootRequire(id)),
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    window: winStub,
    self: winStub,
    document: { addEventListener: () => {}, removeEventListener: () => {} },
    __filename: cachedBundle.filePath,
    __dirname: cachedBundle.outDir,
    console,
    process,
    Buffer,
    setTimeout,
    clearTimeout,
  });
  return mod.exports.ServicesView;
}

function createServicesViewMockReact(overrides = {}) {
  let seenSearchState = false;
  let assignedModalState = false;
  let assignedEditingService = false;
  return {
    ...React,
    useRef: (initial) => ({ current: initial }),
    useEffect: () => {},
    useState: (initial) => {
      if (initial === '') {
        if (!seenSearchState) {
          seenSearchState = true;
          return ['', () => {}];
        }
        if (overrides.code !== undefined) return [overrides.code, () => {}];
      }
      if (seenSearchState && !assignedModalState && initial === false) {
        assignedModalState = true;
        return [overrides.isModalOpen ?? false, () => {}];
      }
      if (seenSearchState && assignedModalState && !assignedEditingService && initial === null) {
        assignedEditingService = true;
        return [overrides.editingService ?? null, () => {}];
      }
      if (initial === 0 && overrides.costPrice !== undefined) {
        return [overrides.costPrice, () => {}];
      }
      if (initial === 100 && overrides.price !== undefined) {
        return [overrides.price, () => {}];
      }
      return [initial, () => {}];
    },
  };
}

async function main() {
  const sampleService = {
    id: 'srv-hiderev-1',
    code: 'SRV-100',
    name: 'FORMATACAO COMPLETA WINDOWS',
    category: 'formatacao',
    costPrice: 37.5,
    price: 165.0,
    estimatedHours: 2.5,
    defaultWarrantyDays: 90,
  };

  // 1. Renderização da tabela ServicesView sob todas as combinações de hideRevenue x canViewReports
  const ServicesViewDefault = await loadServicesView(React);

  const htmlAdminVisible = ReactDOMServer.renderToStaticMarkup(
    React.createElement(ServicesViewDefault, {
      services: [sampleService],
      canViewReports: true,
      canManageServices: true,
      hideRevenue: false,
      onSaveService: async () => {},
      onDeleteService: async () => {},
    })
  );
  assert.strictEqual(htmlAdminVisible.includes('165.00'), true, 'Tabela visível exibe preço de tabela');
  assert.strictEqual(htmlAdminVisible.includes('37.50'), true, 'Tabela admin com hideRevenue=false exibe custo');

  const htmlAdminHide = ReactDOMServer.renderToStaticMarkup(
    React.createElement(ServicesViewDefault, {
      services: [sampleService],
      canViewReports: true,
      canManageServices: true,
      hideRevenue: true,
      onSaveService: async () => {},
      onDeleteService: async () => {},
    })
  );
  assert.strictEqual(htmlAdminHide.includes('165.00'), true, 'Com hideRevenue=true, preço individual na tabela DEVE permanecer visível');
  assert.strictEqual(htmlAdminHide.includes('37.50'), false, 'Com hideRevenue=true, custo não vaza na tabela');
  assert.strictEqual(htmlAdminHide.includes('R$ •••••'), true, 'Com hideRevenue=true e canViewReports=true, coluna de custo fica mascarada');

  for (const hr of [false, true]) {
    const htmlNoReports = ReactDOMServer.renderToStaticMarkup(
      React.createElement(ServicesViewDefault, {
        services: [sampleService],
        canViewReports: false,
        canManageServices: true,
        hideRevenue: hr,
        onSaveService: async () => {},
        onDeleteService: async () => {},
      })
    );
    assert.strictEqual(htmlNoReports.includes('165.00'), true, `Sem reports (hideRevenue=${hr}): preço de tabela permanece visível`);
    assert.strictEqual(htmlNoReports.includes('Preço de Custo'), false, `Sem reports (hideRevenue=${hr}): coluna Preço de Custo permanece oculta`);
    assert.strictEqual(htmlNoReports.includes('37.50'), false, `Sem reports (hideRevenue=${hr}): custo não vaza`);
  }
  console.log('[PASS] 1. Tabela de Mão de Obra mantém preços individuais visíveis e custos protegidos nas 4 combinações');

  // 2. Renderização do Modal de edição em ServicesView com hideRevenue=true: Preço Sugerido visível/editável e Custo oculto
  const ServicesViewModalHide = await loadServicesView(
    createServicesViewMockReact({
      isModalOpen: true,
      editingService: sampleService,
      code: sampleService.code,
      name: sampleService.name,
      costPrice: 0,
      price: sampleService.price,
    })
  );
  const modalHideHtml = ReactDOMServer.renderToStaticMarkup(
    React.createElement(ServicesViewModalHide, {
      services: [sampleService],
      canViewReports: true,
      canManageServices: true,
      hideRevenue: true,
      onSaveService: async () => {},
      onDeleteService: async () => {},
    })
  );
  assert.strictEqual(modalHideHtml.includes('Preço Sugerido (R$)'), true, 'Modal com hideRevenue=true mantém campo Preço Sugerido visível');
  assert.strictEqual(modalHideHtml.includes('value="165"'), true, 'Modal com hideRevenue=true mantém valor operacional editável');
  assert.strictEqual(modalHideHtml.includes('Preço de Custo (R$)'), false, 'Modal com hideRevenue=true oculta input de Custo');
  assert.strictEqual(modalHideHtml.includes('37.5'), false, 'Modal com hideRevenue=true não expõe costPrice');
  console.log('[PASS] 2. Modal de Mão de Obra mantém Preço Sugerido visível/editável e Custo oculto com hideRevenue=true');

  // 3. Fluxo real de edição via API: ServicesView salva preço operacional mantendo costPrice real no backend
  const initialDb = {
    storeSettings: { storeName: 'Power Tech Mão de Obra Test' },
    users: [
      {
        id: 'u-admin',
        username: 'admin',
        name: 'Admin',
        role: 'admin',
        active: true,
        permissions: { services: true, reports: true },
        passwordHash: authService.hashPassword('Admin@123'),
        createdAt: new Date().toISOString(),
      },
      {
        id: 'u-op-srv',
        username: 'op_srv',
        name: 'Operador Servicos',
        role: 'operator',
        active: true,
        permissions: { services: true, reports: false },
        passwordHash: authService.hashPassword('Op@123'),
        createdAt: new Date().toISOString(),
      },
    ],
    services: [sampleService],
    products: [],
    workOrders: [],
    sales: [],
    quotes: [],
    customers: [],
    stockMovements: [],
    stockOperations: [],
  };

  fs.writeFileSync(dbModule.DB_FILE, JSON.stringify(initialDb, null, 2));
  dbModule.invalidateDatabaseCache();
  await dbModule.ensureDatabaseLoaded();

  const adminToken = authService.createToken(initialDb.users[0]);
  const opToken = authService.createToken(initialDb.users[1]);
  const { server, port } = await startEphemeralServer(app);

  try {
    // Operador sem reports edita preço de venda -> novo preço salvo e costPrice real (37.5) preservado
    const opUpdatePrice = await apiRequest(port, 'PUT', `/api/services/${sampleService.id}`, {
      token: opToken,
      body: {
        id: sampleService.id,
        name: 'FORMATACAO COMPLETA WINDOWS 11',
        price: 185,
        estimatedHours: 3,
      },
    });
    assert.strictEqual(opUpdatePrice.status, 200);
    assert.strictEqual(opUpdatePrice.json.price, 185);
    assert.strictEqual('costPrice' in opUpdatePrice.json, false);
    assert.strictEqual(dbModule.getDatabase().services[0].costPrice, 37.5);

    // Preservação quando price e costPrice forem omitidos via API (comportamento defensivo)
    const omitUpdate = await apiRequest(port, 'PUT', `/api/services/${sampleService.id}`, {
      token: adminToken,
      body: { name: 'FORMATACAO + DRIVERS' },
    });
    assert.strictEqual(omitUpdate.status, 200);
    assert.strictEqual(omitUpdate.json.price, 185);
    assert.strictEqual(omitUpdate.json.costPrice, 37.5);

    // Cortesia R$ 0,00 com hideRevenue=true logicamente no operacional preserva costPrice 37.5
    const courtesyUpdate = await apiRequest(port, 'PUT', `/api/services/${sampleService.id}`, {
      token: adminToken,
      body: { price: 0 },
    });
    assert.strictEqual(courtesyUpdate.status, 200);
    assert.strictEqual(courtesyUpdate.json.price, 0);
    assert.strictEqual(courtesyUpdate.json.costPrice, 37.5);
    console.log('[PASS] 3. API preserva custo real durante edição de preço operacional e preserva preço/custo omitidos');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }

  console.log('\nResumo Services hideRevenue Operacional vs Global: 3/3 blocos aprovados.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
