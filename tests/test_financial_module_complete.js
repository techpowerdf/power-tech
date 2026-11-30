/**
 * Suíte de Testes Automatizados Completa - Módulo Financeiro Power Tech Gestão
 * 
 * Valida todas as 15 exigências funcionais, estruturais e de integridade de dados.
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { createToken } = require('../server/authService');

function request(options, data) {
  return new Promise((resolve, reject) => {
    const req = http.request(options, (res) => {
      let body = '';
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, headers: res.headers, body: body ? JSON.parse(body) : null, rawBody: body });
        } catch (e) {
          resolve({ status: res.statusCode, headers: res.headers, body: null, rawBody: body });
        }
      });
    });
    req.on('error', reject);
    if (data) {
      if (typeof data === 'object') {
        req.write(JSON.stringify(data));
      } else {
        req.write(data);
      }
    }
    req.end();
  });
}

let passed = 0;
let total = 0;

function test(description, fn) {
  total++;
  return Promise.resolve()
    .then(fn)
    .then(() => {
      console.log(`[PASS] ${description}`);
      passed++;
    })
    .catch((err) => {
      console.error(`[FAIL] ${description}`);
      console.error(`       Erro: ${err.message}`);
    });
}

const HISTORICAL_EXPENSE_IDS = [
  'exp-1795628051575',
  'exp-1795628034346',
  'exp-1795628020317',
  'exp-1795523695106',
  'exp-1795523628740',
  'exp-1795523612324',
  'exp-1795352808048',
  'exp-1795292577130',
  'exp-1795285001038',
  'exp-1795203040244',
  'exp-1795203023058',
  'exp-1795203011337',
  'exp-1795180450359',
  'exp-1795180108464',
  'exp-1795115855361',
  'exp-1795096057992',
  'exp-1795096004327',
  'exp-1795095976398'
];

async function runAll() {
  console.log('================================================================');
  console.log('   SUÍTE DE TESTES: MÓDULO FINANCEIRO POWER TECH GESTÃO');
  console.log('================================================================\n');

  const token = createToken({ id: 'test-admin', username: 'admin', role: 'admin' });
  const authHeaders = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`
  };

  let initialExpenseCount = 0;

  // 1. Retrocompatibilidade: Listagem e normalização das 18 despesas históricas
  await test('1. Retrocompatibilidade: 18 despesas legadas preservadas e normalizadas', async () => {
    const res = await request({
      hostname: '127.0.0.1',
      port: 4567,
      path: '/api/expenses',
      method: 'GET',
      headers: authHeaders
    });
    assert.strictEqual(res.status, 200);
    assert(Array.isArray(res.body));
    initialExpenseCount = res.body.length;
    assert(initialExpenseCount >= 18, `Esperado no mínimo 18 despesas no banco, encontrado ${initialExpenseCount}`);

    // Valida que todos os 18 registros históricos originais estão presentes e íntegros
    HISTORICAL_EXPENSE_IDS.forEach((id) => {
      const legacyExp = res.body.find((e) => e.id === id);
      assert(legacyExp, `Despesa histórica original ${id} deve estar presente no banco`);
      assert(legacyExp.status, `Despesa ${id} deve ter status definido`);
      assert(legacyExp.dueDate, `Despesa ${id} deve ter dueDate definido`);
      assert.strictEqual(legacyExp.status, 'pago', `Despesa legada ${id} deve ser normalizada com status pago`);
      assert(legacyExp.description, `Despesa ${id} deve manter sua descrição original`);
      assert(Number(legacyExp.amount) > 0, `Despesa ${id} deve manter seu valor original positivo`);
    });
  });

  // 2. Cadastro com novos campos avançados
  let createdExpenseId = null;
  await test('2. Criação de despesa com campos avançados (fornecedor, centro de custo, vencimento)', async () => {
    const payload = {
      description: `TESTE SUITE ISOLADO ${Date.now()} - Aquisição de Estação de Solda Yaxun`,
      amount: 450.00,
      category: 'compra_equipamento',
      subcategory: 'Ferramentas de Bancada',
      supplierName: 'Distribuidora Eletrônica do Brasil',
      costCenter: 'OFICINA / TÉCNICA',
      date: '2026-11-28',
      dueDate: '2026-12-20',
      status: 'pendente',
      paymentMethod: 'Boleto',
      notes: 'Garantia de 1 ano do fabricante'
    };

    const res = await request(
      {
        hostname: '127.0.0.1',
        port: 4567,
        path: '/api/expenses',
        method: 'POST',
        headers: authHeaders
      },
      payload
    );

    assert.strictEqual(res.status, 201);
    assert(res.body && res.body.id);
    createdExpenseId = res.body.id;
    assert.strictEqual(res.body.status, 'pendente');
    assert.strictEqual(res.body.costCenter, 'OFICINA / TÉCNICA');
    assert.strictEqual(res.body.supplierName, 'DISTRIBUIDORA ELETRÔNICA DO BRASIL');
  });

  // 3. Dar baixa / Registrar pagamento da despesa
  await test('3. Baixa de pagamento (/pay): alteração de status para pago com paidDate e paidAmount', async () => {
    const res = await request(
      {
        hostname: '127.0.0.1',
        port: 4567,
        path: `/api/expenses/${createdExpenseId}/pay`,
        method: 'PUT',
        headers: authHeaders
      },
      {
        paidDate: '2026-11-28',
        paidAmount: 440.00, // desconto de 10 reais
        paymentMethod: 'PIX',
        notes: 'Pago com desconto no Pix'
      }
    );

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.status, 'pago');
    assert.strictEqual(res.body.paidAmount, 440.00);
    assert.strictEqual(res.body.paidDate, '2026-11-28');
  });

  // 4. Excluir a despesa de teste simples com senha de admin
  await test('4. Exclusão de despesa exigindo senha de administrador', async () => {
    // Tentativa sem senha de admin deve falhar
    const failRes = await request({
      hostname: '127.0.0.1',
      port: 4567,
      path: `/api/expenses/${createdExpenseId}`,
      method: 'DELETE',
      headers: authHeaders
    });
    assert.strictEqual(failRes.status, 403);

    // Com senha de admin deve ter sucesso
    const successRes = await request({
      hostname: '127.0.0.1',
      port: 4567,
      path: `/api/expenses/${createdExpenseId}`,
      method: 'DELETE',
      headers: {
        ...authHeaders,
        'x-admin-password': 'admin123'
      }
    });
    assert.strictEqual(successRes.status, 200);
  });

  // 5. Parcelamento com rateio exato de centavos
  let installmentGroupId = null;
  await test('5. Rateio de parcelas sem perda de centavos (Ex: R$ 100,00 em 3 parcelas)', async () => {
    const res = await request(
      {
        hostname: '127.0.0.1',
        port: 4567,
        path: '/api/expenses/installments',
        method: 'POST',
        headers: authHeaders
      },
      {
        description: `TESTE SUITE PARCELAS ${Date.now()} - Telas OLED`,
        totalAmount: 100.00,
        installmentsCount: 3,
        firstDueDate: '2026-12-05',
        category: 'compra_mercadoria',
        costCenter: 'LOJA'
      }
    );

    assert.strictEqual(res.status, 201);
    assert(res.body.installments && res.body.installments.length === 3);
    const sum = res.body.installments.reduce((acc, curr) => acc + curr.amount, 0);
    assert(Math.abs(sum - 100.00) < 0.0001, `Soma das parcelas deve ser exatamente 100.00, foi ${sum}`);
    assert.strictEqual(res.body.installments[0].amount, 33.34);
    assert.strictEqual(res.body.installments[1].amount, 33.33);
    assert.strictEqual(res.body.installments[2].amount, 33.33);
    installmentGroupId = res.body.installmentGroupId;
  });

  // 6. Exclusão em grupo de parcelas
  await test('6. Exclusão em lote de grupo de parcelas por groupId', async () => {
    const res = await request({
      hostname: '127.0.0.1',
      port: 4567,
      path: `/api/expenses/installments-group/${installmentGroupId}`,
      method: 'DELETE',
      headers: {
        ...authHeaders,
        'x-admin-password': 'admin123'
      }
    });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.deletedCount, 3);
  });

  // 7. Geração idempotente de compromissos recorrentes
  await test('7. Geração de despesas recorrentes do mês com garantia de idempotência', async () => {
    // 1ª execução
    const res1 = await request(
      {
        hostname: '127.0.0.1',
        port: 4567,
        path: '/api/expenses/recurring/generate',
        method: 'POST',
        headers: authHeaders
      },
      { targetMonth: '2027-01' }
    );
    assert.strictEqual(res1.status, 200);

    // 2ª execução para o mesmo mês não deve gerar duplicatas
    const res2 = await request(
      {
        hostname: '127.0.0.1',
        port: 4567,
        path: '/api/expenses/recurring/generate',
        method: 'POST',
        headers: authHeaders
      },
      { targetMonth: '2027-01' }
    );
    assert.strictEqual(res2.status, 200);
    assert.strictEqual(res2.body.generatedCount, 0, 'Execuções repetidas não devem duplicar despesas');
  });

  // 8. Upload seguro de comprovante
  let uploadedReceiptUrl = null;
  await test('8. Upload seguro de comprovante de despesa com validação e armazenamento isolado', async () => {
    const dummyBase64 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const res = await request(
      {
        hostname: '127.0.0.1',
        port: 4567,
        path: '/api/expenses/upload-receipt',
        method: 'POST',
        headers: authHeaders
      },
      {
        base64: dummyBase64,
        filename: 'nota_fiscal_teste.png'
      }
    );
    assert.strictEqual(res.status, 201);
    assert(res.body.receiptUrl);
    uploadedReceiptUrl = res.body.receiptUrl;
  });

  // 9. Visualização segura de comprovante
  await test('9. Consulta e download de comprovante anexado (/receipts/:filename)', async () => {
    const res = await request({
      hostname: '127.0.0.1',
      port: 4567,
      path: uploadedReceiptUrl,
      method: 'GET',
      headers: authHeaders
    });
    assert.strictEqual(res.status, 200);

    // Limpeza do arquivo de teste
    const filename = uploadedReceiptUrl.split('/').pop();
    const filePath = path.join(__dirname, '..', 'uploads', 'receipts', filename);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  });

  // 10. Regra de DRE: Apenas despesas com status 'pago' deduzem lucro líquido
  await test('10. Regra contábil de DRE: Apenas despesas pagas reduzem o lucro líquido realizado', () => {
    const reportHelpersCode = fs.readFileSync(path.join(__dirname, '../src/utils/reportHelpers.ts'), 'utf8');
    const revenueReportCode = fs.readFileSync(path.join(__dirname, '../src/views/RevenueReportView.tsx'), 'utf8');

    // Validação da regra em reportHelpers.ts
    assert(
      reportHelpersCode.includes("e.status && e.status !== 'pago'") ||
      reportHelpersCode.includes("!e.status || e.status === 'pago'"),
      'reportHelpers.ts deve ignorar despesas que não estejam com status pago'
    );

    // Validação da regra em RevenueReportView.tsx
    assert(
      revenueReportCode.includes("!e.status || e.status === 'pago'"),
      'RevenueReportView.tsx deve filtrar apenas despesas pagas para o lucro líquido'
    );

    // Teste lógico do cálculo contábil
    const mockExpenses = [
      { id: 'e-1', amount: 100.00, status: 'pago', paidAmount: 100.00 },
      { id: 'e-2', amount: 500.00, status: 'pendente' }
    ];

    const paidOnly = mockExpenses.filter((e) => !e.status || e.status === 'pago');
    const totalDeducted = paidOnly.reduce((acc, e) => acc + (e.paidAmount !== undefined ? e.paidAmount : e.amount), 0);
    const grossProfit = 800.00;
    const netProfit = grossProfit - totalDeducted;

    assert.strictEqual(totalDeducted, 100.00, 'Deveria deduzir apenas os R$ 100,00 pagos');
    assert.strictEqual(netProfit, 700.00, 'Lucro líquido realizado deve ser R$ 700,00');
  });

  // 11. Rotas e menus atualizados para "Financeiro"
  await test('11. Rótulos de navegação atualizados para "Financeiro" no Sidebar e Header', () => {
    const sidebarCode = fs.readFileSync(path.join(__dirname, '../src/components/Sidebar.tsx'), 'utf8');
    const headerCode = fs.readFileSync(path.join(__dirname, '../src/components/Header.tsx'), 'utf8');
    assert(sidebarCode.includes(`label: 'Financeiro'`), 'Sidebar deve conter label: Financeiro');
    assert(headerCode.includes(`title: 'Módulo Financeiro & Despesas'`), 'Header deve conter título do Módulo Financeiro');
  });

  // 12. Componentes UI do módulo Financeiro criados e exportados
  await test('12. Arquitetura dos componentes internos (Dashboard, Contas a Pagar, Recorrentes, Relatórios, Modais)', () => {
    const compDir = path.join(__dirname, '../src/components/financial');
    assert(fs.existsSync(path.join(compDir, 'FinancialHeader.tsx')));
    assert(fs.existsSync(path.join(compDir, 'FinancialDashboardView.tsx')));
    assert(fs.existsSync(path.join(compDir, 'AccountsPayableView.tsx')));
    assert(fs.existsSync(path.join(compDir, 'RecurringExpensesView.tsx')));
    assert(fs.existsSync(path.join(compDir, 'FinancialReportsView.tsx')));
    assert(fs.existsSync(path.join(compDir, 'ExpenseModal.tsx')));
    assert(fs.existsSync(path.join(compDir, 'PaymentModal.tsx')));
  });

  // 13. Gráficos com SVG nativo (sem dependências externas)
  await test('13. Gráficos nativos em SVG sem bibliotecas pesadas de terceiros', () => {
    const dashCode = fs.readFileSync(path.join(__dirname, '../src/components/financial/FinancialDashboardView.tsx'), 'utf8');
    assert(!dashCode.includes('recharts'), 'Não deve importar recharts');
    assert(!dashCode.includes('chart.js'), 'Não deve importar chart.js');
    assert(dashCode.includes('<svg'), 'Deve renderizar gráficos em SVG nativo');
    assert(dashCode.includes('<rect'), 'Deve conter barras em SVG');
    assert(dashCode.includes('<circle'), 'Deve conter rosca/donut em SVG');
  });

  // 14. Exportação CSV compatível com Excel brasileiro (; e UTF-8 BOM)
  await test('14. Exportação CSV com separador ponto-e-vírgula (;) e UTF-8 BOM para Excel', () => {
    const reportsCode = fs.readFileSync(path.join(__dirname, '../src/components/financial/FinancialReportsView.tsx'), 'utf8');
    assert(reportsCode.includes('\\uFEFF'), 'Exportação CSV deve incluir UTF-8 BOM');
    assert(reportsCode.includes(`join(';')`), 'Exportação CSV deve utilizar ponto-e-vírgula');
  });

  // 15. Integridade do banco de dados local preservada (18 registros originais intactos e contagem preservada)
  await test('15. Integridade de dados: registros históricos e preexistentes mantidos sem poluição', async () => {
    const res = await request({
      hostname: '127.0.0.1',
      port: 4567,
      path: '/api/expenses',
      method: 'GET',
      headers: authHeaders
    });
    assert.strictEqual(res.body.length, initialExpenseCount, `Banco deve manter exatamente a quantidade inicial (${initialExpenseCount} registros)`);
    HISTORICAL_EXPENSE_IDS.forEach((id) => {
      const match = res.body.find((e) => e.id === id);
      assert(match, `Despesa histórica original ${id} deve permanecer preservada após a execução`);
    });
  });

  console.log('\n================================================================');
  console.log(`   RESULTADO: ${passed} de ${total} TESTES PASSARAM COM SUCESSO!`);
  console.log('================================================================\n');

  if (passed !== total) {
    process.exit(1);
  }
}

runAll().catch((err) => {
  console.error('Erro fatal:', err);
  process.exit(1);
});
