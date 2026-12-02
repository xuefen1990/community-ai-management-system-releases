'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function fixture(role = 'main_account', permissions = {}, memberWorkbench) {
  let mount, unmount, route, amountCents = 123456, requests = 0;
  const events = new Map(), original = { name: 'OriginalOverview' };
  const router = { getRoutes: () => [{ name: 'overview', path: '/overview', meta: { requiresAuth: true }, components: { default: original } }], addRoute: value => { route = value; }, push() {} };
  const context = { h: (tag, props, children) => ({ tag, props, children }), createVNode: component => ({ component }),
    ref: value => ({ value }), onMounted: callback => { mount = callback; }, onBeforeUnmount: callback => { unmount = callback; },
    Date, setInterval: () => 1, clearInterval() {}, window: { addEventListener: (name, callback) => events.set(name, callback), removeEventListener: name => events.delete(name), api: {
      getLocalAuthStatus: async () => ({ authenticated: true, account: { role, permissions } }),
      businessRequest: async input => { requests++; assert.equal(input.path, '/api/v3/finance-account-balance'); return { ok: true, data: { status: 'ready', amountCents, asOfDate: '2026-10-04' } }; },
    } } };
  const source = fs.readFileSync(require.resolve('../../src/renderer/foundation/finance-balance-card.mjs'), 'utf8').replace(/^import[^\n]+\n/, '').replace('export function installOverviewBalance', 'function installOverviewBalance');
  vm.runInNewContext(source + '\ninstallOverviewBalance({router, memberWorkbench});', vm.createContext({ ...context, router, memberWorkbench }));
  const render = context.window.communityOverviewBalanceCard.setup();
  const flush = () => new Promise(resolve => setImmediate(resolve));
  return { render, original, events, requests: () => requests, update: value => { amountCents = value; }, mount: async () => { mount(); await flush(); }, unmount: () => unmount(), flush };
}

test('overview registers an in-place card using cumulative balance and refreshes current data', async () => {
  const ui = fixture(); await ui.mount();
  assert.match(JSON.stringify(ui.render()), /1,234.56/);
  assert.match(ui.render().props.class, /wb-stat-card/);
  ui.update(-98765); await ui.events.get('focus')();
  assert.match(JSON.stringify(ui.render()), /-987.65/);
  ui.unmount(); assert.equal(ui.events.size, 0);
});

test('overview only requests financial data for authorized accounts', async () => {
  const denied = fixture('member', { workspace: ['view'] }); await denied.mount();
  assert.equal(denied.requests(), 0); assert.equal(denied.render(), null);
  const legacy = fixture('member', { finance: ['view', 'update'] }); await legacy.mount();
  assert.equal(legacy.requests(), 0); assert.equal(legacy.render(), null);
  const allowed = fixture('main_account'); await allowed.mount();
  assert.equal(allowed.requests(), 1); assert.match(JSON.stringify(allowed.render()), /账户余额/);
});

test('the shared workbench renders the member monthly summary in the finance card without an entry to the ledger', async () => {
  const summary = { finance: { incomeCents: 250000, expenseCents: 20000, balanceCents: 230000 } };
  const ui = fixture('member', {}, { current: { member: true, summary } });
  await ui.mount();
  const card = ui.render();
  assert.match(card.props.class, /wb-stat-card card-blue/);
  assert.match(JSON.stringify(card), /2,300\.00.*2,500\.00.*200\.00/);
  assert.equal(card.props.onClick, undefined);
  assert.equal(card.children.some(child => child.tag === 'button'), false);
  assert.equal(ui.requests(), 0);
  ui.unmount();
});
