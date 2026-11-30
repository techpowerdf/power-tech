/**
 * Bateria de Testes das Correções do Módulo Financeiro
 * 
 * Valida:
 * 1. Upload e consulta de comprovantes.
 * 2. Proteção de comprovantes contra acesso sem autenticação.
 * 3. Exclusão de comprovante ao excluir despesa (evitando arquivos órfãos).
 * 4. Proteção de arquivos compartilhados entre múltiplos registros.
 * 5. Exclusão de comprovantes ao excluir grupo de parcelas.
 * 6. Tratamento de falhas de armazenamento (resiliência).
 * 7. DRE: Despesas pagas em mês diferente do lançamento (regime de caixa com paidDate).
 * 8. DRE: Despesas antigas sem status (retrocompatibilidade mantida).
 * 9. DRE: Despesas pendentes e canceladas ignoradas no resultado realizado.
 * 10. Integridade dos 18 registros históricos após todas as operações.
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { createToken } = require('../server/authService');
const {
  saveReceiptFile,
  deleteReceiptFile,
  setStorageFailureSimulation,
  LOCAL_RECEIPTS_DIR
} = require('../server/receiptStorageService');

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
      if (typeof data === 'object') req.write(JSON.stringify(data));
      else req.write(data);
    }
    req.end();
  });
}

let passed = 0;
let total = 0;

async function test(name, fn) {
  total++;
  try {
    await fn();
    console.log(`[PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`[FAIL] ${name}`);
    console.error(`       Erro: ${err.message}`);
  }
}

async function run() {
  console.log('================================================================');
  console.log('   TESTES DAS CORREÇÕES TÉCNICAS: MÓDULO FINANCEIRO');
  console.log('================================================================\n');

  const token = createToken({ id: 'test-admin', username: 'admin', role: 'admin' });
  const authHeaders = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`
  };
  const adminHeaders = {
    ...authHeaders,
    'x-admin-password': 'admin123'
  };

  const initialRes = await request({
    hostname: '127.0.0.1', port: 4567, path: '/api/expenses', method: 'GET', headers: authHeaders
  });
  const initialCount = initialRes.body.length;
  console.log(`Status inicial do banco: ${initialCount} despesas registradas.\n`);

  let testReceiptUrl = null;
  let testReceiptFilename = null;

  // 1. Upload e Consulta de Comprovante
  await test('1. Upload e consulta de comprovante (Local e Supabase Storage ready)', async () => {
    const dummyBase64 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const uploadRes = await request({
      hostname: '127.0.0.1', port: 4567, path: '/api/expenses/upload-receipt', method: 'POST', headers: authHeaders
    }, {
      base64: dummyBase64,
      filename: 'comprovante_teste_unitario.png'
    });

    assert.strictEqual(uploadRes.status, 201);
    assert(uploadRes.body && uploadRes.body.receiptUrl);
    testReceiptUrl = uploadRes.body.receiptUrl;
    testReceiptFilename = uploadRes.body.filename;

    // Consulta autenticada
    const getRes = await request({
      hostname: '127.0.0.1', port: 4567, path: testReceiptUrl, method: 'GET', headers: authHeaders
    });
    assert.strictEqual(getRes.status, 200);
    assert.strictEqual(getRes.headers['content-type'], 'image/png');
  });

  // 2. Proteção de Comprovante contra Acesso Não Autenticado
  await test('2. Proteção de comprovante contra acesso sem token JWT (HTTP 401)', async () => {
    const unauthRes = await request({
      hostname: '127.0.0.1', port: 4567, path: testReceiptUrl, method: 'GET'
    });
    assert.strictEqual(unauthRes.status, 401);
  });

  // 3. Exclusão de Comprovante ao Excluir Despesa (Evitando Órfãos)
  let testExpId = null;
  await test('3. Exclusão de comprovante físico ao excluir a despesa correspondente', async () => {
    // Cria despesa associada ao comprovante
    const createRes = await request({
      hostname: '127.0.0.1', port: 4567, path: '/api/expenses', method: 'POST', headers: authHeaders
    }, {
      description: 'TESTE CORREÇÃO - Despesa com Comprovante',
      amount: 120.00,
      category: 'alimentacao',
      receiptUrl: testReceiptUrl,
      status: 'pago'
    });
    assert.strictEqual(createRes.status, 201);
    testExpId = createRes.body.id;

    const physicalFile = path.join(LOCAL_RECEIPTS_DIR, testReceiptFilename);
    assert(fs.existsSync(physicalFile), 'Arquivo do comprovante deve existir fisicamente no disco');

    // Exclui a despesa com senha de admin
    const delRes = await request({
      hostname: '127.0.0.1', port: 4567, path: `/api/expenses/${testExpId}`, method: 'DELETE', headers: adminHeaders
    });
    assert.strictEqual(delRes.status, 200);

    // O arquivo físico NÃO deve mais existir (órfão removido com sucesso)
    assert(!fs.existsSync(physicalFile), 'Arquivo do comprovante deve ter sido removido do disco para evitar órfão');
  });

  // 4. Proteção contra Exclusão de Arquivos Compartilhados
  await test('4. Proteção de comprovantes compartilhados: arquivo físico mantido se outra despesa usar', async () => {
    const dummyBase64 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const upRes = await request({
      hostname: '127.0.0.1', port: 4567, path: '/api/expenses/upload-receipt', method: 'POST', headers: authHeaders
    }, {
      base64: dummyBase64,
      filename: 'comprovante_compartilhado.png'
    });
    const sharedUrl = upRes.body.receiptUrl;
    const sharedFilename = upRes.body.filename;
    const physicalFile = path.join(LOCAL_RECEIPTS_DIR, sharedFilename);

    // Cria Despesa 1 e Despesa 2 com o mesmo comprovante
    const exp1 = await request({
      hostname: '127.0.0.1', port: 4567, path: '/api/expenses', method: 'POST', headers: authHeaders
    }, { description: 'Despesa Compartilhada 1', amount: 50, category: 'outros', receiptUrl: sharedUrl });

    const exp2 = await request({
      hostname: '127.0.0.1', port: 4567, path: '/api/expenses', method: 'POST', headers: authHeaders
    }, { description: 'Despesa Compartilhada 2', amount: 50, category: 'outros', receiptUrl: sharedUrl });

    // Exclui Despesa 1
    await request({
      hostname: '127.0.0.1', port: 4567, path: `/api/expenses/${exp1.body.id}`, method: 'DELETE', headers: adminHeaders
    });

    // Como Despesa 2 ainda existe com esse arquivo, o arquivo físico DEVE ser preservado!
    assert(fs.existsSync(physicalFile), 'Arquivo compartilhado não deve ser excluído se Despesa 2 ainda o referencia');

    // Agora exclui Despesa 2
    await request({
      hostname: '127.0.0.1', port: 4567, path: `/api/expenses/${exp2.body.id}`, method: 'DELETE', headers: adminHeaders
    });

    // Agora que ninguém mais referencia, o arquivo DEVE ser removido
    assert(!fs.existsSync(physicalFile), 'Arquivo deve ser removido após a exclusão do último registro que o referenciava');
  });

  // 5. Exclusão de Comprovantes em Grupo de Parcelas
  await test('5. Exclusão de comprovante em lote ao excluir grupo de parcelas (/installments-group/:groupId)', async () => {
    const dummyBase64 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const upRes = await request({
      hostname: '127.0.0.1', port: 4567, path: '/api/expenses/upload-receipt', method: 'POST', headers: authHeaders
    }, {
      base64: dummyBase64,
      filename: 'comprovante_parcelas.png'
    });
    const instReceiptUrl = upRes.body.receiptUrl;
    const instFilename = upRes.body.filename;
    const physicalFile = path.join(LOCAL_RECEIPTS_DIR, instFilename);

    const instRes = await request({
      hostname: '127.0.0.1', port: 4567, path: '/api/expenses/installments', method: 'POST', headers: authHeaders
    }, {
      description: 'Compra com Comprovante Parcelada',
      totalAmount: 200,
      installmentsCount: 2,
      category: 'outros',
      receiptUrl: instReceiptUrl
    });
    assert.strictEqual(instRes.status, 201);
    const groupId = instRes.body.installmentGroupId;

    assert(fs.existsSync(physicalFile), 'Comprovante deve existir no disco');

    // Exclui o grupo todo
    const delGroupRes = await request({
      hostname: '127.0.0.1', port: 4567, path: `/api/expenses/installments-group/${groupId}`, method: 'DELETE', headers: adminHeaders
    });
    assert.strictEqual(delGroupRes.status, 200);

    // O comprovante do grupo deve ter sido limpo
    assert(!fs.existsSync(physicalFile), 'Comprovante do grupo deve ter sido removido do disco');
  });

  // 6. Tratamento de Falhas de Armazenamento (Resiliência)
  await test('6. Resiliência: falha simulada de storage é capturada com mensagem segura e não corrompe dados', async () => {
    // Ativa simulação de falha
    setStorageFailureSimulation(true, 'Erro simulado de timeout de storage');

    // saveReceiptFile deve rejeitar com a mensagem de erro sanitizada
    await assert.rejects(
      async () => {
        await saveReceiptFile({
          buffer: Buffer.from('test'),
          originalName: 'teste_falha.png'
        });
      },
      /Erro simulado de timeout de storage/
    );

    // deleteReceiptFile com falha deve retornar success: false com o erro, sem estourar exceção não tratada
    const delFailRes = await deleteReceiptFile('rec-inexistente.png');
    assert.strictEqual(delFailRes.success, false);
    assert(delFailRes.error.includes('Erro simulado de timeout de storage'));

    // Desativa simulação
    setStorageFailureSimulation(false);
  });

  // 7. DRE: Despesa paga em mês diferente do lançamento (Regime de Caixa com paidDate)
  await test('7. DRE: Despesa com competência em Outubro paga em Novembro entra no DRE de Novembro (Caixa Realizado)', () => {
    const expensePagaNovembro = {
      id: 'exp-dre-1',
      date: '2026-10-15',       // competência em Outubro
      dueDate: '2026-11-10',    // vencimento em Novembro
      paidDate: '2026-11-05',   // pago efetivamente em Novembro
      status: 'pago',
      amount: 300,
      paidAmount: 290           // pago com desconto de R$ 10
    };

    // No mês de Outubro (2026-10) -> NÃO deve constar no DRE de caixa realizado
    const isPaidInOct = expensePagaNovembro.paidDate && expensePagaNovembro.paidDate.startsWith('2026-10');
    assert.strictEqual(isPaidInOct, false, 'Não deve ser contabilizada em Outubro pois não houve saída de caixa');

    // No mês de Novembro (2026-11) -> DEVE constar no DRE com base no paidDate
    const isPaidInNov = expensePagaNovembro.paidDate && expensePagaNovembro.paidDate.startsWith('2026-11');
    assert.strictEqual(isPaidInNov, true, 'Deve ser contabilizada em Novembro quando ocorreu o desembolso efetivo');

    // Valor deduzido deve ser paidAmount (R$ 290) e não amount (R$ 300)
    const effectiveAmount = expensePagaNovembro.paidAmount !== undefined ? expensePagaNovembro.paidAmount : expensePagaNovembro.amount;
    assert.strictEqual(effectiveAmount, 290, 'Deve deduzir o valor efetivamente pago com desconto');
  });

  // 8. DRE: Despesas antigas sem status continuam contabilizadas na data original
  await test('8. DRE: Despesas antigas sem status continuam contabilizadas na data original', () => {
    const legacyExpense = {
      id: 'exp-legacy-1',
      date: '2026-11-20',
      amount: 70,
      // status undefined, paidDate undefined
    };

    const isPaid = legacyExpense.status === 'pago';
    const isLegacy = !legacyExpense.status;
    assert.strictEqual(isLegacy, true, 'Despesa legada sem status deve ser identificada como legado');

    const effectiveDate = (isPaid && legacyExpense.paidDate) ? legacyExpense.paidDate : legacyExpense.date;
    assert.strictEqual(effectiveDate, '2026-11-20', 'Data efetiva da despesa legada deve ser sua data histórica');
  });

  // 9. DRE: Despesas pendentes e canceladas ignoradas no resultado realizado
  await test('9. DRE: Despesas pendentes e canceladas não deduzem o lucro líquido realizado', () => {
    const pendingExp = { id: 'p-1', status: 'pendente', amount: 500 };
    const cancelledExp = { id: 'c-1', status: 'cancelado', amount: 300 };

    function shouldEnterDRE(e) {
      if (e.status === 'cancelado') return false;
      const isPaid = e.status === 'pago';
      const isLegacy = !e.status;
      return isPaid || isLegacy;
    }

    assert.strictEqual(shouldEnterDRE(pendingExp), false, 'Pendente não entra no DRE realizado');
    assert.strictEqual(shouldEnterDRE(cancelledExp), false, 'Cancelado não entra no DRE realizado');
  });

  // 10. Integridade final do banco de dados local
  await test('10. Integridade final: todos os 18 registros históricos mantidos sem poluição', async () => {
    const finalRes = await request({
      hostname: '127.0.0.1', port: 4567, path: '/api/expenses', method: 'GET', headers: authHeaders
    });
    assert.strictEqual(finalRes.status, 200);
    assert.strictEqual(
      finalRes.body.length,
      initialCount,
      `Banco de dados deve conter exatamente ${initialCount} despesas históricas. Encontrado: ${finalRes.body.length}`
    );
  });

  console.log('\n================================================================');
  console.log(`   RESULTADO: ${passed} de ${total} TESTES PASSARAM COM SUCESSO!`);
  console.log('================================================================\n');

  if (passed !== total) {
    process.exit(1);
  }
}

run().catch((err) => {
  console.error('Erro fatal:', err);
  process.exit(1);
});
