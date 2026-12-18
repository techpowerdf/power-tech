const crypto = require('crypto');

const REQUIRED_CSV_COLUMNS = [
  'data',
  'metodo',
  'cliente',
  'valor_bruto',
  'valor_liquido',
  'taxa_pct',
  'parcelas',
  'nsu',
  'origem',
];

const ALLOWED_CSV_METHODS = new Set(['pix', 'credit', 'debit', 'money']);
const ALLOWED_CSV_ORIGINS = new Set(['banking', 'pdv']);
const ALLOWED_RECONCILIATION_STATUSES = new Set([
  'pendente',
  'conciliado_auto',
  'conciliado_manual',
  'divergente',
  'ignorado',
]);

const MAX_CSV_BYTES = 5 * 1024 * 1024; // 5 MB
const MAX_CSV_ROWS = 20000;
const AUTO_MATCH_WINDOW_MS = 24 * 60 * 60 * 1000; // 24 hours
const FEE_DIVERGENCE_THRESHOLD_CENTS = 5; // > R$ 0,05 difference marks fee comparison divergent

class InfinitePayReconciliationError extends Error {
  constructor(message, code = 'INFINITEPAY_RECONCILIATION_ERROR', statusCode = 400, extra = {}) {
    super(message);
    this.name = 'InfinitePayReconciliationError';
    this.code = code;
    this.statusCode = statusCode;
    this.extra = extra;
  }
}

function toCents(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100);
}

function fromCents(cents) {
  return Math.round(Number(cents) || 0) / 100;
}

function toBrasiliaDateOnly(isoStr) {
  const ms = Date.parse(String(isoStr || ''));
  if (!Number.isFinite(ms)) return '';
  return new Date(ms - 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function mapCsvMethodToPdvMethod(csvMethod) {
  switch (csvMethod) {
    case 'pix':
      return 'pix';
    case 'credit':
      return 'credito';
    case 'debit':
      return 'debito';
    case 'money':
      return 'dinheiro';
    default:
      return null;
  }
}

/**
 * RFC-4180 CSV line parser supporting quoted commas & escaped quotes (`""`).
 */
function parseCsvLine(line) {
  const cells = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      cells.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current);
  return { cells, unclosedQuotes: inQuotes };
}

function parseStrictDecimalCents(raw) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return null;
  if (!/^-?\d+(?:\.\d+)?$/.test(trimmed)) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0) return null;
  return toCents(num);
}

function parseStrictRatePercent(raw) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return null;
  if (!/^-?\d+(?:\.\d+)?$/.test(trimmed)) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0 || num > 100) return null;
  return Math.round((num + Number.EPSILON) * 10000) / 10000;
}

function parseStrictPositiveInt(raw) {
  const trimmed = String(raw ?? '').trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const num = parseInt(trimmed, 10);
  if (!Number.isFinite(num) || num < 1 || num > 12) return null;
  return num;
}

function parseStrictIsoDate(raw) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return null;
  // Require ISO 8601 date or timestamp format
  if (!/^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.test(trimmed)) {
    return null;
  }
  const ms = Date.parse(trimmed);
  if (!Number.isFinite(ms)) return null;
  return {
    iso: new Date(ms).toISOString(),
    ms,
    localDate: toBrasiliaDateOnly(new Date(ms).toISOString()),
  };
}

function buildTransactionIdentity(rowData) {
  const cleanNsu = String(rowData.nsu || '').trim();
  const normalizedNsu = cleanNsu ? cleanNsu.replace(/\s+/g, '') : '';
  const origin = String(rowData.origem || '').trim().toLowerCase();

  const fingerprintPayload = {
    occurredAt: rowData.occurredAt,
    method: rowData.method,
    customerNormalized: String(rowData.customer || '').trim().toUpperCase(),
    grossCents: rowData.grossCents,
    netCents: rowData.netCents,
    feePercent: rowData.feePercent,
    installments: rowData.installments,
    origin,
  };
  const fingerprint = crypto
    .createHash('sha256')
    .update(JSON.stringify(fingerprintPayload))
    .digest('hex')
    .slice(0, 32);

  if (normalizedNsu) {
    return {
      nsu: normalizedNsu,
      fingerprint,
      dedupeKey: `nsu:${origin}:${normalizedNsu}`,
      identityType: 'nsu',
    };
  }

  return {
    nsu: null,
    fingerprint,
    dedupeKey: `fp:${fingerprint}`,
    identityType: 'fingerprint',
  };
}

/**
 * Parses and validates an InfinitePay CSV payload against existing transactions.
 * Never rejects the whole file when individual data rows are invalid.
 */
function parseAndValidateInfinitePayCsv({ csvText, fileName = 'relatorio.csv', existingTransactions = [] }) {
  if (typeof csvText !== 'string' || !csvText.trim()) {
    throw new InfinitePayReconciliationError(
      'O arquivo CSV está vazio ou ilegível.',
      'EMPTY_CSV_FILE',
      400
    );
  }

  const cleanFileName = String(fileName || 'relatorio.csv').trim();
  if (!/\.csv$/i.test(cleanFileName)) {
    throw new InfinitePayReconciliationError(
      'Formato inválido. Selecione um arquivo com extensão .csv.',
      'INVALID_CSV_EXTENSION',
      400
    );
  }

  const byteSize = Buffer.byteLength(csvText, 'utf8');
  if (byteSize > MAX_CSV_BYTES) {
    throw new InfinitePayReconciliationError(
      'O arquivo CSV excede o limite máximo permitido de 5 MB.',
      'CSV_TOO_LARGE',
      400
    );
  }

  const stripped = csvText.replace(/^\uFEFF/, '');
  const rawLines = stripped.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (rawLines.length < 2) {
    throw new InfinitePayReconciliationError(
      'O arquivo CSV deve conter o cabeçalho e ao menos uma linha de dados.',
      'CSV_NO_DATA_ROWS',
      400
    );
  }

  if (rawLines.length - 1 > MAX_CSV_ROWS) {
    throw new InfinitePayReconciliationError(
      `O arquivo CSV excede o limite máximo de ${MAX_CSV_ROWS} linhas por importação.`,
      'CSV_TOO_MANY_ROWS',
      400
    );
  }

  const headerParsed = parseCsvLine(rawLines[0]);
  if (headerParsed.unclosedQuotes) {
    throw new InfinitePayReconciliationError('Cabeçalho CSV malformado (aspas abertas).', 'INVALID_CSV_HEADER', 400);
  }

  const headerCols = headerParsed.cells.map((h) => String(h || '').trim().toLowerCase());
  const colIndex = {};
  for (const reqCol of REQUIRED_CSV_COLUMNS) {
    const idx = headerCols.indexOf(reqCol);
    if (idx === -1) {
      throw new InfinitePayReconciliationError(
        `Estrutura do CSV inválida: coluna obrigatória "${reqCol}" não encontrada no cabeçalho.`,
        'INVALID_CSV_HEADER',
        400,
        { missingColumn: reqCol, expectedColumns: REQUIRED_CSV_COLUMNS, receivedColumns: headerCols }
      );
    }
    colIndex[reqCol] = idx;
  }

  const existingKeys = new Set();
  for (const tx of Array.isArray(existingTransactions) ? existingTransactions : []) {
    if (tx && tx.dedupeKey) existingKeys.add(tx.dedupeKey);
  }
  const seenInFileKeys = new Set();

  const validRows = [];
  const duplicateRows = [];
  const invalidRows = [];

  for (let i = 1; i < rawLines.length; i++) {
    const rowNumber = i + 1;
    const rawLine = rawLines[i];
    const parsedLine = parseCsvLine(rawLine);

    if (parsedLine.unclosedQuotes || parsedLine.cells.length !== headerCols.length) {
      invalidRows.push({
        rowNumber,
        rawLine,
        errors: [
          parsedLine.unclosedQuotes
            ? 'Aspas não fechadas na linha.'
            : `Quantidade de colunas inválida (esperado ${headerCols.length}, encontrado ${parsedLine.cells.length}).`,
        ],
      });
      continue;
    }

    const cells = parsedLine.cells;
    const rawData = String(cells[colIndex.data] ?? '').trim();
    const rawMetodo = String(cells[colIndex.metodo] ?? '').trim().toLowerCase();
    const rawCliente = String(cells[colIndex.cliente] ?? '').trim();
    const rawBruto = String(cells[colIndex.valor_bruto] ?? '').trim();
    const rawLiquido = String(cells[colIndex.valor_liquido] ?? '').trim();
    const rawTaxa = String(cells[colIndex.taxa_pct] ?? '').trim();
    const rawParcelas = String(cells[colIndex.parcelas] ?? '').trim();
    const rawNsu = String(cells[colIndex.nsu] ?? '').trim();
    const rawOrigem = String(cells[colIndex.origem] ?? '').trim().toLowerCase();

    const rowErrors = [];

    const parsedDate = parseStrictIsoDate(rawData);
    if (!parsedDate) {
      rowErrors.push(`Data ISO 8601 inválida: "${rawData}".`);
    }

    if (!ALLOWED_CSV_METHODS.has(rawMetodo)) {
      rowErrors.push(`Método inválido: "${rawMetodo}". Permitidos: pix, credit, debit, money.`);
    }

    const grossCents = parseStrictDecimalCents(rawBruto);
    if (grossCents === null) {
      rowErrors.push(`Valor bruto inválido: "${rawBruto}".`);
    }

    const netCents = parseStrictDecimalCents(rawLiquido);
    if (netCents === null) {
      rowErrors.push(`Valor líquido inválido: "${rawLiquido}".`);
    }

    if (grossCents !== null && netCents !== null && netCents > grossCents) {
      rowErrors.push('Valor líquido não pode ser superior ao valor bruto.');
    }

    const feePercent = parseStrictRatePercent(rawTaxa);
    if (feePercent === null) {
      rowErrors.push(`Taxa percentual inválida (esperado entre 0 e 100): "${rawTaxa}".`);
    }

    const installments = parseStrictPositiveInt(rawParcelas);
    if (installments === null) {
      rowErrors.push(`Parcelas inválidas (inteiro entre 1 e 12): "${rawParcelas}".`);
    }

    if (!ALLOWED_CSV_ORIGINS.has(rawOrigem)) {
      rowErrors.push(`Origem inválida: "${rawOrigem}". Permitidas: banking, pdv.`);
    }

    if (rowErrors.length > 0) {
      invalidRows.push({
        rowNumber,
        rawValues: {
          data: rawData,
          metodo: rawMetodo,
          cliente: rawCliente,
          valor_bruto: rawBruto,
          valor_liquido: rawLiquido,
          taxa_pct: rawTaxa,
          parcelas: rawParcelas,
          nsu: rawNsu,
          origem: rawOrigem,
        },
        errors: rowErrors,
      });
      continue;
    }

    const feeCents = grossCents - netCents;
    const identity = buildTransactionIdentity({
      occurredAt: parsedDate.iso,
      method: rawMetodo,
      customer: rawCliente,
      grossCents,
      netCents,
      feePercent,
      installments,
      nsu: rawNsu,
      origem: rawOrigem,
    });

    const normalizedRow = {
      rowNumber,
      occurredAt: parsedDate.iso,
      occurredAtRaw: rawData,
      localDate: parsedDate.localDate,
      method: rawMetodo,
      pdvMethod: mapCsvMethodToPdvMethod(rawMetodo),
      customer: rawCliente,
      grossAmount: fromCents(grossCents),
      netAmount: fromCents(netCents),
      feeAmount: fromCents(feeCents),
      grossCents,
      netCents,
      feeCents,
      feePercent,
      installments,
      nsu: identity.nsu,
      origem: rawOrigem,
      fingerprint: identity.fingerprint,
      dedupeKey: identity.dedupeKey,
      identityType: identity.identityType,
    };

    if (existingKeys.has(identity.dedupeKey)) {
      duplicateRows.push({
        ...normalizedRow,
        duplicateReason: 'duplicate_existing',
        duplicateMessage: identity.nsu
          ? `Movimentação já importada anteriormente (NSU ${identity.nsu}, origem ${rawOrigem}).`
          : 'Movimentação sem NSU idêntica já importada anteriormente.',
      });
      continue;
    }

    if (seenInFileKeys.has(identity.dedupeKey)) {
      duplicateRows.push({
        ...normalizedRow,
        duplicateReason: 'duplicate_in_file',
        duplicateMessage: identity.nsu
          ? `NSU ${identity.nsu} duplicado dentro do mesmo arquivo CSV.`
          : 'Registro sem NSU duplicado dentro do mesmo arquivo CSV.',
      });
      continue;
    }

    seenInFileKeys.add(identity.dedupeKey);
    validRows.push(normalizedRow);
  }

  return {
    fileName: cleanFileName,
    byteSize,
    totalDataRows: rawLines.length - 1,
    validRows,
    duplicateRows,
    invalidRows,
    csvContentHash: crypto.createHash('sha256').update(stripped).digest('hex'),
  };
}

/**
 * Extracts active payment candidates for matching (both single-payment sales and split lines).
 */
function getSalePaymentTargets(sale) {
  if (!sale || sale.status === 'cancelada') return [];
  if (Array.isArray(sale.paymentSplits) && sale.paymentSplits.length > 0) {
    return sale.paymentSplits.map((sp, idx) => {
      const feeSnap = Array.isArray(sale.paymentFeeSummary?.splits)
        ? sale.paymentFeeSummary.splits[idx] || null
        : null;
      return {
        targetKey: `${sale.id}::split:${idx}`,
        saleId: sale.id,
        saleNumber: sale.number,
        splitIndex: idx,
        nsu: sp.nsu ? String(sp.nsu).trim() : (sp.paymentNsu ? String(sp.paymentNsu).trim() : null),
        method: String(sp.method || '').toLowerCase(),
        installments: String(sp.method || '').toLowerCase() === 'credito' ? Math.max(1, Number(sp.installments) || 1) : 1,
        grossCents: toCents(sp.amount || 0),
        createdAtMs: Date.parse(sale.createdAt || '') || 0,
        estimatedFeePercent: feeSnap && feeSnap.feeStatus === 'applied' ? feeSnap.feePercent : null,
        estimatedFeeCents: feeSnap && feeSnap.feeStatus === 'applied' ? toCents(feeSnap.feeAmount) : null,
        estimatedNetCents: feeSnap && feeSnap.feeStatus === 'applied' ? toCents(feeSnap.netAmount) : null,
        hasEstimatedFee: Boolean(feeSnap && feeSnap.feeStatus === 'applied'),
      };
    });
  }

  const feeSummary = sale.paymentFeeSummary;
  const hasCompleteEstimate = Boolean(
    feeSummary &&
      feeSummary.calculationStatus === 'complete' &&
      feeSummary.estimatedFeeTotal !== null &&
      feeSummary.estimatedNetTotal !== null
  );
  const singleSnap = Array.isArray(feeSummary?.splits) ? feeSummary.splits[0] || null : null;

  return [
    {
      targetKey: `${sale.id}::single`,
      saleId: sale.id,
      saleNumber: sale.number,
      splitIndex: null,
      method: String(sale.paymentMethod || '').toLowerCase(),
      installments: String(sale.paymentMethod || '').toLowerCase() === 'credito' ? Math.max(1, Number(sale.installments) || 1) : 1,
      grossCents: toCents(sale.total || 0),
      createdAtMs: Date.parse(sale.createdAt || '') || 0,
      estimatedFeePercent:
        hasCompleteEstimate && singleSnap && singleSnap.feePercent !== null
          ? singleSnap.feePercent
          : hasCompleteEstimate && feeSummary.estimatedFeeTotal !== null && sale.total > 0
          ? Math.round(((feeSummary.estimatedFeeTotal / sale.total) * 100 + Number.EPSILON) * 10000) / 10000
          : null,
      estimatedFeeCents: hasCompleteEstimate ? toCents(feeSummary.estimatedFeeTotal) : null,
      estimatedNetCents: hasCompleteEstimate ? toCents(feeSummary.estimatedNetTotal) : null,
      hasEstimatedFee: hasCompleteEstimate,
    },
  ];
}

function buildSaleComparisonSnapshot(tx, sale, targetOpt = null) {
  if (!sale) return null;
  const targets = getSalePaymentTargets(sale);
  const target =
    targetOpt ||
    targets.find((t) => t.method === tx.pdvMethod && t.installments === tx.installments) ||
    targets[0] || {
      saleId: sale.id,
      saleNumber: sale.number,
      splitIndex: null,
      method: sale.paymentMethod,
      installments: sale.installments || 1,
      grossCents: toCents(sale.total || 0),
      hasEstimatedFee: false,
      estimatedFeePercent: null,
      estimatedFeeCents: null,
      estimatedNetCents: null,
    };

  const txGrossCents = toCents(tx.grossAmount);
  const txFeeCents = toCents(tx.feeAmount);
  const txNetCents = toCents(tx.netAmount);
  const grossDiffCents = txGrossCents - target.grossCents;

  const hasEstimate = target.hasEstimatedFee && target.estimatedFeeCents !== null && target.estimatedNetCents !== null;
  const feeAmountDiffCents = hasEstimate ? txFeeCents - target.estimatedFeeCents : null;
  const netAmountDiffCents = hasEstimate ? txNetCents - target.estimatedNetCents : null;
  const feePercentDiff =
    hasEstimate && target.estimatedFeePercent !== null
      ? Math.round(((Number(tx.feePercent) - Number(target.estimatedFeePercent)) + Number.EPSILON) * 10000) / 10000
      : null;

  const methodMismatch = Boolean(tx.pdvMethod && target.method !== tx.pdvMethod);
  const installmentsMismatch = Boolean(tx.pdvMethod === 'credito' && Number(target.installments) !== Number(tx.installments));
  const grossMismatch = Math.abs(grossDiffCents) > 1;
  const feeDivergence = hasEstimate && Math.abs(feeAmountDiffCents) > FEE_DIVERGENCE_THRESHOLD_CENTS;

  const divergenceReasons = [];
  if (grossMismatch) divergenceReasons.push(`Valor bruto diverge em R$ ${fromCents(grossDiffCents).toFixed(2)}`);
  if (methodMismatch) divergenceReasons.push(`Modalidade diverge (PDV: ${target.method}, CSV: ${tx.method})`);
  if (installmentsMismatch) divergenceReasons.push(`Parcelas divergem (PDV: ${target.installments}x, CSV: ${tx.installments}x)`);
  if (feeDivergence) divergenceReasons.push(`Diferença de taxa de R$ ${fromCents(feeAmountDiffCents).toFixed(2)}`);

  return {
    saleId: sale.id,
    saleNumber: sale.number,
    splitIndex: target.splitIndex,
    saleCreatedAt: sale.createdAt,
    saleCustomerName: sale.customerName || 'CONSUMIDOR FINAL',
    salePaymentMethod: target.method,
    saleInstallments: target.installments,
    saleGrossAmount: fromCents(target.grossCents),
    csvGrossAmount: tx.grossAmount,
    grossDiffAmount: fromCents(grossDiffCents),
    hasEstimatedFee: hasEstimate,
    estimatedFeePercent: target.estimatedFeePercent,
    estimatedFeeAmount: target.estimatedFeeCents !== null ? fromCents(target.estimatedFeeCents) : null,
    estimatedNetAmount: target.estimatedNetCents !== null ? fromCents(target.estimatedNetCents) : null,
    actualFeePercent: tx.feePercent,
    actualFeeAmount: tx.feeAmount,
    actualNetAmount: tx.netAmount,
    feeAmountDiff: feeAmountDiffCents !== null ? fromCents(feeAmountDiffCents) : null,
    netAmountDiff: netAmountDiffCents !== null ? fromCents(netAmountDiffCents) : null,
    feePercentDiff,
    hasDivergence: grossMismatch || methodMismatch || installmentsMismatch || feeDivergence,
    divergenceReasons,
  };
}

function findAutoReconciliationMatch(tx, sales = [], occupiedTargetKeys = new Set()) {
  if (!tx || !tx.pdvMethod) return null;
  const txMs = Date.parse(tx.occurredAt || '') || 0;
  const txGrossCents = toCents(tx.grossAmount);
  if (!txMs || txGrossCents <= 0) return null;

  // Priority A: Exact NSU stored on Sale + same method + matching gross
  if (tx.nsu) {
    const nsuMatches = [];
    for (const sale of sales) {
      if (!sale || sale.status === 'cancelada') continue;
      const saleNsu = sale.nsu || sale.paymentNsu || null;
      const targets = getSalePaymentTargets(sale);
      for (const t of targets) {
        if (occupiedTargetKeys.has(t.targetKey)) continue;
        const effectiveNsu = t.nsu || saleNsu;
        if (
          effectiveNsu &&
          String(effectiveNsu).trim() === tx.nsu &&
          t.method === tx.pdvMethod &&
          Math.abs(t.grossCents - txGrossCents) <= 1
        ) {
          nsuMatches.push({ sale, target: t, matchStrategy: 'nsu_exact' });
        }
      }
    }
    if (nsuMatches.length === 1) {
      return nsuMatches[0];
    }
    if (nsuMatches.length > 1) {
      return null;
    }
  }

  // Priority B: Strict operational match: EXACT gross + EXACT method + EXACT installments + within 24h AND unique candidate.
  // Never match solely on amount!
  const strongCandidates = [];
  for (const sale of sales) {
    if (!sale || sale.status === 'cancelada') continue;
    const targets = getSalePaymentTargets(sale);
    for (const target of targets) {
      if (occupiedTargetKeys.has(target.targetKey)) continue;
      if (target.method !== tx.pdvMethod) continue;
      if (tx.pdvMethod === 'credito' && Number(target.installments) !== Number(tx.installments)) continue;
      if (Math.abs(target.grossCents - txGrossCents) > 1) continue;
      if (!target.createdAtMs || Math.abs(target.createdAtMs - txMs) > AUTO_MATCH_WINDOW_MS) continue;
      strongCandidates.push({
        sale,
        target,
        timeDiffMs: Math.abs(target.createdAtMs - txMs),
        matchStrategy: 'strict_method_installments_amount_time',
      });
    }
  }

  // Strict uniqueness requirement: only auto-match if exactly ONE unmatched sale fits all criteria
  if (strongCandidates.length !== 1) {
    return null;
  }

  return strongCandidates[0];
}

function buildMetricsSlice(rows) {
  let grossCents = 0;
  let netCents = 0;
  let feeCents = 0;
  let count = 0;

  for (const r of rows) {
    count += 1;
    grossCents += toCents(r.grossAmount);
    netCents += toCents(r.netAmount);
    feeCents += toCents(r.feeAmount);
  }

  const weightedEffectiveFeePercent =
    grossCents > 0 ? Math.round(((feeCents / grossCents) * 100 + Number.EPSILON) * 10000) / 10000 : 0;

  return {
    count,
    grossTotal: fromCents(grossCents),
    netTotal: fromCents(netCents),
    feeTotal: fromCents(feeCents),
    weightedEffectiveFeePercent,
  };
}

function buildInfinitePaySummary(transactions = [], imports = []) {
  const safeTx = Array.isArray(transactions) ? transactions : [];
  const safeImports = Array.isArray(imports) ? imports : [];

  const nonIgnored = safeTx.filter((t) => t && t.reconciliationStatus !== 'ignorado');
  const overall = buildMetricsSlice(safeTx);
  const effectiveFinancial = buildMetricsSlice(nonIgnored);

  const byOrigin = {
    banking: buildMetricsSlice(safeTx.filter((t) => t.origem === 'banking')),
    pdv: buildMetricsSlice(safeTx.filter((t) => t.origem === 'pdv')),
  };

  const byMethod = {};
  for (const method of ['pix', 'credit', 'debit', 'money']) {
    byMethod[method] = buildMetricsSlice(safeTx.filter((t) => t.method === method));
  }

  const byPeriodMap = new Map();
  for (const t of safeTx) {
    const monthKey = (t.localDate || String(t.occurredAt || '').slice(0, 10)).slice(0, 7) || 'desconhecido';
    if (!byPeriodMap.has(monthKey)) byPeriodMap.set(monthKey, []);
    byPeriodMap.get(monthKey).push(t);
  }
  const byPeriod = [...byPeriodMap.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([period, rows]) => ({ period, ...buildMetricsSlice(rows) }));

  const statusCounts = {
    pendente: 0,
    conciliado_auto: 0,
    conciliado_manual: 0,
    divergente: 0,
    ignorado: 0,
  };
  let comparedCount = 0;
  let estimatedFeeComparedCents = 0;
  let actualFeeComparedCents = 0;
  let estimatedNetComparedCents = 0;
  let actualNetComparedCents = 0;

  for (const t of safeTx) {
    if (t.reconciliationStatus && statusCounts[t.reconciliationStatus] !== undefined) {
      statusCounts[t.reconciliationStatus] += 1;
    }
    const cmp = t.matchedSaleComparison;
    if (cmp && cmp.hasEstimatedFee && cmp.estimatedFeeAmount !== null && cmp.estimatedNetAmount !== null) {
      comparedCount += 1;
      estimatedFeeComparedCents += toCents(cmp.estimatedFeeAmount);
      actualFeeComparedCents += toCents(cmp.actualFeeAmount);
      estimatedNetComparedCents += toCents(cmp.estimatedNetAmount);
      actualNetComparedCents += toCents(cmp.actualNetAmount);
    }
  }

  return {
    totalTransactions: overall.count,
    overall,
    effectiveWithoutIgnored: effectiveFinancial,
    byOrigin,
    byMethod,
    byPeriod,
    statusCounts,
    feeComparison: {
      comparedTransactionsCount: comparedCount,
      estimatedFeeTotal: fromCents(estimatedFeeComparedCents),
      actualFeeTotal: fromCents(actualFeeComparedCents),
      feeDiffTotal: fromCents(actualFeeComparedCents - estimatedFeeComparedCents),
      estimatedNetTotal: fromCents(estimatedNetComparedCents),
      actualNetTotal: fromCents(actualNetComparedCents),
      netDiffTotal: fromCents(actualNetComparedCents - estimatedNetComparedCents),
    },
    importsCount: safeImports.length,
  };
}

function previewInfinitePayCsv(db, payload = {}) {
  const parsed = parseAndValidateInfinitePayCsv({
    csvText: payload.csvText,
    fileName: payload.fileName,
    existingTransactions: db?.infinitePayTransactions || [],
  });

  const existingTx = Array.isArray(db?.infinitePayTransactions) ? db.infinitePayTransactions : [];
  const sales = Array.isArray(db?.sales) ? db.sales : [];

  const occupiedTargetKeys = new Set();
  for (const t of existingTx) {
    if (t && t.matchedSaleId && t.reconciliationStatus !== 'ignorado') {
      const targetKey = t.matchedSplitIndex !== null && t.matchedSplitIndex !== undefined
        ? `${t.matchedSaleId}::split:${t.matchedSplitIndex}`
        : `${t.matchedSaleId}::single`;
      occupiedTargetKeys.add(targetKey);
    }
  }

  let autoMatchPreviewCount = 0;
  for (const row of parsed.validRows) {
    const match = findAutoReconciliationMatch(row, sales, occupiedTargetKeys);
    if (match) {
      autoMatchPreviewCount += 1;
      occupiedTargetKeys.add(match.target.targetKey);
    }
  }

  const validSummary = buildMetricsSlice(parsed.validRows);
  const validBanking = buildMetricsSlice(parsed.validRows.filter((r) => r.origem === 'banking'));
  const validPdv = buildMetricsSlice(parsed.validRows.filter((r) => r.origem === 'pdv'));

  return {
    fileName: parsed.fileName,
    byteSize: parsed.byteSize,
    totalDataRows: parsed.totalDataRows,
    validCount: parsed.validRows.length,
    duplicateCount: parsed.duplicateRows.length,
    invalidCount: parsed.invalidRows.length,
    autoMatchPreviewCount,
    summary: validSummary,
    byOrigin: {
      banking: validBanking,
      pdv: validPdv,
    },
    validRowsSample: parsed.validRows.slice(0, 100),
    duplicateRows: parsed.duplicateRows.slice(0, 200),
    invalidRows: parsed.invalidRows.slice(0, 200),
  };
}

function importInfinitePayCsvTransactional(db, payload = {}, helpers = {}) {
  const actorUser = helpers.user || null;
  const nowIso = helpers.now || new Date().toISOString();
  const clientRequestId = helpers.clientRequestId || payload.clientRequestId || null;

  const existingImports = Array.isArray(db?.infinitePayImports) ? db.infinitePayImports : [];
  const existingTransactions = Array.isArray(db?.infinitePayTransactions) ? db.infinitePayTransactions : [];

  if (clientRequestId) {
    const existingBatch = existingImports.find((b) => b && b.clientRequestId === clientRequestId);
    if (existingBatch) {
      const batchHash = crypto
        .createHash('sha256')
        .update(String(payload.csvText || '').replace(/^\uFEFF/, ''))
        .digest('hex');
      if (existingBatch.csvContentHash && existingBatch.csvContentHash !== batchHash) {
        throw new InfinitePayReconciliationError(
          'A chave de idempotência desta importação já foi usada para outro arquivo CSV.',
          'IDEMPOTENCY_KEY_CONFLICT',
          409
        );
      }
      const batchTransactions = existingTransactions.filter((t) => t && t.importId === existingBatch.id);
      return {
        nextDb: db,
        batch: existingBatch,
        importedTransactions: batchTransactions,
        duplicateRows: existingBatch.duplicateDetails || [],
        invalidRows: existingBatch.invalidDetails || [],
        idempotentReplay: true,
      };
    }
  }

  const parsed = parseAndValidateInfinitePayCsv({
    csvText: payload.csvText,
    fileName: payload.fileName,
    existingTransactions,
  });

  const sales = Array.isArray(db?.sales) ? db.sales : [];
  const occupiedTargetKeys = new Set();
  for (const t of existingTransactions) {
    if (t && t.matchedSaleId && t.reconciliationStatus !== 'ignorado') {
      const targetKey = t.matchedSplitIndex !== null && t.matchedSplitIndex !== undefined
        ? `${t.matchedSaleId}::split:${t.matchedSplitIndex}`
        : `${t.matchedSaleId}::single`;
      occupiedTargetKeys.add(targetKey);
    }
  }

  const importId = `imp-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  const importedTransactions = [];

  for (const row of parsed.validRows) {
    const match = findAutoReconciliationMatch(row, sales, occupiedTargetKeys);
    let reconciliationStatus = 'pendente';
    let matchedSaleId = null;
    let matchedSaleNumber = null;
    let matchedSplitIndex = null;
    let matchedSaleComparison = null;
    let matchStrategy = null;

    if (match) {
      occupiedTargetKeys.add(match.target.targetKey);
      matchedSaleId = match.sale.id;
      matchedSaleNumber = match.sale.number;
      matchedSplitIndex = match.target.splitIndex;
      matchStrategy = match.matchStrategy;
      matchedSaleComparison = buildSaleComparisonSnapshot(row, match.sale, match.target);
      reconciliationStatus = matchedSaleComparison?.hasDivergence ? 'divergente' : 'conciliado_auto';
    }

    const txRecord = {
      id: `ip-tx-${crypto.randomBytes(6).toString('hex')}`,
      importId,
      fileName: parsed.fileName,
      rowNumber: row.rowNumber,
      occurredAt: row.occurredAt,
      occurredAtRaw: row.occurredAtRaw,
      localDate: row.localDate,
      method: row.method,
      pdvMethod: row.pdvMethod,
      customer: row.customer,
      grossAmount: row.grossAmount,
      netAmount: row.netAmount,
      feeAmount: row.feeAmount,
      feePercent: row.feePercent,
      installments: row.installments,
      nsu: row.nsu,
      origem: row.origem,
      fingerprint: row.fingerprint,
      dedupeKey: row.dedupeKey,
      identityType: row.identityType,
      reconciliationStatus,
      matchedSaleId,
      matchedSaleNumber,
      matchedSplitIndex,
      matchStrategy,
      matchedSaleComparison,
      createdAt: nowIso,
      updatedAt: nowIso,
      auditTrail: [
        {
          action: matchedSaleId ? 'import_and_auto_reconcile' : 'import',
          status: reconciliationStatus,
          saleId: matchedSaleId,
          saleNumber: matchedSaleNumber,
          userId: actorUser?.id || null,
          userName: actorUser?.name || actorUser?.username || 'Sistema',
          at: nowIso,
          notes: matchedSaleId
            ? `Importado e associado automaticamente à Venda #${matchedSaleNumber}`
            : 'Importado via CSV InfinitePay',
        },
      ],
    };

    importedTransactions.push(txRecord);
  }

  const importedMetrics = buildMetricsSlice(importedTransactions);
  const autoCount = importedTransactions.filter((t) => t.reconciliationStatus === 'conciliado_auto').length;
  const divergentCount = importedTransactions.filter((t) => t.reconciliationStatus === 'divergente').length;

  const batchRecord = {
    id: importId,
    fileName: parsed.fileName,
    byteSize: parsed.byteSize,
    csvContentHash: parsed.csvContentHash,
    importedAt: nowIso,
    importedByUserId: actorUser?.id || null,
    importedByUserName: actorUser?.name || actorUser?.username || 'Sistema',
    totalRows: parsed.totalDataRows,
    importedCount: importedTransactions.length,
    duplicateCount: parsed.duplicateRows.length,
    invalidCount: parsed.invalidRows.length,
    autoReconciledCount: autoCount,
    divergentCount,
    summary: importedMetrics,
    byOrigin: {
      banking: buildMetricsSlice(importedTransactions.filter((t) => t.origem === 'banking')),
      pdv: buildMetricsSlice(importedTransactions.filter((t) => t.origem === 'pdv')),
    },
    duplicateDetails: parsed.duplicateRows.slice(0, 100).map((d) => ({
      rowNumber: d.rowNumber,
      nsu: d.nsu,
      origem: d.origem,
      method: d.method,
      grossAmount: d.grossAmount,
      duplicateReason: d.duplicateReason,
      duplicateMessage: d.duplicateMessage,
    })),
    invalidDetails: parsed.invalidRows.slice(0, 100),
    ...(clientRequestId ? { clientRequestId } : {}),
  };

  const nextDb = {
    ...db,
    infinitePayImports: [batchRecord, ...existingImports],
    infinitePayTransactions: [...importedTransactions, ...existingTransactions],
  };

  return {
    nextDb,
    batch: batchRecord,
    importedTransactions,
    duplicateRows: parsed.duplicateRows,
    invalidRows: parsed.invalidRows,
    idempotentReplay: false,
  };
}

function reconcileInfinitePayTransactionTransactional(db, txId, payload = {}, helpers = {}) {
  const existingTransactions = Array.isArray(db?.infinitePayTransactions) ? db.infinitePayTransactions : [];
  const txIndex = existingTransactions.findIndex((t) => t && t.id === txId);
  if (txIndex === -1) {
    throw new InfinitePayReconciliationError('Movimentação InfinitePay não encontrada.', 'TRANSACTION_NOT_FOUND', 404);
  }

  const saleId = String(payload.saleId || '').trim();
  if (!saleId) {
    throw new InfinitePayReconciliationError('Selecione uma venda para realizar a conciliação manual.', 'SALE_ID_REQUIRED', 400);
  }

  const sales = Array.isArray(db?.sales) ? db.sales : [];
  const sale = sales.find((s) => s && s.id === saleId);
  if (!sale) {
    throw new InfinitePayReconciliationError('Venda selecionada não encontrada.', 'SALE_NOT_FOUND', 404);
  }
  if (sale.status === 'cancelada') {
    throw new InfinitePayReconciliationError('Não é possível conciliar com uma venda cancelada.', 'CANCELLED_SALE', 409);
  }

  const tx = existingTransactions[txIndex];
  const targets = getSalePaymentTargets(sale);
  let chosenTarget = targets[0] || null;
  if (payload.splitIndex !== undefined && payload.splitIndex !== null) {
    chosenTarget = targets.find((t) => t.splitIndex === Number(payload.splitIndex)) || chosenTarget;
  } else if (targets.length > 1) {
    chosenTarget =
      targets.find(
        (t) =>
          t.method === tx.pdvMethod &&
          t.installments === tx.installments &&
          Math.abs(t.grossCents - toCents(tx.grossAmount)) <= 1
      ) ||
      targets.find((t) => t.method === tx.pdvMethod) ||
      chosenTarget;
  }

  const comparison = buildSaleComparisonSnapshot(tx, sale, chosenTarget);
  const nowIso = helpers.now || new Date().toISOString();
  const actorUser = helpers.user || null;
  const markDivergent = payload.markDivergent === true;
  const nextStatus = markDivergent || comparison?.hasDivergence ? 'divergente' : 'conciliado_manual';

  const updatedTx = {
    ...tx,
    reconciliationStatus: nextStatus,
    matchedSaleId: sale.id,
    matchedSaleNumber: sale.number,
    matchedSplitIndex: chosenTarget ? chosenTarget.splitIndex : null,
    matchStrategy: 'manual',
    matchedSaleComparison: comparison,
    updatedAt: nowIso,
    auditTrail: [
      ...(Array.isArray(tx.auditTrail) ? tx.auditTrail : []),
      {
        action: 'manual_reconcile',
        status: nextStatus,
        saleId: sale.id,
        saleNumber: sale.number,
        userId: actorUser?.id || null,
        userName: actorUser?.name || actorUser?.username || 'Usuário',
        at: nowIso,
        notes: String(payload.notes || '').trim() || `Conciliado manualmente com a Venda #${sale.number}`,
      },
    ],
  };

  const nextTransactions = [...existingTransactions];
  nextTransactions[txIndex] = updatedTx;

  return {
    nextDb: {
      ...db,
      infinitePayTransactions: nextTransactions,
    },
    transaction: updatedTx,
  };
}

function unreconcileInfinitePayTransactionTransactional(db, txId, payload = {}, helpers = {}) {
  const existingTransactions = Array.isArray(db?.infinitePayTransactions) ? db.infinitePayTransactions : [];
  const txIndex = existingTransactions.findIndex((t) => t && t.id === txId);
  if (txIndex === -1) {
    throw new InfinitePayReconciliationError('Movimentação InfinitePay não encontrada.', 'TRANSACTION_NOT_FOUND', 404);
  }

  const tx = existingTransactions[txIndex];
  const nowIso = helpers.now || new Date().toISOString();
  const actorUser = helpers.user || null;

  const updatedTx = {
    ...tx,
    reconciliationStatus: 'pendente',
    matchedSaleId: null,
    matchedSaleNumber: null,
    matchedSplitIndex: null,
    matchStrategy: null,
    matchedSaleComparison: null,
    updatedAt: nowIso,
    auditTrail: [
      ...(Array.isArray(tx.auditTrail) ? tx.auditTrail : []),
      {
        action: 'unreconcile',
        status: 'pendente',
        previousStatus: tx.reconciliationStatus,
        previousSaleId: tx.matchedSaleId || null,
        previousSaleNumber: tx.matchedSaleNumber || null,
        userId: actorUser?.id || null,
        userName: actorUser?.name || actorUser?.username || 'Usuário',
        at: nowIso,
        notes: String(payload.notes || '').trim() || 'Conciliação desfeita manualmente',
      },
    ],
  };

  const nextTransactions = [...existingTransactions];
  nextTransactions[txIndex] = updatedTx;

  return {
    nextDb: {
      ...db,
      infinitePayTransactions: nextTransactions,
    },
    transaction: updatedTx,
  };
}

function updateInfinitePayTransactionStatusTransactional(db, txId, payload = {}, helpers = {}) {
  const existingTransactions = Array.isArray(db?.infinitePayTransactions) ? db.infinitePayTransactions : [];
  const txIndex = existingTransactions.findIndex((t) => t && t.id === txId);
  if (txIndex === -1) {
    throw new InfinitePayReconciliationError('Movimentação InfinitePay não encontrada.', 'TRANSACTION_NOT_FOUND', 404);
  }

  const nextStatus = String(payload.status || '').trim().toLowerCase();
  if (!ALLOWED_RECONCILIATION_STATUSES.has(nextStatus) || nextStatus === 'conciliado_auto') {
    throw new InfinitePayReconciliationError(
      'Status de conciliação inválido para alteração manual.',
      'INVALID_RECONCILIATION_STATUS',
      400
    );
  }

  const tx = existingTransactions[txIndex];
  const nowIso = helpers.now || new Date().toISOString();
  const actorUser = helpers.user || null;

  const updatedTx = {
    ...tx,
    reconciliationStatus: nextStatus,
    ...(nextStatus === 'ignorado' || nextStatus === 'pendente'
      ? {
          matchedSaleId: nextStatus === 'pendente' ? null : tx.matchedSaleId,
          matchedSaleNumber: nextStatus === 'pendente' ? null : tx.matchedSaleNumber,
          matchedSplitIndex: nextStatus === 'pendente' ? null : tx.matchedSplitIndex,
          matchedSaleComparison: nextStatus === 'pendente' ? null : tx.matchedSaleComparison,
        }
      : {}),
    updatedAt: nowIso,
    auditTrail: [
      ...(Array.isArray(tx.auditTrail) ? tx.auditTrail : []),
      {
        action: 'status_change',
        status: nextStatus,
        previousStatus: tx.reconciliationStatus,
        userId: actorUser?.id || null,
        userName: actorUser?.name || actorUser?.username || 'Usuário',
        at: nowIso,
        notes: String(payload.notes || '').trim() || `Status alterado para ${nextStatus}`,
      },
    ],
  };

  const nextTransactions = [...existingTransactions];
  nextTransactions[txIndex] = updatedTx;

  return {
    nextDb: {
      ...db,
      infinitePayTransactions: nextTransactions,
    },
    transaction: updatedTx,
  };
}

function mapSalePaymentToCsvMethod(rawMethod) {
  const norm = String(rawMethod || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (norm === 'pix') return 'pix';
  if (norm === 'debito' || norm === 'debit') return 'debit';
  if (norm === 'credito' || norm === 'credit') return 'credit';
  if (norm === 'dinheiro' || norm === 'money') return 'money';
  return null;
}

function extractSaleEstimatedFeeCents(sale) {
  const summary = sale && sale.paymentFeeSummary;
  if (!summary || summary.calculationStatus === 'unavailable') {
    return { hasEstimate: false, estimatedFeeCents: 0 };
  }
  const applied =
    summary.estimatedFeeTotal !== null && summary.estimatedFeeTotal !== undefined
      ? summary.estimatedFeeTotal
      : summary.appliedFeeTotal;
  return {
    hasEstimate: true,
    estimatedFeeCents: toCents(applied || 0),
  };
}

function computeServerItemCmvCents(item, productsMap, servicesMap, productsByName, servicesByName, isWo = false) {
  const qty = Number(item?.quantity || 1);
  let unitCost = 0;
  if (item?.costPrice !== undefined && item?.costPrice !== null) {
    unitCost = Number(item.costPrice) || 0;
  } else if (isWo) {
    if (item?.type === 'peca') {
      const prod =
        (item.productId && productsMap.get(item.productId)) ||
        productsByName.get(String(item?.description || '').trim().toUpperCase());
      if (prod) unitCost = Number(prod.costPrice || 0);
    } else if (item?.type === 'servico') {
      const srv =
        (item.serviceId && servicesMap.get(item.serviceId)) ||
        servicesByName.get(String(item?.description || '').trim().toUpperCase());
      if (srv) unitCost = Number(srv.costPrice || 0);
    }
  } else {
    if (item?.productId && productsMap.has(item.productId)) {
      unitCost = Number(productsMap.get(item.productId).costPrice || 0);
    }
    if (unitCost === 0 && (item?.costPrice === undefined || item?.costPrice === null) && item?.productName) {
      const cleanName = String(item.productName).trim().toUpperCase().replace(/\s*\(AVULSO\)$/, '');
      const prodByName = productsByName.get(cleanName);
      if (prodByName) {
        unitCost = Number(prodByName.costPrice || 0);
      } else {
        const srvByName = servicesByName.get(cleanName);
        if (srvByName) unitCost = Number(srvByName.costPrice || 0);
      }
    }
  }
  return toCents(qty * unitCost);
}

const CARD_FEE_OVERLAP_REGEX = /(infinite\s*pay|taxa.*cart[aã]o|tarifa.*cart[aã]o|\bmdr\b|maquininha|antecipac[aã]o)/i;
const CSV_METHOD_HUMAN_LABELS = {
  pix: 'PIX',
  credit: 'Crédito',
  debit: 'Débito',
  money: 'Dinheiro',
};

function buildIntegratedInfinitePayReport(db, query = {}, options = {}) {
  const includeDre = Boolean(options.includeDre);
  const startRaw = query.startDate ? String(query.startDate).trim() : '';
  const endRaw = query.endDate ? String(query.endDate).trim() : '';
  const methodFilter = query.method ? String(query.method).trim().toLowerCase() : 'todas';
  const originFilter = query.origin ? String(query.origin).trim().toLowerCase() : 'todas';
  const statusFilter = query.status ? String(query.status).trim().toLowerCase() : 'todos';

  const matchesDateRange = (dateIso) => {
    if (!dateIso) return !startRaw && !endRaw;
    if (startRaw && dateIso < startRaw) return false;
    if (endRaw && dateIso > endRaw) return false;
    return true;
  };

  const allSales = Array.isArray(db?.sales) ? db.sales : [];
  const allWorkOrders = Array.isArray(db?.workOrders) ? db.workOrders : [];
  const allExpenses = Array.isArray(db?.expenses) ? db.expenses : [];
  const allTx = Array.isArray(db?.infinitePayTransactions) ? db.infinitePayTransactions : [];
  const contractEvents = Array.isArray(options.contractEvents) ? options.contractEvents : [];

  const pdvSalesInPeriod = allSales.filter((s) => {
    if (!s) return false;
    const dateIso = toBrasiliaDateOnly(s.createdAt) || '';
    if (!matchesDateRange(dateIso)) return false;
    if (methodFilter !== 'todas') {
      if (Array.isArray(s.paymentSplits) && s.paymentSplits.length > 0) {
        const matchSplit = s.paymentSplits.some((sp) => mapSalePaymentToCsvMethod(sp.method) === methodFilter);
        if (!matchSplit) return false;
      } else if (mapSalePaymentToCsvMethod(s.paymentMethod) !== methodFilter) {
        return false;
      }
    }
    return true;
  });

  const validSales = pdvSalesInPeriod.filter((s) => s.status !== 'cancelada');
  const cancelledSales = pdvSalesInPeriod.filter((s) => s.status === 'cancelada');

  let validPdvGrossCents = 0;
  let cancelledPdvGrossCents = 0;
  let pdvEstFeeSalesCount = 0;
  let pdvEstFeeTotalCents = 0;
  let pdvNoHistoryCount = 0;

  for (const s of validSales) {
    validPdvGrossCents += toCents(s.total || 0);
    const est = extractSaleEstimatedFeeCents(s);
    if (est.hasEstimate) {
      pdvEstFeeSalesCount += 1;
      pdvEstFeeTotalCents += est.estimatedFeeCents;
    } else {
      pdvNoHistoryCount += 1;
    }
  }
  for (const s of cancelledSales) {
    cancelledPdvGrossCents += toCents(s.total || 0);
  }

  const filteredCsv = allTx.filter((tx) => {
    if (!tx) return false;
    const dateIso = tx.localDate || toBrasiliaDateOnly(tx.occurredAt) || '';
    if (!matchesDateRange(dateIso)) return false;
    if (methodFilter !== 'todas' && tx.method !== methodFilter) return false;
    if (originFilter !== 'todas' && tx.origem !== originFilter) return false;
    if (statusFilter !== 'todos' && tx.reconciliationStatus !== statusFilter) return false;
    return true;
  });

  const nonIgnored = filteredCsv.filter((t) => t.reconciliationStatus !== 'ignorado');
  const reconciledTxs = nonIgnored.filter(
    (t) => t.reconciliationStatus === 'conciliado_auto' || t.reconciliationStatus === 'conciliado_manual'
  );
  const pendingTxs = nonIgnored.filter((t) => t.reconciliationStatus === 'pendente');
  const divergentTxs = nonIgnored.filter((t) => t.reconciliationStatus === 'divergente');
  const ignoredCount = filteredCsv.filter((t) => t.reconciliationStatus === 'ignorado').length;

  const importedSlice = buildMetricsSlice(nonIgnored);
  const byOrigin = {
    banking: buildMetricsSlice(nonIgnored.filter((t) => t.origem === 'banking')),
    pdv: buildMetricsSlice(nonIgnored.filter((t) => t.origem === 'pdv')),
  };

  let comparedCount = 0;
  let estFeeCompCents = 0;
  let actFeeCompCents = 0;
  let estNetCompCents = 0;
  let actNetCompCents = 0;
  for (const t of reconciledTxs) {
    const cmp = t.matchedSaleComparison;
    if (cmp && cmp.hasEstimatedFee && cmp.estimatedFeeAmount !== null && cmp.estimatedNetAmount !== null) {
      comparedCount += 1;
      estFeeCompCents += toCents(cmp.estimatedFeeAmount);
      actFeeCompCents += toCents(cmp.actualFeeAmount);
      estNetCompCents += toCents(cmp.estimatedNetAmount);
      actNetCompCents += toCents(cmp.actualNetAmount);
    }
  }

  const byMethodComparison = ['credit', 'debit', 'pix', 'money'].map((m) => {
    let mPdvCount = 0;
    let mPdvGrossCents = 0;
    let mPdvEstFeeCents = 0;

    for (const s of validSales) {
      if (Array.isArray(s.paymentSplits) && s.paymentSplits.length > 0) {
        s.paymentSplits.forEach((sp, idx) => {
          if (mapSalePaymentToCsvMethod(sp.method) === m) {
            mPdvCount += 1;
            mPdvGrossCents += toCents(sp.amount || 0);
            const snap = Array.isArray(s.paymentFeeSummary?.splits) ? s.paymentFeeSummary.splits[idx] : null;
            if (snap && snap.feeStatus === 'applied') mPdvEstFeeCents += toCents(snap.feeAmount || 0);
          }
        });
      } else if (mapSalePaymentToCsvMethod(s.paymentMethod) === m) {
        mPdvCount += 1;
        mPdvGrossCents += toCents(s.total || 0);
        const est = extractSaleEstimatedFeeCents(s);
        if (est.hasEstimate) mPdvEstFeeCents += est.estimatedFeeCents;
      }
    }

    const mCsv = nonIgnored.filter((t) => t.method === m);
    const mSlice = buildMetricsSlice(mCsv);
    const mRec = mCsv.filter(
      (t) => t.reconciliationStatus === 'conciliado_auto' || t.reconciliationStatus === 'conciliado_manual'
    );
    const mPend = mCsv.filter((t) => t.reconciliationStatus === 'pendente');
    const mDiv = mCsv.filter((t) => t.reconciliationStatus === 'divergente');

    let mCmpEstCents = 0;
    let mCmpActCents = 0;
    let mCmpCount = 0;
    for (const t of mRec) {
      if (t.matchedSaleComparison?.hasEstimatedFee && t.matchedSaleComparison.estimatedFeeAmount !== null) {
        mCmpCount += 1;
        mCmpEstCents += toCents(t.matchedSaleComparison.estimatedFeeAmount);
        mCmpActCents += toCents(t.matchedSaleComparison.actualFeeAmount);
      }
    }

    return {
      method: m,
      label: CSV_METHOD_HUMAN_LABELS[m],
      pdvSalesCount: mPdvCount,
      pdvGrossTotal: fromCents(mPdvGrossCents),
      pdvEstimatedFeeTotal: fromCents(mPdvEstFeeCents),
      csvCount: mSlice.count,
      csvGrossTotal: mSlice.grossTotal,
      csvFeeTotal: mSlice.feeTotal,
      csvNetTotal: mSlice.netTotal,
      weightedEffectiveFeePercent: mSlice.weightedEffectiveFeePercent,
      reconciledCount: mRec.length,
      pendingCount: mPend.length,
      divergentCount: mDiv.length,
      feeDiffActualMinusEstimated: mCmpCount > 0 ? fromCents(mCmpActCents - mCmpEstCents) : null,
    };
  });

  const periodMap = new Map();
  for (const s of validSales) {
    const pKey = (toBrasiliaDateOnly(s.createdAt) || '').slice(0, 7) || 'desconhecido';
    if (!periodMap.has(pKey)) periodMap.set(pKey, { pdv: [], csv: [] });
    periodMap.get(pKey).pdv.push(s);
  }
  for (const tx of nonIgnored) {
    const pKey = (tx.localDate || toBrasiliaDateOnly(tx.occurredAt) || '').slice(0, 7) || 'desconhecido';
    if (!periodMap.has(pKey)) periodMap.set(pKey, { pdv: [], csv: [] });
    periodMap.get(pKey).csv.push(tx);
  }
  const byPeriodHistory = [...periodMap.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([period, bucket]) => {
      const pdvGrossCents = bucket.pdv.reduce((acc, s) => acc + toCents(s.total || 0), 0);
      const csvSlice = buildMetricsSlice(bucket.csv);
      const recSlice = buildMetricsSlice(
        bucket.csv.filter((t) => t.reconciliationStatus === 'conciliado_auto' || t.reconciliationStatus === 'conciliado_manual')
      );
      const pendSlice = buildMetricsSlice(bucket.csv.filter((t) => t.reconciliationStatus === 'pendente'));
      const divRows = bucket.csv.filter((t) => t.reconciliationStatus === 'divergente');
      return {
        period,
        pdvSalesCount: bucket.pdv.length,
        pdvGrossTotal: fromCents(pdvGrossCents),
        csvCount: csvSlice.count,
        csvGrossTotal: csvSlice.grossTotal,
        csvFeeTotal: csvSlice.feeTotal,
        csvNetTotal: csvSlice.netTotal,
        reconciledCount: recSlice.count,
        reconciledGrossTotal: recSlice.grossTotal,
        reconciledFeeTotal: recSlice.feeTotal,
        reconciledNetTotal: recSlice.netTotal,
        pendingCount: pendSlice.count,
        pendingGrossTotal: pendSlice.grossTotal,
        divergentCount: divRows.length,
      };
    });

  let dre = null;
  if (includeDre) {
    const osInPeriod = allWorkOrders.filter((os) => {
      if (!os) return false;
      const dateIso = toBrasiliaDateOnly(os.deliveredDate || os.completionDate || os.entryDate || os.createdAt) || '';
      return matchesDateRange(dateIso);
    });
    const validOs = osInPeriod.filter((os) => os.status !== 'cancelada');
    const cancelledOs = osInPeriod.filter((os) => os.status === 'cancelada');

    let contractsReceiptsCents = 0;
    let contractsReversalsCents = 0;
    const seenContractIds = new Set();
    for (const evt of contractEvents) {
      if (!evt || !evt.effectiveDate) continue;
      if (evt.eventId) {
        if (seenContractIds.has(evt.eventId)) continue;
        seenContractIds.add(evt.eventId);
      }
      const d = String(evt.effectiveDate).slice(0, 10);
      if (!matchesDateRange(d)) continue;
      const amtCents = toCents(evt.amount);
      if (evt.eventType === 'recebimento' && amtCents > 0) contractsReceiptsCents += amtCents;
      else if (evt.eventType === 'estorno' && amtCents < 0) contractsReversalsCents += Math.abs(amtCents);
    }

    const paidExpensesInPeriod = allExpenses.filter((e) => {
      if (!e || e.status === 'cancelado') return false;
      const isPaid = e.status === 'pago';
      const isLegacy = !e.status;
      if (!isPaid && !isLegacy) return false;
      const effDate = isPaid && e.paidDate ? e.paidDate : e.date || e.createdAt;
      const dateIso = toBrasiliaDateOnly(effDate) || (String(effDate || '').slice(0, 10));
      return matchesDateRange(dateIso);
    });

    const productsMap = new Map((db?.products || []).map((p) => [p.id, p]));
    const servicesMap = new Map((db?.services || []).map((s) => [s.id, s]));
    const productsByName = new Map((db?.products || []).map((p) => [String(p.name || '').trim().toUpperCase(), p]));
    const servicesByName = new Map((db?.services || []).map((s) => [String(s.name || '').trim().toUpperCase(), s]));

    let cmvCents = 0;
    for (const s of validSales) {
      for (const it of s.items || []) {
        cmvCents += computeServerItemCmvCents(it, productsMap, servicesMap, productsByName, servicesByName, false);
      }
    }
    let osNetCents = 0;
    for (const os of validOs) {
      osNetCents += toCents(os.total || 0);
      for (const it of os.items || []) {
        cmvCents += computeServerItemCmvCents(it, productsMap, servicesMap, productsByName, servicesByName, true);
      }
    }
    const cancelledOsCents = cancelledOs.reduce((acc, os) => acc + toCents(os.total || 0), 0);
    const operatingExpensesCents = paidExpensesInPeriod.reduce(
      (acc, e) => acc + toCents(e.paidAmount !== undefined ? e.paidAmount : e.amount || 0),
      0
    );

    const validSalesById = new Map(validSales.map((s) => [s.id, s]));
    const cancelledSalesById = new Map(cancelledSales.map((s) => [s.id, s]));
    const seenDreTx = new Set();
    const seenTargets = new Set();
    const dreReconciled = [];
    let cancelledLinkedAlertCount = 0;

    for (const tx of allTx) {
      if (!tx || tx.reconciliationStatus === 'ignorado') continue;
      const key = tx.dedupeKey || tx.id;
      if (!key || seenDreTx.has(key)) continue;
      seenDreTx.add(key);

      if (tx.reconciliationStatus !== 'conciliado_auto' && tx.reconciliationStatus !== 'conciliado_manual') continue;
      if (!tx.matchedSaleId) continue;
      if (cancelledSalesById.has(tx.matchedSaleId)) {
        cancelledLinkedAlertCount += 1;
        continue;
      }
      if (!validSalesById.has(tx.matchedSaleId)) continue;
      if (methodFilter !== 'todas' && tx.method !== methodFilter) continue;

      const tKey =
        tx.matchedSplitIndex !== null && tx.matchedSplitIndex !== undefined
          ? `${tx.matchedSaleId}::split:${tx.matchedSplitIndex}`
          : `${tx.matchedSaleId}::single`;
      if (seenTargets.has(tKey)) continue;
      seenTargets.add(tKey);
      dreReconciled.push(tx);
    }

    const dreRecSlice = buildMetricsSlice(dreReconciled);
    const dreFeeCents = toCents(dreRecSlice.feeTotal);
    const grossRevenueBeforeCancellationsCents =
      validPdvGrossCents + osNetCents + contractsReceiptsCents + cancelledPdvGrossCents + cancelledOsCents;
    const cancellationsAndReversalsCents = cancelledPdvGrossCents + cancelledOsCents + contractsReversalsCents;
    const netRevenueAfterCancellationsCents =
      validPdvGrossCents + osNetCents + (contractsReceiptsCents - contractsReversalsCents);
    const netRevenueAfterFeesCents = netRevenueAfterCancellationsCents - dreFeeCents;
    const grossProfitBeforeExpensesCents = netRevenueAfterFeesCents - cmvCents;
    const operatingResultCents = netRevenueAfterFeesCents - cmvCents - operatingExpensesCents;

    const suspectedFeeOverlapExpenses = [];
    if (dreReconciled.length > 0) {
      for (const e of paidExpensesInPeriod) {
        const text = `${e.description || ''} ${e.subcategory || ''} ${e.notes || ''}`;
        if (CARD_FEE_OVERLAP_REGEX.test(text)) {
          suspectedFeeOverlapExpenses.push({
            expenseId: e.id,
            description: e.description || 'Despesa',
            amount: Number(e.paidAmount !== undefined ? e.paidAmount : e.amount || 0),
            date: e.paidDate || e.dueDate || e.date || '',
          });
        }
      }
    }

    const pendSlice = buildMetricsSlice(pendingTxs);
    const divSlice = buildMetricsSlice(divergentTxs);

    dre = {
      grossRevenueBeforeCancellations: fromCents(grossRevenueBeforeCancellationsCents),
      cancellationsAndReversals: fromCents(cancellationsAndReversalsCents),
      cancelledSalesCount: cancelledSales.length,
      cancelledSalesTotal: fromCents(cancelledPdvGrossCents),
      cancelledWorkOrdersCount: cancelledOs.length,
      cancelledWorkOrdersTotal: fromCents(cancelledOsCents),
      netRevenueAfterCancellations: fromCents(netRevenueAfterCancellationsCents),
      hasEffectiveInfinitePayData: dreReconciled.length > 0,
      effectiveInfinitePayFees: dreRecSlice.feeTotal,
      reconciledCount: dreReconciled.length,
      reconciledGrossTotal: dreRecSlice.grossTotal,
      reconciledNetReceivedTotal: dreRecSlice.netTotal,
      netRevenueAfterInfinitePayFees: fromCents(netRevenueAfterFeesCents),
      cmvCost: fromCents(cmvCents),
      operatingExpenses: fromCents(operatingExpensesCents),
      grossProfitBeforeExpenses: fromCents(grossProfitBeforeExpensesCents),
      operatingResult: fromCents(operatingResultCents),
      pdvEstimatedFeesTotal: fromCents(pdvEstFeeTotalCents),
      pdvEstimatedSalesCount: pdvEstFeeSalesCount,
      pdvWithoutFeeHistoryCount: pdvNoHistoryCount,
      comparedCount,
      comparedEstimatedFeesTotal: fromCents(estFeeCompCents),
      comparedActualFeesTotal: fromCents(actFeeCompCents),
      estimatedVsActualFeeDiff: fromCents(actFeeCompCents - estFeeCompCents),
      pendingCount: pendSlice.count,
      pendingGrossTotal: pendSlice.grossTotal,
      pendingFeeTotal: pendSlice.feeTotal,
      pendingNetTotal: pendSlice.netTotal,
      divergentCount: divSlice.count,
      divergentGrossTotal: divSlice.grossTotal,
      divergentFeeTotal: divSlice.feeTotal,
      divergentNetTotal: divSlice.netTotal,
      cancelledLinkedAlertCount,
      suspectedFeeOverlapExpenses,
      reconciledTransactionIds: dreReconciled.map((t) => t.id),
    };
  }

  return {
    generatedAt: new Date().toISOString(),
    canViewDre: includeDre,
    filters: {
      startDate: startRaw || null,
      endDate: endRaw || null,
      method: methodFilter,
      origin: originFilter,
      status: statusFilter,
    },
    pdv: {
      validSalesCount: validSales.length,
      validGrossTotal: fromCents(validPdvGrossCents),
      cancelledSalesCount: cancelledSales.length,
      cancelledSalesTotal: fromCents(cancelledPdvGrossCents),
      estimatedFeeSalesCount: pdvEstFeeSalesCount,
      estimatedFeeTotal: fromCents(pdvEstFeeTotalCents),
      salesWithoutFeeHistoryCount: pdvNoHistoryCount,
    },
    imported: {
      totalCount: importedSlice.count,
      grossProcessed: importedSlice.grossTotal,
      effectiveFees: importedSlice.feeTotal,
      netInformed: importedSlice.netTotal,
      weightedEffectiveFeePercent: importedSlice.weightedEffectiveFeePercent,
      byOrigin,
    },
    reconciliation: {
      reconciled: buildMetricsSlice(reconciledTxs),
      pending: buildMetricsSlice(pendingTxs),
      divergent: buildMetricsSlice(divergentTxs),
      ignoredCount,
      feeComparison: {
        comparedCount,
        estimatedFeeTotal: fromCents(estFeeCompCents),
        actualFeeTotal: fromCents(actFeeCompCents),
        feeDiffTotal: fromCents(actFeeCompCents - estFeeCompCents),
        estimatedNetTotal: fromCents(estNetCompCents),
        actualNetTotal: fromCents(actNetCompCents),
        netDiffTotal: fromCents(actNetCompCents - estNetCompCents),
      },
    },
    byMethodComparison,
    byPeriodHistory,
    pendingTransactions: pendingTxs,
    divergentTransactions: divergentTxs,
    dre,
  };
}

function getSanitizedCandidateSales(db) {
  const sales = Array.isArray(db?.sales) ? db.sales : [];
  return sales
    .filter((s) => s && s.status !== 'cancelada')
    .map((s) => ({
      id: s.id,
      number: s.number,
      customerName: s.customerName || 'CONSUMIDOR FINAL',
      total: s.total,
      paymentMethod: s.paymentMethod,
      installments: s.installments || 1,
      paymentSplits: Array.isArray(s.paymentSplits) ? s.paymentSplits : undefined,
      paymentFeeSummary: s.paymentFeeSummary || undefined,
      createdAt: s.createdAt,
      status: s.status || 'concluida',
    }));
}

module.exports = {
  InfinitePayReconciliationError,
  REQUIRED_CSV_COLUMNS,
  ALLOWED_CSV_METHODS,
  ALLOWED_CSV_ORIGINS,
  ALLOWED_RECONCILIATION_STATUSES,
  parseAndValidateInfinitePayCsv,
  previewInfinitePayCsv,
  importInfinitePayCsvTransactional,
  reconcileInfinitePayTransactionTransactional,
  unreconcileInfinitePayTransactionTransactional,
  updateInfinitePayTransactionStatusTransactional,
  buildInfinitePaySummary,
  buildIntegratedInfinitePayReport,
  getSanitizedCandidateSales,
  buildSaleComparisonSnapshot,
};
