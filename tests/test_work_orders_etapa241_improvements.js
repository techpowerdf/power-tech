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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'powertech-etapa241-'));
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
process.env.JWT_SECRET = 'isolated_etapa241_secret_987654321';
process.env.DISABLE_AUTO_LISTEN = 'true';
process.env.DISABLE_BACKGROUND_JOBS = 'true';

const dbModule = require('../server/db.js');
const authService = require('../server/authService.js');
const app = require('../server/index.js');

function collectNodes(node, predicate, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const item of node) collectNodes(item, predicate, out);
    return out;
  }
  if (predicate(node)) out.push(node);
  if (node.props && node.props.children !== undefined) {
    collectNodes(node.props.children, predicate, out);
  }
  return out;
}

function createReactHookHarness(renderFn) {
  const fiberStates = new Map();
  let currentPath = 'root';
  let cursor = 0;

  function getSlots() {
    if (!fiberStates.has(currentPath)) {
      fiberStates.set(currentPath, []);
    }
    return fiberStates.get(currentPath);
  }

  const mockReact = {
    ...React,
    useState(initial) {
      const slots = getSlots();
      const idx = cursor++;
      if (!(idx in slots)) {
        slots[idx] = typeof initial === 'function' ? initial() : initial;
      }
      const setState = (updater) => {
        slots[idx] = typeof updater === 'function' ? updater(slots[idx]) : updater;
      };
      return [slots[idx], setState];
    },
    useMemo(factory) {
      return factory();
    },
    useCallback(fn) {
      return fn;
    },
    useEffect() {},
    useRef(initial) {
      const slots = getSlots();
      const idx = cursor++;
      if (!(idx in slots)) {
        slots[idx] = { current: initial };
      }
      return slots[idx];
    },
  };

  function resolveElement(el, pathPrefix = 'root', keyHint = '0') {
    if (el == null || typeof el !== 'object') return el;
    if (Array.isArray(el)) {
      return el.map((item, idx) => resolveElement(item, pathPrefix, String(item?.key ?? idx)));
    }
    if (typeof el.type === 'function') {
      const fnName = el.type.name || 'Anon';
      const nextPath = `${pathPrefix}/${fnName}:${el.key ?? keyHint}`;
      const prevPath = currentPath;
      const prevCursor = cursor;
      currentPath = nextPath;
      cursor = 0;
      let rendered;
      try {
        rendered = el.type(el.props || {});
      } finally {
        currentPath = prevPath;
        cursor = prevCursor;
      }
      return resolveElement(rendered, nextPath, '0');
    }
    if (el.props && el.props.children !== undefined) {
      return {
        ...el,
        props: {
          ...el.props,
          children: resolveElement(el.props.children, pathPrefix, 'c'),
        },
      };
    }
    return el;
  }

  return {
    mockReact,
    render(props) {
      currentPath = 'root';
      cursor = 0;
      return resolveElement(renderFn(props), 'root', '0');
    },
    reset() {
      fiberStates.clear();
      currentPath = 'root';
      cursor = 0;
    },
  };
}

async function bundleCjs(relPath, outSubdir, customMocks = {}) {
  const outDir = path.join(tempDir, outSubdir);
  const bundle = await rolldown({
    input: path.join(ROOT, relPath),
    external: (id) =>
      id === 'react' ||
      id.startsWith('react/') ||
      id === 'react-dom' ||
      id.startsWith('react-dom/') ||
      id === 'lucide-react' ||
      id.startsWith('lucide-react/') ||
      id === 'html2pdf.js' ||
      id === 'jspdf' ||
      id.startsWith('jspdf/') ||
      id === 'html2canvas',
  });
  await bundle.write({ dir: outDir, format: 'cjs' });
  const jsFile = fs.readdirSync(outDir).find((f) => f.endsWith('.js'));
  const filePath = path.join(outDir, jsFile);
  const mod = { exports: {} };

  const lucideProxy = new Proxy(
    {},
    {
      get(_t, prop) {
        if (prop === '__esModule') return true;
        return (props) => React.createElement('svg', { ...props, 'data-icon': String(prop) });
      },
    }
  );

  const winStub = customMocks.window || {
    location: { origin: 'http://127.0.0.1' },
    innerWidth: 1280,
    addEventListener: () => {},
    removeEventListener: () => {},
    requestAnimationFrame: (cb) => setTimeout(() => cb(Date.now()), 0),
    alert: () => {},
    confirm: () => true,
    open: () => {},
    print: () => {},
  };

  vm.runInNewContext(fs.readFileSync(filePath, 'utf8'), {
    module: mod,
    exports: mod.exports,
    require: (id) => {
      if (id === 'react') return customMocks.react || React;
      if (id === 'react-dom') return customMocks.reactDom || { ...ReactDOMServer, flushSync: (fn) => fn() };
      if (id === 'lucide-react') return lucideProxy;
      if (id === 'html2pdf.js') {
        return customMocks.html2pdf || (() => ({
          from: () => ({
            set: () => ({
              outputPdf: async () => new Blob(['%PDF-1.4-mock'], { type: 'application/pdf' }),
            }),
          }),
        }));
      }
      return rootRequire(id);
    },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    window: winStub,
    self: winStub,
    navigator: { clipboard: { writeText: async () => {} } },
    document: customMocks.document || {
      title: 'Power Tech',
      fonts: { ready: Promise.resolve() },
      body: { querySelectorAll: () => [], contains: () => false, appendChild: () => {}, removeChild: () => {} },
      addEventListener: () => {},
      removeEventListener: () => {},
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
    },
    requestAnimationFrame: winStub.requestAnimationFrame,
    __filename: filePath,
    __dirname: outDir,
    console,
    process,
    Buffer,
    TextEncoder,
    TextDecoder,
    URL,
    URLSearchParams,
    Blob: typeof Blob !== 'undefined' ? Blob : undefined,
    setTimeout,
    clearTimeout,
  });
  return mod.exports;
}

function apiRequest(port, method, reqPath, { token, body } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? JSON.stringify(body) : null;
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (payload) headers['Content-Length'] = Buffer.byteLength(payload);
    const req = http.request(
      { hostname: '127.0.0.1', port, path: reqPath, method, headers },
      (res) => {
        let raw = '';
        res.on('data', (c) => (raw += c));
        res.on('end', () => {
          let json = null;
          try { json = JSON.parse(raw); } catch {}
          resolve({ status: res.statusCode, raw, json });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

(async () => {
  const nowIso = new Date().toISOString();
  const baseDb = {
    version: '1.0',
    customers: [
      {
        id: 'cust-maria',
        name: 'MARIA CLARA DE OLIVEIRA',
        document: '123.456.789-00',
        phone: '(11) 99999-1111',
        whatsapp: '11999991111',
        email: 'maria@teste.com',
        street: 'Rua das Flores',
        number: '100',
        neighborhood: 'Centro',
        city: 'São Paulo',
        state: 'SP',
        cep: '01001-000',
        createdAt: nowIso,
      },
      {
        id: 'cust-empresa',
        name: 'TECH CORP SOLUCOES LTDA',
        tradeName: 'TECH CORP',
        document: '12.345.678/0001-90',
        phone: '(11) 3333-4444',
        whatsapp: '11988887777',
        createdAt: nowIso,
      },
    ],
    products: [
      {
        id: 'prod-ssd-365',
        code: 'SSD365',
        name: 'SSD NVME 1TB PRO',
        category: 'pecas',
        brand: 'SAMSUNG',
        costPrice: 250,
        sellingPrice: 520,
        stock: 8,
        minStock: 2,
        unit: 'UN',
        warrantyDays: 365,
        isActive: true,
        createdAt: nowIso,
      },
      {
        id: 'prod-nowarr',
        code: 'CABO-NW',
        name: 'CABO ADAPTADOR SEM GARANTIA CADASTRADA',
        category: 'cabos',
        brand: 'GENERICO',
        costPrice: 12,
        sellingPrice: 35,
        stock: 10,
        minStock: 1,
        unit: 'UN',
        isActive: true,
        createdAt: nowIso,
      },
    ],
    services: [
      {
        id: 'srv-30',
        code: 'SRV30',
        name: 'FORMATACAO COMPLETA',
        category: 'formatacao',
        price: 140,
        costPrice: 20,
        estimatedHours: 2,
        defaultWarrantyDays: 30,
      },
      {
        id: 'srv-nowarr',
        code: 'SRV-NW',
        name: 'DIAGNOSTICO SEM GARANTIA CADASTRADA',
        category: 'outro',
        price: 60,
        costPrice: 10,
        estimatedHours: 1,
      },
    ],
    workOrders: [
      {
        id: 'os-legacy-1001',
        number: 1001,
        trackingToken: 'tok-os-legacy-1001',
        customerId: 'cust-maria',
        customerName: 'MARIA CLARA DE OLIVEIRA',
        customerPhone: '11999991111',
        equipmentType: 'notebook',
        brand: 'DELL',
        model: 'INSPIRON 15',
        reportedIssue: 'NAO LIGA',
        status: 'concluida',
        checklist: {
          ligando: true,
          carregadorFonte: true,
          caboForca: false,
          avariasVisiveis: 'RISCO NA TAMPA',
          senhaAparelho: '1234',
          testadoNaEntrada: true,
        },
        items: [
          {
            id: 'it-leg-1',
            type: 'servico',
            description: 'REPARO DE PLACA',
            quantity: 1,
            unitPrice: 300,
            costPrice: 50,
            warrantyDays: 90,
            total: 300,
          },
        ],
        partsTotal: 0,
        servicesTotal: 300,
        discount: 0,
        total: 300,
        warrantyDays: 90,
        entryDate: nowIso,
        createdAt: nowIso,
      },
    ],
    sales: [
      {
        id: 'sale-rec-1',
        number: 501,
        receiptToken: 'tok-sale-rec-1',
        customerId: 'cust-maria',
        customerName: 'MARIA CLARA DE OLIVEIRA',
        items: [
          {
            id: 's-it-1',
            productId: 'prod-ssd-365',
            productName: 'SSD NVME 1TB PRO',
            code: 'SSD365',
            quantity: 1,
            unitPrice: 520,
            costPrice: 250,
            warrantyDays: 365,
            total: 520,
          },
        ],
        subtotal: 520,
        discount: 0,
        total: 520,
        warrantyDays: 365,
        paymentMethod: 'pix',
        installments: 1,
        createdAt: nowIso,
        status: 'concluida',
      },
    ],
    quotes: [],
    sellers: [],
    expenses: [],
    users: [
      {
        id: 'usr-admin',
        username: 'admin_e2e',
        name: 'Admin',
        role: 'admin',
        passwordHash: authService.hashPassword('admin123'),
        active: true,
        permissions: {
          dashboard: true,
          workOrders: true,
          workOrdersDelete: true,
          pos: true,
          quotes: true,
          inventory: true,
          services: true,
          customers: true,
          companies: true,
          expenses: true,
          reports: true,
          fiscal: true,
          backup: true,
          settings: true,
        },
      },
      {
        id: 'usr-no-os',
        username: 'caixa_sem_os',
        name: 'Operador Sem OS',
        role: 'operador',
        passwordHash: authService.hashPassword('op123456'),
        active: true,
        permissions: {
          dashboard: true,
          workOrders: false,
          workOrdersDelete: false,
          pos: true,
          quotes: true,
          inventory: false,
          services: false,
          customers: true,
          reports: false,
        },
      },
    ],
    storeSettings: {
      storeName: 'Power Tech Teste',
      tradeName: 'Power Tech',
      warrantyTerms: '1. Garantia legal de 90 dias (Art. 26 CDC).',
      autoPrintAfterSave: true,
    },
    stockMovements: [],
    stockOperations: [],
  };

  dbModule.saveDatabase(baseDb);
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;

  let passed = 0;
  const runCase = async (name, fn) => {
    try {
      await fn();
      passed++;
      console.log(`PASS - ${name}`);
    } catch (err) {
      console.error(`FAIL - ${name}:`, err);
      throw err;
    }
  };

  try {
    const loginRes = await apiRequest(port, 'POST', '/api/auth/login', {
      body: { username: 'admin_e2e', password: 'admin123' },
    });
    assert.strictEqual(loginRes.status, 200);
    const adminToken = loginRes.json.token;

    // 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 17, 18 via WorkOrdersView + CustomerAutocomplete + CustomerHistoryModal
    await runCase('Cenarios 1-3 & 17: Nova OS a partir do Historico do Cliente com preenchimento, sem duplicacao e respeito a permissao', async () => {
      let woMod;
      const harness = createReactHookHarness((props) => woMod.WorkOrdersView(props));
      woMod = await bundleCjs('src/views/WorkOrdersView.tsx', 'wo-view-1', {
        react: harness.mockReact,
      });

      const db = dbModule.getDatabase();
      const props = {
        workOrders: db.workOrders,
        customers: db.customers,
        products: db.products,
        services: db.services,
        sales: db.sales,
        quotes: db.quotes,
        storeSettings: db.storeSettings,
        canCreateWorkOrder: true,
        canViewReports: true,
        hideRevenue: false,
        onSaveWorkOrder: async () => {},
        onDeleteWorkOrder: async () => {},
        onPrintWorkOrder: () => {},
      };

      // Clica no nome do cliente na tabela de OS -> abre CustomerHistoryModal
      let tree = harness.render(props);
      const custBtn = collectNodes(
        tree,
        (n) => n.type === 'button' && n.props?.title === 'Clique para ver o histórico de OS e Vendas deste cliente'
      )[0];
      assert.ok(custBtn, 'Botao de cliente na tabela de OS deve existir');
      custBtn.props.onClick();

      tree = harness.render(props);
      const histNewOsBtn = collectNodes(
        tree,
        (n) =>
          n.type === 'button' &&
          JSON.stringify(n.props?.children || '').includes('Nova Ordem de Serviço') &&
          n.props?.title?.includes('MARIA CLARA')
      )[0];
      assert.ok(histNewOsBtn, 'CustomerHistoryModal deve exibir botão "Nova Ordem de Serviço"');

      // Clica no botão "Nova Ordem de Serviço" dentro do histórico
      histNewOsBtn.props.onClick();
      tree = harness.render(props);

      const formEl = collectNodes(tree, (n) => n.type === 'form' && typeof n.props?.onSubmit === 'function')[0];
      assert.ok(formEl, 'Modal de Nova OS deve abrir após clicar em Nova Ordem de Serviço no histórico');

      const nameInput = collectNodes(tree, (n) => n.type === 'input' && n.props?.id === 'os-customer-name')[0];
      const cpfInput = collectNodes(tree, (n) => n.type === 'input' && n.props?.id === 'os-customer-cpf')[0];
      const autoInput = collectNodes(tree, (n) => n.type === 'input' && n.props?.id === 'os-customer-select')[0];
      assert.strictEqual(nameInput.props.value, 'MARIA CLARA DE OLIVEIRA', 'Nome do cliente preenchido automaticamente');
      assert.strictEqual(cpfInput.props.value, '123.456.789-00', 'Documento preenchido automaticamente');
      assert.strictEqual(autoInput.props.value, 'MARIA CLARA DE OLIVEIRA', 'Autocomplete sincronizado com cliente selecionado');
      const flattenText = (node) => {
        if (typeof node === 'string' || typeof node === 'number') return String(node);
        if (Array.isArray(node)) return node.map(flattenText).join('');
        if (node && typeof node === 'object' && node.props) return flattenText(node.props.children);
        return '';
      };
      const treeText = flattenText(tree);
      assert.ok(
        treeText.includes('Cadastro vinculado (MARIA CLARA DE OLIVEIRA)'),
        'Vínculo com cliente existente preservado sem duplicação'
      );

      // Envia para o backend simulando criação vinculada e confirma ausência de duplicação em customers
      const custCountBefore = dbModule.getDatabase().customers.length;
      const createRes = await apiRequest(port, 'POST', '/api/work-orders', {
        token: adminToken,
        body: {
          clientRequestId: 'e2e-hist-no-dup-1',
          customerId: 'cust-maria',
          customerName: 'MARIA CLARA DE OLIVEIRA',
          customerPhone: '11999991111',
          customerCpf: '123.456.789-00',
          equipmentType: 'notebook',
          brand: 'LENOVO',
          model: 'IDEAPAD 3',
          serialNumber: 'SN999888',
          items: [],
          partsTotal: 0,
          servicesTotal: 0,
          discount: 0,
          total: 0,
        },
      });
      assert.strictEqual(createRes.status, 201);
      const createdOs = createRes.json.workOrder || createRes.json;
      assert.strictEqual(createdOs.customerId, 'cust-maria');
      assert.strictEqual(dbModule.getDatabase().customers.length, custCountBefore, 'Nao deve criar cliente duplicado');

      // Sem permissão de criação de OS: botão não aparece nem no histórico nem no cabeçalho
      harness.reset();
      const restrictedTree = harness.render({ ...props, canCreateWorkOrder: false });
      const headerNewBtn = collectNodes(
        restrictedTree,
        (n) => n.type === 'button' && JSON.stringify(n.props?.children || '').includes('Nova Ordem de Serviço')
      );
      assert.strictEqual(headerNewBtn.length, 0, 'Sem permissão workOrders, botão Nova Ordem de Serviço deve ficar oculto');
    });

    await runCase('Cenarios 4-6: Autocomplete de cliente aceita nome completo, pesquisa por nome/documento e seleciona sugestao', async () => {
      let woMod;
      const harness = createReactHookHarness((props) => woMod.WorkOrdersView(props));
      woMod = await bundleCjs('src/views/WorkOrdersView.tsx', 'wo-view-auto', {
        react: harness.mockReact,
      });

      const acMod = await bundleCjs('src/components/workOrders/CustomerAutocomplete.tsx', 'ac-unit');
      const db = dbModule.getDatabase();

      // Testa helper de filtro por nome completo, nome fantasia e dígitos do documento
      assert.strictEqual(acMod.filterCustomersForAutocomplete(db.customers, 'MARIA CLARA DE OLIVEIRA').length, 1);
      assert.strictEqual(acMod.filterCustomersForAutocomplete(db.customers, '12345678900')[0].id, 'cust-maria');
      assert.strictEqual(acMod.filterCustomersForAutocomplete(db.customers, '12.345.678/0001-90')[0].id, 'cust-empresa');
      assert.strictEqual(acMod.filterCustomersForAutocomplete(db.customers, 'TECH CORP')[0].id, 'cust-empresa');

      const props = {
        workOrders: db.workOrders,
        customers: db.customers,
        products: db.products,
        services: db.services,
        sales: db.sales,
        quotes: db.quotes,
        storeSettings: db.storeSettings,
        canCreateWorkOrder: true,
        canViewReports: true,
        hideRevenue: false,
        onSaveWorkOrder: async () => {},
        onDeleteWorkOrder: async () => {},
        onPrintWorkOrder: () => {},
      };

      let tree = harness.render(props);
      const header = collectNodes(tree, (n) => n.type === 'button' && JSON.stringify(n.props?.children || '').includes('Nova Ordem de Serviço'))[0];
      header.props.onClick();
      tree = harness.render(props);

      // Digitação caractere a caractere de nome completo sem perda de letras
      const typedTarget = 'MARIA CLARA DE OLIVEIRA';
      let accumulated = '';
      for (const ch of typedTarget) {
        accumulated += ch;
        const autoInput = collectNodes(tree, (n) => n.type === 'input' && n.props?.id === 'os-customer-select')[0];
        autoInput.props.onFocus();
        autoInput.props.onChange({ target: { value: accumulated } });
        tree = harness.render(props);
        const updatedInput = collectNodes(tree, (n) => n.type === 'input' && n.props?.id === 'os-customer-select')[0];
        assert.strictEqual(updatedInput.props.value, accumulated, `Nao pode perder caractere ao digitar "${accumulated}"`);
      }

      // Deve mostrar sugestão correspondente e permitir seleção
      const suggestionBtn = collectNodes(
        tree,
        (n) => n.type === 'button' && n.props?.role === 'option' && JSON.stringify(n.props?.children || '').includes('MARIA CLARA')
      )[0];
      assert.ok(suggestionBtn, 'Sugestao da cliente deve aparecer durante a digitacao');
      suggestionBtn.props.onClick();
      tree = harness.render(props);

      const filledName = collectNodes(tree, (n) => n.type === 'input' && n.props?.id === 'os-customer-name')[0];
      assert.strictEqual(filledName.props.value, 'MARIA CLARA DE OLIVEIRA');

      // Continua preenchimento da OS e cliente permanece selecionado
      const brandInput = collectNodes(tree, (n) => n.type === 'input' && n.props?.id === 'os-equipment-brand')[0];
      brandInput.props.onChange({ target: { value: 'ASUS' } });
      tree = harness.render(props);
      const stillName = collectNodes(tree, (n) => n.type === 'input' && n.props?.id === 'os-customer-name')[0];
      assert.strictEqual(stillName.props.value, 'MARIA CLARA DE OLIVEIRA');
    });

    await runCase('Cenarios 7-8: Checklist inicia 100% desmarcado em nova OS e preserva checklists antigos', async () => {
      let woMod;
      const harness = createReactHookHarness((props) => woMod.WorkOrdersView(props));
      woMod = await bundleCjs('src/views/WorkOrdersView.tsx', 'wo-view-chk', {
        react: harness.mockReact,
      });

      const db = dbModule.getDatabase();
      const props = {
        workOrders: db.workOrders,
        customers: db.customers,
        products: db.products,
        services: db.services,
        sales: db.sales,
        quotes: db.quotes,
        storeSettings: db.storeSettings,
        canCreateWorkOrder: true,
        canViewReports: true,
        hideRevenue: false,
        onSaveWorkOrder: async () => {},
        onDeleteWorkOrder: async () => {},
        onPrintWorkOrder: () => {},
      };

      let tree = harness.render(props);
      const openBtn = collectNodes(tree, (n) => n.type === 'button' && JSON.stringify(n.props?.children || '').includes('Nova Ordem de Serviço'))[0];
      openBtn.props.onClick();
      tree = harness.render(props);

      for (const chkId of ['chk-ligando', 'chk-carregador', 'chk-cabo', 'chk-testado']) {
        const cb = collectNodes(tree, (n) => n.type === 'input' && n.props?.id === chkId)[0];
        assert.ok(cb, `Checkbox ${chkId} deve existir`);
        assert.strictEqual(cb.props.checked, false, `Checkbox ${chkId} deve iniciar DESMARCADO em nova OS`);
      }

      // Garantia sem padrão automático de 90 dias em Nova OS
      const warrantySelect = collectNodes(tree, (n) => n.type === 'select' && n.props?.id === 'os-warranty-days')[0];
      assert.strictEqual(warrantySelect.props.value, '__empty__', 'Nova OS não deve exibir garantia automática de 90 dias');

      // Campo Acessórios Deixados deve iniciar completamente em branco em Nova OS
      const accInput = collectNodes(tree, (n) => n.type === 'input' && n.props?.id === 'os-equipment-accessories')[0];
      assert.ok(accInput, 'Campo os-equipment-accessories deve existir');
      assert.strictEqual(accInput.props.value, '', 'Acessórios deixados deve iniciar vazio em nova OS');
      accInput.props.onChange({ target: { value: 'Bolsa e fonte' } });
      tree = harness.render(props);
      const accTyped = collectNodes(tree, (n) => n.type === 'input' && n.props?.id === 'os-equipment-accessories')[0];
      assert.strictEqual(accTyped.props.value, 'Bolsa e fonte', 'Usuário deve poder digitar acessórios livremente');

      // Backend fallback também mantém checklist desmarcado e accessories vazio quando omitido
      const createChkRes = await apiRequest(port, 'POST', '/api/work-orders', {
        token: adminToken,
        body: {
          clientRequestId: 'e2e-chk-empty-1',
          customerName: 'CLIENTE CHECKLIST',
          brand: 'HP',
          model: 'PROBOOK',
          items: [],
          total: 0,
        },
      });
      assert.strictEqual(createChkRes.status, 201);
      const createdChkOs = createChkRes.json.workOrder || createChkRes.json;
      assert.strictEqual(createdChkOs.accessories, '', 'Backend não deve preencher acessórios automaticamente');
      assert.deepStrictEqual(createdChkOs.checklist, {
        ligando: false,
        carregadorFonte: false,
        caboForca: false,
        avariasVisiveis: '',
        senhaAparelho: '',
        testadoNaEntrada: false,
      });

      // OS antiga preservada integralmente (os-legacy-1001)
      const legacy = dbModule.getDatabase().workOrders.find((o) => o.id === 'os-legacy-1001');
      assert.strictEqual(legacy.checklist.ligando, true);
      assert.strictEqual(legacy.checklist.carregadorFonte, true);
      assert.strictEqual(legacy.checklist.testadoNaEntrada, true);
      assert.strictEqual(legacy.warrantyDays, 90);
    });

    await runCase('Cenarios 9-13 & 17: Garantias dinamicas (servico, peca, mistas, sem cadastro, manual) + hideRevenue', async () => {
      const wHelpers = await bundleCjs('src/utils/warrantyHelpers.ts', 'w-helpers-unit');
      const db = dbModule.getDatabase();

      // Serviço 30d e Peça 365d
      assert.strictEqual(
        wHelpers.resolveItemWarrantyDaysOptional({ serviceId: 'srv-30', description: 'FORMATACAO' }, db.products, db.services),
        30
      );
      assert.strictEqual(
        wHelpers.resolveItemWarrantyDaysOptional({ productId: 'prod-ssd-365', description: 'SSD' }, db.products, db.services),
        365
      );
      // Sem cadastro de garantia -> undefined (nunca presume 90)
      assert.strictEqual(
        wHelpers.resolveItemWarrantyDaysOptional({ serviceId: 'srv-nowarr', description: 'DIAGNOSTICO' }, db.products, db.services),
        undefined
      );
      assert.strictEqual(
        wHelpers.resolveItemWarrantyDaysOptional({ productId: 'prod-nowarr', description: 'CABO' }, db.products, db.services),
        undefined
      );

      // Itens com prazos distintos (30d + 365d) NÃO unificam para 365
      const mixedSummary = wHelpers.summarizeWorkOrderItemsWarranty(
        [
          { type: 'servico', serviceId: 'srv-30', description: 'FORMATACAO COMPLETA', warrantyDays: 30 },
          { type: 'peca', productId: 'prod-ssd-365', description: 'SSD NVME 1TB PRO', warrantyDays: 365 },
        ],
        db.products,
        db.services
      );
      assert.strictEqual(mixedSummary.mode, 'mixed');
      assert.deepStrictEqual([...mixedSummary.distinctDays], [30, 365]);

      // Backend: OS com itens de prazos distintos mantém warrantyDays: null e preserva prazos individuais nos itens
      const mixedOsRes = await apiRequest(port, 'POST', '/api/work-orders', {
        token: adminToken,
        body: {
          clientRequestId: 'e2e-warr-mixed-1',
          customerId: 'cust-maria',
          customerName: 'MARIA CLARA DE OLIVEIRA',
          brand: 'DELL',
          model: 'VOSTRO',
          items: [
            { type: 'servico', serviceId: 'srv-30', description: 'FORMATACAO COMPLETA', quantity: 1, unitPrice: 140, total: 140 },
            { type: 'peca', productId: 'prod-ssd-365', description: 'SSD NVME 1TB PRO', quantity: 1, unitPrice: 520, total: 520 },
          ],
          partsTotal: 520,
          servicesTotal: 140,
          discount: 0,
          total: 660,
        },
      });
      assert.strictEqual(mixedOsRes.status, 201);
      const mixedOs = mixedOsRes.json.workOrder || mixedOsRes.json;
      assert.strictEqual(mixedOs.items[0].warrantyDays, 30);
      assert.strictEqual(mixedOs.items[1].warrantyDays, 365);
      assert.strictEqual(mixedOs.warrantyDays, null, 'Prazos distintos não devem ser unificados em um único número');

      // Backend: OS com item sem garantia cadastrada NÃO presume 90
      const noWarrOsRes = await apiRequest(port, 'POST', '/api/work-orders', {
        token: adminToken,
        body: {
          clientRequestId: 'e2e-warr-none-1',
          customerId: 'cust-maria',
          customerName: 'MARIA CLARA DE OLIVEIRA',
          brand: 'LENOVO',
          model: 'THINKPAD',
          items: [
            { type: 'servico', serviceId: 'srv-nowarr', description: 'DIAGNOSTICO SEM GARANTIA', quantity: 1, unitPrice: 60, total: 60 },
          ],
          partsTotal: 0,
          servicesTotal: 60,
          discount: 0,
          total: 60,
        },
      });
      assert.strictEqual(noWarrOsRes.status, 201);
      const noWarrOs = noWarrOsRes.json.workOrder || noWarrOsRes.json;
      assert.strictEqual(noWarrOs.items[0].warrantyDays, undefined);
      assert.strictEqual(noWarrOs.warrantyDays, null);

      // Backend: OS com garantia manual informada (ex: 60 dias) é preservada integralmente
      const manualOsRes = await apiRequest(port, 'POST', '/api/work-orders', {
        token: adminToken,
        body: {
          clientRequestId: 'e2e-warr-manual-1',
          customerId: 'cust-maria',
          customerName: 'MARIA CLARA DE OLIVEIRA',
          brand: 'ACER',
          model: 'NITRO 5',
          warrantyDays: 60,
          items: [
            { type: 'servico', serviceId: 'srv-nowarr', description: 'DIAGNOSTICO', quantity: 1, unitPrice: 60, total: 60 },
          ],
          partsTotal: 0,
          servicesTotal: 60,
          discount: 0,
          total: 60,
        },
      });
      assert.strictEqual(manualOsRes.status, 201);
      const manualOs = manualOsRes.json.workOrder || manualOsRes.json;
      assert.strictEqual(manualOs.warrantyDays, 60);

      // hideRevenue = true na WorkOrdersView mantém preços visíveis na seleção e oculta custo
      let woMod;
      const harness = createReactHookHarness((props) => woMod.WorkOrdersView(props));
      woMod = await bundleCjs('src/views/WorkOrdersView.tsx', 'wo-view-hiderev', {
        react: harness.mockReact,
      });
      const renderHidden = harness.render({
        workOrders: dbModule.getDatabase().workOrders,
        customers: db.customers,
        products: db.products,
        services: db.services,
        sales: db.sales,
        quotes: db.quotes,
        storeSettings: db.storeSettings,
        canCreateWorkOrder: true,
        canViewReports: true,
        hideRevenue: true,
        onSaveWorkOrder: async () => {},
        onDeleteWorkOrder: async () => {},
        onPrintWorkOrder: () => {},
      });
      const openBtn = collectNodes(renderHidden, (n) => n.type === 'button' && JSON.stringify(n.props?.children || '').includes('Nova Ordem de Serviço'))[0];
      openBtn.props.onClick();
      const modalHidden = harness.render({
        workOrders: dbModule.getDatabase().workOrders,
        customers: db.customers,
        products: db.products,
        services: db.services,
        sales: db.sales,
        quotes: db.quotes,
        storeSettings: db.storeSettings,
        canCreateWorkOrder: true,
        canViewReports: true,
        hideRevenue: true,
        onSaveWorkOrder: async () => {},
        onDeleteWorkOrder: async () => {},
        onPrintWorkOrder: () => {},
      });
      const hiddenJson = JSON.stringify(modalHidden);
      assert.ok(hiddenJson.includes('140.00'), 'Preço operacional de serviço permanece visível com hideRevenue');
      assert.strictEqual(hiddenJson.includes('Preço Custo (R$)'), false, 'Campo de custo oculto com hideRevenue');
    });

    await runCase('Cenarios 14-16 & 18: Primeira impressao de OS e Recibo aguarda recursos (fontes, imagens e frames) sem primeira folha em branco e suporta mobile/desktop', async () => {
      // Testa prepareAndPrint garantindo que window.print NÃO dispara antes de fonts.ready, img.decode e rAF
      const timeline = [];
      let resolveFonts;
      const fontsPromise = new Promise((r) => { resolveFonts = r; });
      let resolveDecode;
      const decodePromise = new Promise((r) => { resolveDecode = r; });

      const fakeImg = {
        complete: true,
        naturalHeight: 100,
        decode: () => {
          timeline.push('img_decode_start');
          return decodePromise.then(() => timeline.push('img_decode_done'));
        },
      };

      let printCalledCount = 0;
      const mockWin = {
        location: { origin: 'http://127.0.0.1' },
        innerWidth: 375,
        addEventListener: () => {},
        removeEventListener: () => {},
        requestAnimationFrame: (cb) => {
          timeline.push('raf');
          setTimeout(() => cb(Date.now()), 0);
        },
        print: () => {
          printCalledCount++;
          timeline.push('window_print');
        },
      };
      const mockDoc = {
        title: 'Power Tech',
        fonts: {
          ready: fontsPromise.then(() => timeline.push('fonts_ready')),
        },
        body: { querySelectorAll: () => [fakeImg] },
      };

      const pdfGenMod = await bundleCjs('src/utils/pdfGenerator.ts', 'pdf-gen-ready', {
        window: mockWin,
        document: mockDoc,
      });

      const printPromise = pdfGenMod.prepareAndPrint({
        element: { querySelectorAll: () => [fakeImg] },
        documentTitle: 'OS_1001_MARIA',
      });

      // Antes dos recursos terminarem, window.print NÃO pode ter sido chamado!
      await new Promise((r) => setTimeout(r, 15));
      assert.strictEqual(printCalledCount, 0, 'window.print não deve executar antes das fontes e imagens ficarem prontas');

      resolveFonts();
      resolveDecode();
      await printPromise;

      assert.strictEqual(printCalledCount, 1, 'window.print deve executar exatamente uma vez após prontidão');
      const printIdx = timeline.indexOf('window_print');
      assert.ok(timeline.indexOf('fonts_ready') < printIdx, 'fonts.ready deve concluir antes de window.print');
      assert.ok(timeline.indexOf('img_decode_done') < printIdx, 'img.decode deve concluir antes de window.print');
      assert.ok(timeline.filter((t) => t === 'raf').length >= 2, 'Deve aguardar frames de pintura antes da impressão');
      assert.strictEqual(mockDoc.title, 'OS_1001_MARIA');

      // Valida também renderização completa da 1ª OS (com checklist Testado e garantia mista) e 1º Recibo no PrintModal (Desktop + Mobile)
      const printModalMod = await bundleCjs('src/components/PrintModal.tsx', 'print-modal-e2e', {
        window: mockWin,
        document: mockDoc,
      });
      const db = dbModule.getDatabase();
      const mixedOS = db.workOrders.find((o) => o.createdClientRequestId === 'e2e-warr-mixed-1');
      assert.ok(mixedOS);

      const osPrintHtml = ReactDOMServer.renderToStaticMarkup(
        React.createElement(printModalMod.PrintModal, {
          type: 'os',
          data: mixedOS,
          storeSettings: db.storeSettings,
          customers: db.customers,
          onClose: () => {},
        })
      );
      assert.ok(osPrintHtml.includes('id="printable-document"'));
      assert.ok(osPrintHtml.includes('Testado na Entrada:'), 'Impressao da OS deve refletir Testado na Entrada');
      assert.ok(osPrintHtml.includes('30 dias'), 'Impressao da OS deve mostrar garantia do serviço (30 dias)');
      assert.ok(osPrintHtml.includes('365 dias (1 ano)'), 'Impressao da OS deve mostrar garantia da peça (365 dias)');
      assert.ok(osPrintHtml.includes('Prazos de garantia individuais'), 'Impressao da OS com prazos distintos não deve unificar indevidamente');

      const salePrintHtml = ReactDOMServer.renderToStaticMarkup(
        React.createElement(printModalMod.PrintModal, {
          type: 'sale',
          data: db.sales[0],
          storeSettings: { ...db.storeSettings, printerType: 'a4' },
          customers: db.customers,
          onClose: () => {},
        })
      );
      assert.ok(salePrintHtml.includes('id="printable-document"'));
      assert.ok(salePrintHtml.includes('RECIBO #501'));
      assert.ok(salePrintHtml.includes('SSD NVME 1TB PRO'));

      // Endpoint oficial de impressão do backend também inclui Testado na Entrada e aguarda fontes/imagens antes de window.print()
      const legacyPrintRes = await apiRequest(port, 'GET', '/api/public/work-orders/tok-os-legacy-1001/imprimir?pdf=1');
      assert.strictEqual(legacyPrintRes.status, 200);
      assert.ok(legacyPrintRes.raw.includes('Testado na Entrada:'));
      assert.ok(legacyPrintRes.raw.includes('document.fonts'));
      assert.ok(legacyPrintRes.raw.includes('requestAnimationFrame'));
    });

    console.log(`\nResumo Etapa 2.4.1: ${passed}/5 blocos principais (18 cenários) aprovados.`);
  } finally {
    await new Promise((r) => server.close(r));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
})();
