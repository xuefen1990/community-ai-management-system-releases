'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { JsonDatabaseStore } = require('../../src/main/database-store');
const { FoundationWorkspaceService } = require('../../src/main/foundation-workspace-service');
const model = require('../../src/shared/contract-fee-model');
const review = require('../../src/renderer/js/funds-duplicate-review');

test('核对说明经现有权限事务落盘，重开保留且不会修改原发放批次', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'community-funds-audit-'));
  try {
    const store = new JsonDatabaseStore({ userDataPath: directory });
    const old = { id: 'paid-original', categoryId: 'salary', categoryName: '模拟工资', period: '2026年11月', batchDate: '2026-11-01', status: 'completed', items: [{ id: 'old-row', personId: 'person-a', name: '模拟甲', amountCents: 10000, paymentStatus: 'paid' }] };
    const current = { id: 'current', categoryId: 'salary', categoryName: '模拟工资', period: '2026-11', batchDate: '2026-11-08', status: 'printed', items: [{ id: 'new-row', personId: 'person-a', name: '模拟甲', amountCents: 5000, paymentStatus: 'pending' }] };
    await store.write({ settings: {}, personnel: [{ id: 'person-a', name: '模拟甲' }], disbursementBatches: [current, old] });
    const authorized = [];
    const auth = { status: async () => ({ authenticated: true, account: { id: 'owner' }, entitlement: { type: 'licensed' } }), authorize: async (request) => authorized.push(request) };
    const service = new FoundationWorkspaceService({ store, auth }), before = await service.read(), after = structuredClone(before.database);
    const request = { collection: 'disbursementBatches', batch: current, results: [{ itemId: 'new-row', status: 'paid' }] };
    const report = review.find(after, [request]);
    const result = model.completeTemplateDisbursementBatch(current, { personnel: after.personnel, paymentResults: request.results });
    result.batch.duplicatePaymentReviews = [review.approval(report, request, '本次为差额补发')];
    after.disbursementBatches[0] = result.batch; after.personnel = result.personnel; after.residentOperationLog = result.operationEntries;
    await service.write({ before: before.database, after, token: before.token });
    const reopened = await new JsonDatabaseStore({ userDataPath: directory }).read();
    assert.equal(reopened.disbursementBatches[0].duplicatePaymentReviews[0].reason, '本次为差额补发');
    assert.deepEqual(reopened.disbursementBatches[1], old);
    assert.equal(reopened.personnel[0].disbursementHistory.length, 1);
    assert.ok(authorized.some((entry) => entry.path === '/funds' && entry.method === 'PATCH'));
    const denied = new FoundationWorkspaceService({ store, auth: { ...auth, authorize: async () => { throw Error('当前账号无写入权限'); } } });
    const snapshot = await denied.read(), unauthorized = structuredClone(snapshot.database);
    unauthorized.disbursementBatches[0].duplicatePaymentReviews[0].reason = '不应写入';
    await assert.rejects(denied.write({ before: snapshot.database, after: unauthorized, token: snapshot.token }), /无写入权限/u);
    assert.equal((await store.read()).disbursementBatches[0].duplicatePaymentReviews[0].reason, '本次为差额补发');
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});
