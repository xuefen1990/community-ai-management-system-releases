'use strict';

(function exposeContractFeeModel(root) {
  const residentIdentity = typeof module !== 'undefined' && module.exports ? require('./funds-resident-identity') : null;
  const residentMatcher=()=>residentIdentity||root.FundsResidentIdentity;
  const accountPolicy=typeof module!=='undefined'&&module.exports?require('./funds-payment-accounts'):null;
  const paymentAccounts=()=>accountPolicy||root.FundsPaymentAccounts;
  const subsidyIdentity = typeof module !== 'undefined' && module.exports ? require('./chinese-identity-card') : null;
  const workspacePolicy = typeof module !== 'undefined' && module.exports ? require('./contract-workspace-policy') : null;
  const contractWorkspace = () => workspacePolicy || root.ContractWorkspacePolicy;
  const locationPolicy = typeof module !== 'undefined' && module.exports ? require('./resident-location') : null;
  const locations = () => locationPolicy || root.ResidentLocation;
  const text = (value) => String(value ?? '').trim();
  const nowIso = (now) => (typeof now === 'string' ? now : (now instanceof Date ? now : new Date()).toISOString());
  const identifier = (prefix, now = Date.now()) => `${prefix}-${Number(now)}-${Math.random().toString(36).slice(2, 9)}`;

  function amountToCents(value) {
    const cleaned = text(value).replace(/[￥¥元,，\s]/gu, '');
    if (!cleaned) return 0;
    const amount = Number(cleaned);
    if (!Number.isFinite(amount)) throw new TypeError(`金额格式无效：${value}`);
    return Math.round(amount * 100);
  }

  function centsToYuan(value) { return (Number(value || 0) / 100).toFixed(2); }
  function numberValue(value) {
    const cleaned = text(value).replace(/[,，\s人口亩]/gu, '');
    const result = Number(cleaned || 0);
    if (!Number.isFinite(result)) throw new TypeError(`数值格式无效：${value}`);
    return result;
  }

  function normalizeBankCard(value) { return text(value).replace(/[\s-]/gu, ''); }
  function personName(person) { return text(person?.name || person?.person_name || person?.resident_name); }
  function personGroup(person) { return text(person?.village_group || person?.villageGroup || person?.group || person?.group_name); }
  function personStatus(person) { return text(person?.status || person?.registry_status || person?.registryStatus); }
  function personId(person) { return text(person?.id || person?.personId || person?.id_card || person?.idCard); }

  function bankAccounts(person) {
    const accounts = Array.isArray(person?.bankAccounts) ? person.bankAccounts.filter((item) => normalizeBankCard(item?.cardNumber)) : [];
    if (accounts.length) return accounts;
    const legacy = normalizeBankCard(person?.bank_card || person?.bank_account || person?.bankCard);
    return legacy ? [{ id: `legacy-${legacy}`, cardNumber: legacy, isDefault: true, source: 'legacy' }] : [];
  }

  function isCurrentBankAccount(account) {
    return Boolean(normalizeBankCard(account?.cardNumber)) && account?.status !== 'historical' && account?.status !== 'disabled';
  }

  function defaultBankCard(person, business) {
    if(business!==undefined&&paymentAccounts())return paymentAccounts().select(person,business).cardNumber;
    const accounts = bankAccounts(person).filter(isCurrentBankAccount);
    return normalizeBankCard(accounts.find((item) => item.isDefault)?.cardNumber || accounts[0]?.cardNumber);
  }

  function setDefaultBankCard(person, cardNumber, { source = 'contract-fee-import', now = new Date() } = {}) {
    const card = normalizeBankCard(cardNumber);
    if (!card) return { person, changed: false, previousCard: defaultBankCard(person), nextCard: '' };
    const updatedAt = nowIso(now);
    const previousCard = defaultBankCard(person);
    const accounts = bankAccounts(person).map((item) => ({ ...item }));
    let account = accounts.find((item) => normalizeBankCard(item.cardNumber) === card);
    if (!account) {
      account = { id: identifier('bank-account', now instanceof Date ? now.getTime() : Date.now()), cardNumber: card, isDefault: true, status: 'active', source, createdAt: updatedAt, updatedAt };
      accounts.push(account);
    } else { account.status = 'active'; account.updatedAt = updatedAt; }
    accounts.forEach((item) => { item.isDefault = item === account && isCurrentBankAccount(item); });
    person.bankAccounts = accounts;
    person.bank_card = card;
    person.bank_account = card;
    person.bankCard = card;
    person.updated_at = updatedAt;
    return { person, changed: previousCard !== card, previousCard, nextCard: card };
  }

  function addBankAccount(person, value, { source = 'resident-profile', now = new Date(), makeDefault = false } = {}) {
    const card = normalizeBankCard(typeof value === 'object' ? value.cardNumber : value);
    if (!card) return { person, changed: false, account: null };
    const updatedAt = nowIso(now);
    const accounts = bankAccounts(person).map((item) => ({ ...item }));
    let account = accounts.find((item) => normalizeBankCard(item.cardNumber) === card);
    if (!account) {
      account = { id: identifier('bank-account', now instanceof Date ? now.getTime() : Date.now()), cardNumber: card, bankName: text(value?.bankName), accountName: text(value?.accountName), paymentUsage: text(value?.paymentUsage), isDefault: !accounts.some(isCurrentBankAccount), status: 'active', source, createdAt: updatedAt, updatedAt };
      accounts.push(account);
    } else {
      if (text(value?.bankName)) account.bankName = text(value.bankName);
      if (text(value?.accountName)) account.accountName = text(value.accountName);
      if(Object.hasOwn(value||{},'paymentUsage'))account.paymentUsage=text(value.paymentUsage);
      account.status = 'active'; account.source = text(account.source) || source; account.updatedAt = updatedAt;
    }
    person.bankAccounts = accounts;
    if (makeDefault || !defaultBankCard(person)) return { ...setDefaultBankCard(person, card, { source, now }), account };
    person.updated_at = updatedAt;
    return { person, changed: true, account };
  }

  function updateBankAccount(person, previousCardNumber, value, { source = 'resident-profile', now = new Date() } = {}) {
    const previousCard = normalizeBankCard(previousCardNumber);
    const card = normalizeBankCard(value?.cardNumber);
    if (!previousCard || !card) throw new TypeError('请填写银行卡号');
    const updatedAt = nowIso(now);
    const accounts = bankAccounts(person).map((item) => ({ ...item }));
    const previous = accounts.find((item) => normalizeBankCard(item.cardNumber) === previousCard);
    if (!previous) throw new Error('未找到需要修改的银行卡');
    const bankName = text(value?.bankName);
    const accountName = text(value?.accountName);
    const cardChanged = previousCard !== card;
    const wasDefault = Boolean(previous.isDefault);
    let account = previous;
    if (cardChanged) {
      previous.status = 'historical'; previous.isDefault = false; previous.archivedAt = updatedAt; previous.updatedAt = updatedAt;
      account = accounts.find((item) => item !== previous && normalizeBankCard(item.cardNumber) === card);
      if (!account) {
        account = { id: identifier('bank-account', now instanceof Date ? now.getTime() : Date.now()), cardNumber: card, bankName, accountName, isDefault: wasDefault, status: 'active', source, createdAt: updatedAt, updatedAt, replacedCardNumber: previousCard };
        accounts.push(account);
      } else {
        account.status = 'active'; account.bankName = bankName; account.accountName = accountName; account.updatedAt = updatedAt;
      }
    } else {
      account.bankName = bankName; account.accountName = accountName; account.status = 'active'; account.updatedAt = updatedAt;
    }
    if(Object.hasOwn(value||{},'paymentUsage'))account.paymentUsage=text(value.paymentUsage);
    else if(cardChanged)account.paymentUsage=previous.paymentUsage||'';
    if (wasDefault) accounts.forEach((item) => { item.isDefault = item === account && isCurrentBankAccount(item); });
    person.bankAccounts = accounts;
    if (wasDefault) { person.bank_card = card; person.bank_account = card; person.bankCard = card; }
    person.updated_at = updatedAt;
    return { person, changed: true, account, previousCard, nextCard: card, cardChanged, wasDefault };
  }

  function deactivateBankAccount(person, cardNumber, { now = new Date() } = {}) {
    const card = normalizeBankCard(cardNumber);
    const accounts = bankAccounts(person).map((item) => ({ ...item }));
    const account = accounts.find((item) => normalizeBankCard(item.cardNumber) === card);
    if (!account || !isCurrentBankAccount(account)) throw new Error('未找到当前可用银行卡');
    if (account.isDefault) throw new Error('请先将另一张当前银行卡设为默认卡，再停用此卡');
    account.status = 'historical'; account.isDefault = false; account.archivedAt = nowIso(now); account.updatedAt = account.archivedAt;
    person.bankAccounts = accounts; person.updated_at = account.archivedAt;
    return { person, changed: true, account };
  }

  function appendResidentOperation(person, value, { now = new Date() } = {}) {
    const record = { id: text(value?.id) || identifier('resident-operation', now instanceof Date ? now.getTime() : Date.now()), action: text(value?.action) || '资料更新', description: text(value?.description), sourceType: text(value?.sourceType) || 'resident-profile', batchId: text(value?.batchId), recordId: text(value?.recordId), operator: text(value?.operator), changedFields: Array.isArray(value?.changedFields) ? [...new Set(value.changedFields.map(text).filter(Boolean))] : [], occurredAt: nowIso(now) };
    const records = Array.isArray(person.residentOperationLog) ? person.residentOperationLog : [];
    const index = records.findIndex((item) => text(item.id) === record.id);
    if (index >= 0) records.splice(index, 1, { ...records[index], ...record }); else records.unshift(record);
    person.residentOperationLog = records;
    return record;
  }

  function calculateAmount({ calculationType = 'direct', quantity = 0, unitPrice = 0, directAmount = 0 } = {}) {
    if (calculationType === 'direct') return amountToCents(directAmount);
    if (!['population', 'acreage'].includes(calculationType)) throw new TypeError('不支持的计算方式');
    return Math.round(numberValue(quantity) * amountToCents(unitPrice));
  }

  function matchImportedRows({ rows = [], personnel = [], selectedGroups = [], resolutions = {} } = {}) {
    const groupSet = new Set(selectedGroups.map(text).filter(Boolean));
    const candidates = personnel.filter((person) => groupSet.has(personGroup(person)));
    return rows.map((row, index) => {
      const rowId = text(row.id) || `import-row-${index + 1}`;
      const resolvedId = text(resolutions[rowId]);
      const resolved = resolvedId && candidates.find((person) => personId(person) === resolvedId);
      const matches = candidates.filter((person) => personName(person) === text(row.name));
      const person = resolved || (matches.length === 1 ? matches[0] : null);
      return {
        ...row,
        id: rowId,
        matchStatus: person ? 'matched' : (matches.length > 1 ? 'ambiguous' : 'missing'),
        person: person || null,
        candidates: matches,
        groupName: person ? personGroup(person) : '',
        existingBankCard: person ? defaultBankCard(person) : '',
        bankCardConflict: Boolean(person && defaultBankCard(person) && normalizeBankCard(row.bankCard) && defaultBankCard(person) !== normalizeBankCard(row.bankCard)),
      };
    });
  }

  function ledgerItemFromMatch(match, now = new Date(), requestedCalculationType = '') {
    if (!match?.person) throw new Error('发放台账存在未匹配居民');
    const population = numberValue(match.population);
    const acreage = numberValue(match.acreage);
    const unitPrice = text(match.unitPrice);
    let calculationType = requestedCalculationType || 'direct'; let quantity = 0;
    if (calculationType === 'population') {
      if (population <= 0) throw new Error(`${personName(match.person)}缺少人口数据，不能按人口分配`);
      quantity = population;
    } else if (calculationType === 'acreage') {
      if (acreage <= 0) throw new Error(`${personName(match.person)}缺少亩数数据，不能按亩数分配`);
      quantity = acreage;
    } else if (population > 0) { calculationType = 'population'; quantity = population; }
    else if (acreage > 0) { calculationType = 'acreage'; quantity = acreage; }
    const calculatedAmountCents = calculateAmount({ calculationType, quantity, unitPrice, directAmount: match.amount });
    const importedAmountCents = amountToCents(match.amount);
    return {
      id: identifier('contract-fee-item', now instanceof Date ? now.getTime() : Date.now()),
      personId: personId(match.person),
      name: personName(match.person),
      groupName: personGroup(match.person),
      calculationType,
      quantity,
      unitPriceCents: amountToCents(unitPrice),
      calculatedAmountCents,
      plannedAmountCents: importedAmountCents || calculatedAmountCents,
      bankCard: normalizeBankCard(match.bankCard) || defaultBankCard(match.person,'contract_fee'),
      active: true,
      sourceRowNumber: match.sourceRowNumber || null,
      createdAt: nowIso(now),
      updatedAt: nowIso(now),
    };
  }

  function createContract(value, { now = new Date(), id } = {}) {
    if (!text(value?.name)) throw new Error('请填写合同名称');
    if (!text(value?.startDate) || !text(value?.endDate)) throw new Error('请填写完整合同期限');
    if (String(value.endDate) < String(value.startDate)) throw new Error('合同结束日期不能早于开始日期');
    return {
      id: id || identifier('resource-contract', now instanceof Date ? now.getTime() : Date.now()),
      name: text(value.name), contractNumber: text(value.contractNumber), contractorName: text(value.contractorName),
      resourceType: text(value.resourceType) || '土地', amountCents: amountToCents(value.amount),
      startDate: text(value.startDate), endDate: text(value.endDate), landParcelIds: [...new Set((value.landParcelIds || []).map(text).filter(Boolean))],
      notes: text(value.notes), attachments: Array.isArray(value.attachments) ? value.attachments : [], status: 'active',
      createdAt: nowIso(now), updatedAt: nowIso(now),
    };
  }

  function createLedger({ contractId, matches, source = {}, calculationType = '' }, { now = new Date(), id } = {}) {
    if (!text(contractId)) throw new Error('必须选择对应合同');
    if (calculationType && !['population', 'acreage'].includes(calculationType)) throw new Error('承包费分配方式只能选择按人口或按亩数');
    const items = matches.map((match) => ledgerItemFromMatch(match, now, calculationType));
    if (!items.length) throw new Error('台账中至少需要一名居民');
    return {
      id: id || identifier('contract-fee-ledger', now instanceof Date ? now.getTime() : Date.now()), contractId: text(contractId),
      calculationType: calculationType || '', items, source: { fileName: text(source.fileName), sheetName: text(source.sheetName), importedAt: nowIso(now) },
      createdAt: nowIso(now), updatedAt: nowIso(now),
    };
  }

  function copyLedger(ledger, newContractId, { now = new Date(), id } = {}) {
    const copied = structuredClone(ledger);
    copied.id = id || identifier('contract-fee-ledger', now instanceof Date ? now.getTime() : Date.now());
    copied.contractId = text(newContractId);
    copied.copiedFromLedgerId = ledger.id;
    copied.items = copied.items.map((item, index) => ({ ...item, id: `${copied.id}-item-${index + 1}`, createdAt: nowIso(now), updatedAt: nowIso(now) }));
    copied.createdAt = nowIso(now); copied.updatedAt = nowIso(now);
    return copied;
  }

  function replaceLedgerPerson(ledger, itemId, person, reason, { now = new Date() } = {}) {
    if (!text(reason)) throw new Error('更换领取人必须填写原因');
    const next = structuredClone(ledger);
    const item = next.items.find((entry) => entry.id === itemId);
    if (!item) throw new Error('未找到台账居民');
    item.personId = personId(person); item.name = personName(person); item.groupName = personGroup(person); item.bankCard = defaultBankCard(person,'contract_fee');
    item.changeReason = text(reason); item.updatedAt = nowIso(now); next.updatedAt = nowIso(now);
    return next;
  }

  function createBatch({ ledger, contract, batchDate, differenceExplanation = '' }, { now = new Date(), id } = {}) {
    if (!ledger || !contract || ledger.contractId !== contract.id) throw new Error('台账与合同不匹配');
    const batchId = id || identifier('contract-fee-batch', now instanceof Date ? now.getTime() : Date.now());
    return {
      id: batchId, ledgerId: ledger.id, contractId: contract.id, contractName: contract.name,
      contractStartDate: contract.startDate, contractEndDate: contract.endDate, contractAmountCents: Number(contract.amountCents || 0),
      batchDate: text(batchDate), differenceExplanation: text(differenceExplanation), status: 'draft',
      items: ledger.items.filter((item) => item.active !== false).map((item, index) => ({
        id: `${batchId}-item-${index + 1}`, ledgerItemId: item.id, personId: item.personId, name: item.name, groupName: item.groupName,
        calculationType: item.calculationType, quantity: item.quantity, unitPriceCents: item.unitPriceCents,
        calculatedAmountCents: item.calculatedAmountCents, finalAmountCents: item.plannedAmountCents,
        adjustmentReason: '', bankCard: item.bankCard, paymentStatus: 'pending', paymentNote: '',
      })),
      createdAt: nowIso(now), updatedAt: nowIso(now), reviewedAt: null, exportedAt: null, completedAt: null,
    };
  }

  function summarizeBatch(batch) {
    const groupTotals = {};
    for (const item of batch?.items || []) groupTotals[item.groupName || '未分组'] = (groupTotals[item.groupName || '未分组'] || 0) + Number(item.finalAmountCents || 0);
    const totalCents = Object.values(groupTotals).reduce((sum, value) => sum + value, 0);
    return { groupTotals, totalCents, differenceCents: Number(batch?.contractAmountCents || 0) - totalCents };
  }

  function validateBatch(batch) {
    const errors = [];
    if (!text(batch?.batchDate)) errors.push('请填写实际发放日期');
    for (const item of batch?.items || []) {
      if (!normalizeBankCard(item.bankCard)) errors.push(`${item.name}缺少银行卡号`);
      if (Number(item.finalAmountCents) !== Number(item.calculatedAmountCents) && !text(item.adjustmentReason)) errors.push(`${item.name}调整金额后必须填写原因`);
    }
    const summary = summarizeBatch(batch);
    if (summary.differenceCents !== 0 && !text(batch?.differenceExplanation)) errors.push('合同金额与居民发放总额不一致，请填写差额用途说明');
    return { ok: errors.length === 0, errors, ...summary };
  }

  function deriveBatchStatus(batch) {
    if (batch.status === 'draft') return batch.status;
    const statuses = (batch.items || []).map((item) => item.paymentStatus);
    if (statuses.length && statuses.every((status) => status === 'paid')) return 'completed';
    if (statuses.some((status) => status === 'paid')) return 'partial';
    return batch.exportedAt ? 'exported' : batch.status;
  }

  function reviewBatch(batch, { now = new Date() } = {}) {
    const validation = validateBatch(batch); if (!validation.ok) throw new Error(validation.errors.join('；'));
    return { ...structuredClone(batch), status: 'reviewed', reviewedAt: nowIso(now), updatedAt: nowIso(now) };
  }

  function markBatchExported(batch, { now = new Date(), exportedFiles = [] } = {}) {
    if (!['reviewed', 'exported', 'partial'].includes(batch.status)) throw new Error('批次核对完成后才能导出');
    return { ...structuredClone(batch), status: 'exported', exportedAt: nowIso(now), exportedFiles, updatedAt: nowIso(now) };
  }

  function updatePaymentResults(batch, results, { now = new Date() } = {}) {
    const next = structuredClone(batch); const byId = new Map((results || []).map((item) => [item.itemId, item]));
    next.items.forEach((item) => { const result = byId.get(item.id); if (!result) return; item.paymentStatus = result.status; item.paymentNote = text(result.note); item.paidAt = result.status === 'paid' ? nowIso(now) : null; });
    next.status = deriveBatchStatus(next); next.updatedAt = nowIso(now); if (next.status === 'completed') next.completedAt = nowIso(now);
    return next;
  }

  function createReceipt({ contractId, amount, receivedDate }, { now = new Date(), id } = {}) {
    if (!text(contractId)) throw new Error('请选择对应合同');
    if (!text(receivedDate)) throw new Error('请填写实际到账日期');
    return { id: id || identifier('contract-fee-receipt', now instanceof Date ? now.getTime() : Date.now()), contractId: text(contractId), amountCents: amountToCents(amount), status: 'paid', receivedDate: text(receivedDate), createdAt: nowIso(now) };
  }

  function createAdvance({ contractId, batchId, amount, advancedDate }, { now = new Date(), id } = {}) {
    if (!text(contractId) || !text(batchId)) throw new Error('垫付记录必须对应合同和发放批次');
    if (!text(advancedDate)) throw new Error('请填写垫付日期');
    return { id: id || identifier('contract-fee-advance', now instanceof Date ? now.getTime() : Date.now()), contractId: text(contractId), batchId: text(batchId), amountCents: amountToCents(amount), advancedDate: text(advancedDate), status: 'pending_reimbursement', reimbursedDate: null, createdAt: nowIso(now), updatedAt: nowIso(now) };
  }

  function reimburseAdvance(advance, reimbursedDate, { now = new Date() } = {}) {
    if (!text(reimbursedDate)) throw new Error('请填写实际归还日期');
    return { ...structuredClone(advance), status: 'reimbursed', reimbursedDate: text(reimbursedDate), updatedAt: nowIso(now) };
  }

  // 承包费的“基础台账”和“本年发放批次”分开保存。基础台账只记录实际收款人，
  // 不会把某个村民组的全部居民自动塞入发放名单。
  const CONTRACT_FEE_ALLOCATION_TYPES = Object.freeze(['population', 'acreage', 'custom', 'fixed']);
  const CONTRACT_FEE_FIELD_TYPES = Object.freeze(['text', 'number', 'calculated']);
  const CONTRACT_FEE_FORMULA_OPERATORS = Object.freeze(['add', 'subtract', 'multiply', 'divide']);
  const CONTRACT_FEE_NUMBER_SCALE = 10000;

  function centsInput(value, yuanKey, centsKey) {
    if (value[yuanKey] !== undefined && value[yuanKey] !== null && text(value[yuanKey]) !== '') return amountToCents(value[yuanKey]);
    return Math.round(Number(value[centsKey] || 0));
  }

  function decimalToScaledInteger(value, scale = CONTRACT_FEE_NUMBER_SCALE) {
    const cleaned = text(value).replace(/,/g, '').replace(/[^\d.+-]/g, '');
    if (!cleaned) return 0;
    const number = Number(cleaned);
    if (!Number.isFinite(number)) throw new Error(`“${text(value)}”不是有效数字`);
    return Math.round(number * scale);
  }

  function scaledIntegerToNumber(value, scale = CONTRACT_FEE_NUMBER_SCALE) { return Number(value || 0) / scale; }

  function normalizeFormulaExpression(value = {}) {
    if (value.kind === 'field') return { kind: 'field', fieldId: text(value.fieldId) };
    if (value.kind === 'constant') return { kind: 'constant', value: numberValue(value.value) };
    if (value.kind === 'operation') {
      const operator = text(value.operator);
      if (!CONTRACT_FEE_FORMULA_OPERATORS.includes(operator)) throw new Error('计算字段只能使用加、减、乘、除');
      return { kind: 'operation', operator, left: normalizeFormulaExpression(value.left), right: normalizeFormulaExpression(value.right) };
    }
    if (value.leftFieldId || value.rightFieldId || value.rightValue !== undefined) {
      return normalizeFormulaExpression({
        kind: 'operation', operator: value.operator,
        left: { kind: 'field', fieldId: value.leftFieldId },
        right: value.rightFieldId ? { kind: 'field', fieldId: value.rightFieldId } : { kind: 'constant', value: value.rightValue },
      });
    }
    throw new Error('计算公式不完整');
  }

  function formulaFieldIds(expression, result = new Set()) {
    if (!expression) return result;
    if (expression.kind === 'field' && text(expression.fieldId)) result.add(text(expression.fieldId));
    if (expression.kind === 'operation') { formulaFieldIds(expression.left, result); formulaFieldIds(expression.right, result); }
    return result;
  }

  function normalizeContractFeeFieldDefinition(value = {}, index = 0) {
    const id = text(value.id || value.key) || `custom-field-${index + 1}`;
    const type = text(value.type) || 'text';
    if (!CONTRACT_FEE_FIELD_TYPES.includes(type)) throw new Error('自定义字段类型只能选择文字、数字或计算字段');
    const field = {
      id, label: text(value.label || value.name) || `自定义字段${index + 1}`, type,
      sourceKey: text(value.sourceKey), order: Number.isFinite(Number(value.order)) ? Number(value.order) : index,
      visibleInEditor: value.visibleInEditor !== false, visibleInSignature: value.visibleInSignature !== false,
      visibleInExport: value.visibleInExport !== false, builtIn: Boolean(value.builtIn),
    };
    if (type === 'calculated') field.formula = normalizeFormulaExpression(value.formula || value);
    return field;
  }

  function normalizeContractFeeFieldDefinitions(fields = []) {
    const defaults = [
      { id: 'population', label: '计发人口', type: 'number', sourceKey: 'population', builtIn: true, order: 0 },
      { id: 'acreage', label: '实际亩数', type: 'number', sourceKey: 'acreage', builtIn: true, order: 1 },
    ];
    const supplied = (fields || []).map(normalizeContractFeeFieldDefinition);
    const suppliedIds = new Set(supplied.map((field) => field.id));
    return [...defaults.filter((field) => !suppliedIds.has(field.id)).map(normalizeContractFeeFieldDefinition), ...supplied].sort((left, right) => left.order - right.order);
  }

  function validateContractFeeFieldDefinitions(fields = []) {
    const errors = []; const definitions = normalizeContractFeeFieldDefinitions(fields); const byId = new Map();
    for (const field of definitions) {
      if (byId.has(field.id)) errors.push(`字段编号“${field.id}”重复`);
      byId.set(field.id, field);
    }
    const visiting = new Set(); const visited = new Set();
    function visit(field) {
      if (visited.has(field.id)) return;
      if (visiting.has(field.id)) { errors.push(`计算字段“${field.label}”存在循环引用`); return; }
      visiting.add(field.id);
      for (const dependencyId of formulaFieldIds(field.formula)) {
        const dependency = byId.get(dependencyId);
        if (!dependency) errors.push(`计算字段“${field.label}”引用了不存在的字段`);
        else if (dependency.type === 'text') errors.push(`计算字段“${field.label}”不能引用文字字段“${dependency.label}”`);
        else if (dependency.type === 'calculated') visit(dependency);
      }
      visiting.delete(field.id); visited.add(field.id);
    }
    definitions.filter((field) => field.type === 'calculated').forEach(visit);
    return { ok: errors.length === 0, errors, fields: definitions };
  }

  function contractFeeDistributionItem(value = {}, { now = new Date(), id } = {}) {
    const rowId = id || text(value.id) || identifier('contract-fee-plan-item', now instanceof Date ? now.getTime() : Date.now());
    const householderName = text(value.householderName || value.householdName || value.name);
    const recipientName = text(value.recipientName || value.payeeName || value.name || householderName);
    if (!householderName) throw new Error('承包费家庭必须填写户主姓名');
    if (!recipientName) throw new Error('承包费家庭必须填写收款人姓名');
    return {
      id: rowId, householdId: text(value.householdId || value.householdKey) || `household-${rowId}`,
      householdPersonId: text(value.householdPersonId), householderName,
      recipientPersonId: text(value.recipientPersonId || value.personId), recipientName,
      personId: text(value.recipientPersonId || value.personId), name: recipientName,
      groupUsage: text(value.groupUsage) || 'business', ...locations().groups(value),
      idCard: normalizedIdCard(value.idCard || value.id_card), phone: normalizedPhone(value.phone || value.mobile),
      bankCard: normalizeBankCard(value.bankCard), bankName: text(value.bankName || value.bank),
      population: Math.max(0, numberValue(value.population)), acreage: Math.max(0, numberValue(value.acreage)),
      fixedAmountCents: centsInput(value, 'fixedAmount', 'fixedAmountCents') || amountToCents(value.amount ?? value.finalAmount ?? 0),
      customData: structuredClone(value.customData || {}), sourceData: structuredClone(value.sourceData || value.rawData || {}),
      sourceRowNumber: Number(value.sourceRowNumber || value.rowNumber || 0), sourceRowId: text(value.sourceRowId),
      active: value.active !== false, removedAt: value.active === false ? (text(value.removedAt) || nowIso(now)) : null,
      notes: text(value.notes || value.remark), sharedAccountNote: text(value.sharedAccountNote),
      createdAt: text(value.createdAt) || nowIso(now), updatedAt: nowIso(now),
    };
  }

  function normalizeContractFeeGroup(value = {}, { now = new Date(), id } = {}) {
    const allocationType = text(value.allocationType) || 'population';
    if (!CONTRACT_FEE_ALLOCATION_TYPES.includes(allocationType)) throw new Error('组内分配方式只能选择按人口、按亩数、自定义依据或固定金额');
    if (!text(value.groupName)) throw new Error('请填写承包费组别');
    const fieldValidation = validateContractFeeFieldDefinitions(value.fieldDefinitions || value.fields || []);
    if (!fieldValidation.ok) throw new Error(fieldValidation.errors.join('；'));
    const defaultBasisFieldId = allocationType === 'acreage' ? 'acreage' : allocationType === 'fixed' ? '' : 'population';
    const expectedBasisSource = value.expectedBasisTotal ?? value.confirmedBasisTotal ?? null;
    const expectedBasisTotal = expectedBasisSource === null || expectedBasisSource === undefined || text(expectedBasisSource) === '' ? null : Math.max(0, numberValue(expectedBasisSource));
    const group = {
      id: id || text(value.id) || identifier('contract-fee-plan-group', now instanceof Date ? now.getTime() : Date.now()),
      allocationMeta: structuredClone(value.allocationMeta || {}), groupName: text(value.groupName), allocationType, basisFieldId: text(value.basisFieldId) || defaultBasisFieldId,
      allocatedAmountCents: centsInput(value, 'allocatedAmount', 'allocatedAmountCents'),
      expectedBasisTotal,
      fieldDefinitions: fieldValidation.fields,
      importMetadata: structuredClone(value.importMetadata || {}), outputColumns: structuredClone(value.outputColumns || {}),
      outputTemplateSnapshot: structuredClone(value.outputTemplateSnapshot || null),
      tailRecipientItemId: text(value.tailRecipientItemId),
      items: (value.items || []).map((item, index) => contractFeeDistributionItem(item, { now, id: text(item?.id) || `${text(value.id) || id || 'group'}-item-${index + 1}` })),
      notes: text(value.notes), createdAt: text(value.createdAt) || nowIso(now), updatedAt: nowIso(now),
    };
    if (group.allocatedAmountCents < 0) throw new Error('各组应发金额不能小于零');
    return group;
  }

  function normalizeContractFeeDistributionPlan(value = {}, { now = new Date(), id } = {}) {
    if (!text(value.year)) throw new Error('请填写承包费年度');
    const projectName = text(value.projectName || value.parcelName);
    if (!projectName) throw new Error('请填写承包项目名称');
    const planId = id || text(value.id) || identifier('contract-fee-plan', now instanceof Date ? now.getTime() : Date.now());
    const groups = (value.groups || []).map((group, index) => normalizeContractFeeGroup(group, { now, id: text(group?.id) || `${planId}-group-${index + 1}` }));
    if (!groups.length) throw new Error('至少需要建立一个涉及组别');
    return {
      isTest: Boolean(value.isTest), ...(value.recycleInfo ? { recycleInfo: structuredClone(value.recycleInfo) } : {}), ...(value.recycleHistory ? { recycleHistory: structuredClone(value.recycleHistory) } : {}),
      allocationMeta: structuredClone(value.allocationMeta || {}), id: planId, projectId: text(value.projectId) || `contract-fee-project-${planId}`,
      contractId: text(value.contractId), year: text(value.year), projectName, parcelName: projectName,
      distributableAmountCents: centsInput(value, 'distributableAmount', 'distributableAmountCents'),
      retainedAmountCents: centsInput(value, 'retainedAmount', 'retainedAmountCents'),
      retainedReason: text(value.retainedReason), groups, notes: text(value.notes), status: text(value.status) || 'active',
      importMetadata: structuredClone(value.importMetadata || {}),
      outputSettings: structuredClone(value.outputSettings || {}),
      copiedFromPlanId: text(value.copiedFromPlanId), createdAt: text(value.createdAt) || nowIso(now), updatedAt: nowIso(now),
    };
  }

  function createContractFeeDistributionPlan(value = {}, { now = new Date(), id } = {}) {
    const plan = normalizeContractFeeDistributionPlan(value, { now, id });
    const validation = validateContractFeeDistributionPlan(plan);
    if (!validation.ok) throw new Error(validation.errors.join('；'));
    return plan;
  }

  function validateContractFeeDistributionPlan(plan = {}) {
    const errors = [];
    if (new Set((plan.groups || []).map(g => text(g.groupName))).size !== (plan.groups || []).length) errors.push('同一项目中的组别不能重复');
    const groupAmountCents = (plan.groups || []).reduce((sum, group) => sum + Number(group.allocatedAmountCents || 0), 0);
    const distributableAmountCents = Number(plan.distributableAmountCents || 0);
    const retainedAmountCents = Number(plan.retainedAmountCents || 0);
    if (!text(plan.year)) errors.push('请填写承包费年度');
    if (!text(plan.projectName || plan.parcelName)) errors.push('请填写承包项目名称');
    if (!(plan.groups || []).length) errors.push('至少需要建立一个涉及组别');
    if (retainedAmountCents > 0 && !text(plan.retainedReason)) errors.push('填写集体留存金额时必须说明原因');
    if (groupAmountCents + retainedAmountCents !== distributableAmountCents) errors.push('各组应发金额与集体留存金额之和必须等于本年度可分配金额');
    return { ok: errors.length === 0, errors, groupAmountCents, retainedAmountCents, distributableAmountCents, differenceCents: distributableAmountCents - groupAmountCents - retainedAmountCents };
  }

  function evaluateContractFeeItemFields(group = {}, item = {}) {
    const validation = validateContractFeeFieldDefinitions(group.fieldDefinitions || []);
    if (!validation.ok) throw new Error(validation.errors.join('；'));
    const byId = new Map(validation.fields.map((field) => [field.id, field])); const resolved = {}; const resolving = new Set();
    function directValue(field) {
      const sourceKey = text(field.sourceKey);
      if (sourceKey && item[sourceKey] !== undefined) return numberValue(item[sourceKey]);
      return numberValue(item.customData?.[field.id]);
    }
    function expressionValue(expression) {
      if (expression.kind === 'constant') return Number(expression.value || 0);
      if (expression.kind === 'field') return fieldValue(expression.fieldId);
      const left = expressionValue(expression.left); const right = expressionValue(expression.right);
      if (expression.operator === 'add') return left + right;
      if (expression.operator === 'subtract') return left - right;
      if (expression.operator === 'multiply') return left * right;
      if (expression.operator === 'divide') {
        if (right === 0) throw new Error('计算公式不能除以零');
        return left / right;
      }
      throw new Error('计算公式包含不支持的运算');
    }
    function fieldValue(fieldId) {
      if (resolved[fieldId] !== undefined) return resolved[fieldId];
      const field = byId.get(fieldId); if (!field) throw new Error(`计算依据字段“${fieldId}”不存在`);
      if (resolving.has(fieldId)) throw new Error(`计算字段“${field.label}”存在循环引用`);
      resolving.add(fieldId);
      const value = field.type === 'calculated' ? expressionValue(field.formula) : directValue(field);
      resolving.delete(fieldId);
      if (!Number.isFinite(value)) throw new Error(`“${field.label}”的计算结果无效`);
      if (value < 0) throw new Error(`“${field.label}”的计算结果不能小于零`);
      resolved[fieldId] = value; return value;
    }
    validation.fields.filter((field) => field.type !== 'text').forEach((field) => fieldValue(field.id));
    return resolved;
  }

  function contractFeeOutputColumns(group = {}, { signatureDetail = false } = {}) {
    const imported = Array.isArray(group.outputTemplateSnapshot?.columns) ? structuredClone(group.outputTemplateSnapshot.columns) : [];
    if (imported.length) {
      if (signatureDetail && !imported.some((column) => text(column.fieldKey) === 'signature')) imported.push({ header: '签字/按手印', fieldKey: 'signature' });
      return imported;
    }
    const basisField = (group.fieldDefinitions || []).find((field) => text(field.id) === text(group.basisFieldId));
    const customFields = (group.fieldDefinitions || []).filter((field) => field.visibleInExport !== false && field.visibleInSignature !== false && !field.builtIn && text(field.id) !== text(group.basisFieldId));
    return [
      { header: '序号', fieldKey: 'sequence' }, { header: '组别', fieldKey: 'groupName' },
      { header: '户主姓名', fieldKey: 'householderName' }, { header: '收款人姓名', fieldKey: 'recipientName' },
      { header: basisField?.label || '计发依据', fieldKey: 'basis' },
      ...customFields.map((field) => ({ header: field.label, fieldKey: 'custom', customFieldId: field.id })),
      { header: '参考单价（元）', fieldKey: 'unitPrice' }, { header: '基础金额（元）', fieldKey: 'baseAmount' },
      { header: '尾差补入（元）', fieldKey: 'tailAmount' }, { header: '最终金额（元）', fieldKey: 'amount' },
      { header: '完整银行卡号', fieldKey: 'bankCard' }, { header: '开户行', fieldKey: 'bankName' },
      { header: '备注', fieldKey: 'notes' },
      ...(signatureDetail ? [{ header: '签字/按手印', fieldKey: 'signature' }] : []),
    ];
  }

  function contractFeeOutputValue(group = {}, item = {}, column = {}, index = 0) {
    let calculated = {};
    try { calculated = evaluateContractFeeItemFields(group, item); } catch (_error) { calculated = {}; }
    const fieldKey = text(column.fieldKey);
    if (fieldKey === 'sequence') return index + 1;
    if (fieldKey === 'groupName') return text(group.groupName);
    if (fieldKey === 'householderName' || fieldKey === 'name') return text(item.householderName || item.name);
    if (fieldKey === 'recipientName') return text(item.recipientName || item.name);
    if (fieldKey === 'population') return Number(item.population || 0);
    if (fieldKey === 'acreage') return Number(item.acreage || 0);
    if (fieldKey === 'basis') return calculated[group.basisFieldId] ?? item.basisValue ?? '';
    if (fieldKey === 'unitPrice') return Number(centsToYuan(group.referenceUnitPriceCents));
    if (fieldKey === 'baseAmount') return Number(centsToYuan(item.baseAmountCents));
    if (fieldKey === 'tailAmount') return Number(centsToYuan(item.tailAmountCents));
    if (fieldKey === 'amount') return Number(centsToYuan(item.finalAmountCents));
    if (fieldKey === 'bankCard') return text(item.bankCard);
    if (fieldKey === 'bankName') return text(item.bankName);
    if (fieldKey === 'notes') return text(item.notes);
    if (fieldKey === 'signature') return '';
    if (column.customFieldId) {
      const field = (group.fieldDefinitions || []).find((entry) => text(entry.id) === text(column.customFieldId));
      if (field?.type === 'calculated') return calculated[field.id] ?? '';
      if (field?.sourceKey) return item[field.sourceKey] ?? '';
      return item.customData?.[column.customFieldId] ?? '';
    }
    return item.sourceData?.[column.sourceKey] ?? item.customData?.[column.sourceKey] ?? '';
  }

  function participantWeight(item, group) {
    if (group.allocationType === 'fixed') return 0;
    const fieldId = text(group.basisFieldId) || (group.allocationType === 'acreage' ? 'acreage' : 'population');
    return Number(evaluateContractFeeItemFields(group, item)[fieldId] || 0);
  }

  function removeContractFeeField(group, fieldId) {
    const targetId = text(fieldId); const field = (group.fieldDefinitions || []).find((entry) => text(entry.id) === targetId);
    if (!field) return structuredClone(group);
    if (field.builtIn) throw new Error('基础字段不能删除，可以在输出设置中隐藏');
    const dependent = (group.fieldDefinitions || []).find((entry) => formulaFieldIds(entry.formula).has(targetId));
    if (dependent) throw new Error(`字段“${field.label}”正在被“${dependent.label}”引用，请先修改计算公式`);
    if (text(group.basisFieldId) === targetId) throw new Error('该字段正在作为计发依据，请先更换计发依据');
    const next = structuredClone(group); next.fieldDefinitions = next.fieldDefinitions.filter((entry) => text(entry.id) !== targetId);
    next.items.forEach((item) => { if (item.customData) delete item.customData[targetId]; });
    return next;
  }

  function recalculateContractFeeBatchGroup(group, { now = new Date() } = {}) {
    const next = structuredClone(group);
    const activeItems = next.items.filter((item) => item.active !== false);
    next.items.forEach((item) => { item.tailAmountCents = 0; if (item.active === false) { item.baseAmountCents = 0; item.automaticAmountCents = 0; item.finalAmountCents = 0; } });
    if (next.allocationType === 'fixed') {
      activeItems.forEach((item) => {
        item.automaticAmountCents = Number(item.fixedAmountCents || 0);
        item.baseAmountCents = item.automaticAmountCents;
        if (!item.manualAmount) item.finalAmountCents = item.baseAmountCents;
      });
      next.basisTotal = 0; next.actualBasisTotal = 0; next.basisDifference = 0; next.referenceUnitPriceCents = 0;
    } else {
      const manualTotal = activeItems.filter((item) => item.manualAmount).reduce((sum, item) => sum + Number(item.finalAmountCents || 0), 0);
      const automaticItems = activeItems.filter((item) => !item.manualAmount);
      const availableCents = Number(next.allocatedAmountCents || 0) - manualTotal;
      if (availableCents < 0) throw new Error(`${next.groupName}的手工调整金额超过本组应发金额`);
      const allWeights = new Map(activeItems.map((item) => [item.id, decimalToScaledInteger(participantWeight(item, next))]));
      const actualBasisScaled = activeItems.reduce((sum, item) => sum + allWeights.get(item.id), 0);
      const weights = new Map(automaticItems.map((item) => [item.id, decimalToScaledInteger(participantWeight(item, next))]));
      const totalWeightScaled = automaticItems.reduce((sum, item) => sum + weights.get(item.id), 0);
      if (automaticItems.length && totalWeightScaled <= 0) throw new Error(`${next.groupName}存在缺少计发依据数据的家庭`);
      const hasExpectedBasis = next.expectedBasisTotal !== null && next.expectedBasisTotal !== undefined && text(next.expectedBasisTotal) !== '';
      const expectedBasisScaled = hasExpectedBasis ? decimalToScaledInteger(next.expectedBasisTotal) : actualBasisScaled;
      const calculationBasisScaled = hasExpectedBasis && manualTotal === 0 ? expectedBasisScaled : totalWeightScaled;
      const referenceUnitPriceCents = calculationBasisScaled > 0 ? Math.floor((availableCents * CONTRACT_FEE_NUMBER_SCALE) / calculationBasisScaled) : 0;
      automaticItems.forEach((item) => {
        // 先把参考单价向下保留到分，再按家庭依据计算基础金额；尾差必须明确补入一户。
        item.basisValue = scaledIntegerToNumber(weights.get(item.id));
        item.automaticAmountCents = Math.floor((weights.get(item.id) * referenceUnitPriceCents) / CONTRACT_FEE_NUMBER_SCALE);
        item.baseAmountCents = item.automaticAmountCents; item.finalAmountCents = item.baseAmountCents;
      });
      next.basisTotal = scaledIntegerToNumber(actualBasisScaled); next.actualBasisTotal = next.basisTotal;
      next.basisDifference = scaledIntegerToNumber(actualBasisScaled - expectedBasisScaled);
      next.referenceUnitPriceCents = referenceUnitPriceCents;
    }
    const baseAmountTotalCents = activeItems.reduce((sum, item) => sum + Number(item.finalAmountCents || 0), 0);
    const tailDifferenceCents = Number(next.allocatedAmountCents || 0) - baseAmountTotalCents;
    const tailRecipient = activeItems.find((item) => text(item.id) === text(next.tailRecipientItemId));
    if (tailRecipient && tailDifferenceCents >= 0) {
      tailRecipient.tailAmountCents = tailDifferenceCents; tailRecipient.finalAmountCents += tailDifferenceCents;
    } else if (!tailRecipient) next.tailRecipientItemId = '';
    next.baseAmountTotalCents = baseAmountTotalCents;
    next.tailDifferenceCents = tailDifferenceCents;
    next.unallocatedCents = tailRecipient ? 0 : tailDifferenceCents;
    next.items.forEach((item) => { item.updatedAt = nowIso(now); });
    next.updatedAt = nowIso(now);
    return next;
  }

  function batchGroupFromPlan(group, { now = new Date(), id } = {}) {
    const items = (group.items || []).map((item, index) => ({
      ...structuredClone(item), id: `${id || text(group.id) || 'group'}-item-${index + 1}`,
      sourceItemId: text(item.id), active: item.active !== false, manualAmount: false,
      automaticAmountCents: 0, baseAmountCents: 0, tailAmountCents: 0, finalAmountCents: 0, adjustmentReason: '', exclusionReason: '',
    }));
    const tailRecipientItemId = items.find((item) => item.sourceItemId === text(group.tailRecipientItemId))?.id || '';
    const next = {
      id: id || `contract-fee-batch-group-${identifier('group', now instanceof Date ? now.getTime() : Date.now())}`,
      sourceGroupId: text(group.id), groupName: text(group.groupName), allocationType: text(group.allocationType),
      basisFieldId: text(group.basisFieldId), fieldDefinitions: structuredClone(group.fieldDefinitions || []),
      importMetadata: structuredClone(group.importMetadata || {}), outputColumns: structuredClone(group.outputColumns || {}),
      outputTemplateSnapshot: structuredClone(group.outputTemplateSnapshot || null), expectedBasisTotal: group.expectedBasisTotal ?? null,
      allocatedAmountCents: Number(group.allocatedAmountCents || 0), notes: text(group.notes), tailRecipientItemId, items,
    };
    return recalculateContractFeeBatchGroup(next, { now });
  }

  function createContractFeeDistributionBatch({ plan, batchDate, title = '', copyPlanChangesToBase = false, groupIds } = {}, { now = new Date(), id } = {}) {
    if(plan?.isTest)throw Error('测试项目不能生成正式发放清册，请建立正式项目后核对办理');
    if (!plan?.id) throw new Error('请选择承包费年度方案');
    const validation = validateContractFeeDistributionPlan(plan);
    if (!validation.ok) throw new Error(validation.errors.join('；'));
    if (groupIds) {
      const chosen = (plan.groups || []).filter(g => groupIds.includes(g.id));
      if (!chosen.length || chosen.length !== new Set(groupIds).size) throw new Error('请选择有效的来源组别');
      plan = { ...plan, groups: chosen, distributableAmountCents: chosen.reduce((n,g)=>n+g.allocatedAmountCents,0), retainedAmountCents:0, retainedReason:'' };
    }
    const batchId = id || identifier('contract-fee-distribution-batch', now instanceof Date ? now.getTime() : Date.now());
    return {
      id: batchId, planId: text(plan.id), projectId: text(plan.projectId), planSnapshot: structuredClone(plan), contractId: text(plan.contractId), year: text(plan.year), projectName: text(plan.projectName || plan.parcelName), parcelName: text(plan.projectName || plan.parcelName),
      title: text(title) || `${text(plan.year)} 年${text(plan.projectName || plan.parcelName)}承包费发放表`, batchDate: text(batchDate),
      distributableAmountCents: Number(plan.distributableAmountCents || 0), retainedAmountCents: Number(plan.retainedAmountCents || 0), retainedReason: text(plan.retainedReason),
      groups: (plan.groups || []).map((group, index) => batchGroupFromPlan(group, { now, id: `${batchId}-group-${index + 1}` })),
      status: 'draft', copyPlanChangesToBase: Boolean(copyPlanChangesToBase), duplicateResolutions: {}, createdAt: nowIso(now), updatedAt: nowIso(now),
    };
  }

  function summarizeContractFeeDistributionBatch(batch = {}) {
    const groups = (batch.groups || []).map((group) => {
      const activeItems = (group.items || []).filter((item) => item.active !== false);
      const finalAmountCents = activeItems.reduce((sum, item) => sum + Number(item.finalAmountCents || 0), 0);
      return { id: group.id, groupName: group.groupName, allocatedAmountCents: Number(group.allocatedAmountCents || 0), finalAmountCents, recipientCount: activeItems.length, basisTotal: Number(group.basisTotal || 0), actualBasisTotal: Number(group.actualBasisTotal ?? group.basisTotal ?? 0), expectedBasisTotal: group.expectedBasisTotal ?? null, basisDifference: Number(group.basisDifference || 0), referenceUnitPriceCents: Number(group.referenceUnitPriceCents || 0), baseAmountTotalCents: Number(group.baseAmountTotalCents || 0), tailDifferenceCents: Number(group.tailDifferenceCents || 0), unallocatedCents: Number(group.allocatedAmountCents || 0) - finalAmountCents };
    });
    const totalCents = groups.reduce((sum, group) => sum + group.finalAmountCents, 0);
    return { groups, totalCents, retainedAmountCents: Number(batch.retainedAmountCents || 0), distributableAmountCents: Number(batch.distributableAmountCents || 0), differenceCents: Number(batch.distributableAmountCents || 0) - Number(batch.retainedAmountCents || 0) - totalCents };
  }

  function contractFeePlanDuplicateRecipients(plan = {}) {
    const byRecipient = new Map();
    for (const group of plan.groups || []) for (const item of group.items || []) {
      if (item.active === false) continue;
      const key = text(item.householdId);
      if (!key) continue;
      const rows = byRecipient.get(key) || []; rows.push({ groupId: group.id, groupName: group.groupName, itemId: item.id, householdId: key, householderName: item.householderName, name: item.recipientName || item.name, personId: item.recipientPersonId || item.personId, idCard: item.idCard, bankCard: item.bankCard }); byRecipient.set(key, rows);
    }
    return [...byRecipient.values()].filter((rows) => rows.length > 1);
  }

  function contractFeeBatchDuplicateRecipients(batch = {}) { return contractFeePlanDuplicateRecipients(batch); }

  function setContractFeeBatchItemParticipation(batch, { groupId, itemId, participating, reason = '' } = {}, { now = new Date() } = {}) {
    const next = structuredClone(batch); const group = next.groups?.find((entry) => text(entry.id) === text(groupId));
    const item = group?.items?.find((entry) => text(entry.id) === text(itemId));
    if (!group || !item) throw new Error('未找到承包费收款人');
    item.active = Boolean(participating); item.removedAt = item.active ? null : nowIso(now); item.exclusionReason = item.active ? '' : text(reason); item.manualAmount = false; item.adjustmentReason = ''; group.tailRecipientItemId = '';
    const recalculated = recalculateContractFeeBatchGroup(group, { now });
    next.groups.splice(next.groups.indexOf(group), 1, recalculated); next.status = 'draft'; next.updatedAt = nowIso(now);
    return next;
  }

  function adjustContractFeeBatchItem(batch, { groupId, itemId, amount, reason } = {}, { now = new Date() } = {}) {
    if (!text(reason)) throw new Error('手工调整承包费金额必须填写原因');
    const next = structuredClone(batch); const group = next.groups?.find((entry) => text(entry.id) === text(groupId));
    const item = group?.items?.find((entry) => text(entry.id) === text(itemId));
    if (!group || !item || item.active === false) throw new Error('未找到本次参与发放的收款人');
    item.manualAmount = true; item.finalAmountCents = amountToCents(amount); item.adjustmentReason = text(reason); group.tailRecipientItemId = '';
    const recalculated = recalculateContractFeeBatchGroup(group, { now });
    next.groups.splice(next.groups.indexOf(group), 1, recalculated); next.status = 'draft'; next.updatedAt = nowIso(now);
    return next;
  }

  function assignContractFeeBatchGroupTail(batch, { groupId, itemId } = {}, { now = new Date() } = {}) {
    const next = structuredClone(batch); const group = next.groups?.find((entry) => text(entry.id) === text(groupId));
    const item = group?.items?.find((entry) => text(entry.id) === text(itemId) && entry.active !== false);
    if (!group || !item) throw new Error('请选择本次参与发放的家庭补入尾差');
    group.tailRecipientItemId = item.id;
    const recalculated = recalculateContractFeeBatchGroup(group, { now });
    next.groups.splice(next.groups.indexOf(group), 1, recalculated); next.status = 'draft'; next.updatedAt = nowIso(now);
    return next;
  }

  function validateContractFeeDistributionBatch(batch = {}) {
    const errors = [];
    if (!text(batch.batchDate)) errors.push('请填写实际发放日期');
    const summary = summarizeContractFeeDistributionBatch(batch);
    for (const group of summary.groups) if (group.unallocatedCents !== 0) errors.push(`${group.groupName}尚有${centsToYuan(Math.abs(group.unallocatedCents))}元${group.unallocatedCents > 0 ? '尾差待分配' : '超出应发金额'}`);
    for (const group of summary.groups) if (group.expectedBasisTotal !== null && Math.abs(group.basisDifference) > 0.0000001) errors.push(`${group.groupName}核定计发依据为${group.expectedBasisTotal}，明细合计为${group.actualBasisTotal.toFixed(2)}，相差${Math.abs(group.basisDifference).toFixed(2)}，请核对后再生成正式表格`);
    for (const group of batch.groups || []) for (const item of group.items || []) if (item.active !== false && item.manualAmount && !text(item.adjustmentReason)) errors.push(`${item.name}的手工调整缺少原因`);
    const duplicates = contractFeeBatchDuplicateRecipients(batch).filter((rows) => !batch.duplicateResolutions?.[rows.map((row) => row.itemId).sort().join('|')]);
    if (duplicates.length) errors.push(`发现 ${duplicates.length} 个家庭台账编号重复，需人工确认`);
    if (summary.differenceCents !== 0) errors.push('居民发放金额与本年度可分配金额不一致');
    return { ok: errors.length === 0, errors, duplicates, ...summary };
  }

  function copyContractFeeDistributionPlan(plan, { year, now = new Date(), id } = {}) {
    const copied = structuredClone(plan); copied.id = id || identifier('contract-fee-plan', now instanceof Date ? now.getTime() : Date.now()); copied.year = text(year) || text(plan.year);
    copied.projectId = text(plan.projectId) || `contract-fee-project-${text(plan.id)}`; copied.projectName = text(plan.projectName || plan.parcelName); copied.parcelName = copied.projectName;
    copied.copiedFromPlanId = text(plan.id); copied.groups = (copied.groups || []).map((group, index) => ({ ...group, id: `${copied.id}-group-${index + 1}`, items: (group.items || []).map((item, itemIndex) => ({ ...item, id: `${copied.id}-group-${index + 1}-item-${itemIndex + 1}`, householdId: text(item.householdId) || `household-${text(item.id)}`, createdAt: nowIso(now), updatedAt: nowIso(now) })), createdAt: nowIso(now), updatedAt: nowIso(now) }));
    copied.createdAt = nowIso(now); copied.updatedAt = nowIso(now); return copied;
  }

  const DEFAULT_DISBURSEMENT_CATEGORIES = Object.freeze([
    { code: 'contract_fee', name: '承包费', groupExport: true, contractOptional: true, entryMode: 'project' },
    { code: 'subsidy', name: '补贴', groupExport: true, contractOptional: false, entryMode: 'ledger' },
    { code: 'salary', name: '固定工资', groupExport: false, contractOptional: false, entryMode: 'recurring' },
    { code: 'casual_labor', name: '杂工工资', groupExport: false, contractOptional: false, entryMode: 'manual' },
    { code: 'public_service_salary', name: '公共服务运行人员工资', groupExport: false, contractOptional: false, entryMode: 'recurring' },
  ]);

  function defaultDisbursementCategories() { return DEFAULT_DISBURSEMENT_CATEGORIES.map((item) => ({ ...item, id: `category-${item.code}`, builtIn: true, active: true })); }
  function normalizeDisbursementCollections(database) {
    if (!Array.isArray(database.disbursementCategories) || !database.disbursementCategories.length) database.disbursementCategories = defaultDisbursementCategories();
    if (!Array.isArray(database.disbursementBatches)) database.disbursementBatches = [];
    if (!Array.isArray(database.disbursementRecycleBin)) database.disbursementRecycleBin = [];
    const storedTemplates = Array.isArray(database.disbursementTemplates) ? database.disbursementTemplates : [];
    const storedByKey = new Map(storedTemplates.map((item) => [text(item?.key), item]));
    database.disbursementTemplates = [
      ...defaultDisbursementTemplates().map((template) => ({ ...template, ...(storedByKey.get(template.key) || {}), id: template.id, key: template.key, builtIn: true, fields: normalizeTemplateFields(storedByKey.get(template.key)?.fields || template.fields) })),
      ...storedTemplates.filter((template) => !DEFAULT_DISBURSEMENT_TEMPLATES.some((defaultTemplate) => defaultTemplate.key === text(template?.key))).map((template) => normalizeDisbursementTemplate(template, { id: template.id || undefined })),
    ];
    return database;
  }
  function createDisbursementCategory(value, { now = new Date(), id } = {}) {
    if (!text(value?.name)) throw new Error('请填写资金类别名称');
    return { id: id || identifier('disbursement-category', now instanceof Date ? now.getTime() : Date.now()), code: text(value.code) || `custom-${Date.now()}`, name: text(value.name), groupExport: Boolean(value.groupExport), contractOptional: Boolean(value.contractOptional), entryMode: text(value.entryMode) === 'recurring' ? 'recurring' : 'manual', builtIn: false, active: value.active !== false, createdAt: nowIso(now), updatedAt: nowIso(now) };
  }
  function disbursementItem(value, personnel = [], { now = new Date(), id, business } = {}) {
    const person = personnel.find((item) => personId(item) === text(value.personId));
    const name = person ? personName(person) : text(value.name);
    if (!name) throw new Error('每一笔发放都必须填写收款人');
    const amountCents = amountToCents(value.amount);
    if (amountCents < 0) throw new Error('发放金额不能小于零');
    return { id: id || identifier('disbursement-item', now instanceof Date ? now.getTime() : Date.now()), personId: person ? personId(person) : '', recipientKind: person ? 'resident' : 'temporary', name, groupName: person ? personGroup(person) : text(value.groupName), idCard: normalizedIdCard(value.idCard || value.id_card), phone: normalizedPhone(value.phone || value.mobile), bankName: text(value.bankName || value.bank), bankCard: person ? (normalizeBankCard(value.bankCard) || defaultBankCard(person, business)) : normalizeBankCard(value.bankCard), amountCents, paymentStatus: text(value.paymentStatus) || 'pending', paymentNote: text(value.paymentNote), createdAt: nowIso(now), updatedAt: nowIso(now) };
  }
  function createDisbursementBatch(value, { personnel = [], now = new Date(), id } = {}) {
    if (!text(value?.categoryId) || !text(value?.categoryName)) throw new Error('请选择资金类别');
    if (!text(value?.period)) throw new Error('请填写发放期间');
    const items = (value.items || []).map((item, index) => disbursementItem(item, personnel, { now, business:value, id: `${id || identifier('disbursement-batch', now instanceof Date ? now.getTime() : Date.now())}-item-${index + 1}` }));
    if (!items.length) throw new Error('请至少添加一名收款人');
    const directPaid = Boolean(value.directPaid);
    if (directPaid && !text(value.directPaymentReason)) throw new Error('直接登记为已发放时必须填写经办说明');
    const batchId = id || identifier('disbursement-batch', now instanceof Date ? now.getTime() : Date.now());
    return { id: batchId, categoryId: text(value.categoryId), categoryName: text(value.categoryName), period: text(value.period), batchDate: text(value.batchDate), contractId: text(value.contractId), status: directPaid ? 'completed' : 'draft', directPaymentReason: text(value.directPaymentReason), isTest: Boolean(value.isTest), items: items.map((item, index) => ({ ...item, id: `${batchId}-item-${index + 1}`, paymentStatus: directPaid ? 'paid' : item.paymentStatus, paidAt: directPaid ? nowIso(now) : null })), attachments: Array.isArray(value.attachments) ? value.attachments : [], notes: text(value.notes), createdAt: nowIso(now), updatedAt: nowIso(now), reviewedAt: null, completedAt: directPaid ? nowIso(now) : null };
  }
  function summarizeDisbursementBatch(batch) { return { totalCents: (batch?.items || []).reduce((sum, item) => sum + Number(item.amountCents || 0), 0), recipientCount: (batch?.items || []).length, paidCount: (batch?.items || []).filter((item) => item.paymentStatus === 'paid').length }; }
  function reviewDisbursementBatch(batch, { now = new Date() } = {}) { if (!batch?.items?.length) throw new Error('批次没有收款明细'); return { ...structuredClone(batch), status: 'reviewed', reviewedAt: nowIso(now), updatedAt: nowIso(now) }; }
  function markDisbursementBatchPaid(batch, { now = new Date(), note = '' } = {}) { if (!['reviewed', 'draft', 'prepared', 'printed'].includes(batch.status)) throw new Error('该批次当前不能登记发放'); const next = structuredClone(batch); next.items.forEach((item) => { item.paymentStatus = 'paid'; item.paidAt = nowIso(now); item.paymentNote = text(note) || item.paymentNote; }); next.status = 'completed'; next.completedAt = nowIso(now); next.updatedAt = nowIso(now); return next; }
  function summarizeDisbursementDashboard(batches = []) {
    const totalsByCategory = {}; let totalCents = 0; let pendingReview = 0; let completed = 0; let testCount = 0;
    for (const batch of batches) {
      // 演示和试录数据保留在系统中方便核对，但不得进入正式金额与批次数统计。
      if (batch?.isTest) { testCount += 1; continue; }
      const total = summarizeDisbursementBatch(batch).totalCents;
      totalCents += total;
      totalsByCategory[batch.categoryName || '未分类'] = (totalsByCategory[batch.categoryName || '未分类'] || 0) + total;
      if (batch.status !== 'completed') pendingReview += 1;
      if (batch.status === 'completed') completed += 1;
    }
    return { totalCents, pendingReview, completed, totalsByCategory, testCount };
  }

  function recycleDisbursementBatch(batch, { now = new Date(), reason = '' } = {}) {
    if (!batch?.id) throw new Error('未找到要清理的发放批次');
    return { ...structuredClone(batch), recycleInfo: { recycledAt: nowIso(now), reason: text(reason), previousStatus: text(batch.status) || 'draft' } };
  }

  function restoreDisbursementBatch(batch, { now = new Date() } = {}) {
    if (!batch?.recycleInfo) throw new Error('该批次不在回收站中');
    const next = structuredClone(batch); next.status = text(next.recycleInfo.previousStatus) || 'draft'; delete next.recycleInfo; next.updatedAt = nowIso(now); return next;
  }

  function copyDisbursementBatch(batch, personnel = [], { now = new Date(), id } = {}) {
    if (!batch?.items?.length) throw new Error('该批次没有可复制的发放明细');
    const batchId = id || identifier('disbursement-batch-copy', now instanceof Date ? now.getTime() : Date.now());
    const next = structuredClone(batch); next.id = batchId; next.copiedFromBatchId = text(batch.id); next.status = 'draft'; next.preparedAt = null; next.printedAt = null; next.reviewedAt = null; next.completedAt = null; next.createdAt = nowIso(now); next.updatedAt = nowIso(now); delete next.recycleInfo;
    next.items = next.items.map((item, index) => {
      const person = (personnel || []).find((entry) => personId(entry) === text(item.personId));
      const bankCard = normalizeBankCard(item.bankCard) || (person ? defaultBankCard(person,batch) : '');
      return { ...item, id: `${batchId}-item-${index + 1}`, name: person ? personName(person) : item.name, groupName: person ? personGroup(person) : item.groupName, bankCard, paymentStatus: 'pending', paidAt: null, paymentNote: '', residentSnapshot: person ? { personId: personId(person), name: personName(person), groupName: personGroup(person), bankCard } : item.residentSnapshot, createdAt: nowIso(now), updatedAt: nowIso(now) };
    });
    if (next.visualLayout) {
      const ids = new Map(batch.items.map((item, index) => [item.id, next.items[index].id]));
      next.visualLayout.heights = Object.fromEntries(Object.entries(next.visualLayout.heights || {}).map(([key, value]) => [ids.get(key) || key, value]));
      next.visualLayout.cells = Object.fromEntries(Object.entries(next.visualLayout.cells || {}).map(([key, value]) => {
        const original = [...ids.keys()].find((itemId) => key.startsWith(`${itemId}:`));
        return [original ? `${ids.get(original)}${key.slice(original.length)}` : key, value];
      }));
    }
    delete next.workbenchDraft;
    delete next.duplicatePaymentReviews; // Each new batch requires its own duplicate-payment review.
    next.residentSyncDecisions = {}; next.residentSyncResults = []; return next;
  }

  function disbursementBatchIssues(batch, personnel = []) {
    const issues = [];
    const seen = new Set();
    for (const item of batch?.items || []) {
      const key = `${text(item.name)}|${text(item.groupName)}`;
      if (seen.has(key)) issues.push({ type: 'duplicate', itemId: item.id, message: `${item.name}在本批次重复出现` }); else seen.add(key);
      if (!normalizeBankCard(item.bankCard)) issues.push({ type: 'missing-bank-card', itemId: item.id, message: `${item.name}缺少银行卡号` });
      if (Number(item.amountCents) !== Number(item.automaticAmountCents ?? item.amountCents) && text(item.adjustmentReason)) issues.push({ type: 'adjusted-amount', itemId: item.id, message: `${item.name}已手动调整金额` });
      const candidates = disbursementResidentCandidates(item, personnel);
      if (!text(item.personId) && candidates.length > 1) issues.push({ type: 'ambiguous-person', itemId: item.id, message: `${item.name}存在重名居民，待人工确认` });
      const person = (personnel || []).find((entry) => personId(entry) === text(item.personId));
      if (person && normalizeBankCard(item.bankCard) && defaultBankCard(person) && normalizeBankCard(item.bankCard) !== defaultBankCard(person)) issues.push({ type: 'updated-bank-card', itemId: item.id, message: `${item.name}的银行卡与居民档案不同` });
    }
    return issues;
  }

  function disbursementBatchSyncStatus(batch, personnel = []) {
    if (Array.isArray(batch?.residentSyncResults) && batch.residentSyncResults.length >= (batch?.items || []).length) return { code: 'synced', label: '已同步', count: 0 };
    const plan = disbursementResidentSyncPlan(batch, personnel);
    const manual = plan.filter((item) => ['manual', 'missing'].includes(item.status));
    return manual.length ? { code: 'manual', label: '待人工确认', count: manual.length } : { code: 'pending', label: `待同步 ${plan.length} 人`, count: plan.length };
  }

  const DISBURSEMENT_TEMPLATE_KEYS = Object.freeze({ positionSalary: 'position_salary', publicService: 'public_service', casualLabor: 'casual_labor', contractFee: 'contract_fee' });

  const DEFAULT_DISBURSEMENT_TEMPLATES = Object.freeze([
    { id: 'template-position-salary', key: 'position_salary', name: '岗位工资 / 补贴', categoryCode: 'salary', builtIn: true, paper: 'A5', rowsPerPage: 10, title: '工资结算单', description: '村组干部、党小组长、监督委员；月标准 × 月数', fields: ['职务', '月份', '月标准', '扣除款', '实发金额'] },
    { id: 'template-public-service', key: 'public_service', name: '公共服务人员报酬', categoryCode: 'public_service_salary', builtIn: true, paper: 'A5', rowsPerPage: 10, title: '农村公共服务运行维护人员报酬发放表', description: '负责区域、银行卡号和报酬金额', fields: ['负责区域', '实发金额'] },
    { id: 'template-casual-labor', key: 'casual_labor', name: '杂工补贴', categoryCode: 'casual_labor', builtIn: true, paper: 'A5', rowsPerPage: 10, title: '村级务工补贴发放表', description: '用工日期、事项、工日 × 单价', fields: ['用工日期', '用工事项', '工日', '单价', '实发金额'] },
    { id: 'template-contract-fee', key: 'contract_fee', name: '承包费', categoryCode: 'contract_fee', builtIn: true, paper: 'A4', rowsPerPage: 20, title: '土地租金发放明细', description: '按人口或地亩数核算的承包费明细', fields: ['姓名', '人口/亩数', '单价', '金额', '银行卡号'] },
  ]);

  function defaultDisbursementTemplates() {
    return DEFAULT_DISBURSEMENT_TEMPLATES.map((template) => ({ ...structuredClone(template), active: true, createdAt: null, updatedAt: null }));
  }

  function normalizeTemplateFields(fields) {
    const values = Array.isArray(fields) ? fields : text(fields).split(/[、，,\n]/u);
    return [...new Set(values.map((value) => text(typeof value === 'string' ? value : value?.label)).filter(Boolean))];
  }

  function templateFieldKey(value, index = 0) {
    const source = text(typeof value === 'string' ? value : value?.key || value?.label);
    return text(source.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/gu, '_').replace(/^_+|_+$/gu, '')) || `field_${index + 1}`;
  }

  function normalizeTemplateColumns(value) {
    const source = Array.isArray(value?.columns) && value.columns.length ? value.columns : (Array.isArray(value?.fields) ? value.fields : text(value?.fields).split(/[、，,\n]/u));
    const seen = new Set();
    return source.map((field, index) => {
      const label = text(typeof field === 'string' ? field : field?.label || field?.key);
      if (!label) return null;
      let key = templateFieldKey(field, index); let suffix = 2;
      while (seen.has(key)) { key = `${templateFieldKey(field, index)}_${suffix}`; suffix += 1; }
      seen.add(key);
      const sourceType = text(typeof field === 'string' ? '' : field?.source) || 'manual';
      return {
        key, label, source: ['resident', 'batch', 'manual', 'calculation'].includes(sourceType) ? sourceType : 'manual',
        residentField: text(typeof field === 'string' ? '' : field?.residentField), calculation: text(typeof field === 'string' ? '' : field?.calculation),
        width: Math.max(60, Math.min(360, Math.round(numberValue(typeof field === 'string' ? 120 : field?.width || 120) || 120))), visible: typeof field === 'string' ? true : field?.visible !== false,
      };
    }).filter(Boolean);
  }

  function normalizeDisbursementTemplate(value, { now = new Date(), id } = {}) {
    const name = text(value?.name);
    if (!name) throw new Error('请填写发放模板名称');
    const paper = text(value?.paper || 'A5').toUpperCase();
    if (!['A4', 'A5'].includes(paper)) throw new Error('打印纸张仅支持 A4 或 A5');
    const rowsPerPage = Math.max(1, Math.min(100, Math.round(numberValue(value?.rowsPerPage || (paper === 'A5' ? 10 : 20)) || 10)));
    const fields = normalizeTemplateFields(value?.fields);
    if (!fields.length) throw new Error('请至少保留一个自定义字段');
    return {
      id: id || text(value?.id) || identifier('disbursement-template', now instanceof Date ? now.getTime() : Date.now()),
      key: text(value?.key) || `custom_${Date.now()}`,
      name, categoryCode: text(value?.categoryCode), builtIn: Boolean(value?.builtIn), active: value?.active !== false,
      paper, rowsPerPage, title: text(value?.title) || name, description: text(value?.description), fields,
      columns: normalizeTemplateColumns(value), orientation: text(value?.orientation || 'portrait') === 'landscape' ? 'landscape' : 'portrait',
      showBankCard: value?.showBankCard !== false, showSigners: value?.showSigners !== false,
      previewLayout: value?.previewLayout && typeof value.previewLayout === 'object' ? structuredClone(value.previewLayout) : {},
      visualLayout: value?.visualLayout && typeof value.visualLayout === 'object' ? structuredClone(value.visualLayout) : {},
      workbenchKind: text(value?.workbenchKind),
      workbenchPrintSettings: value?.workbenchPrintSettings ? normalizeTemplatePrintSettings(value.workbenchPrintSettings) : undefined,
      createdAt: text(value?.createdAt) || nowIso(now), updatedAt: nowIso(now),
    };
  }

  function createDisbursementTemplate(value, options = {}) { return normalizeDisbursementTemplate({ ...value, builtIn: false }, options); }

  function normalizeProfile(value, personnel = [], { now = new Date(), id } = {}) {
    const person = personnel.find((item) => personId(item) === text(value.personId));
    const name = person ? personName(person) : text(value.name);
    if (!name) throw new Error('请填写人员姓名');
    const templateKey = text(value.templateKey) || DISBURSEMENT_TEMPLATE_KEYS.positionSalary;
    if (!text(value.categoryId) && ![DISBURSEMENT_TEMPLATE_KEYS.positionSalary, DISBURSEMENT_TEMPLATE_KEYS.publicService].includes(templateKey)) throw new Error('未指定发放类别的旧名单仅支持岗位工资或公共服务人员');
    return {
      id: id || identifier('disbursement-profile', now instanceof Date ? now.getTime() : Date.now()), templateKey, categoryId: text(value.categoryId),
      personId: person ? personId(person) : text(value.personId), name, groupName: person ? personGroup(person) : text(value.groupName),
      role: text(value.role), responsibilityArea: text(value.responsibilityArea), bankCard: person ? (normalizeBankCard(value.bankCard) || defaultBankCard(person, templateKey)) : normalizeBankCard(value.bankCard),
      standardCents: amountToCents(value.standard), active: value.active !== false, notes: text(value.notes),
      createdAt: nowIso(now), updatedAt: nowIso(now),
    };
  }

  function templateItem(value, personnel = [], templateKey, { now = new Date(), id, business } = {}) {
    const person = personnel.find((item) => personId(item) === text(value.personId));
    // 承包费台账已经用家庭编号和来源明细编号锁定每一户。同一个收款人可以
    // 代多个家庭收款，这些行必须分别保留，不能再按收款人同名误判为重复。
    const sameNamePeople = !person && !text(value.contractFeeSourceItemId) && text(value.name) ? personnel.filter((item) => personName(item) === text(value.name)) : [];
    if (sameNamePeople.length > 1) throw new Error(`${text(value.name)}在居民档案中有重名，请按组别和证件或银行卡尾号手工确认具体人员`);
    const name = person ? personName(person) : text(value.name);
    if (!name) throw new Error('每一笔发放都必须填写收款人');
    const unitPriceCents = amountToCents(value.unitPrice || value.standard || 0);
    const quantity = numberValue(value.quantity || value.months || value.workDays || 0);
    const deductionsCents = amountToCents(value.deductions || 0);
    let calculatedAmountCents = amountToCents(value.amount || value.finalAmount || 0);
    if (templateKey === DISBURSEMENT_TEMPLATE_KEYS.positionSalary || templateKey === DISBURSEMENT_TEMPLATE_KEYS.casualLabor) calculatedAmountCents = Math.round(quantity * unitPriceCents);
    if (templateKey === DISBURSEMENT_TEMPLATE_KEYS.publicService && !calculatedAmountCents) calculatedAmountCents = unitPriceCents;
    const automaticAmountCents = calculatedAmountCents - deductionsCents;
    const finalAmountCents = value.finalAmount === undefined || text(value.finalAmount) === '' ? automaticAmountCents : amountToCents(value.finalAmount);
    if (finalAmountCents < 0) throw new Error(`${name}的实发金额不能小于零`);
    if (value.finalAmount !== undefined && text(value.finalAmount) !== '' && finalAmountCents !== automaticAmountCents && !text(value.adjustmentReason)) throw new Error(`${name}的实发金额已手工调整，请填写调整原因`);
    return {
      id: id || identifier('template-item', now instanceof Date ? now.getTime() : Date.now()), personId: person ? personId(person) : text(value.personId),
      recipientKind: person ? 'resident' : 'temporary', name, groupName: text(value.groupName) || (person ? personGroup(person) : ''), groupUsage: text(value.groupUsage) || 'business', ...locations().groups(value),
      // Imported Excel details may contain an ID card before a resident is chosen.
      // Keep it with the draft so the completion step can match the resident safely.
      idCard: normalizedIdCard(value.idCard || value.id_card), phone: normalizedPhone(value.phone || value.mobile), bankName: text(value.bankName || value.bank),
      role: text(value.role), responsibilityArea: text(value.responsibilityArea), workDate: text(value.workDate), workItem: text(value.workItem),
      bankCard: person ? (normalizeBankCard(value.bankCard) || defaultBankCard(person, business||templateKey)) : normalizeBankCard(value.bankCard),
      unitPriceCents, quantity, deductionsCents, calculatedAmountCents, automaticAmountCents, amountCents: finalAmountCents,
      adjustmentReason: text(value.adjustmentReason), residentSnapshot: person ? { personId: personId(person), name, groupName: personGroup(person), bankCard: normalizeBankCard(value.bankCard) || defaultBankCard(person, business||templateKey) } : null,
      customData: value.customData && typeof value.customData === 'object' ? structuredClone(value.customData) : {},
      contractFeeSourceItemId: text(value.contractFeeSourceItemId), householdId: text(value.householdId), householderName: text(value.householderName),
      contractFeeBaseAmountCents: Number(value.contractFeeBaseAmountCents || 0), contractFeeTailAmountCents: Number(value.contractFeeTailAmountCents || 0),
      paymentStatus: text(value.paymentStatus) || 'pending', paymentNote: text(value.paymentNote), remark: text(value.remark), createdAt: nowIso(now), updatedAt: nowIso(now),
    };
  }

  function normalizePrintMargins(value = {}) {
    const clamp = (input, fallback) => {
      const raw = text(input);
      return Math.max(0, Math.min(40, Math.round(raw === '' ? fallback : numberValue(input))));
    };
    return {
      top: clamp(value.top, 12), bottom: clamp(value.bottom, 12),
      left: clamp(value.left, 12), right: clamp(value.right, 12),
    };
  }

  function normalizeTemplatePrintSettings(value = {}, templateKey = '') {
    const paper = text(value.paper || (templateKey === DISBURSEMENT_TEMPLATE_KEYS.contractFee ? 'A4' : 'A5')).toUpperCase();
    return {
      paper: ['A4', 'A5'].includes(paper) ? paper : 'A5',
      orientation: text(value.orientation) === 'landscape' ? 'landscape' : 'portrait',
      paginationMode:['auto','manual'].includes(value.paginationMode)?value.paginationMode:paper==='A4'?'auto':'manual',
      rowsPerPage: Math.max(1, Math.min(100, Math.round(numberValue(value.rowsPerPage || (paper === 'A4' ? 20 : 10)) || 10))),
      margins: normalizePrintMargins(value.margins),
    };
  }

  function createTemplateDisbursementBatch(value, { personnel = [], now = new Date(), id } = {}) {
    const templateKey = text(value.templateKey);
    if (!Object.values(DISBURSEMENT_TEMPLATE_KEYS).includes(templateKey) && !text(value.templateId)) throw new Error('请选择发放模板');
    const batchId = id || identifier('template-disbursement-batch', now instanceof Date ? now.getTime() : Date.now());
    const items = (value.items || []).map((item, index) => templateItem(item, personnel, templateKey, { now, business:value, id: `${batchId}-item-${index + 1}` }));
    if (!items.length) throw new Error('请至少添加一名收款人');
    return {
      id: batchId, categoryId: text(value.categoryId), categoryName: text(value.categoryName), templateKey, period: text(value.period), batchDate: text(value.batchDate),
      templateId: text(value.templateId), templateSnapshot: value.templateSnapshot ? structuredClone(value.templateSnapshot) : null,
      printSettings: normalizeTemplatePrintSettings({ ...value.printSettings, paper: value.printSettings?.paper || value.paper, rowsPerPage: value.printSettings?.rowsPerPage || value.rowsPerPage, orientation: value.printSettings?.orientation || value.orientation }, templateKey),
      title: text(value.title), villageName: text(value.villageName), unitName: text(value.unitName), signers: { approver: text(value.approver), maker: text(value.maker), handler: text(value.handler) },
      status: 'draft', isTest: Boolean(value.isTest), items, notes: text(value.notes), createdAt: nowIso(now), updatedAt: nowIso(now), preparedAt: null, printedAt: null, reviewedAt: null, completedAt: null,
    };
  }

  function prepareTemplateDisbursementBatch(batch, { now = new Date() } = {}) {
    if (batch?.workbenchDraft?.ready === false) throw new Error('草稿尚未填写完整，请先核对编辑表');
    if (!batch?.items?.length) throw new Error('批次没有发放明细');
    return { ...structuredClone(batch), status: 'prepared', preparedAt: nowIso(now), updatedAt: nowIso(now) };
  }

  function markTemplateDisbursementPrinted(batch, { now = new Date() } = {}) {
    if (batch?.workbenchDraft?.ready === false) throw new Error('草稿尚未填写完整，不能打印');
    if (!['draft', 'prepared', 'printed'].includes(text(batch?.status))) throw new Error('该批次当前不能打印');
    return { ...structuredClone(batch), status: 'printed', printedAt: nowIso(now), updatedAt: nowIso(now) };
  }

  function disbursementResidentCandidates(item, personnel = []) {
    const idCard = normalizedIdCard(item?.idCard || item?.id_card || item?.residentSnapshot?.idCard);
    const name = text(item?.name); const groupName = text(item?.groupName);
    const seen = new Set(); const candidates = [];
    const add = (person, reason) => {
      const id = personId(person); if (!id || seen.has(id)) return;
      seen.add(id); candidates.push({ person, personId: id, reason });
    };
    if (idCard) personnel.filter((person) => normalizedIdCard(person?.id_card || person?.idCard) === idCard).forEach((person) => add(person, '身份证号一致'));
    if (name && groupName) personnel.filter((person) => personName(person) === name && personGroup(person) === groupName).forEach((person) => add(person, '同组同名'));
    if (name) personnel.filter((person) => personName(person) === name).forEach((person) => add(person, '同名待确认'));
    return candidates;
  }

  function disbursementResidentSyncPlan(batch, personnel = [], resolutions = {}) {
    const resolver=residentMatcher()?.resolver(personnel,personId);
    return (batch?.items || []).map((item) => {
      const rowId = text(item.id); const resolution = resolutions[rowId] || {}; const candidateId = text(resolution.personId || item.personId);
      const candidates = disbursementResidentCandidates(item, personnel);
      const createNew = candidateId === '__new__';
      if (createNew) {
        if (!text(item.name)) return { itemId: rowId, status: 'missing', reason: '缺少姓名，不能新建居民档案', candidates, item };
        return { itemId: rowId, status: 'create', reason: '操作员确认新增居民档案，身份证号可后续补充', candidates, item };
      }
      const explicitPerson = personnel.find((entry) => personId(entry) === candidateId);
      const idCardMatch = candidates.find((candidate) => candidate.reason === '身份证号一致')?.person || null;
      const automatic=resolver?.match({...item,personId:candidateId});
      if(automatic?.status==='manual')return {itemId:rowId,status:'manual',reason:automatic.reason,candidates:automatic.candidates,item};
      const person = automatic?.person || explicitPerson || idCardMatch;
      if (!person) {
        if (!text(item.name)) return { itemId: rowId, status: 'missing', reason: '缺少姓名，不能新建居民档案', candidates, item };
        if (candidates.length&&!automatic) return { itemId: rowId, status: 'manual', reason: '存在同名居民，请确认关联已有档案或新增居民', candidates, item };
        return { itemId: rowId, status: 'create', reason: '未找到居民档案，将在发放完成时新增；身份证号可后续补充', candidates, item };
      }
      const incomingCard = normalizeBankCard(item.bankCard); const existingCard = defaultBankCard(person,batch)||defaultBankCard(person);
      const requested = text(resolution.bankCardDecision);
      const decision = requested === 'sync' ? 'default' : (requested || (incomingCard && !existingCard ? 'default' : incomingCard&&existingCard&&incomingCard!==existingCard?'add':''));
      if (incomingCard && existingCard && incomingCard !== existingCard && !['once', 'add', 'default'].includes(decision)) return { itemId: rowId, status: 'manual', reason: '银行卡与居民默认卡不同，请选择仅本次使用、新增为备用卡或设为默认卡', personId: personId(person), person, item };
      const status = incomingCard && existingCard && incomingCard !== existingCard ? (decision === 'default' ? 'update-default-card' : (decision === 'add' ? 'add-backup-card' : 'once-only')) : 'matched';
      return { itemId: rowId, status, personId: personId(person), person, item, bankCardDecision: decision || 'default' };
    });
  }

  function disbursementResidentHistory(batch, item, now) {
    return {
      id: `disbursement-source-${text(batch?.id)}-${text(item?.id)}`,
      sourceType: 'disbursement', batchId: text(batch?.id), recordId: text(item?.id), categoryName: text(batch?.categoryName), bankCard: normalizeBankCard(item?.bankCard),
      templateKey: text(batch?.templateKey), period: text(batch?.period), batchDate: text(batch?.batchDate), groupName: text(item?.groupName),
      amountCents: Number(item?.amountCents || 0), paymentStatus: text(item?.paymentStatus) || 'pending', workDate: text(item?.workDate), workItem: text(item?.workItem), role: text(item?.role), responsibilityArea: text(item?.responsibilityArea), remark: text(item?.remark), importedAt: nowIso(now),
    };
  }

  function appendDisbursementResidentHistory(person, history) {
    const records = Array.isArray(person.disbursementHistory) ? person.disbursementHistory : [];
    const index = records.findIndex((item) => text(item.batchId) === text(history.batchId) && text(item.recordId) === text(history.recordId));
    if (index >= 0) records.splice(index, 1, { ...records[index], ...history }); else records.push(history);
    person.disbursementHistory = records;
    const sources = Array.isArray(person.importSources) ? person.importSources : [];
    const source = { ...history, sourceType: 'disbursement_import' };
    const sourceIndex = sources.findIndex((item) => text(item.batchId) === text(history.batchId) && text(item.recordId) === text(history.recordId));
    if (sourceIndex >= 0) sources.splice(sourceIndex, 1, { ...sources[sourceIndex], ...source }); else sources.push(source);
    person.importSources = sources;
  }

  function disbursementResidentImportPlan(batch, personnel = [], resolutions = {}) {
    return (batch?.items || []).map((item) => {
      const resolution = resolutions[text(item.id)] || {};
      const selectedId = text(resolution.personId || item.personId);
      const candidates = disbursementResidentCandidates(item, personnel);
      const person = (personnel || []).find((entry) => personId(entry) === selectedId) || (candidates.length === 1 ? candidates[0].person : null);
      const idCard = normalizedIdCard(item.idCard);
      if (!person) {
        if (candidates.length > 1) return { itemId: item.id, status: 'manual', reason: '存在重名或多个居民候选，必须人工确认', candidates, item };
        if (!idCard) return { itemId: item.id, status: 'manual', reason: '缺少身份证号，不能自动新建居民档案', candidates, item };
        if (!text(item.name)) return { itemId: item.id, status: 'manual', reason: '缺少姓名，不能新建居民档案', candidates, item };
        return { itemId: item.id, status: 'create', reason: '未找到同身份证居民，将新建档案', item };
      }
      const conflicts = [];
      const compare = (field, existing, incoming) => { if (text(existing) && text(incoming) && text(existing) !== text(incoming)) conflicts.push({ field, residentValue: text(existing), disbursementValue: text(incoming) }); };
      compare('姓名', personName(person), item.name);
      const incomingGroups = locations().groups(item);
      const existingGroups = locations().groups(person);
      for (const definition of locations().policy.groupUsages.filter((entry) => entry.key !== 'business')) {
        compare(definition.label, existingGroups[definition.field], incomingGroups[definition.field]);
      }
      const existingId = normalizedIdCard(person.id_card || person.idCard); if (existingId && idCard && existingId !== idCard) conflicts.push({ field: '身份证号', residentValue: existingId, disbursementValue: idCard });
      compare('手机号', residentPhone(person), normalizedPhone(item.phone));
      const incomingCard = normalizeBankCard(item.bankCard); const cards = bankAccounts(person); const hasIncomingCard = incomingCard && cards.some((account) => normalizeBankCard(account.cardNumber) === incomingCard);
      if (incomingCard && cards.length && !hasIncomingCard) conflicts.push({ field: '银行卡号', residentValue: cards.map((account) => normalizeBankCard(account.cardNumber)).join('、'), disbursementValue: incomingCard });
      compare('开户行', residentBankName(person, incomingCard), item.bankName);
      if (conflicts.length && !['keep', 'adopt'].includes(text(resolution.conflictResolution))) return { itemId: item.id, status: 'manual', reason: conflicts.map((entry) => `${entry.field}与居民档案不一致`).join('；'), conflicts, candidates, personId: personId(person), person, item };
      return { itemId: item.id, status: conflicts.length ? 'resolved' : 'merge', reason: conflicts.length ? '已人工确认资料处理方式' : '自动补充居民档案空白信息', conflicts, personId: personId(person), person, item, conflictResolution: text(resolution.conflictResolution) || 'keep' };
    });
  }

  function fillResidentFromDisbursement(person, item, batch, now, { adopt = false } = {}) {
    const changedFields = []; const fill = (key, value, aliases = []) => {
      if (!text(value) || (text(person[key] || aliases.map((alias) => person[alias]).find((entry) => text(entry))) && !adopt)) return;
      if (text(person[key]) !== text(value)) { person[key] = text(value); changedFields.push(key); }
    };
    fill('name', item.name, ['person_name', 'resident_name']); for (const def of locations().policy.groupUsages.filter((entry) => entry.key !== 'business')) fill(def.field, locations().groups(item)[def.field], [def.field === 'registeredGroup' ? 'registered_group' : 'residential_community']); if (normalizedPhone(item.phone) && (!residentPhone(person) || adopt)) { person.phone = normalizedPhone(item.phone); changedFields.push('phone'); }
    const idCard = normalizedIdCard(item.idCard); if (idCard && (!normalizedIdCard(person.id_card || person.idCard) || adopt) && normalizedIdCard(person.id_card || person.idCard) !== idCard) { person.id_card = idCard; person.idCard = idCard; changedFields.push('idCard'); }
    const card = normalizeBankCard(item.bankCard); const knownAccount = card && bankAccounts(person).find((account) => normalizeBankCard(account.cardNumber) === card);
    if (card && (!defaultBankCard(person) || adopt)) {
      if (defaultBankCard(person) !== card) { setDefaultBankCard(person, card, { source: 'disbursement-sync', now }); changedFields.push('bankCard'); }
      const account = bankAccounts(person).find((entry) => normalizeBankCard(entry.cardNumber) === card); if (account && text(item.bankName)) account.bankName = text(item.bankName);
    } else if (knownAccount && !text(knownAccount.bankName) && text(item.bankName)) { knownAccount.bankName = text(item.bankName); changedFields.push('bankName'); }
    if (text(item.bankName) && (!text(person.bank_name || person.bankName) || adopt) && text(person.bank_name || person.bankName) !== text(item.bankName)) { person.bank_name = text(item.bankName); changedFields.push('bankName'); }
    // Importing/synchronizing a prepared batch only updates resident fields.
    // The fee record is written by completeTemplateDisbursementBatch after payment is completed.
    person.updated_at = nowIso(now);
    return [...new Set(changedFields)];
  }

  function syncDisbursementBatchResidents({ batch, personnel = [], resolutions = {} } = {}, { now = new Date() } = {}) {
    const nextBatch = structuredClone(batch); const nextPersonnel = structuredClone(personnel || []); const plan = disbursementResidentImportPlan(nextBatch, nextPersonnel, resolutions); const results = []; let serial = 0;
    for (const entry of plan) {
      if (entry.status === 'manual') { results.push(entry); continue; }
      const item = nextBatch.items.find((row) => text(row.id) === text(entry.itemId)); let person;
      if (entry.status === 'create') { serial += 1; person = { id: `personnel-disbursement-${now instanceof Date ? now.getTime() : Date.now()}-${serial}`, created_at: nowIso(now) }; nextPersonnel.push(person); }
      else person = nextPersonnel.find((row) => personId(row) === entry.personId);
      if (!item || !person) { results.push({ ...entry, status: 'manual', reason: '未找到待同步居民档案' }); continue; }
      const changedFields = fillResidentFromDisbursement(person, item, nextBatch, now, { adopt: entry.conflictResolution === 'adopt' });
      item.personId = personId(person); item.recipientKind = 'resident'; item.residentSnapshot = { personId: personId(person), name: personName(person), groupName: personGroup(person), bankCard: normalizeBankCard(item.bankCard) || defaultBankCard(person) };
      results.push({ ...entry, status: entry.status === 'create' ? 'created' : (entry.status === 'resolved' ? 'resolved' : 'merged'), personId: personId(person), changedFields });
    }
    nextBatch.residentSyncResults = results.filter((entry) => !['manual'].includes(entry.status)).map((entry) => ({ itemId: entry.itemId, personId: entry.personId, status: entry.status, changedFields: entry.changedFields || [], syncedAt: nowIso(now) }));
    nextBatch.residentSyncDecisions = Object.fromEntries(results.filter((entry) => entry.personId).map((entry) => [entry.itemId, { personId: entry.personId, bankCardDecision: entry.conflictResolution === 'keep' ? 'once' : 'sync' }]));
    nextBatch.updatedAt = nowIso(now);
    const summary = results.reduce((result, entry) => { if (entry.status === 'created') result.created += 1; else if (['merged', 'resolved'].includes(entry.status)) result.merged += 1; else result.manual += 1; return result; }, { created: 0, merged: 0, manual: 0 });
    return { batch: nextBatch, personnel: nextPersonnel, plan, results, summary };
  }

  function completeTemplateDisbursementBatch(batch, { personnel = [], resolutions = {}, paymentResults, now = new Date(), operator = '' } = {}) {
    if (batch?.workbenchDraft?.ready === false) throw new Error('草稿尚未填写完整，不能发放完成');
    if (!['draft', 'prepared', 'printed', 'partial'].includes(text(batch?.status))) throw new Error('该批次当前不能登记发放结果');
    const nextBatch = structuredClone(batch);
    const byId = new Map((paymentResults || []).map((entry) => [text(entry.itemId), entry]));
    const newlyPaid = [];
    nextBatch.items.forEach((item) => {
      const result = byId.get(text(item.id));
      if (item.paymentStatus === 'paid') return;
      const status = result ? text(result.status) : paymentResults ? 'pending' : 'paid';
      if (!['paid', 'unpaid', 'failed', 'pending'].includes(status)) throw new Error(`${item.name}的发放结果无效`);
      item.paymentStatus = status;
      item.paymentNote = result ? text(result.note) : text(item.paymentNote);
      item.paidAt = status === 'paid' ? nowIso(now) : null;
      if (status === 'paid') newlyPaid.push(item);
    });
    if (!nextBatch.items.length) throw new Error('批次没有发放明细');
    const allPaid = nextBatch.items.every((item) => item.paymentStatus === 'paid');
    if (batch?.isTest) {
      nextBatch.status = allPaid ? 'completed' : 'partial'; nextBatch.completedAt = allPaid ? nowIso(now) : null; nextBatch.updatedAt = nowIso(now);
      return { batch: nextBatch, personnel: structuredClone(personnel || []), results: [], operationEntries: [] };
    }
    const nextPersonnel = structuredClone(personnel || []); const plan = disbursementResidentSyncPlan({ ...nextBatch, items: newlyPaid }, nextPersonnel, resolutions);
    const unresolved = plan.filter((entry) => ['manual', 'missing'].includes(entry.status));
    if (unresolved.length) throw new Error(`仍有 ${unresolved.length} 条居民关联或银行卡待处理：${unresolved.map((entry) => entry.reason).join('；')}`);
    const syncResults = []; const operationEntries = []; let createdSerial = 0;
    for (const entry of plan) {
      const item = nextBatch.items.find((row) => text(row.id) === entry.itemId); let person = nextPersonnel.find((row) => personId(row) === entry.personId);
      if (entry.status === 'create' && item) {
        createdSerial += 1;
        person = { id: identifier('personnel-disbursement',now instanceof Date?now.getTime():Date.now()), created_at: nowIso(now), identityStatus: '待补充',registry_type:'待核实',registry_status:'待完善',include_in_pop:false };
        fillResidentFromDisbursement(person, item, nextBatch, now);
        nextPersonnel.push(person);
      }
      if (!item || !person) continue;
      const beforeCard = defaultBankCard(person); item.personId = personId(person); item.recipientKind = 'resident'; item.residentSnapshot = { personId: personId(person), name: personName(person), groupName: personGroup(person), bankCard: normalizeBankCard(item.bankCard) || beforeCard };
      const decision = entry.bankCardDecision === 'sync' ? 'default' : (entry.bankCardDecision || 'default');
      const incomingCard = normalizeBankCard(item.bankCard);
      let nextCard = beforeCard; const changedFields = [];
      if (incomingCard && decision === 'default') { setDefaultBankCard(person, incomingCard, { source: 'disbursement-complete', now }); nextCard = defaultBankCard(person); if (beforeCard !== nextCard) changedFields.push('默认银行卡'); }
      else if (incomingCard && decision === 'add') { addBankAccount(person, { cardNumber: incomingCard, bankName: item.bankName, accountName: item.name }, { source: 'disbursement-complete', now }); changedFields.push('备用银行卡'); }
      appendDisbursementResidentHistory(person, disbursementResidentHistory(nextBatch, { ...item, paymentStatus: 'paid' }, now));
      const operation = appendResidentOperation(person, { action: '发放完成并写入个人记录', description: `${text(nextBatch.categoryName) || '资金发放'}：${text(item.workItem || item.role || nextBatch.period || '已完成')}`, sourceType: 'disbursement-complete', batchId: nextBatch.id, recordId: item.id, operator, changedFields: ['资金与工作记录', ...changedFields] }, { now });
      operationEntries.push({ ...operation, personId: personId(person), residentName: personName(person) });
      syncResults.push({ itemId: item.id, personId: personId(person), status: entry.status, bankCardDecision: decision, previousCard: beforeCard, nextCard, syncedAt: nowIso(now), changedFields });
    }
    nextBatch.status = allPaid ? 'completed' : 'partial'; nextBatch.completedAt = allPaid ? nowIso(now) : null; nextBatch.updatedAt = nowIso(now); nextBatch.residentSyncResults = [...(batch.residentSyncResults || []), ...syncResults];
    return { batch: nextBatch, personnel: nextPersonnel, results: syncResults, operationEntries };
  }

  function normalizedSubsidyRecord(value, personnel = [], { now = new Date(), id } = {}) {
    const idCard = text(value.idCard || value.id_card).toUpperCase();
    const deferred = text(value.associationStatus) === 'deferred';
    const explicitPerson = deferred ? null : personnel.find((person) => personId(person) === text(value.personId));
    const candidates = deferred ? [] : (explicitPerson ? [explicitPerson] : (idCard ? personnel.filter((person) => text(person.id_card || person.idCard).toUpperCase() === idCard) : personnel.filter((person) => personGroup(person) === text(value.groupName || value.group) && personName(person) === text(value.name))));
    const person = candidates.length === 1 ? candidates[0] : null;
    const name = text(value.name) || (person ? personName(person) : '');
    if (!name) throw new Error('补贴记录必须填写姓名');
    const eligibleArea = numberValue(value.eligibleArea ?? value.eligible_area ?? value.area);
    const standardCents = value.standardCents === undefined ? amountToCents(value.standard ?? value.unitPrice ?? 0) : Number(value.standardCents || 0);
    const calculatedAmountCents = Math.round(eligibleArea * standardCents);
    const amountCents = value.amount === undefined || text(value.amount) === '' ? calculatedAmountCents : amountToCents(value.amount);
    return {
      id: id || identifier('farmland-subsidy-record', now instanceof Date ? now.getTime() : Date.now()), personId: person ? personId(person) : text(value.personId),
      matchStatus: person ? 'matched' : (candidates.length > 1 ? 'ambiguous' : 'missing'), associationStatus: person ? 'matched' : (text(value.associationStatus) === 'deferred' ? 'deferred' : 'pending'), associationNote: text(value.associationNote), name, groupName: text(value.groupName || value.group || value.businessGroupName || value.registeredGroup || value.residentialCommunity), groupUsage: text(value.groupUsage) || 'legacy', ...locations().groups(value),
      category: text(value.category) === 'village_cadre' ? 'village_cadre' : 'household', idCard, bankName: text(value.bankName || value.bank), bankCard: normalizeBankCard(value.bankCard || value.cardNumber) || (person?defaultBankCard(person,'subsidy'):''),
      ownershipArea: numberValue(value.ownershipArea ?? value.ownership_area ?? eligibleArea), excludedArea: numberValue(value.excludedArea ?? value.excluded_area ?? 0), eligibleArea,
      standardCents, calculatedAmountCents, amountCents, phone: normalizedPhone(value.phone), remark: text(value.remark), adjustmentReason: text(value.adjustmentReason),
      createdAt: nowIso(now), updatedAt: nowIso(now),
    };
  }

  function createFarmlandSubsidyLedger(value, { personnel = [], now = new Date(), id } = {}) {
    if (!text(value.year)) throw new Error('请填写补贴年度');
    const ledgerId = id || identifier('farmland-subsidy-ledger', now instanceof Date ? now.getTime() : Date.now());
    const records = (value.records || []).map((item, index) => normalizedSubsidyRecord({ ...item, groupUsage: item.groupUsage || value.groupUsage }, personnel, { now, id: `${ledgerId}-record-${index + 1}` }));
    if (!records.length) throw new Error('年度补贴台账至少需要一条记录');
    return { id: ledgerId, year: text(value.year), villageName: text(value.villageName), streetName: text(value.streetName), groupUsage: text(value.groupUsage) || 'legacy', status: 'draft', records, corrections: [], createdAt: nowIso(now), updatedAt: nowIso(now) };
  }

  function isFarmlandSubsidyRecycled(value) { return Boolean(value?.recycleInfo?.deletedAt); }

  function activeFarmlandSubsidyRecords(ledger) {
    return isFarmlandSubsidyRecycled(ledger) ? [] : (ledger?.records || []).filter((record) => !isFarmlandSubsidyRecycled(record));
  }

  function assertActiveFarmlandSubsidyLedger(ledger) {
    if (!ledger) throw new Error('未找到年度补贴台账');
    if (isFarmlandSubsidyRecycled(ledger)) throw new Error('该台账已移入回收站，请先恢复');
  }

  function assertFarmlandSubsidyYearAvailable(ledgers, year, exceptId = '') {
    if ((ledgers || []).some((item) => item.id !== exceptId && !isFarmlandSubsidyRecycled(item) && text(item.year) === text(year))) throw new Error(`${year} 年已有有效补贴台账，请先处理现有台账，不会覆盖已有资料`);
  }

  function changeFarmlandSubsidyRecycle(ledger, { recordId = '', restore = false, reason, operator } = {}, { now = new Date(), ledgers = [] } = {}) {
    if (!ledger) throw new Error('未找到年度补贴台账');
    if (!text(reason) || text(reason).length > 500) throw new Error('请填写操作原因（1–500 字）');
    if (!text(operator)) throw new Error('未确认操作账号，请重新打开台账');
    if (recordId) assertActiveFarmlandSubsidyLedger(ledger);
    const target = recordId ? (ledger.records || []).find((record) => record.id === recordId) : ledger;
    if (!target) throw new Error('未找到补贴明细');
    if (restore !== isFarmlandSubsidyRecycled(target)) throw new Error(restore ? '该项目不在回收站，不能重复恢复' : '该项目已在回收站，不能重复移入');
    if (restore && !recordId) assertFarmlandSubsidyYearAvailable(ledgers, ledger.year, ledger.id);
    const next = structuredClone(ledger);
    const nextTarget = recordId ? next.records.find((record) => record.id === recordId) : next;
    nextTarget.recycleInfo = restore ? null : { deletedAt: nowIso(now), reason: text(reason), operator: text(operator) };
    nextTarget.updatedAt = nowIso(now); next.updatedAt = nowIso(now);
    next.recycleHistory = [...(next.recycleHistory || []), {
      id: identifier('subsidy-recycle'), action: restore ? 'restore' : 'recycle', scope: recordId ? 'record' : 'ledger',
      recordId: text(recordId), recordName: recordId ? text(target.name) : '', reason: text(reason), operator: text(operator), operatedAt: nowIso(now),
    }];
    return next;
  }

  function summarizeFarmlandSubsidyLedger(ledger) {
    const records = activeFarmlandSubsidyRecords(ledger); const groupTotals = {};
    for (const record of records) {
      const group = record.groupName || '未分组';
      const total = groupTotals[group] || { householdCount: 0, ownershipArea: 0, excludedArea: 0, eligibleArea: 0, amountCents: 0 };
      if (record.category === 'household') { total.householdCount += 1; total.ownershipArea += Number(record.ownershipArea || 0); total.excludedArea += Number(record.excludedArea || 0); total.eligibleArea += Number(record.eligibleArea || 0); total.amountCents += Number(record.amountCents || 0); }
      groupTotals[group] = total;
    }
    const totalAmountCents = records.reduce((sum, record) => sum + Number(record.amountCents || 0), 0);
    return { totalAmountCents, totalRecords: records.length, groupTotals, villageCadreRecords: records.filter((item) => item.category === 'village_cadre') };
  }

  function validateFarmlandSubsidyLedger(ledger) {
    const errors = []; const pendingIds = new Set(); let dataReviewCount = 0;
    for (const [index, record] of activeFarmlandSubsidyRecords(ledger).entries()) {
      const add = (message) => { errors.push(message); pendingIds.add(record.id || index); };
      if (record.residentDataReview?.status === 'pending') { dataReviewCount += 1; pendingIds.add(record.id || index); }
      if (record.matchStatus !== 'matched') add(`${record.name}${record.associationStatus === 'deferred' ? '暂不关联居民档案' : '尚未关联居民档案'}`);
      if (!text(record.idCard)) add(`${record.name}缺少身份证号`);
      if (!normalizeBankCard(record.bankCard)) add(`${record.name}缺少一卡通号`);
      if (text(record.residentSyncStatus) !== 'synced') add(`${record.name}居民资料尚未同步`);
      if (Number(record.amountCents) !== Number(record.calculatedAmountCents) && !text(record.adjustmentReason)) add(`${record.name}调整金额后必须填写原因`);
    }
    return { ok: errors.length === 0, errors, dataReviewCount, pendingRecordCount: pendingIds.size, ...summarizeFarmlandSubsidyLedger(ledger) };
  }

  function farmlandSubsidyPersonCandidates(record, personnel = []) {
    const idCard = text(record?.idCard).toUpperCase(); const name = text(record?.name); const groupName = text(record?.groupName);
    const seen = new Set(); const result = [];
    const add = (person, reason) => {
      const id = personId(person); if (!id || seen.has(id)) return;
      seen.add(id); result.push({ person, personId: id, reason });
    };
    if (idCard) personnel.filter((person) => text(person.id_card || person.idCard).toUpperCase() === idCard).forEach((person) => add(person, '身份证号一致'));
    if (name && groupName) personnel.filter((person) => personName(person) === name && personGroup(person) === groupName).forEach((person) => add(person, '同组同名'));
    if (name) personnel.filter((person) => personName(person) === name).forEach((person) => add(person, '同名待确认'));
    return result;
  }

  function normalizedIdCard(value) { return text(value).replace(/\s/gu, '').toUpperCase(); }
  function normalizedPhone(value) { return locations().phone(value); }
  function residentPhone(person) { return locations().residentPhone(person); }
  function residentBankName(person, cardNumber = '') {
    const card = normalizeBankCard(cardNumber);
    const accounts = bankAccounts(person); const account = card ? (accounts.find((item) => normalizeBankCard(item.cardNumber) === card) || accounts[0]) : accounts[0];
    return text(account?.bankName || person?.bank_name || person?.bankName);
  }

  function subsidyResidentImportHistory(record, ledger, now) {
    return {
      id: `farmland-subsidy-source-${record.id}`,
      sourceType: 'farmland_subsidy', ledgerId: text(ledger?.id), ledgerYear: text(ledger?.year), recordId: text(record?.id),
      villageName: text(ledger?.villageName), groupName: text(record?.groupName), eligibleArea: Number(record?.eligibleArea || 0),
      standardCents: Number(record?.standardCents || 0), amountCents: Number(record?.amountCents || 0), importedAt: nowIso(now),
    };
  }

  function subsidyResidentImportPlan(ledger, selectedRecordIds = [], personnel = [], { strict = false, allowDifferences = false, includeSynced = false } = {}) {
    const selectedIds = new Set((selectedRecordIds || []).map(text).filter(Boolean));
    const activeRecords = activeFarmlandSubsidyRecords(ledger), occurrences = new Map(), peopleByCard = new Map();
    for (const record of activeRecords) { const card = normalizedIdCard(record.idCard); occurrences.set(card, (occurrences.get(card) || 0) + 1); }
    for (const person of personnel) { const card = normalizedIdCard(person.id_card || person.idCard); if (!peopleByCard.has(card)) peopleByCard.set(card, []); peopleByCard.get(card).push(person); }
    const records = activeRecords.filter((record) => selectedIds.has(text(record.id)) && (includeSynced || text(record.residentSyncStatus) !== 'synced'));
    return records.map((record) => {
      const idCard = normalizedIdCard(record.idCard);
      if (!idCard) return { recordId: record.id, status: 'manual', reason: '缺少身份证号，不能自动导入', record };
      if (strict) {
        const identity = subsidyIdentity || root.CommunityIdentityCard;
        const validation = identity?.validate(idCard);
        if (!validation?.valid) return { recordId: record.id, status: 'manual', reason: `身份证号需核实：${validation?.reason || '校验组件未加载'}`, record };
        if (text(record.associationStatus) === 'deferred') return { recordId: record.id, status: 'manual', reason: '已暂缓关联，需人工核实后继续', record };
        if (occurrences.get(idCard) > 1) return { recordId: record.id, status: 'manual', reason: '补贴表中身份证号重复，请核对原表', record };
      }
      const matches = peopleByCard.get(idCard) || [];
      if (matches.length > 1) return { recordId: record.id, status: 'manual', reason: '居民档案中身份证号重复', record };
      if (!matches.length) {
        if (!text(record.name)) return { recordId: record.id, status: 'manual', reason: '缺少姓名，不能新建居民档案', record };
        if (strict && !text(record.groupName)) return { recordId: record.id, status: 'manual', reason: '缺少组别，请核实后再新增居民', record };
        if (strict && personnel.some((person) => personName(person) === text(record.name) && !normalizedIdCard(person.id_card || person.idCard))) return { recordId: record.id, status: 'manual', reason: '居民库存在同名但未填身份证的档案，请先核实，避免重复新增', record };
        return { recordId: record.id, status: 'create', reason: '未找到同身份证居民，将新建档案', record };
      }
      const person = matches[0]; const nameConflict = text(personName(person)) && text(record.name) && text(personName(person)) !== text(record.name);
      if (includeSynced && record.residentSyncStatus === 'synced' && text(record.personId) !== personId(person)) return { recordId: record.id, status: 'manual', reason: '居民关联已变化，请人工核实', record };
      if (strict && (!text(personName(person)) || !text(record.name))) return { recordId: record.id, status: 'manual', reason: '姓名缺失，需核实身份后关联', record, personId: personId(person) };
      const conflicts = [];
      if (nameConflict) conflicts.push({ field: '姓名', residentValue: personName(person), subsidyValue: text(record.name) });
      if (strict) {
        const source = locations().groups(record);
        for (const def of locations().policy.groupUsages.filter((item) => item.key !== 'business')) {
          const oldValue = text(person[def.field] || person[def.field === 'registeredGroup' ? 'registered_group' : 'residential_community']);
          if (oldValue && source[def.field] && oldValue !== source[def.field]) conflicts.push({ field: def.label, residentValue: oldValue, subsidyValue: source[def.field] });
        }
      } else if (text(personGroup(person)) && text(record.groupName) && text(personGroup(person)) !== text(record.groupName)) conflicts.push({ field: '居民组', residentValue: personGroup(person), subsidyValue: text(record.groupName) });
      const incomingPhone = normalizedPhone(record.phone); const currentPhone = residentPhone(person);
      if (incomingPhone && currentPhone && incomingPhone !== currentPhone) conflicts.push({ field: '手机号', residentValue: currentPhone, subsidyValue: incomingPhone });
      const incomingCard = normalizeBankCard(record.bankCard); const accounts = bankAccounts(person); const hasIncomingCard = incomingCard && accounts.some((item) => normalizeBankCard(item.cardNumber) === incomingCard);
      if (strict && incomingCard && accounts.some((item) => normalizeBankCard(item.cardNumber) === incomingCard && !isCurrentBankAccount(item))) conflicts.push({ field: '银行卡状态', residentValue: '历史或停用卡', subsidyValue: incomingCard });
      if (incomingCard && accounts.length && !hasIncomingCard) conflicts.push({ field: '银行卡号', residentValue: accounts.map((item) => normalizeBankCard(item.cardNumber)).join('、'), subsidyValue: incomingCard });
      const incomingBankName = text(record.bankName); const currentBankName = residentBankName(person, incomingCard);
      if (incomingBankName && currentBankName && incomingBankName !== currentBankName) conflicts.push({ field: '开户行', residentValue: currentBankName, subsidyValue: incomingBankName });
      if (conflicts.length) {
        const canAssociate = allowDifferences && !nameConflict;
        return { recordId: record.id, status: canAssociate ? 'merge' : 'manual', reason: `${canAssociate ? '身份一致，先关联并保留原资料；' : ''}${conflicts.map((item) => `${item.field}与居民档案不一致`).join('；')}`, conflicts, record, personId: personId(person) };
      }
      return { recordId: record.id, status: 'merge', reason: '身份证号一致，只补充居民档案空白信息', record, personId: personId(person) };
    });
  }

  function appendSubsidyResidentHistory(person, history) {
    const records = Array.isArray(person.farmlandSubsidyHistory) ? person.farmlandSubsidyHistory : [];
    if (!records.some((item) => text(item.ledgerId) === text(history.ledgerId) && text(item.recordId) === text(history.recordId))) records.push(history);
    person.farmlandSubsidyHistory = records;
    const sources = Array.isArray(person.importSources) ? person.importSources : [];
    if (!sources.some((item) => text(item.ledgerId) === text(history.ledgerId) && text(item.recordId) === text(history.recordId))) sources.push({ ...history, sourceType: 'farmland_subsidy_import' });
    person.importSources = sources;
  }

  function fillResidentFromSubsidy(person, record, ledger, now, { preserveDifferences = [], typedGroups = false } = {}) {
    const preserve = new Set(preserveDifferences.map((item) => item.field));
    const present = value => value !== null && value !== undefined && (typeof value !== 'string' || value.trim() !== '');
    const changedFields = []; const fill = (key, value, aliases = []) => {
      if (!text(value) || [person[key], ...aliases.map((alias) => person[alias])].some(present)) return;
      person[key] = text(value); changedFields.push(key);
    };
    fill('name', record.name, ['person_name', 'resident_name']);
    if (typedGroups) {
      const source = locations().groups(record);
      for (const def of locations().policy.groupUsages.filter((item) => item.key !== 'business')) if (!preserve.has(def.label)) fill(def.field, source[def.field], [def.field === 'registeredGroup' ? 'registered_group' : 'residential_community']);
    } else if (!preserve.has('居民组')) fill('village_group', record.groupName, ['villageGroup', 'group', 'group_name']);
    fill('village_name', ledger?.villageName, ['villageName']);
    if (!preserve.has('手机号') && normalizedPhone(record.phone) && !residentPhone(person)) { person.phone = normalizedPhone(record.phone); changedFields.push('phone'); }
    if (!normalizedIdCard(person.id_card || person.idCard)) { person.id_card = normalizedIdCard(record.idCard); person.idCard = normalizedIdCard(record.idCard); changedFields.push('idCard'); }
    const preserveCard = preserve.has('银行卡号') || preserve.has('银行卡状态');
    const card = preserveCard ? '' : normalizeBankCard(record.bankCard); const knownAccount = card && bankAccounts(person).find((item) => normalizeBankCard(item.cardNumber) === card);
    const bankName = preserveCard || preserve.has('开户行') ? '' : text(record.bankName);
    if (card && !defaultBankCard(person)) {
      setDefaultBankCard(person, card, { source: 'farmland-subsidy-import', now });
      const account = bankAccounts(person).find((item) => normalizeBankCard(item.cardNumber) === card);
      if (account && bankName) account.bankName = bankName;
      if (bankName && !present(person.bank_name) && !present(person.bankName)) person.bank_name = bankName;
      changedFields.push('bankCard');
    } else if (knownAccount && !present(knownAccount.bankName) && bankName) { knownAccount.bankName = bankName; if (!present(person.bank_name) && !present(person.bankName)) person.bank_name = bankName; changedFields.push('bankName'); }
    else if (!present(person.bank_name) && !present(person.bankName) && bankName) { person.bank_name = bankName; changedFields.push('bankName'); }
    appendSubsidyResidentHistory(person, subsidyResidentImportHistory(record, ledger, now));
    person.updated_at = nowIso(now);
    return changedFields;
  }

  function importFarmlandSubsidyResidents({ ledger, selectedRecordIds = [], personnel = [] } = {}, { now = new Date(), strict = false, allowDifferences = false, includeSynced = false } = {}) {
    assertActiveFarmlandSubsidyLedger(ledger);
    const nextLedger = structuredClone(ledger); const nextPersonnel = structuredClone(personnel || []); const plan = subsidyResidentImportPlan(nextLedger, selectedRecordIds, nextPersonnel, { strict, allowDifferences, includeSynced });
    const results = []; let serial = 0;
    for (const item of plan) {
      if (item.status === 'manual') { results.push(item); continue; }
      const record = nextLedger.records.find((entry) => entry.id === item.recordId); let person;
      if (item.status === 'merge') person = nextPersonnel.find((entry) => personId(entry) === item.personId);
      else {
        serial += 1;
        person = { id: `personnel-subsidy-${now instanceof Date ? now.getTime() : Date.now()}-${serial}`, created_at: nowIso(now) };
        if (strict) {
          const identity = (subsidyIdentity || root.CommunityIdentityCard)?.validate(item.record.idCard);
          if (identity?.valid) { person.gender = identity.gender; person.birth_date = identity.birthDate; }
        }
        nextPersonnel.push(person);
      }
      const changedFields = fillResidentFromSubsidy(person, record, nextLedger, now, { preserveDifferences: allowDifferences ? item.conflicts || [] : [], typedGroups: strict });
      if (allowDifferences && record.residentDataReview?.status === 'pending' && JSON.stringify(record.residentDataReview.conflicts) !== JSON.stringify(item.conflicts || [])) {
        const previous = { ...structuredClone(record.residentDataReview), status: 'auto_rechecked', resolvedAt: nowIso(now), operator: '系统自动核对', reason: '电话占位值按空值补充；分组按各自用途核对，原值与原始差异保留' };
        record.residentDataReviewHistory = [...(record.residentDataReviewHistory || []), previous];
        record.residentDataReview = { ...previous, status: 'auto_resolved', conflicts: [] };
      }
      if (allowDifferences && item.conflicts?.length) record.residentDataReview = { status: 'pending', personId: personId(person), conflicts: structuredClone(item.conflicts), detectedAt: nowIso(now) };
      record.personId = personId(person); record.matchStatus = 'matched'; record.associationStatus = 'matched'; record.residentSyncStatus = 'synced'; record.associationNote = '由地力补贴批量导入居民档案并自动关联'; record.updatedAt = nowIso(now);
      results.push({ ...item, personId: personId(person), changedFields, status: item.status === 'create' ? 'created' : 'merged' });
    }
    nextLedger.updatedAt = nowIso(now);
    const summary = results.reduce((result, item) => { if (item.status === 'created') result.created += 1; else if (item.status === 'merged') result.merged += 1; else result.manual += 1; return result; }, { created: 0, merged: 0, manual: 0 });
    return { ledger: nextLedger, personnel: nextPersonnel, results, summary };
  }

  function autoAssociateFarmlandSubsidyResidents(ledger, personnel = [], { now = new Date() } = {}) {
    assertActiveFarmlandSubsidyLedger(ledger);
    const plan = subsidyAutoAssociationPlan(ledger, personnel);
    const ids = plan.filter((item) => item.status === 'merge').map((item) => item.recordId);
    if (!ids.length) return { ledger, personnel, results: [], summary: { created: 0, merged: 0, manual: 0 } };
    const result = importFarmlandSubsidyResidents({ ledger, personnel, selectedRecordIds: ids }, { now, strict: true, allowDifferences: true, includeSynced: true });
    for (const item of result.results) {
      const record = result.ledger.records.find((entry) => entry.id === item.recordId);
      record.associationNote = record.residentDataReview?.status === 'pending' ? '身份证和姓名一致，已自动关联；资料差异待核对，保留居民原值' : '身份证唯一且姓名一致，自动关联并只补空白';
    }
    return result;
  }

  function subsidyAutoAssociationPlan(ledger, personnel = []) {
    const records = activeFarmlandSubsidyRecords(ledger).filter((record) => record.residentSyncStatus !== 'synced' || record.residentDataReview?.status === 'pending');
    return subsidyResidentImportPlan(ledger, records.map((record) => record.id), personnel, { strict: true, allowDifferences: true, includeSynced: true }).filter((item) => item.record.residentSyncStatus !== 'synced' || JSON.stringify(item.conflicts || []) !== JSON.stringify(item.record.residentDataReview?.conflicts || []));
  }

  function resolveFarmlandSubsidyResidentConflict({ ledger, recordId, personId: selectedPersonId, personnel = [], resolution = 'keep' } = {}, { now = new Date() } = {}) {
    assertActiveFarmlandSubsidyLedger(ledger);
    const nextLedger = structuredClone(ledger); const nextPersonnel = structuredClone(personnel || []);
    const record = (nextLedger?.records || []).find((item) => text(item.id) === text(recordId));
    const person = nextPersonnel.find((item) => personId(item) === text(selectedPersonId));
    if (!record) throw new Error('未找到补贴记录');
    if (isFarmlandSubsidyRecycled(record)) throw new Error('该补贴明细已移入回收站，请先恢复');
    if (!person) throw new Error('未找到确认关联的居民档案');
    const changedFields = fillResidentFromSubsidy(person, record, nextLedger, now, { typedGroups: true });
    if (resolution === 'adopt') {
      const phone = normalizedPhone(record.phone); if (phone && residentPhone(person) !== phone) { person.phone = phone; changedFields.push('phone'); }
      const card = normalizeBankCard(record.bankCard);
      if (card && defaultBankCard(person) !== card) { setDefaultBankCard(person, card, { source: 'farmland-subsidy-manual-confirmation', now }); changedFields.push('bankCard'); }
      if (text(record.bankName)) {
        const account = bankAccounts(person).find((item) => normalizeBankCard(item.cardNumber) === normalizeBankCard(record.bankCard));
        if (account) account.bankName = text(record.bankName);
        person.bank_name = text(record.bankName); changedFields.push('bankName');
      }
    }
    record.personId = personId(person); record.matchStatus = 'matched'; record.associationStatus = 'matched'; record.residentSyncStatus = 'synced'; record.associationNote = resolution === 'adopt' ? '人工确认采用补贴表资料并同步居民档案' : '人工确认关联居民档案，保留原有资料'; record.updatedAt = nowIso(now);
    nextLedger.updatedAt = nowIso(now);
    return { ledger: nextLedger, personnel: nextPersonnel, personId: personId(person), changedFields: [...new Set(changedFields)] };
  }

  function subsidyRecordsNeedingResidentSync(ledger) {
    return activeFarmlandSubsidyRecords(ledger).filter((record) => record.matchStatus !== 'matched' || text(record.residentSyncStatus) !== 'synced' || record.residentDataReview?.status === 'pending');
  }

  function completeFarmlandSubsidyDataReview(ledger, recordId, { reason, operator } = {}, { now = new Date() } = {}) {
    assertActiveFarmlandSubsidyLedger(ledger);
    if (!text(reason) || text(reason).length > 500) throw new Error('请填写核对说明（1–500 字）');
    if (!text(operator)) throw new Error('未确认核对账号，请重新打开');
    const record = activeFarmlandSubsidyRecords(ledger).find((item) => item.id === recordId);
    if (!record || record.residentDataReview?.status !== 'pending') throw new Error('未找到待核对差异，可能已被其他操作处理');
    if (record.residentSyncStatus !== 'synced' || !text(record.personId) || record.personId !== record.residentDataReview.personId) throw new Error('居民关联已变化，请先核实身份');
    const next = structuredClone(ledger), target = next.records.find((item) => item.id === recordId);
    target.residentDataReview = { ...target.residentDataReview, status: 'kept', reason: text(reason), operator: text(operator), resolvedAt: nowIso(now) };
    target.residentDataReviewHistory = [...(target.residentDataReviewHistory || []), structuredClone(target.residentDataReview)];
    target.updatedAt = nowIso(now); next.updatedAt = nowIso(now);
    return next;
  }

  function correctFarmlandSubsidyRecord(ledger, recordId, value, { personnel = [], now = new Date() } = {}) {
    assertActiveFarmlandSubsidyLedger(ledger);
    if (!text(value.correctionReason)) throw new Error('更正补贴数据必须填写原因');
    const current = (ledger?.records || []).find((item) => item.id === recordId);
    if (!current) throw new Error('未找到补贴记录');
    if (isFarmlandSubsidyRecycled(current)) throw new Error('该补贴明细已移入回收站，请先恢复');
    const next = structuredClone(ledger); const index = next.records.findIndex((item) => item.id === recordId);
    const replacement = { ...structuredClone(current), ...normalizedSubsidyRecord({ ...current, ...value }, personnel, { now, id: current.id }) }; replacement.createdAt = current.createdAt;
    next.records.splice(index, 1, replacement); next.status = 'correcting'; next.updatedAt = nowIso(now);
    next.corrections = [...(next.corrections || []), { id: identifier('farmland-subsidy-correction', now instanceof Date ? now.getTime() : Date.now()), recordId, reason: text(value.correctionReason), before: structuredClone(current), after: structuredClone(replacement), correctedAt: nowIso(now) }];
    return next;
  }

  // Each scheme owns its basis; shared rosters are explicit, versioned suggestions.
  function contractFeeCommonRosters(plans) {
    const latest = new Map();
    for (const plan of plans || []) for (const group of plan.groups || []) {
      const roster = group.allocationMeta?.commonRoster;
      if (roster && (!latest.has(group.groupName) || roster.at > latest.get(group.groupName).at)) latest.set(group.groupName, structuredClone(roster));
    }
    return latest;
  }
  function contractFeeUseRoster(group, roster) {
    const next = structuredClone(group);
    next.items = roster.items.map((item, i) => ({ ...structuredClone(item), id: `${next.id}-roster-${i}`, fixedAmountCents: 0, finalAmountCents: 0, manualAmount: false }));
    next.fieldDefinitions = structuredClone(roster.fieldDefinitions); next.basisFieldId = roster.basisFieldId; next.allocationType = roster.allocationType;
    next.tailRecipientItemId = ''; next.expectedBasisTotal = null;
    return next;
  }
  function contractFeePublishRoster(group, { date = '', reason = '', now = new Date() } = {}) {
    if (!text(reason)) throw Error('请填写更新常用名册的说明');
    const next = structuredClone(group); next.allocationMeta ||= {};
    next.allocationMeta.commonRosterHistory=[...(next.allocationMeta.commonRosterHistory||[]),...(next.allocationMeta.commonRoster?[structuredClone(next.allocationMeta.commonRoster)]:[])];
    next.allocationMeta.commonRoster = { at: nowIso(now), date, reason, items: structuredClone(group.items), fieldDefinitions: structuredClone(group.fieldDefinitions), basisFieldId: group.basisFieldId, allocationType: group.allocationType };
    return next;
  }
  function contractFeeRecordChanges(before, next, { date = '', reason = '', now = new Date() } = {}) {
    const result = structuredClone(next), changes = [];
    for (const g of result.groups) {
      const old = before?.groups?.find(x => x.id === g.id);
      for (const row of g.items) {
        const previous = old?.items?.find(x => x.householdId === row.householdId);
        for (const key of ['population', 'acreage']) if (previous && Number(previous[key]) !== Number(row[key])) changes.push({ groupName: g.groupName, householdId: row.householdId, name: row.householderName, field: key, before: previous[key], after: row[key], date, reason, at: nowIso(now) });
      }
    }
    if (changes.length && !text(reason)) throw Error('人口或亩数已变化，请填写核定说明');
    result.allocationMeta ||= {}; result.allocationMeta.changes = [...(before?.allocationMeta?.changes || []), ...changes]; return result;
  }
  function contractFeeReuse(plan, year, { now = new Date(), id } = {}) {
    if(plan.allocationMeta?.components?.length)throw Error('合并方案请分别沿用原始项目，核定本年各笔依据后重新合并');
    if (!/^20\d{2}$/.test(text(year))) throw Error('请输入四位年度');
    const next = copyContractFeeDistributionPlan(plan, { year, now, id });
    delete next.recycleInfo; delete next.recycleHistory;
    next.status = 'draft'; next.retainedAmountCents = 0; next.retainedReason = ''; next.distributableAmountCents = 0;
    next.allocationMeta = { changes: [], reusedFrom: plan.id };
    for (const g of next.groups) {
      g.allocatedAmountCents = 0; g.tailRecipientItemId = ''; delete g.allocationMeta;
      for (const row of g.items) { row.fixedAmountCents = 0; row.finalAmountCents = 0; row.baseAmountCents = 0; row.tailAmountCents = 0; row.manualAmount = false; delete row.sourceData?.allocationSources; }
    }
    return next;
  }
  function contractFeeSourceUsers(plans, planId, groupId, excludeId = '', batches = []) {
    batches=batches.filter(b=>!b.voidedAt);
    return (plans || []).filter(p => p.id !== excludeId && (!p.recycleInfo || batches.some(b => b.planId === p.id))).filter(p => (p.allocationMeta?.components || []).some(c => c.planId === planId && c.groupId === groupId));
  }
  function contractFeeMerge(plans, selected, { name, year, now = new Date(), id, batches = [] } = {}) {
    batches=batches.filter(b=>!b.voidedAt);
    if (selected.length < 1 || new Set(selected.map(s=>s.planId+'|'+s.groupId)).size !== selected.length) throw Error('请选择不重复的组别分配方案');
    const groups = new Map(), components = [], reserved = new Map();
    for (const ref of selected) {
      const plan = plans.find(p => p.id === ref.planId && !p.recycleInfo), raw = plan?.groups.find(g => g.id === ref.groupId);
      if (!raw || plan.allocationMeta?.components?.length) throw Error('来源方案已变化，或是合并方案，请选择原始项目');
      if(plan.isTest)throw Error('测试项目不能参与正式合并发放');
      if (text(plan.year) !== text(year)) throw Error('请选择同一年度的来源');
      if (batches.some(b=>b.planId===plan.id&&(!b.groups?.length||b.groups.some(g=>(g.sourceGroupId||g.id)===raw.id)))) throw Error('来源已有发放表，请先在原记录核对，避免重复发放');
      if (contractFeeSourceUsers(plans, plan.id, raw.id, '', batches).length) throw Error('来源已纳入其他合并方案');
      const group = recalculateContractFeeBatchGroup(raw);
      if (group.unallocatedCents || Math.abs(group.basisDifference || 0)>0.0000001 || !group.items.some(i=>i.active!==false)) throw Error(`${raw.groupName}请先核对依据和尾差`);
      if(new Set(group.items.filter(i=>i.active!==false).map(i=>i.householdId)).size!==group.items.filter(i=>i.active!==false).length)throw Error('来源名单含同户重复，请先核对');
      const component = { planId: plan.id, groupId: raw.id, projectId: plan.projectId, name: plan.projectName || plan.parcelName, groupName: raw.groupName, amountCents: group.allocatedAmountCents, snapshot: structuredClone(raw), fundingSources: structuredClone(plan.allocationMeta?.fundingSources||[]) };
      components.push(component);
      for (const source of plan.allocationMeta?.fundingSources || []) { if (reserved.has(source.id)&&reserved.get(source.id)!==plan.id) throw Error('多个来源包含同一笔承包费，请核对'); reserved.set(source.id,plan.id); }
      if (!groups.has(raw.groupName)) groups.set(raw.groupName, { groupName: raw.groupName, allocationType: 'fixed', allocatedAmountCents: 0, fieldDefinitions:normalizeContractFeeFieldDefinitions().map(f=>({...f,visibleInEditor:false,visibleInExport:false,visibleInSignature:false})), outputTemplateSnapshot:{columns:[{header:'序号',fieldKey:'sequence'},{header:'户主姓名',fieldKey:'householderName'},{header:'收款人姓名',fieldKey:'recipientName'},{header:'合并金额（元）',fieldKey:'amount'},{header:'银行卡号',fieldKey:'bankCard'},{header:'备注',fieldKey:'notes'}]}, items: [] });
      const target = groups.get(raw.groupName); target.allocatedAmountCents += group.allocatedAmountCents;
      for (const row of group.items.filter(i=>i.active!==false)) {
        let dest = target.items.find(i=>i.householdId===row.householdId);
        if (dest && [ 'householderName','recipientName','bankCard','idCard'].some(k=>text(dest[k])!==text(row[k]))) throw Error('同一户的身份或收款资料不一致，请先核对');
        if (!dest) { dest = { ...structuredClone(row), fixedAmountCents: 0, sourceData: { ...structuredClone(row.sourceData), allocationSources: [] } }; target.items.push(dest); }
        dest.fixedAmountCents += row.finalAmountCents;
        dest.sourceData.allocationSources.push({ name: component.name, planId: plan.id, groupId: raw.id, amountCents: row.finalAmountCents, population: row.population, acreage: row.acreage, basis: raw.allocationType });
      }
    }
    const next = createContractFeeDistributionPlan({ year, projectName: text(name) || '承包费合并发放', distributableAmountCents: [...groups.values()].reduce((s,g)=>s+g.allocatedAmountCents,0), groups: [...groups.values()] }, { now, id });
    next.allocationMeta = { components, mergedAt: nowIso(now) }; return next;
  }
  const contractFeeStable=v=>JSON.stringify(v,(k,x)=>k==='updatedAt'?undefined:x);
  function validateContractFeeSources(next, plans, batches = []) {
    batches=batches.filter(b=>!b.voidedAt);
    const refs = next.allocationMeta?.components || [];
    for (const c of refs) {
      const source = plans.find(p=>p.id===c.planId), group = source?.groups.find(g=>g.id===c.groupId);
      if (!group || (source.recycleInfo && !plans.some(p=>p.id===next.id)) || contractFeeStable(group)!==contractFeeStable(c.snapshot)||contractFeeStable(source.allocationMeta?.fundingSources||[])!==contractFeeStable(c.fundingSources||[])) throw Error('合并来源已变化，请重新核对');
      if (contractFeeSourceUsers(plans,c.planId,c.groupId,next.id,batches).length || batches.some(b=>b.planId===c.planId)) throw Error('该来源已安排或已有发放表');
    }
    if (refs.length) {
      const rebuilt=contractFeeMerge(plans.filter(p=>p.id!==next.id),refs,{name:next.projectName,year:next.year,batches});
      if (JSON.stringify(next.groups.map(g=>[g.groupName,g.allocatedAmountCents,g.items.map(i=>[i.householdId,i.fixedAmountCents])]))!==JSON.stringify(rebuilt.groups.map(g=>[g.groupName,g.allocatedAmountCents,g.items.map(i=>[i.householdId,i.fixedAmountCents])]))) throw Error('合并金额或名单已变化，请返回来源调整后重新合并');
    }
    if(next.groups.some(g=>contractFeeSourceUsers(plans,next.id,g.id,'',batches).length)&&contractFeeStable(next.allocationMeta?.fundingSources||[])!==contractFeeStable(plans.find(p=>p.id===next.id)?.allocationMeta?.fundingSources||[]))throw Error('来源已纳入合并方案，费用来源不能重写');
    for (const group of next.groups) if (contractFeeSourceUsers(plans,next.id,group.id,'',batches).length && contractFeeStable(group)!==contractFeeStable(plans.find(p=>p.id===next.id)?.groups.find(g=>g.id===group.id))) throw Error('该组已纳入合并方案，请先取消未发放的合并方案');
    const sources = next.allocationMeta?.fundingSources || [];
    if (new Set(sources.map(s=>s.id)).size!==sources.length) throw Error('承包费来源重复');
    if (sources.length && sources.reduce((s,r)=>s+Number(r.amountCents),0)<next.distributableAmountCents) throw Error('各组分配与留存合计超过费用来源合计');
    for (const s of sources) {
      if (!text(s.name) || !Number.isSafeInteger(s.amountCents) || s.amountCents < 0) throw Error('请核对来源名称和金额');
      if (plans.some(p=>p.id!==next.id && (!p.recycleInfo || batches.some(b=>b.planId===p.id)) && (p.allocationMeta?.fundingSources||[]).some(r=>r.id===s.id))) throw Error('这笔承包费来源已在其他方案安排');
    }
    return true;
  }

  function assertContractFeeTransition(before, after) {
    for(const batch of (after.contractFeeDistributionBatches||[]).filter(b=>!b.voidedAt&&!(before.contractFeeDistributionBatches||[]).some(old=>old.id===b.id))){const p=(after.contractFeeDistributionPlans||[]).find(p=>p.id===batch.planId);if(p?.groups.some(g=>(!batch.groups?.length||batch.groups.some(bg=>(bg.sourceGroupId||bg.id)===g.id))&&contractFeeSourceUsers(after.contractFeeDistributionPlans,p.id,g.id,'',after.contractFeeDistributionBatches).length))throw Error('来源已纳入合并方案，不能重复生成发放表');}
    contractWorkspace()?.assertBatchChanges(before, after);
    const old=before.contractFeeDistributionPlans||[], plans=after.contractFeeDistributionPlans||[], batches=(after.contractFeeDistributionBatches||[]).filter(b=>!b.voidedAt);
    for(const next of plans){
      const previous=old.find(p=>p.id===next.id);if(previous&&JSON.stringify(previous)===JSON.stringify(next))continue;
      if(previous && batches.some(b=>b.planId===next.id) && ['retainedAmountCents','retainedReason'].some(k=>JSON.stringify(previous[k])!==JSON.stringify(next[k])))throw Error('已有发放表的留存依据不能重写');
      if(next.recycleInfo){if(next.groups.some(g=>contractFeeSourceUsers(plans,next.id,g.id,'',batches).length))throw Error('来源已经纳入其他方案，不能移除');continue;}
      validateContractFeeSources(next,plans.map(p=>p.id===next.id&&previous?previous:p),batches);
    }
    for(const batch of batches)if(!(before.contractFeeDistributionBatches||[]).some(b=>b.id===batch.id)){
      const p=plans.find(p=>p.id===batch.planId);if(p?.groups.filter(g=>(batch.groups||[]).some(bg=>(bg.sourceGroupId||bg.id)===g.id)).some(g=>contractFeeSourceUsers(plans,p.id,g.id,'',batches).length))throw Error('来源已纳入合并方案，不能重复生成发放表');
      if(p?.allocationMeta?.components?.length)validateContractFeeSources(p,plans,batches.filter(b=>b.id!==batch.id));
    }
    for(const p of old)if(!plans.some(n=>n.id===p.id)&&(p.groups||[]).some(g=>contractFeeSourceUsers(plans,p.id,g.id,'',batches).length))throw Error('有关联分配方案的来源不能删除');
    return true;
  }
  const api = {
    get residentIdentityPolicy(){return residentMatcher();},
    get paymentAccountPolicy(){return paymentAccounts();},
    get workspacePolicy() { return contractWorkspace(); },
    amountToCents, centsToYuan, numberValue, normalizeBankCard, personName, personGroup, personStatus, personId,
    bankAccounts, isCurrentBankAccount, defaultBankCard, setDefaultBankCard, addBankAccount, updateBankAccount, deactivateBankAccount, appendResidentOperation, calculateAmount, matchImportedRows, createContract, createLedger,
    copyLedger, replaceLedgerPerson, createBatch, summarizeBatch, validateBatch, deriveBatchStatus, reviewBatch,
    markBatchExported, updatePaymentResults, createReceipt, createAdvance, reimburseAdvance,
    CONTRACT_FEE_ALLOCATION_TYPES, CONTRACT_FEE_FIELD_TYPES, CONTRACT_FEE_FORMULA_OPERATORS, decimalToScaledInteger,
    normalizeFormulaExpression, normalizeContractFeeFieldDefinition, normalizeContractFeeFieldDefinitions, validateContractFeeFieldDefinitions,
    contractFeeDistributionItem, normalizeContractFeeGroup, normalizeContractFeeDistributionPlan, createContractFeeDistributionPlan, validateContractFeeDistributionPlan,
    evaluateContractFeeItemFields, contractFeeOutputColumns, contractFeeOutputValue, removeContractFeeField,
    recalculateContractFeeBatchGroup, createContractFeeDistributionBatch, summarizeContractFeeDistributionBatch, contractFeePlanDuplicateRecipients, contractFeeBatchDuplicateRecipients,
    setContractFeeBatchItemParticipation, adjustContractFeeBatchItem, assignContractFeeBatchGroupTail, validateContractFeeDistributionBatch, copyContractFeeDistributionPlan,
    defaultDisbursementCategories, defaultDisbursementTemplates, normalizeDisbursementTemplate, createDisbursementTemplate, normalizeDisbursementCollections, createDisbursementCategory, createDisbursementBatch,
    summarizeDisbursementBatch, reviewDisbursementBatch, markDisbursementBatchPaid, summarizeDisbursementDashboard, recycleDisbursementBatch, restoreDisbursementBatch, copyDisbursementBatch, disbursementBatchIssues, disbursementBatchSyncStatus,
    DISBURSEMENT_TEMPLATE_KEYS, normalizeTemplateColumns, normalizeProfile, templateItem, createTemplateDisbursementBatch, prepareTemplateDisbursementBatch, markTemplateDisbursementPrinted,
    disbursementResidentCandidates, disbursementResidentSyncPlan, disbursementResidentImportPlan, syncDisbursementBatchResidents, completeTemplateDisbursementBatch,
    isFarmlandSubsidyRecycled, activeFarmlandSubsidyRecords, assertActiveFarmlandSubsidyLedger, assertFarmlandSubsidyYearAvailable, changeFarmlandSubsidyRecycle, autoAssociateFarmlandSubsidyResidents, subsidyAutoAssociationPlan, completeFarmlandSubsidyDataReview,
    normalizedSubsidyRecord, createFarmlandSubsidyLedger, summarizeFarmlandSubsidyLedger, validateFarmlandSubsidyLedger, farmlandSubsidyPersonCandidates, subsidyRecordsNeedingResidentSync, subsidyResidentImportPlan, importFarmlandSubsidyResidents, resolveFarmlandSubsidyResidentConflict, correctFarmlandSubsidyRecord,
  };
  Object.assign(api, { assertContractFeeTransition, contractFeeCommonRosters, contractFeeUseRoster, contractFeePublishRoster, contractFeeRecordChanges, contractFeeReuse, contractFeeSourceUsers, contractFeeMerge, validateContractFeeSources });
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.ContractFeeModel = api;
})(typeof window !== 'undefined' ? window : globalThis);
