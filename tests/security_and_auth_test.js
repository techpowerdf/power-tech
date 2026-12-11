/**
 * Suite de Testes Automatizados de Segurança, Autenticação, Proteção contra IDOR e Persistência
 * Sistema InfoTech Gestão / Power Tech
 */

const BASE_URL = process.env.TEST_BASE_URL || 'http://127.0.0.1:4567';
const INITIAL_ADMIN_PASSWORD = process.env.INITIAL_ADMIN_PASSWORD || 'admin123';

let authToken = null;
let sampleOS = null;
let sampleSale = null;

let testsPassed = 0;
let testsFailed = 0;

function assert(condition, testName, details = '') {
  if (condition) {
    console.log(`  [PASS] ${testName}`);
    testsPassed++;
  } else {
    console.error(`  [FAIL] ${testName} ${details ? '- ' + details : ''}`);
    testsFailed++;
  }
}

async function request(path, options = {}) {
  const url = `${BASE_URL}${path}`;
  const headers = {
    'Content-Type': 'application/json',
    ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
    ...(options.headers || {})
  };

  const res = await fetch(url, {
    ...options,
    headers
  });

  let data = null;
  const text = await res.text();
  try {
    data = JSON.parse(text);
  } catch (e) {
    data = text;
  }

  return { status: res.status, headers: res.headers, data };
}

async function runTests() {
  console.log('================================================================');
  console.log('INICIANDO BATERIA DE TESTES DE SEGURANÇA E CONFORMIDADE DE PRODUÇÃO');
  console.log(`Alvo: ${BASE_URL}`);
  console.log('================================================================\n');

  // -------------------------------------------------------------
  // TESTE 1: Rotas Administrativas Bloqueadas sem Token (401)
  // -------------------------------------------------------------
  console.log('1. TESTE DE BLOQUEIO DE ROTAS ADMINISTRATIVAS NÃO AUTENTICADAS (401)');
  authToken = null; // garante sem token

  const protectedRoutes = [
    { method: 'GET', path: '/api/dashboard' },
    { method: 'GET', path: '/api/work-orders' },
    { method: 'GET', path: '/api/products' },
    { method: 'GET', path: '/api/services' },
    { method: 'GET', path: '/api/customers' },
    { method: 'GET', path: '/api/sales' },
    { method: 'GET', path: '/api/quotes' },
    { method: 'GET', path: '/api/settings' },
    { method: 'GET', path: '/api/backup' },
    { method: 'POST', path: '/api/work-orders', body: JSON.stringify({ description: 'Hacked' }) },
    { method: 'POST', path: '/api/sales', body: JSON.stringify({ total: 9999 }) },
    { method: 'POST', path: '/api/products', body: JSON.stringify({ name: 'Hacked' }) },
    { method: 'POST', path: '/api/backup/run' }
  ];

  for (const route of protectedRoutes) {
    const res = await request(route.path, { method: route.method, body: route.body });
    assert(
      res.status === 401,
      `Rota ${route.method} ${route.path} deve retornar 401 Unauthorized`,
      `Recebido: ${res.status}`
    );
  }

  // -------------------------------------------------------------
  // TESTE 2: Fluxo Real de Login e Emissão de Token
  // -------------------------------------------------------------
  console.log('\n2. TESTE DE AUTENTICAÇÃO E LOGIN');

  // Login com senha errada
  const badLogin = await request('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'admin', password: 'senha_incorreta_123' })
  });
  assert(badLogin.status === 401, 'Tentativa de login com senha incorreta é rejeitada (401)');

  // Login com credenciais válidas
  const goodLogin = await request('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'admin', password: INITIAL_ADMIN_PASSWORD })
  });
  assert(goodLogin.status === 200, 'Login do administrador com senha válida tem sucesso (200)');
  assert(!!goodLogin.data.token, 'Resposta de login inclui token de autenticação');
  assert(goodLogin.data.user && goodLogin.data.user.username === 'admin', 'Retorna dados do usuário autenticado');
  assert(!goodLogin.data.user.passwordHash, 'Hash de senha nunca é exposto na resposta de autenticação');

  authToken = goodLogin.data.token;

  // Verificação de /api/auth/me
  const meRes = await request('/api/auth/me');
  assert(meRes.status === 200, 'Endpoint /api/auth/me valida o Bearer token');
  assert(meRes.data.user.username === 'admin', 'Usuário retornado em /me confere');

  // Acesso à rota administrativa autenticada
  const dashRes = await request('/api/dashboard');
  assert(dashRes.status === 200, 'Acesso autenticado ao Dashboard permitido com sucesso (200)');
  assert(dashRes.data && typeof dashRes.data.metrics === 'object', 'Dashboard retorna métricas consolidadas');

  // -------------------------------------------------------------
  // TESTE 3: Preservação de Dados Existentes e Geração de Tokens
  // -------------------------------------------------------------
  console.log('\n3. TESTE DE PRESERVAÇÃO DE DADOS E BACKFILL DE TOKENS SEGUROS');

  const osListRes = await request('/api/work-orders');
  assert(osListRes.status === 200, 'Listagem de OS com token autenticado bem-sucedida');
  assert(Array.isArray(osListRes.data) && osListRes.data.length > 0, 'Registros de OS existentes foram preservados');

  sampleOS = osListRes.data[0];
  assert(typeof sampleOS.number === 'number' && sampleOS.number > 0, `Número sequencial da OS preservado (#${sampleOS.number})`);
  assert(
    typeof sampleOS.trackingToken === 'string' && sampleOS.trackingToken.length === 32,
    `OS possui trackingToken aleatório criptográfico (32 caracteres hex): ${sampleOS.trackingToken}`
  );

  const salesListRes = await request('/api/sales');
  assert(salesListRes.status === 200, 'Listagem de Vendas com token bem-sucedida');
  assert(Array.isArray(salesListRes.data) && salesListRes.data.length > 0, 'Registros de Vendas existentes preservados');

  sampleSale = salesListRes.data[0];
  assert(
    typeof sampleSale.receiptToken === 'string' && sampleSale.receiptToken.length === 32,
    `Venda possui receiptToken aleatório criptográfico (32 caracteres hex): ${sampleSale.receiptToken}`
  );

  // -------------------------------------------------------------
  // TESTE 4: Proteção contra IDOR e Desativação do Acompanhamento Público
  // -------------------------------------------------------------
  console.log('\n4. TESTE DE PREVENÇÃO CONTRA IDOR E DESATIVAÇÃO DO ACOMPANHAMENTO WEB');

  authToken = null; // desloga para testar como cliente anônimo da internet

  // Rota /track desativada intencionalmente (retorna 404 sem vazar dados)
  const idorOSTrack = await request(`/api/public/work-orders/track/${sampleOS.number}`);
  assert(
    idorOSTrack.status === 404 &&
      typeof idorOSTrack.data?.error === 'string' &&
      idorOSTrack.data.error.toLowerCase().includes('desativado'),
    `Rota /api/public/work-orders/track/${sampleOS.number} permanece desativada (404)`,
    `Recebido: ${idorOSTrack.status} - ${JSON.stringify(idorOSTrack.data)}`
  );

  // Enumeração sequencial em /track também bloqueada (404)
  const guessAttempts = [1000, 1001, 1002, 1003, 1004, 1005];
  let allTrackBlocked = true;
  for (const num of guessAttempts) {
    const res = await request(`/api/public/work-orders/track/${num}`);
    if (res.status !== 404) {
      allTrackBlocked = false;
    }
  }
  assert(allTrackBlocked, 'Enumeração sequencial (1000-1005) em /track permanece bloqueada (404)');

  // Rota oficial de impressão bloqueia estritamente enumeração por número sequencial (403 Forbidden)
  const idorOSPrint = await request(`/api/public/work-orders/${sampleOS.number}/imprimir`);
  assert(
    idorOSPrint.status === 403,
    `Tentativa de acessar impressão da OS pelo número sequencial (#${sampleOS.number}) é BLOQUEADA com 403 Forbidden`,
    `Recebido: ${idorOSPrint.status}`
  );

  let allPrintBlocked = true;
  for (const num of guessAttempts) {
    const res = await request(`/api/public/work-orders/${num}/imprimir`);
    if (res.status !== 403) {
      allPrintBlocked = false;
    }
  }
  assert(allPrintBlocked, 'Enumeração sequencial cega (1000-1005) em /imprimir totalmente neutralizada (403)');

  // Tentativa de enumerar Recibo de Venda pelo ID sequencial (rota /receipt desativada -> 404; /receipt/:num/imprimir -> 403)
  const idorSale = await request(`/api/public/sales/receipt/${sampleSale.number || sampleSale.id}`);
  assert(
    idorSale.status === 404,
    'Rota /api/public/sales/receipt/:id permanece desativada (404)'
  );
  const idorSalePrint = await request(`/api/public/sales/receipt/${sampleSale.number || 1}/imprimir`);
  assert(
    idorSalePrint.status === 403 || idorSalePrint.status === 404,
    'Tentativa de acessar impressão do Recibo por ID simples sem token seguro é bloqueada (403/404)'
  );

  // -------------------------------------------------------------
  // TESTE 5: Comportamento Público Atual e Minimização de Dados (LGPD)
  // -------------------------------------------------------------
  console.log('\n5. TESTE DE ROTA PÚBLICA DESATIVADA E MINIMIZAÇÃO DE DADOS (LGPD)');

  // Mesmo com trackingToken válido, /api/public/work-orders/track/:token permanece desativada (404)
  const disabledTrackWithToken = await request(`/api/public/work-orders/track/${sampleOS.trackingToken}`);
  assert(
    disabledTrackWithToken.status === 404 && !disabledTrackWithToken.data?.workOrder,
    'Acompanhamento web /track/:token permanece desativado (404) mesmo com token válido',
    `Recebido: ${disabledTrackWithToken.status}`
  );

  // Impressão pública via trackingToken funciona e mascara CPF / omite costPrice
  const publicPrintHtml = await request(`/api/public/work-orders/${sampleOS.trackingToken}/imprimir`);
  assert(
    publicPrintHtml.status === 200 && typeof publicPrintHtml.data === 'string' && publicPrintHtml.data.includes(String(sampleOS.number)),
    'Impressão pública da OS via trackingToken aleatório autorizada com sucesso (200)'
  );
  if (sampleOS.customerCpf) {
    const rawCpf = String(sampleOS.customerCpf).trim();
    assert(
      !publicPrintHtml.data.includes(rawCpf),
      'CPF completo do cliente não é exposto na via pública de impressão'
    );
  } else {
    assert(true, 'CPF do cliente não exposto publicamente');
  }
  assert(
    !publicPrintHtml.data.includes('costPrice'),
    'Preço de custo dos itens NÃO é exposto na via pública de impressão'
  );

  // Consulta pública de Recibo de Venda (/receipt/:token desativada -> 404; /receipt/:token/imprimir -> 200 LGPD)
  const disabledReceiptTrack = await request(`/api/public/sales/receipt/${sampleSale.receiptToken}`);
  assert(
    disabledReceiptTrack.status === 404 && !disabledReceiptTrack.data?.sale,
    'Rota /api/public/sales/receipt/:token permanece desativada (404) mesmo com token válido'
  );
  const publicReceiptPrint = await request(`/api/public/sales/receipt/${sampleSale.receiptToken}/imprimir`);
  assert(
    publicReceiptPrint.status === 200 && typeof publicReceiptPrint.data === 'string',
    'Impressão pública de recibo de venda com receiptToken autorizada com sucesso (200)'
  );
  assert(
    !publicReceiptPrint.data.includes('costPrice'),
    'Preço de custo não é exposto na impressão pública do recibo'
  );

  // -------------------------------------------------------------
  // TESTE 6: Criação de Novos Registros com Atribuição de Token
  // -------------------------------------------------------------
  console.log('\n6. TESTE DE CRIAÇÃO DE NOVOS REGISTROS E PERSISTÊNCIA');

  authToken = goodLogin.data.token; // re-autentica como admin

  // Criar nova OS
  const newOSPayload = {
    clientRequestId: `sec-test-os-${Date.now()}`,
    customerName: 'Cliente Teste Segurança',
    customerPhone: '11999998888',
    customerCpf: '123.456.789-00',
    device: 'Notebook',
    brand: 'Dell',
    model: 'Inspiron 15',
    serialNumber: 'SN-TEST-SEC-01',
    reportedIssue: 'Tela azul intermitente',
    accessories: 'Fonte original',
    visibleFlaws: 'Riscos na tampa superior',
    status: 'analise',
    items: [
      { id: '1', type: 'service', name: 'Formatação e Limpeza', quantity: 1, unitPrice: 150, costPrice: 20 }
    ],
    total: 150
  };

  const createOSRes = await request('/api/work-orders', {
    method: 'POST',
    body: JSON.stringify(newOSPayload)
  });

  assert(createOSRes.status === 201, 'Criação de nova Ordem de Serviço bem-sucedida (201)');
  const createdOS = createOSRes.data;
  assert(
    createdOS.createdClientRequestId === newOSPayload.clientRequestId,
    'Nova OS persiste createdClientRequestId recebido na criação'
  );
  assert(typeof createdOS.number === 'number', `Nova OS gerada com numeração sequencial (#${createdOS.number})`);
  assert(
    typeof createdOS.trackingToken === 'string' && createdOS.trackingToken.length === 32,
    `Nova OS recebe automaticamente trackingToken criptográfico: ${createdOS.trackingToken}`
  );

  // Confirma que /track permanece desativado e a impressão por token aplica mascaramento LGPD
  authToken = null;
  const verifyTrackDisabled = await request(`/api/public/work-orders/track/${createdOS.trackingToken}`);
  assert(verifyTrackDisabled.status === 404, 'Nova OS mantém acompanhamento web /track desativado (404)');

  const verifyNewPrintOS = await request(`/api/public/work-orders/${createdOS.trackingToken}/imprimir`);
  assert(verifyNewPrintOS.status === 200, 'Nova OS possui via oficial de impressão via trackingToken seguro (200)');
  assert(
    typeof verifyNewPrintOS.data === 'string' &&
      !verifyNewPrintOS.data.includes('123.456.789-00') &&
      verifyNewPrintOS.data.includes('***.***.789-**'),
    'CPF da nova OS devidamente mascarado na impressão oficial (***.***.789-**)'
  );

  // -------------------------------------------------------------
  // TESTE 7: Troca de Senha de Administrador
  // -------------------------------------------------------------
  console.log('\n7. TESTE DE ALTERAÇÃO DE SENHA E VALIDAÇÃO DE CREDENCIAIS');

  authToken = goodLogin.data.token;

  // Tentativa com senha atual incorreta
  const badChange = await request('/api/auth/change-password', {
    method: 'POST',
    body: JSON.stringify({ currentPassword: 'errada', newPassword: 'NovaSenhaForte@2026' })
  });
  assert(badChange.status === 400, 'Tentativa de troca com senha atual incorreta é rejeitada (400)');

  // Troca com senha correta
  const goodChange = await request('/api/auth/change-password', {
    method: 'POST',
    body: JSON.stringify({ currentPassword: INITIAL_ADMIN_PASSWORD, newPassword: 'NovaSenhaForte@2026' })
  });
  assert(goodChange.status === 200, 'Troca de senha de administrador realizada com sucesso (200)');

  // Validação: login com senha antiga agora deve falhar
  const loginOld = await request('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'admin', password: INITIAL_ADMIN_PASSWORD })
  });
  assert(loginOld.status === 401, 'Login com senha antiga agora é rejeitado (401)');

  // Validação: login com nova senha deve funcionar
  const loginNew = await request('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'admin', password: 'NovaSenhaForte@2026' })
  });
  assert(loginNew.status === 200, 'Login com a nova senha de administrador tem sucesso (200)');

  // Reverte a senha para a senha padrão para permitir repetibilidade dos testes
  authToken = loginNew.data.token;
  await request('/api/auth/change-password', {
    method: 'POST',
    body: JSON.stringify({ currentPassword: 'NovaSenhaForte@2026', newPassword: INITIAL_ADMIN_PASSWORD })
  });
  console.log('  [INFO] Senha de teste restaurada para o padrão inicial para garantir repetibilidade.');

  // -------------------------------------------------------------
  // RESUMO FINAL
  // -------------------------------------------------------------
  console.log('\n================================================================');
  console.log(`RESULTADO DA BATERIA DE TESTES:`);
  console.log(`  Sucessos: ${testsPassed}`);
  console.log(`  Falhas:   ${testsFailed}`);
  console.log('================================================================');

  if (testsFailed > 0) {
    process.exit(1);
  } else {
    process.exit(0);
  }
}

runTests().catch((err) => {
  console.error('Erro fatal durante a execução dos testes:', err);
  process.exit(1);
});
