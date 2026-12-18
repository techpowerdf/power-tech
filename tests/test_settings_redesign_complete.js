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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'powertech-settings-redesign-'));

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
process.env.JWT_SECRET = 'isolated_settings_redesign_secret_2026';
process.env.DISABLE_AUTO_LISTEN = 'true';
process.env.DISABLE_BACKGROUND_JOBS = 'true';

const dbModule = require('../server/db.js');
const authService = require('../server/authService.js');
const app = require('../server/index.js');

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
          let json = null;
          try {
            json = raw ? JSON.parse(raw) : null;
          } catch {}
          resolve({ status: res.statusCode, raw, json });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function bundleCjs(relPath, mocks = {}) {
  const entry = path.join(ROOT, relPath);
  const bundle = await rolldown({
    input: entry,
    external: (id) =>
      id === 'react' ||
      id === 'react-dom' ||
      id === 'react-dom/server' ||
      id.startsWith('node:'),
  });
  const { output } = await bundle.generate({ format: 'cjs', exports: 'named' });
  const code = output[0].code;
  const mod = { exports: {} };
  const mockReact = mocks.react || React;
  const mockDoc = mocks.document || {
    documentElement: { setAttribute: () => {}, style: { setProperty: () => {}, removeProperty: () => {} } },
    getElementById: () => null,
    createElement: () => ({}),
    title: 'Power Tech',
  };
  const mockWindow = mocks.window || {
    location: { hostname: '127.0.0.1', port: '4567', origin: 'http://127.0.0.1:4567', href: 'http://127.0.0.1:4567/' },
    document: mockDoc,
    atob: globalThis.atob,
    btoa: globalThis.btoa,
    addEventListener: () => {},
    removeEventListener: () => {},
    innerWidth: 1440,
    confirm: () => true,
  };
  const mockLocalStorage = mocks.localStorage || {
    _data: new Map(),
    getItem(k) { return this._data.has(k) ? this._data.get(k) : null; },
    setItem(k, v) { this._data.set(k, String(v)); },
    removeItem(k) { this._data.delete(k); },
  };
  const fn = new Function(
    'require',
    'module',
    'exports',
    'window',
    'self',
    'document',
    'localStorage',
    code
  );
  fn(
    (id) => {
      if (id === 'react') return mockReact;
      if (id === 'react-dom') return rootRequire('react-dom');
      if (id === 'react-dom/server') return ReactDOMServer;
      return rootRequire(id);
    },
    mod,
    mod.exports,
    mockWindow,
    mockWindow,
    mockDoc,
    mockLocalStorage
  );
  return mod.exports;
}

(async () => {
  let server = null;
  try {
    await dbModule.ensureDatabaseLoaded();
    const db = dbModule.getDatabase();

    // Seed usuários com perfis distintos e preserva dados legados sem settingsVersion
    delete db.storeSettings.settingsVersion;
    db.storeSettings.warrantyTerms = 'TERMO LEGADO PRESERVADO';

    const adminUser = {
      id: 'usr-admin-settings',
      username: 'admin.settings',
      name: 'Admin Master',
      role: 'admin',
      active: true,
      passwordHash: authService.hashPassword('Admin@123'),
    };
    const expenseOnlyUser = {
      id: 'usr-exp-only',
      username: 'financeiro.op',
      name: 'Operador Financeiro',
      role: 'operador',
      active: true,
      permissions: {
        dashboard: true,
        workOrders: true,
        workOrdersDelete: false,
        pos: true,
        quotes: true,
        inventory: false,
        services: false,
        customers: true,
        companies: true,
        expenses: true,
        reports: false,
        fiscal: false,
        backup: false,
        settings: false,
      },
      passwordHash: authService.hashPassword('Senha@123'),
    };
    const noPermUser = {
      id: 'usr-no-settings',
      username: 'caixa.basico',
      name: 'Caixa Basico',
      role: 'operador',
      active: true,
      permissions: {
        dashboard: true,
        workOrders: false,
        workOrdersDelete: false,
        pos: true,
        quotes: false,
        inventory: false,
        services: false,
        customers: true,
        companies: false,
        expenses: false,
        reports: false,
        fiscal: false,
        backup: false,
        settings: false,
      },
      passwordHash: authService.hashPassword('Senha@123'),
    };
    const settingsOpUser = {
      id: 'usr-settings-op',
      username: 'gestor.op',
      name: 'Gestor Loja',
      role: 'operador',
      active: true,
      permissions: {
        dashboard: true,
        workOrders: true,
        workOrdersDelete: false,
        pos: true,
        quotes: true,
        inventory: true,
        services: true,
        customers: true,
        companies: true,
        expenses: true,
        reports: true,
        fiscal: false,
        backup: false,
        settings: true,
      },
      passwordHash: authService.hashPassword('Senha@123'),
    };
    // Legacy user without explicit permissions object to test fallback
    const legacyOpUser = {
      id: 'usr-legacy-op',
      username: 'legado.op',
      name: 'Legado',
      role: 'operador',
      active: true,
      passwordHash: authService.hashPassword('Senha@123'),
    };

    db.users = [adminUser, expenseOnlyUser, noPermUser, settingsOpUser, legacyOpUser];
    await dbModule.saveDatabase(db);

    const started = await startEphemeralServer(app);
    server = started.server;
    const port = started.port;

    const adminLogin = await apiRequest(port, 'POST', '/api/auth/login', { body: { username: 'admin.settings', password: 'Admin@123' } });
    const expLogin = await apiRequest(port, 'POST', '/api/auth/login', { body: { username: 'financeiro.op', password: 'Senha@123' } });
    const basicLogin = await apiRequest(port, 'POST', '/api/auth/login', { body: { username: 'caixa.basico', password: 'Senha@123' } });
    const settingsOpLogin = await apiRequest(port, 'POST', '/api/auth/login', { body: { username: 'gestor.op', password: 'Senha@123' } });

    const adminToken = adminLogin.json.token;
    const expToken = expLogin.json.token;
    const basicToken = basicLogin.json.token;
    const settingsOpToken = settingsOpLogin.json.token;

    // 1. Testes de fallback de permissões em GET /api/users (incluindo expenses e companies)
    const usersRes = await apiRequest(port, 'GET', '/api/users', { token: adminToken });
    assert.strictEqual(usersRes.status, 200);
    const legacyInList = usersRes.json.users.find((u) => u.id === 'usr-legacy-op');
    assert.strictEqual(typeof legacyInList.permissions.expenses, 'boolean', 'GET /api/users fallback inclui expenses');
    assert.strictEqual(typeof legacyInList.permissions.companies, 'boolean', 'GET /api/users fallback inclui companies');
    assert.strictEqual(typeof legacyInList.permissions.reports, 'boolean', 'GET /api/users fallback inclui reports');
    console.log('[PASS] Fallback /api/users inclui expenses, companies e reports');

    // 2. Permissões por perfil e escopo em PUT /api/settings
    const forbiddenBasic = await apiRequest(port, 'PUT', '/api/settings', {
      token: basicToken,
      body: { storeName: 'LOJA HACK' },
    });
    assert.strictEqual(forbiddenBasic.status, 403);
    assert.strictEqual(forbiddenBasic.json.code, 'FORBIDDEN_SETTINGS_PERMISSION');

    const forbiddenExpGlobal = await apiRequest(port, 'PUT', '/api/settings', {
      token: expToken,
      body: { storeName: 'TENTATIVA GLOBAL', recurringExpenses: [] },
    });
    assert.strictEqual(forbiddenExpGlobal.status, 403, 'Operador financeiro nao pode alterar campos globais junto com recorrencias');

    const forbiddenBasicExp = await apiRequest(port, 'PUT', '/api/settings', {
      token: basicToken,
      body: { recurringExpenses: [] },
    });
    assert.strictEqual(forbiddenBasicExp.status, 403, 'Sem permissions.expenses nao pode alterar recorrencias');

    const allowedExpUpdate = await apiRequest(port, 'PUT', '/api/settings', {
      token: expToken,
      body: {
        recurringExpenses: [
          {
            id: 'rec-1',
            description: 'INTERNET FIBRA',
            category: 'internet',
            amount: 149.9,
            dueDay: 10,
            frequency: 'mensal',
            active: true,
          },
        ],
      },
    });
    assert.strictEqual(allowedExpUpdate.status, 200, 'Fluxo de recurringExpenses preservado para permissions.expenses');
    assert.strictEqual(allowedExpUpdate.json.warrantyTerms, 'TERMO LEGADO PRESERVADO', 'Merge parcial preserva warrantyTerms legado');
    console.log('[PASS] RBAC por escopo e preservacao de recurringExpenses e campos legados');

    // 3. Validações + Rejeição de campos não permitidos + OCC
    const invalidFieldRes = await apiRequest(port, 'PUT', '/api/settings', {
      token: adminToken,
      body: { unknownDangerousProp: true },
    });
    assert.strictEqual(invalidFieldRes.status, 400);
    assert.strictEqual(invalidFieldRes.json.code, 'INVALID_SETTINGS_FIELD');

    const invalidPixRes = await apiRequest(port, 'PUT', '/api/settings', {
      token: adminToken,
      body: { pixType: 'cripto' },
    });
    assert.strictEqual(invalidPixRes.status, 400);
    assert.strictEqual(invalidPixRes.json.code, 'INVALID_PIX_TYPE');

    const currentSettings = await apiRequest(port, 'GET', '/api/settings', { token: adminToken });
    const v1 = currentSettings.json.settingsVersion;

    const saveV2 = await apiRequest(port, 'PUT', '/api/settings', {
      token: adminToken,
      body: {
        _expectedVersion: v1,
        printerType: 'termica_58mm',
        defaultSaleCopies: 2,
        defaultOsCopiesMode: 'cliente',
        defaultTechnicianName: 'CARLOS TECNICO',
        quoteDefaultValidDays: 15,
        quoteDefaultNotes: 'Condicao customizada 2026',
        documentFooterNote: 'Atendimento Seg-Sex 09h-18h',
        pixType: 'email',
        pixKey: 'caixa@powertech.com.br',
      },
    });
    assert.strictEqual(saveV2.status, 200);
    assert.strictEqual(saveV2.json.settingsVersion, v1 + 1);
    assert.strictEqual(saveV2.json.printerType, 'termica_58mm');

    const occConflict = await apiRequest(port, 'PUT', '/api/settings', {
      token: settingsOpToken,
      body: {
        _expectedVersion: v1, // versao obsoleta
        storeName: 'SOBRESCRITA STALE',
      },
    });
    assert.strictEqual(occConflict.status, 409);
    assert.strictEqual(occConflict.json.code, 'SETTINGS_OCC_CONFLICT');
    console.log('[PASS] Validacoes de campos e OCC em /api/settings');

    // 4. Preferências individuais isoladas por usuário (/api/auth/preferences)
    const prefBasicRes = await apiRequest(port, 'PUT', '/api/auth/preferences', {
      token: basicToken,
      body: {
        themeMode: 'claro',
        fontFamily: 'inter',
        fontSizeHeading: 'destaque',
        uiDensity: 'compacta',
        sidebarCollapsed: true,
      },
    });
    assert.strictEqual(prefBasicRes.status, 200);
    assert.strictEqual(prefBasicRes.json.preferences.themeMode, 'claro');
    assert.strictEqual(prefBasicRes.json.preferences.uiDensity, 'compacta');

    const basicMe = await apiRequest(port, 'GET', '/api/auth/me', { token: basicToken });
    const adminMe = await apiRequest(port, 'GET', '/api/auth/me', { token: adminToken });
    assert.strictEqual(basicMe.json.user.preferences.themeMode, 'claro');
    assert.strictEqual(basicMe.json.user.preferences.sidebarCollapsed, true);
    assert.deepStrictEqual(adminMe.json.user.preferences, {}, 'Preferencias do operador nao afetam admin');

    const forbiddenPrefField = await apiRequest(port, 'PUT', '/api/auth/preferences', {
      token: basicToken,
      body: { storeName: 'TENTATIVA VIA PREFS' },
    });
    assert.strictEqual(forbiddenPrefField.status, 400);
    assert.strictEqual(forbiddenPrefField.json.code, 'INVALID_PREFERENCE_FIELD');
    console.log('[PASS] Preferencias individuais separadas por usuario via /api/auth/preferences');

    // 5. Frontend: PrintModal, pixType, QuoteDefaults, TechnicianDefault, Categorias Financeiras, SettingsView macOS
    const docHelpers = await bundleCjs('src/utils/storeDocumentHelpers.ts');
    assert.strictEqual(docHelpers.resolveInitialPrintFormat('sale', { printerType: 'termica_58mm' }), 'termica');
    assert.strictEqual(docHelpers.resolveInitialPrintFormat('sale', { printerType: 'a4' }), 'a4');
    assert.strictEqual(docHelpers.resolveThermalPaperWidth({ printerType: 'termica_58mm' }), '58mm');
    assert.strictEqual(docHelpers.formatPixSummary('chave@loja.com', 'email'), 'E-mail: chave@loja.com');
    assert.deepStrictEqual(docHelpers.resolveQuoteDefaults({ quoteDefaultValidDays: 15, quoteDefaultNotes: 'Obs' }), {
      validDays: 15,
      notes: 'Obs',
    });
    assert.strictEqual(docHelpers.resolveDefaultTechnicianName({ defaultTechnicianName: 'joao silva' }), 'JOAO SILVA');
    assert.strictEqual(docHelpers.resolveDefaultTechnicianName({}), 'TÉCNICO RESPONSÁVEL');

    const printMod = await bundleCjs('src/components/PrintModal.tsx');
    const thermal58Html = ReactDOMServer.renderToStaticMarkup(
      React.createElement(printMod.PrintModal, {
        type: 'sale',
        data: {
          id: 's-58',
          number: 701,
          customerName: 'CLIENTE 58MM',
          items: [{ productId: 'p1', productName: 'CABO USB', quantity: 1, unitPrice: 35, total: 35 }],
          subtotal: 35,
          discount: 0,
          total: 35,
          paymentMethod: 'PIX',
          createdAt: new Date().toISOString(),
        },
        storeSettings: {
          ...saveV2.json,
          printerType: 'termica_58mm',
          pixType: 'email',
          pixKey: 'caixa@powertech.com.br',
          documentFooterNote: 'Atendimento Seg-Sex 09h-18h',
        },
        onClose: () => {},
      })
    );
    assert(thermal58Html.includes('id="printable-thermal"'), 'printerType=termica_58mm abre venda diretamente no formato termico');
    assert(thermal58Html.includes('data-thermal-width="58mm"') && thermal58Html.includes('w-[58mm]'), 'Largura 58mm aplicada');
    assert(thermal58Html.includes('E-mail: caixa@powertech.com.br'), 'Tipo e chave PIX exibidos no cupom termico');
    assert(thermal58Html.includes('Atendimento Seg-Sex 09h-18h'), 'Rodape comercial exibido no cupom');

    const saleA4TwoCopiesHtml = ReactDOMServer.renderToStaticMarkup(
      React.createElement(printMod.PrintModal, {
        type: 'sale',
        data: {
          id: 's-a4',
          number: 702,
          customerName: 'CLIENTE A4',
          items: [{ productId: 'p1', productName: 'FONTE ATX', quantity: 1, unitPrice: 200, total: 200 }],
          subtotal: 200,
          discount: 0,
          total: 200,
          paymentMethod: 'DINHEIRO',
          createdAt: new Date().toISOString(),
        },
        storeSettings: {
          ...saveV2.json,
          printerType: 'a4',
          defaultSaleCopies: 2,
          pixType: 'cnpj',
          pixKey: '12.345.678/0001-90',
        },
        onClose: () => {},
      })
    );
    assert(saleA4TwoCopiesHtml.includes('id="printable-document"'), 'printerType=a4 abre venda em A4');
    assert(saleA4TwoCopiesHtml.includes('2ª VIA - LOJA / CONTROLE'), 'defaultSaleCopies=2 renderiza 2 vias por padrao');
    assert(saleA4TwoCopiesHtml.includes('CNPJ: 12.345.678/0001-90'), 'pixType exibido no SaleReceiptDocument');

    const osClientViaHtml = ReactDOMServer.renderToStaticMarkup(
      React.createElement(printMod.PrintModal, {
        type: 'os',
        data: {
          id: 'os-703',
          number: 1703,
          customerName: 'CLIENTE VIA',
          equipmentType: 'notebook',
          brand: 'LENOVO',
          model: 'IDEAPAD',
          reportedIssue: 'REVISAO',
          items: [],
          total: 150,
          status: 'aberta',
          entryDate: new Date().toISOString(),
        },
        storeSettings: {
          ...saveV2.json,
          defaultOsCopiesMode: 'cliente',
        },
        onClose: () => {},
      })
    );
    assert(osClientViaHtml.includes('VIA DO CLIENTE'), 'defaultOsCopiesMode=cliente renderiza via do cliente');
    assert(!osClientViaHtml.includes('1ª VIA - ESTABELECIMENTO'), 'Modo cliente nao renderiza via da loja');
    console.log('[PASS] Impressao real respeita printerType (A4/80mm/58mm), defaultSaleCopies, defaultOsCopiesMode, pixType e rodape');

    // 6. Categorias financeiras customizadas refletidas nos módulos Financeiros
    const customCat = {
      id: 'marketing_ads',
      label: 'MARKETING & TRAFEGO',
      shortLabel: 'MARKETING',
      iconName: 'Tag',
      color: 'text-purple-400',
      bgColor: 'bg-purple-500/15',
      borderColor: 'border-purple-500/30',
      isCustom: true,
    };
    const expViewMod = await bundleCjs('src/views/ExpensesView.tsx');
    const expHtml = ReactDOMServer.renderToStaticMarkup(
      React.createElement(expViewMod.ExpensesView, {
        expenses: [
          {
            id: 'exp-1',
            description: 'ANUNCIO GOOGLE',
            amount: 320,
            category: 'marketing_ads',
            status: 'pago',
            date: '2026-12-10',
            dueDate: '2026-12-10',
          },
        ],
        sellers: [],
        storeSettings: {
          ...saveV2.json,
          expenseCategories: [...expViewMod.DEFAULT_EXPENSE_CATEGORIES, customCat],
        },
        onSaveExpense: async () => {},
        onDeleteExpense: async () => {},
      })
    );
    assert(expHtml.includes('MARKETING &amp; TRAFEGO') || expHtml.includes('MARKETING & TRAFEGO'), 'ExpensesView exibe categoria customizada nos graficos/filtros');

    const reportsMod = await bundleCjs('src/components/financial/FinancialReportsView.tsx');
    const repHtml = ReactDOMServer.renderToStaticMarkup(
      React.createElement(reportsMod.FinancialReportsView, {
        expenses: [
          {
            id: 'exp-1',
            description: 'ANUNCIO GOOGLE',
            amount: 320,
            category: 'marketing_ads',
            status: 'pago',
            date: '2026-12-10',
            dueDate: '2026-12-10',
          },
        ],
        storeSettings: {
          ...saveV2.json,
          expenseCategories: [...expViewMod.DEFAULT_EXPENSE_CATEGORIES, customCat],
        },
      })
    );
    assert(repHtml.includes('MARKETING &amp; TRAFEGO') || repHtml.includes('MARKETING & TRAFEGO'), 'FinancialReportsView exibe nome da categoria customizada');
    console.log('[PASS] expenseCategories integradas aos modulos Financeiros');

    // 7. SettingsView UI macOS, 8 categorias, busca, bug data-font-family corrigido, 14 permissoes, nao-admin
    const catalogMod = await bundleCjs('src/components/settings/settingsCatalog.ts');
    assert.strictEqual(catalogMod.SETTINGS_CATEGORIES.length, 8, '8 categorias exatas definidas');
    assert.strictEqual(catalogMod.PERMISSION_MODULES_LIST.length, 14, '14 modulos de permissao incluindo expenses e companies');
    assert(catalogMod.PERMISSION_MODULES_LIST.some((m) => m.key === 'expenses'));
    assert(catalogMod.PERMISSION_MODULES_LIST.some((m) => m.key === 'companies'));
    assert(catalogMod.filterSettingsCategories('pix').some((c) => c.id === 'vendas_orcamentos'));
    assert(catalogMod.filterSettingsCategories('densidade').some((c) => c.id === 'aparencia'));

    const settingsMod = await bundleCjs('src/views/SettingsView.tsx');
    const operatorSettingsHtml = ReactDOMServer.renderToStaticMarkup(
      React.createElement(settingsMod.SettingsView, {
        settings: saveV2.json,
        onSaveSettings: async () => {},
        currentUser: {
          id: 'usr-op',
          username: 'gestor.op',
          name: 'Gestor Loja',
          role: 'operador',
          permissions: { settings: true },
        },
      })
    );
    assert(operatorSettingsHtml.includes('Empresa e Loja'));
    assert(operatorSettingsHtml.includes('Aparência e Interface'));
    assert(operatorSettingsHtml.includes('Equipe, Usuários e Vendedores'));
    assert(operatorSettingsHtml.includes('Ordens de Serviço'));
    assert(operatorSettingsHtml.includes('Vendas (PDV) e Orçamentos'));
    assert(operatorSettingsHtml.includes('Financeiro e Categorias'));
    assert(operatorSettingsHtml.includes('WhatsApp, Mensagens e Avaliações'));
    assert(operatorSettingsHtml.includes('Sistema, Documentos e Atalhos Técnicos'));
    assert(operatorSettingsHtml.includes('Buscar ajuste'), 'Campo de busca macOS presente');

    const teamMod = await bundleCjs('src/components/settings/TeamAndUsersSection.tsx');
    const nonAdminTeamHtml = ReactDOMServer.renderToStaticMarkup(
      React.createElement(teamMod.TeamAndUsersSection, {
        currentUser: { id: 'usr-op', username: 'gestor.op', name: 'Gestor Loja', role: 'operador' },
        profileName: 'Gestor Loja',
        profileUsername: 'gestor.op',
        profileCurrentPassword: '',
        profileNewPassword: '',
        profileConfirmPassword: '',
        showCurrentPass: false,
        showNewPass: false,
        profileLoading: false,
        profileFeedback: null,
        onProfileNameChange: () => {},
        onProfileUsernameChange: () => {},
        onProfileCurrentPasswordChange: () => {},
        onProfileNewPasswordChange: () => {},
        onProfileConfirmPasswordChange: () => {},
        onToggleShowCurrentPass: () => {},
        onToggleShowNewPass: () => {},
        onSaveProfile: async () => {},
        usersList: [],
        loadingUsers: false,
        userListFeedback: null,
        userModalOpen: false,
        editingUserId: null,
        userFormData: { name: '', username: '', password: '', role: 'operador', active: true, permissions: {} },
        userModalFeedback: null,
        savingUser: false,
        onOpenNewUser: () => {},
        onOpenEditUser: () => {},
        onCloseUserModal: () => {},
        onUserFormChange: () => {},
        onApplyPermissionPreset: () => {},
        onSaveUser: async () => {},
        onToggleUserActive: async () => {},
        onDeleteUser: () => {},
        sellers: [],
        sellerListFeedback: null,
        sellerModalOpen: false,
        editingSeller: null,
        sellerFormData: { name: '', phone: '', commissionRate: 0, active: true },
        sellerFeedback: null,
        savingSeller: false,
        onOpenNewSeller: () => {},
        onOpenEditSeller: () => {},
        onCloseSellerModal: () => {},
        onSellerFormChange: () => {},
        onSaveSellerForm: async () => {},
        onToggleSellerActive: async () => {},
        onDeleteSellerClick: () => {},
      })
    );
    assert(nonAdminTeamHtml.includes('Minha Conta &amp; Credenciais') || nonAdminTeamHtml.includes('Minha Conta & Credenciais'), 'Operador com settings=true nao ve tela em branco na categoria Equipe');
    assert(!nonAdminTeamHtml.includes('Novo Usuário'), 'Operador nao-admin nao enxerga gestao master de usuarios');

    const settingsSrc = fs.readFileSync(path.join(ROOT, 'src/views/SettingsView.tsx'), 'utf8');
    assert(settingsSrc.includes("setAttribute('data-font-family', font)"), 'Corrigido data-font-family em SettingsView');
    assert(!settingsSrc.includes("'data-font'"), 'Atributo antigo incorreto data-font removido');

    const indexCss = fs.readFileSync(path.join(ROOT, 'src/index.css'), 'utf8');
    assert(indexCss.includes('[data-density="compacta"]'), 'CSS de densidade compacta presente');
    assert(indexCss.includes('.macos-settings-card'), 'CSS macOS compativel com claro/escuro/misto presente');

    console.log('[PASS] SettingsView macOS, data-font-family, permissoes e temas validados');
    console.log('ALL_SETTINGS_REDESIGN_TESTS_PASSED');
  } finally {
    if (server) server.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
})();
