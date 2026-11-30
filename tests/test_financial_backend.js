// tests/test_financial_backend.js
const http = require('http');
const fs = require('fs');
const path = require('path');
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

async function runTests() {
  console.log('--- Iniciando Testes do Backend Financeiro ---');

  // Gerar token de autenticação diretamente via authService
  const token = createToken({ id: 'test-admin', username: 'admin', role: 'admin' });
  console.log('✓ Token JWT de teste gerado com sucesso');

  const authHeaders = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };

  // 1. GET /api/expenses - Verificar normalização de legados
  const getRes = await request({
    hostname: '127.0.0.1',
    port: 4567,
    path: '/api/expenses',
    method: 'GET',
    headers: authHeaders,
  });

  if (getRes.status !== 200) {
    console.error('✗ Falha ao listar despesas:', getRes.status, getRes.rawBody);
    process.exit(1);
  }

  const initialExpenses = getRes.body;
  console.log(`✓ GET /api/expenses retornou ${initialExpenses.length} registros`);
  
  // Conferir que todos possuem status normalizado e dueDate
  const allHaveStatus = initialExpenses.every(e => e.status && (e.status === 'pago' || e.status === 'pendente' || e.status === 'atrasado' || e.status === 'cancelado'));
  const allHaveDueDate = initialExpenses.every(e => !!e.dueDate);
  if (!allHaveStatus || !allHaveDueDate) {
    console.error('✗ Nem todas as despesas retornaram com status/dueDate normalizados');
    process.exit(1);
  }
  console.log('✓ Retrocompatibilidade confirmada: todas as despesas legadas têm status e dueDate normalizados');

  // 2. POST /api/expenses - Criar despesa com campos avançados
  const testExpenseData = {
    description: 'TESTE AUTOMATIZADO - Manutenção Servidor',
    amount: 150.75,
    category: 'Manutenção',
    subcategory: 'Infraestrutura Cloud',
    supplierName: 'Fornecedor Teste Ltda',
    costCenter: 'TI / Operações',
    date: new Date().toISOString().split('T')[0],
    dueDate: '2026-12-15',
    status: 'pendente',
    paymentMethod: 'Pix',
    notes: 'Criado pelo teste automatizado'
  };

  const createRes = await request(
    {
      hostname: '127.0.0.1',
      port: 4567,
      path: '/api/expenses',
      method: 'POST',
      headers: authHeaders,
    },
    testExpenseData
  );

  if (createRes.status !== 201 || !createRes.body || !createRes.body.id) {
    console.error('✗ Falha ao criar despesa com campos avançados:', createRes.status, createRes.rawBody);
    process.exit(1);
  }
  const createdExpense = createRes.body;
  console.log('✓ POST /api/expenses funcionou com campos avançados. ID:', createdExpense.id);

  // 3. PUT /api/expenses/:id/pay - Dar baixa / Marcar como pago
  const payRes = await request(
    {
      hostname: '127.0.0.1',
      port: 4567,
      path: `/api/expenses/${createdExpense.id}/pay`,
      method: 'PUT',
      headers: authHeaders,
    },
    {
      paidDate: '2026-11-28',
      paidAmount: 150.75,
      paymentMethod: 'Pix'
    }
  );

  if (payRes.status !== 200 || payRes.body.status !== 'pago') {
    console.error('✗ Falha na baixa de despesa (/pay):', payRes.status, payRes.rawBody);
    process.exit(1);
  }
  console.log('✓ PUT /api/expenses/:id/pay alterou status para pago com sucesso');

  // Deletar a despesa de teste simples
  const delRes = await request({
    hostname: '127.0.0.1',
    port: 4567,
    path: `/api/expenses/${createdExpense.id}`,
    method: 'DELETE',
    headers: {
      ...authHeaders,
      'x-admin-password': 'admin123',
    },
  });
  if (delRes.status !== 200) {
    console.error('✗ Falha ao deletar despesa de teste simples:', delRes.status, delRes.rawBody);
    process.exit(1);
  }
  console.log('✓ Despesa de teste simples removida com sucesso');

  // 4. POST /api/expenses/installments - Parcelamento com divisão exata de centavos
  const installmentReqData = {
    description: 'Compra Equipamento Bancada Teste',
    totalAmount: 100.00,
    totalInstallments: 3,
    category: 'Ferramentas',
    subcategory: 'Equipamentos',
    supplierName: 'Distribuidora Teste',
    costCenter: 'Laboratório',
    firstDueDate: '2026-12-10',
    paymentMethod: 'Boleto'
  };

  const instRes = await request(
    {
      hostname: '127.0.0.1',
      port: 4567,
      path: '/api/expenses/installments',
      method: 'POST',
      headers: authHeaders,
    },
    installmentReqData
  );

  if (instRes.status !== 201 || !instRes.body.installments || instRes.body.installments.length !== 3) {
    console.error('✗ Falha ao gerar parcelamento:', instRes.status, instRes.rawBody);
    process.exit(1);
  }
  const installments = instRes.body.installments;
  const sumAmounts = installments.reduce((acc, curr) => acc + curr.amount, 0);
  const diff = Math.abs(sumAmounts - 100.00);
  if (diff > 0.001) {
    console.error('✗ Soma das parcelas não bate com o total:', sumAmounts);
    process.exit(1);
  }
  console.log(`✓ POST /api/expenses/installments gerou 3 parcelas (${installments.map(i => i.amount).join(' + ')}) somando exatamente R$ 100,00`);
  const groupId = instRes.body.groupId;

  // 5. DELETE /api/expenses/installments-group/:groupId - Remover grupo de parcelas
  const delInstRes = await request(
    {
      hostname: '127.0.0.1',
      port: 4567,
      path: `/api/expenses/installments-group/${groupId}`,
      method: 'DELETE',
      headers: {
        ...authHeaders,
        'x-admin-password': 'admin123',
      },
    }
  );
  if (delInstRes.status !== 200) {
    console.error('✗ Falha ao deletar grupo de parcelas:', delInstRes.status, delInstRes.rawBody);
    process.exit(1);
  }
  console.log('✓ DELETE /api/expenses/installments-group/:groupId removeu todas as parcelas');

  // 6. POST /api/expenses/recurring/generate - Idempotência na geração de recorrências
  const recRes = await request(
    {
      hostname: '127.0.0.1',
      port: 4567,
      path: '/api/expenses/recurring/generate',
      method: 'POST',
      headers: authHeaders,
    },
    { targetMonth: '2026-12' }
  );
  if (recRes.status !== 200) {
    console.error('✗ Falha no endpoint /api/expenses/recurring/generate:', recRes.status, recRes.rawBody);
    process.exit(1);
  }
  console.log('✓ POST /api/expenses/recurring/generate respondeu com sucesso:', recRes.body);

  // 7. Upload de comprovante
  const dummyBase64 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const uploadRes = await request(
    {
      hostname: '127.0.0.1',
      port: 4567,
      path: '/api/expenses/upload-receipt',
      method: 'POST',
      headers: authHeaders,
    },
    {
      dataUrl: dummyBase64,
      originalName: 'comprovante_teste.png'
    }
  );
  if (uploadRes.status !== 201 || !uploadRes.body.receiptUrl) {
    console.error('✗ Falha no upload de comprovante:', uploadRes.status, uploadRes.rawBody);
    process.exit(1);
  }
  console.log('✓ POST /api/expenses/upload-receipt gravou arquivo e retornou URL:', uploadRes.body.receiptUrl);

  // Limpar o arquivo de comprovante temporário gerado
  if (uploadRes.body.receiptUrl) {
    const filename = uploadRes.body.receiptUrl.split('/').pop();
    const filePath = path.join(__dirname, '..', 'uploads', 'receipts', filename);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
      console.log('✓ Arquivo de comprovante de teste limpo com sucesso');
    }
  }

  // 8. Verificar contagem final de despesas
  const finalGetRes = await request({
    hostname: '127.0.0.1',
    port: 4567,
    path: '/api/expenses',
    method: 'GET',
    headers: authHeaders,
  });
  if (finalGetRes.body.length !== initialExpenses.length) {
    console.error(`✗ Quantidade de despesas alterada: antes ${initialExpenses.length}, agora ${finalGetRes.body.length}`);
    process.exit(1);
  }
  console.log(`✓ Quantidade final de despesas intacta: exatamente ${finalGetRes.body.length} registros preservados.`);
  console.log('--- TODOS OS TESTES DE BACKEND FINANCEIRO PASSARAM COM SUCESSO! ---');
}

runTests().catch((err) => {
  console.error('Erro na execução dos testes:', err);
  process.exit(1);
});
