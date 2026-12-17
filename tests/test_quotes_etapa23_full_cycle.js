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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'powertech-etapa23-quotes-'));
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
process.env.JWT_SECRET = 'isolated_etapa23_secret_123456';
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
      id === 'react-dom' ||
      id.startsWith('react-dom/') ||
      id === 'lucide-react' ||
      id.startsWith('lucide-react/') ||
      id.includes('pdfGenerator') ||
      id === 'jspdf' ||
      id.startsWith('jspdf/') ||
      id === 'html2canvas',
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
    open: () => {},
    print: () => {},
  };
  vm.runInNewContext(fs.readFileSync(filePath, 'utf8'), {
    module: mod,
    exports: mod.exports,
    require: (id) => {
      if (id === 'react') return React;
      if (id === 'react-dom') return { ...ReactDOMServer, flushSync: (fn) => fn() };
      if (id.includes('pdfGenerator')) return { generateAndSavePdf: async () => {} };
      return rootRequire(id);
    },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    window: winStub,
    self: winStub,
    navigator: { clipboard: { writeText: async () => {} } },
    document: { addEventListener: () => {}, removeEventListener: () => {} },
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

function apiRequest(port, method, reqPath, { token, adminPassword, body } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? JSON.stringify(body) : null;
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (adminPassword) headers['x-admin-password'] = encodeURIComponent(adminPassword);
    if (payload) headers['Content-Length'] = Buffer.byteLength(payload);
    const req = http.request({ hostname: '127.0.0.1', port, path: reqPath, method, headers }, (res) => {
      let data = '';
      res.on('data', (chunk) => (data += chunk));
      res.on('end', () => {
        let json = null;
        try {
          json = JSON.parse(data);
        } catch {
          json = null;
        }
        resolve({ status: res.statusCode, json, raw: data });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function run() {
  let passed = 0;
  const total = 5;
  let server = null;

  try {
    const [helpers, quotesMod, printMod, whatsappMod] = await Promise.all([
      bundleCjs('src/components/quotes/quoteHelpers.ts', 'bundle-helpers'),
      bundleCjs('src/views/QuotesView.tsx', 'bundle-quotes'),
      bundleCjs('src/components/PrintModal.tsx', 'bundle-print'),
      bundleCjs('src/services/whatsapp.ts', 'bundle-wa'),
    ]);

    const nowMs = Date.parse('2026-12-16T15:00:00.000Z');
    const customers = [
      { id: 'cli-1', name: 'CARLOS PEREIRA', document: '123.456.789-00', phone: '11999991111', whatsapp: '11999991111' },
      { id: 'cli-2', name: 'EMPRESA BETA LTDA', document: '11.222.333/0001-81', phone: '11988882222', whatsapp: '11988882222' },
    ];
    const workOrders = [
      { id: 'os-1002', number: 1002, originQuoteId: 'orc-conv-os', status: 'em_bancada', equipment: 'NOTEBOOK DELL' },
    ];
    const sales = [
      { id: 'v-5002', number: 5002, originQuoteId: 'orc-conv-sale', status: 'concluida' },
    ];
    const sampleQuotes = [
      {
        id: 'orc-pend-valid',
        number: 501,
        customerId: 'cli-1',
        customerName: 'CARLOS PEREIRA',
        customerPhone: '11999991111',
        equipmentDesc: 'NOTEBOOK ACER NITRO',
        reportedIssue: 'NAO LIGA',
        items: [{ id: 'it-1', type: 'servico', serviceId: 'srv-1', description: 'MANUTENCAO PLACA', quantity: 1, unitPrice: 250, costPrice: 60, warrantyDays: 90, total: 250 }],
        subtotal: 250,
        discount: 0,
        total: 250,
        validDays: 10,
        validUntil: '2026-12-26T15:00:00.000Z',
        status: 'pendente',
        createdAt: '2026-12-16T10:00:00.000Z',
      },
      {
        id: 'orc-pend-expired',
        number: 502,
        customerId: 'cli-2',
        customerName: 'EMPRESA BETA LTDA',
        customerPhone: '11988882222',
        equipmentDesc: 'SERVIDOR DELL T30',
        items: [{ id: 'it-2', type: 'peca', productId: 'prod-1', description: 'SSD 480GB', quantity: 1, unitPrice: 400, costPrice: 220, warrantyDays: 365, total: 400 }],
        subtotal: 400,
        discount: 20,
        total: 380,
        validDays: 5,
        validUntil: '2026-12-10T10:00:00.000Z',
        status: 'pendente',
        createdAt: '2026-12-05T10:00:00.000Z',
      },
      {
        id: 'orc-aprov-soon',
        number: 503,
        customerId: '',
        customerName: 'MARIA OLIVEIRA',
        customerPhone: '11977773333',
        equipmentDesc: 'IMPRESSORA EPSON L3250',
        items: [{ id: 'it-3', type: 'servico', description: 'LIMPEZA CABECA', quantity: 1, unitPrice: 150, costPrice: 20, warrantyDays: 90, total: 150 }],
        subtotal: 150,
        discount: 0,
        total: 150,
        validDays: 10,
        validUntil: '2026-12-18T15:00:00.000Z',
        status: 'aprovado',
        createdAt: '2026-12-08T10:00:00.000Z',
      },
      {
        id: 'orc-rej',
        number: 504,
        customerId: '',
        customerName: 'PEDRO SANTOS',
        customerPhone: '11966664444',
        equipmentDesc: 'PC GAMER',
        items: [{ id: 'it-4', type: 'peca', description: 'FONTE 650W', quantity: 1, unitPrice: 320, costPrice: 210, warrantyDays: 180, total: 320 }],
        subtotal: 320,
        discount: 0,
        total: 320,
        validDays: 5,
        validUntil: '2026-12-09T10:00:00.000Z',
        status: 'rejeitado',
        createdAt: '2026-12-04T10:00:00.000Z',
      },
      {
        id: 'orc-conv-os',
        number: 505,
        customerId: 'cli-1',
        customerName: 'CARLOS PEREIRA',
        customerPhone: '11999991111',
        equipmentDesc: 'NOTEBOOK DELL',
        items: [{ id: 'it-5', type: 'servico', description: 'FORMATACAO', quantity: 1, unitPrice: 120, costPrice: 10, warrantyDays: 30, total: 120 }],
        subtotal: 120,
        discount: 0,
        total: 120,
        validDays: 10,
        validUntil: '2026-12-20T10:00:00.000Z',
        status: 'convertido_os',
        convertedWorkOrderId: 'os-1002',
        convertedAt: '2026-12-11T12:00:00.000Z',
        createdAt: '2026-12-10T10:00:00.000Z',
      },
      {
        id: 'orc-conv-sale',
        number: 506,
        customerId: 'cli-2',
        customerName: 'EMPRESA BETA LTDA',
        customerPhone: '11988882222',
        equipmentDesc: 'KIT PERIFERICOS',
        items: [{ id: 'it-6', type: 'peca', description: 'TECLADO MECANICO', quantity: 1, unitPrice: 300, costPrice: 170, warrantyDays: 90, total: 300 }],
        subtotal: 300,
        discount: 0,
        total: 300,
        validDays: 10,
        validUntil: '2026-12-25T10:00:00.000Z',
        status: 'convertido_venda',
        convertedSaleId: 'v-5002',
        createdAt: '2026-12-15T10:00:00.000Z',
      },
    ];

    // 1. Indicadores (KPIs), vencido sem mutação automática e resolução de vínculos OS/Venda
    const metrics = helpers.computeQuoteMetrics(sampleQuotes, workOrders, sales, nowMs);
    assert.strictEqual(metrics.totalCount, 6);
    assert.strictEqual(metrics.pendingCount, 2);
    assert.strictEqual(metrics.approvedCount, 1);
    assert.strictEqual(metrics.rejectedCount, 1);
    assert.strictEqual(metrics.expiredCount, 1, 'Somente pendentes/aprovados vencidos contam como vencidos em aberto');
    assert.strictEqual(metrics.convertedCount, 2);
    assert.strictEqual(sampleQuotes[1].status, 'pendente', 'Orçamento vencido nunca altera seu status automaticamente');

    const convOsLinks = helpers.resolveQuoteLinks(sampleQuotes[4], workOrders, sales, customers);
    assert.strictEqual(convOsLinks.isConverted, true);
    assert.strictEqual(convOsLinks.canEdit, false);
    assert.strictEqual(convOsLinks.canDelete, false);
    assert.strictEqual(convOsLinks.canConvertOS, false);
    assert.strictEqual(convOsLinks.linkedWorkOrder.number, 1002);

    const convSaleLinks = helpers.resolveQuoteLinks(sampleQuotes[5], workOrders, sales, customers);
    assert.strictEqual(convSaleLinks.isConverted, true);
    assert.strictEqual(convSaleLinks.canEdit, false);
    assert.strictEqual(convSaleLinks.canDelete, false);
    assert.strictEqual(convSaleLinks.linkedSale.number, 5002);

    const pendingLinks = helpers.resolveQuoteLinks(sampleQuotes[0], workOrders, sales, customers);
    assert.strictEqual(pendingLinks.canConvertOS, false, 'Pendente nunca pode converter');
    const rejLinks = helpers.resolveQuoteLinks(sampleQuotes[3], workOrders, sales, customers);
    assert.strictEqual(rejLinks.canConvertOS, false, 'Rejeitado nunca pode converter');

    console.log('[PASS] 1. KPIs, vínculos OS/Venda, bloqueio de convertidos e vencidos sem mutação automática de status');
    passed += 1;

    // 2. Pesquisa (número, cliente, CPF/CNPJ, descrição), filtros (status, período, validade), ordenação e limpeza
    const baseFilters = {
      searchTerm: '',
      statusFilter: 'todos',
      periodFilter: 'todos',
      customStartDate: '',
      customEndDate: '',
      validityFilter: 'todas',
      sortBy: 'recentes',
    };

    const byCpf = helpers.filterAndSortQuotes(sampleQuotes, { ...baseFilters, searchTerm: '12345678900' }, { workOrders, sales, customers, nowMs });
    assert.strictEqual(byCpf.length, 2, 'Busca por CPF sem máscara encontra os orçamentos de Carlos Pereira');

    const byCnpj = helpers.filterAndSortQuotes(sampleQuotes, { ...baseFilters, searchTerm: '11.222.333/0001-81' }, { workOrders, sales, customers, nowMs });
    assert.strictEqual(byCnpj.length, 2, 'Busca por CNPJ encontra os orçamentos da Empresa Beta');

    const byNum = helpers.filterAndSortQuotes(sampleQuotes, { ...baseFilters, searchTerm: '#503' }, { workOrders, sales, customers, nowMs });
    assert.deepStrictEqual(Array.from(byNum, (q) => q.number), [503]);

    const byItemDesc = helpers.filterAndSortQuotes(sampleQuotes, { ...baseFilters, searchTerm: 'CABECA' }, { workOrders, sales, customers, nowMs });
    assert.deepStrictEqual(Array.from(byItemDesc, (q) => q.number), [503]);

    const byStatusConv = helpers.filterAndSortQuotes(sampleQuotes, { ...baseFilters, statusFilter: 'convertido' }, { workOrders, sales, customers, nowMs });
    assert.strictEqual(byStatusConv.length, 2);

    const byValidityExpired = helpers.filterAndSortQuotes(sampleQuotes, { ...baseFilters, validityFilter: 'vencidos' }, { workOrders, sales, customers, nowMs });
    assert.deepStrictEqual(Array.from(byValidityExpired, (q) => q.number), [502]);

    const byValiditySoon = helpers.filterAndSortQuotes(sampleQuotes, { ...baseFilters, validityFilter: 'vencendo' }, { workOrders, sales, customers, nowMs });
    assert.deepStrictEqual(Array.from(byValiditySoon, (q) => q.number), [503]);

    const byPeriodToday = helpers.filterAndSortQuotes(sampleQuotes, { ...baseFilters, periodFilter: 'hoje' }, { workOrders, sales, customers, nowMs });
    assert.deepStrictEqual(Array.from(byPeriodToday, (q) => q.number), [501]);

    const byPeriodCustom = helpers.filterAndSortQuotes(
      sampleQuotes,
      { ...baseFilters, periodFilter: 'personalizado', customStartDate: '2026-12-08', customEndDate: '2026-12-10' },
      { workOrders, sales, customers, nowMs }
    );
    assert.deepStrictEqual(Array.from(byPeriodCustom, (q) => q.number), [505, 503]);

    const byHigherVal = helpers.filterAndSortQuotes(sampleQuotes, { ...baseFilters, sortBy: 'maior_valor' }, { workOrders, sales, customers, nowMs });
    assert.strictEqual(byHigherVal[0].number, 502);
    assert.strictEqual(byHigherVal[byHigherVal.length - 1].number, 505);

    console.log('[PASS] 2. Pesquisa por número/cliente/CPF/CNPJ/descrição, filtros (status/período/validade) e ordenação');
    passed += 1;

    // 3. Cálculo em centavos, payload editável sem campos imutáveis e proteção de custos
    const calc = helpers.calculateQuoteFinancialsCents(
      [{ quantity: 2, unitPrice: 19.99 }, { quantity: 1, unitPrice: 100.05 }],
      10.03
    );
    assert.strictEqual(calc.subtotal, 140.03);
    assert.strictEqual(calc.discount, 10.03);
    assert.strictEqual(calc.total, 130);

    const editPayloadNoReports = helpers.buildQuoteEditablePayload({
      isEditing: true,
      customerId: 'cli-1',
      customerName: 'carlos pereira',
      customerPhone: '11999991111',
      equipmentDesc: 'notebook acer',
      reportedIssue: 'nao liga',
      items: [{ id: 'it-1', type: 'servico', serviceId: 'srv-1', description: 'servico', quantity: 1, unitPrice: 150, costPrice: 45, warrantyDays: 90 }],
      discount: 10,
      validDays: 15,
      notes: 'obs',
      canViewReports: false,
      hideRevenue: false,
      clientRequestId: 'should-not-send-on-edit',
    });
    assert.strictEqual(editPayloadNoReports.clientRequestId, undefined);
    assert.strictEqual(editPayloadNoReports.id, undefined);
    assert.strictEqual(editPayloadNoReports.number, undefined);
    assert.strictEqual(editPayloadNoReports.createdAt, undefined);
    assert.strictEqual(editPayloadNoReports.items[0].costPrice, undefined, 'Sem reports não envia costPrice');
    assert.strictEqual(editPayloadNoReports.total, 140);

    const createPayloadAdmin = helpers.buildQuoteEditablePayload({
      isEditing: false,
      customerId: 'cli-1',
      customerName: 'carlos pereira',
      customerPhone: '11999991111',
      equipmentDesc: 'notebook',
      reportedIssue: '',
      items: [{ id: 'it-1', type: 'peca', productId: 'p1', description: 'peca', quantity: 2, unitPrice: 50, costPrice: 22, warrantyDays: 90 }],
      discount: 5,
      validDays: 10,
      notes: '',
      canViewReports: true,
      hideRevenue: false,
      clientRequestId: 'orc-ui-123',
    });
    assert.strictEqual(createPayloadAdmin.clientRequestId, 'orc-ui-123');
    assert.strictEqual(createPayloadAdmin.items[0].costPrice, 22);
    assert.strictEqual(createPayloadAdmin.total, 95);

    console.log('[PASS] 3. Cálculos em centavos, whitelist na edição e proteção de costPrice por permissão/hideRevenue');
    passed += 1;

    // 4. SSR QuotesView, PrintModal (A4), formatQuoteWhatsAppMessage e regras visuais/responsivas
    const quotesHtmlHideRev = ReactDOMServer.renderToStaticMarkup(
      React.createElement(quotesMod.QuotesView, {
        quotes: sampleQuotes,
        customers,
        products: [{ id: 'prod-1', name: 'SSD 480GB', brand: 'KINGSTON', category: 'armazenamento', stock: 5, minStock: 1, costPrice: 220, sellingPrice: 400, isActive: true }],
        services: [{ id: 'srv-1', code: 'SRV1', name: 'MANUTENCAO PLACA', category: 'manutencao_placa', costPrice: 60, price: 250, estimatedHours: 2, defaultWarrantyDays: 90, isActive: true }],
        workOrders,
        sales,
        hideRevenue: true,
        canViewReports: true,
        canManageQuotes: true,
        canConvertToOS: true,
        onCreateQuote: async () => {},
        onUpdateQuote: async () => {},
        onDeleteQuote: async () => {},
        onConvertToOS: async () => {},
        onPrintQuote: () => {},
      })
    );
    assert.ok(quotesHtmlHideRev.includes('Orçamentos &amp; Propostas'), 'Cabeçalho padronizado presente');
    assert.ok(quotesHtmlHideRev.includes('R$ •••••'), 'KPIs consolidados mascarados com hideRevenue=true');
    assert.ok(quotesHtmlHideRev.includes('250,00'), 'Valor individual operacional do orçamento visível mesmo com hideRevenue=true');
    assert.ok(quotesHtmlHideRev.includes('OS #1002'), 'Vínculo com OS exibido na listagem');
    assert.ok(quotesHtmlHideRev.includes('Venda #5002'), 'Vínculo com Venda exibido na listagem');
    assert.ok(!quotesHtmlHideRev.includes('Custo estimado'), 'Custo/margem protegidos quando hideRevenue=true');

    const quotesHtmlReadOnly = ReactDOMServer.renderToStaticMarkup(
      React.createElement(quotesMod.QuotesView, {
        quotes: sampleQuotes,
        customers,
        products: [],
        services: [],
        workOrders,
        sales,
        hideRevenue: false,
        canViewReports: false,
        canManageQuotes: false,
        canConvertToOS: false,
        onCreateQuote: async () => {},
        onUpdateQuote: async () => {},
        onDeleteQuote: async () => {},
        onConvertToOS: async () => {},
        onPrintQuote: () => {},
      })
    );
    assert.ok(quotesHtmlReadOnly.includes('Somente consulta'), 'Perfil sem permissão quotes exibe Somente consulta');
    assert.strictEqual(quotesHtmlReadOnly.includes('Novo Orçamento'), false, 'Botão Novo Orçamento oculto sem permissão');
    assert.strictEqual(quotesHtmlReadOnly.includes('Excluir orçamento'), false, 'Botão Excluir oculto sem permissão');

    const printA4Html = ReactDOMServer.renderToStaticMarkup(
      React.createElement(printMod.PrintModal, {
        type: 'quote',
        data: sampleQuotes[1],
        customers,
        onClose: () => {},
      })
    );
    assert.ok(printA4Html.includes('Proposta Comercial / Orçamento'));
    assert.ok(printA4Html.includes('11.222.333/0001-81'), 'A4 inclui CPF/CNPJ do cliente');
    assert.ok(printA4Html.includes('Desconto Concedido:'), 'A4 exibe linha de desconto');
    assert.ok(printA4Html.includes('380,00'), 'A4 exibe total em BRL');
    assert.strictEqual(printA4Html.includes('220,00'), false, 'A4 nunca expõe custo');

    const waText = whatsappMod.formatQuoteWhatsAppMessage(sampleQuotes[1], undefined, '11.222.333/0001-81');
    assert.ok(waText.includes('ORÇAMENTO #502'));
    assert.ok(waText.includes('11.222.333/0001-81'));
    assert.ok(waText.includes('Desconto: -R$'));
    assert.ok(waText.includes('380,00'));
    assert.strictEqual(waText.includes('220'), false, 'WhatsApp nunca expõe costPrice');

    const apiSrc = fs.readFileSync(path.join(ROOT, 'src/services/api.ts'), 'utf8');
    assert.ok(apiSrc.includes('confirmApproved'), 'api.deleteQuote suporta confirmApproved');

    const quotesViewSrc = fs.readFileSync(path.join(ROOT, 'src/views/QuotesView.tsx'), 'utf8');
    assert.ok(quotesViewSrc.includes('md:hidden') && quotesViewSrc.includes('hidden md:block'), 'Tabela desktop e cards mobile presentes');
    assert.ok(quotesViewSrc.includes('Revisar Mensagem WhatsApp'), 'Modal de revisão de WhatsApp presente antes do envio');
    assert.ok(quotesViewSrc.includes('delete_approved_confirm'), 'Confirmação explícita obrigatória para exclusão de aprovado');
    assert.ok(!quotesViewSrc.includes('convert-to-sale'), 'Conversão para venda (Etapa 2.4) não implementada nesta etapa');

    console.log('[PASS] 4. UI responsiva, permissões, hideRevenue, impressão A4, revisão WhatsApp e travas visuais');
    passed += 1;

    // 5. Ciclo completo no backend em memória isolada (Criar -> Editar -> Aprovar -> Bloqueios -> Excluir Aprovado)
    const db = dbModule.getDatabase();
    db.users = [];
    db.customers = [{ id: 'c-iso-1', name: 'CLIENTE CICLO', document: '999.888.777-66', phone: '11912345678', isActive: true }];
    db.products = [{ id: 'p-iso-1', name: 'SSD 240GB', brand: 'WD', category: 'armazenamento', stock: 10, minStock: 1, costPrice: 110, sellingPrice: 230, warrantyDays: 90, isActive: true }];
    db.services = [{ id: 's-iso-1', code: 'SRV01', name: 'INSTALACAO OS', category: 'formatacao', costPrice: 25, price: 120, estimatedHours: 1, defaultWarrantyDays: 90, isActive: true }];
    db.workOrders = [
      { id: 'os-conv-iso', number: 1001, originQuoteId: 'q-conv-iso', customerName: 'CONV', items: [], status: 'aprovada', total: 100 },
    ];
    db.quotes = [
      {
        id: 'q-conv-iso',
        number: 500,
        customerId: 'c-iso-1',
        customerName: 'CONV',
        customerPhone: '',
        equipmentDesc: 'PC',
        items: [{ id: 'it-c', type: 'servico', description: 'SERV', quantity: 1, unitPrice: 100, costPrice: 10, total: 100 }],
        subtotal: 100,
        discount: 0,
        total: 100,
        validDays: 10,
        validUntil: '2026-12-30T00:00:00.000Z',
        status: 'convertido_os',
        convertedWorkOrderId: 'os-conv-iso',
        createdAt: '2026-12-10T00:00:00.000Z',
      },
    ];
    db.sales = [];
    db.deletedWorkOrdersHistory = [];
    db.deletedSalesHistory = [];
    db.crmOpportunities = [];
    db.stockOperations = [];
    await dbModule.saveDatabase(db);

    const adminPasswordHash = await authService.hashPassword('Admin@123');
    db.adminPasswordHash = adminPasswordHash;
    db.users.push({
      id: 'adm-1',
      name: 'Admin Teste',
      username: 'admin',
      role: 'admin',
      passwordHash: adminPasswordHash,
      isActive: true,
      permissions: { quotes: true, reports: true, workOrders: true },
    });
    db.users.push({
      id: 'tech-no-quotes',
      name: 'Tecnico Consulta',
      username: 'tecnoquotes',
      role: 'tecnico',
      passwordHash: adminPasswordHash,
      isActive: true,
      permissions: { quotes: false, customers: true, reports: false, workOrders: true },
    });
    await dbModule.saveDatabase(db);

    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', resolve);
    });
    const port = server.address().port;

    const admLogin = await apiRequest(port, 'POST', '/api/auth/login', {
      body: { username: 'admin', password: 'Admin@123' },
    });
    assert.strictEqual(admLogin.status, 200);
    const adminToken = admLogin.json.token;

    const restLogin = await apiRequest(port, 'POST', '/api/auth/login', {
      body: { username: 'tecnoquotes', password: 'Admin@123' },
    });
    assert.strictEqual(restLogin.status, 200);
    const restrictedToken = restLogin.json.token;

    // 5A. Criar orçamento com peça + serviço + desconto
    const created = await apiRequest(port, 'POST', '/api/quotes', {
      token: adminToken,
      body: {
        customerId: 'c-iso-1',
        customerName: 'CLIENTE CICLO',
        customerPhone: '11912345678',
        equipmentDesc: 'NOTEBOOK DELL',
        reportedIssue: 'LENTIDAO',
        items: [
          { type: 'peca', productId: 'p-iso-1', description: 'SSD 240GB', quantity: 1, unitPrice: 230 },
          { type: 'servico', serviceId: 's-iso-1', description: 'INSTALACAO OS', quantity: 1, unitPrice: 120 },
        ],
        discount: 30,
        validDays: 12,
        notes: 'A VISTA OU 3X',
        clientRequestId: 'etapa23-create-1',
      },
    });
    assert.strictEqual(created.status, 201);
    assert.strictEqual(created.json.subtotal, 350);
    assert.strictEqual(created.json.total, 320);
    assert.strictEqual(created.json.status, 'pendente');

    // 5B. Usuário sem reports lê orçamentos sem receber costPrice, e escrita com quotes:false falha 403
    const listRestricted = await apiRequest(port, 'GET', '/api/quotes', { token: restrictedToken });
    assert.strictEqual(listRestricted.status, 200);
    const createdForRestricted = listRestricted.json.find((q) => q.id === created.json.id);
    assert.strictEqual(createdForRestricted.items[0].costPrice, undefined, 'API omite costPrice para !reports');
    const createForbidden = await apiRequest(port, 'POST', '/api/quotes', {
      token: restrictedToken,
      body: { customerName: 'BLOQUEADO', items: [{ type: 'servico', description: 'X', quantity: 1, unitPrice: 50 }] },
    });
    assert.strictEqual(createForbidden.status, 403);
    assert.strictEqual(createForbidden.json.code, 'FORBIDDEN_QUOTES_PERMISSION');

    // 5C. Editar orçamento pendente
    const edited = await apiRequest(port, 'PUT', `/api/quotes/${created.json.id}`, {
      token: adminToken,
      body: {
        equipmentDesc: 'NOTEBOOK DELL LATITUDE',
        discount: 20,
        validDays: 15,
      },
    });
    assert.strictEqual(edited.status, 200);
    assert.strictEqual(edited.json.total, 330);
    assert.strictEqual(edited.json.equipmentDesc, 'NOTEBOOK DELL LATITUDE');

    // 5D. Rejeitar -> Bloquear conversão -> Aprovar
    const rejected = await apiRequest(port, 'PUT', `/api/quotes/${created.json.id}`, {
      token: adminToken,
      body: { status: 'rejeitado' },
    });
    assert.strictEqual(rejected.status, 200);
    assert.strictEqual(rejected.json.status, 'rejeitado');

    const convertRejected = await apiRequest(port, 'POST', `/api/quotes/${created.json.id}/convert-to-os`, {
      token: adminToken,
      body: { clientRequestId: 'conv-rej-blocked' },
    });
    assert.strictEqual(convertRejected.status, 409);

    const approved = await apiRequest(port, 'PUT', `/api/quotes/${created.json.id}`, {
      token: adminToken,
      body: { status: 'aprovado' },
    });
    assert.strictEqual(approved.status, 200);
    assert.strictEqual(approved.json.status, 'aprovado');

    // 5E. Excluir orçamento aprovado: sem confirmApproved retorna 409, com confirmApproved retorna 200
    const delNoConfirm = await apiRequest(port, 'DELETE', `/api/quotes/${created.json.id}`, {
      token: adminToken,
      adminPassword: 'Admin@123',
    });
    assert.strictEqual(delNoConfirm.status, 409);
    assert.strictEqual(delNoConfirm.json.code, 'QUOTE_APPROVED_CONFIRMATION_REQUIRED');

    const delConfirmed = await apiRequest(port, 'DELETE', `/api/quotes/${created.json.id}?confirmApproved=true`, {
      token: adminToken,
      adminPassword: 'Admin@123',
      body: { confirmApproved: true },
    });
    assert.strictEqual(delConfirmed.status, 200);

    // 5F. Convertido não pode ser editado nem excluído
    const editConv = await apiRequest(port, 'PUT', '/api/quotes/q-conv-iso', {
      token: adminToken,
      body: { notes: 'TENTATIVA' },
    });
    assert.strictEqual(editConv.status, 409);
    assert.strictEqual(editConv.json.code, 'QUOTE_ALREADY_CONVERTED');

    const delConv = await apiRequest(port, 'DELETE', '/api/quotes/q-conv-iso', {
      token: adminToken,
      adminPassword: 'Admin@123',
    });
    assert.strictEqual(delConv.status, 409);
    assert.strictEqual(delConv.json.code, 'QUOTE_ALREADY_CONVERTED');

    console.log('[PASS] 5. Ciclo completo isolado no backend (criar, editar, aprovar, rejeitar, excluir aprovado, proteção de convertidos e RBAC)');
    passed += 1;

    console.log(`\nResumo Etapa 2.3 (Ciclo Completo de Orçamentos): ${passed}/${total} blocos aprovados.`);
  } finally {
    if (server) await new Promise((r) => server.close(r));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('FALHA Etapa 2.3:', err);
  process.exit(1);
});
