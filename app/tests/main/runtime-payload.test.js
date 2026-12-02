'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const payload = require('../../../scripts/lib/runtime-payload.cjs');

async function fixture(t) {
  const resources = await fs.mkdtemp(path.join(os.tmpdir(), 'desktop-payload-'));
  t.after(() => fs.rm(resources, { recursive: true, force: true }));
  const app = path.join(resources, 'app');
  async function put(file, data = 'synthetic fixture') { const target = path.join(app, file); await fs.mkdir(path.dirname(target), { recursive: true }); await fs.writeFile(target, data); }
  for (const file of payload.requiredFiles()) await put(file);
  await put('src/shared/desktop-features.json', JSON.stringify(payload.featureManifest));
  await put('package.json', JSON.stringify({ version: 'test', dependencies: {} }));
  return { resources, app, put };
}

test('runtime validation rejects an omitted ledger file even when the application shell exists', async t => {
  const f = await fixture(t);
  assert.equal((await payload.verifyPayload(f.resources)).features.includes('custom-ledgers'), true);
  await fs.rm(path.join(f.app, 'src/renderer/foundation/vendor/custom-ledger-297.mjs'));
  await assert.rejects(payload.verifyPayload(f.resources), /必要功能文件.*custom-ledger-297/);
});

test('builder pre-pack hook reads appDir from the real packager context and blocks a missing feature', async t => {
  const f = await fixture(t);
  const hooks = require('../../electron-builder.base.cjs');
  const { WinPackager } = require('app-builder-lib');
  const packager = Object.create(WinPackager.prototype);
  packager.info = { appDir: f.app };
  const context = { packager };
  await hooks.beforePack(context);
  await fs.rm(path.join(f.app, 'src/renderer/foundation/vendor/custom-ledger-297.mjs'));
  await assert.rejects(hooks.beforePack(context), /必要功能文件.*custom-ledger-297/);
});

test('compaction preserves current features and unrelated files, and rejects old backups until removed', async t => {
  const f = await fixture(t);
  for (const file of payload.excludedSourceFiles) await f.put(file);
  await f.put('src/.DS_Store');
  await f.put('node_modules/echarts/package.json', '{}');
  await f.put('data-preservation-marker', 'keep me');
  await fs.writeFile(path.join(f.resources, 'app.asar.original'), 'old reference');
  await assert.rejects(payload.verifyPayload(f.resources), /历史参考文件/);
  await payload.compactResources(f.resources);
  await payload.verifyPayload(f.resources);
  for (const file of payload.excludedSourceFiles) await assert.rejects(fs.access(path.join(f.app, file)), { code: 'ENOENT' });
  assert.equal(await fs.readFile(path.join(f.app, 'data-preservation-marker'), 'utf8'), 'keep me');
  await assert.rejects(fs.access(path.join(f.app, 'src/.DS_Store')), { code: 'ENOENT' });
});

test('packaged dependencies must exist inside the app, rather than resolve through an external symlink', async t => {
  const f = await fixture(t);
  await f.put('package.json', JSON.stringify({ dependencies: { 'fixture-package': '1.0.0' } }));
  await assert.rejects(payload.verifyPayload(f.resources), /缺少依赖/);
  const external = path.join(f.resources, 'external'); await fs.mkdir(external);
  await fs.writeFile(path.join(external, 'package.json'), JSON.stringify({ version: '1.0.0', main: 'index.js' }));
  await fs.writeFile(path.join(external, 'index.js'), 'module.exports = 1');
  await fs.mkdir(path.join(f.app, 'node_modules'), { recursive: true });
  await fs.symlink(external, path.join(f.app, 'node_modules/fixture-package'), 'junction');
  await assert.rejects(payload.verifyPayload(f.resources), /解析到包外/);
});

test('runtime validation rejects a stale cached dependency version', async t => {
  const f = await fixture(t);
  await f.put('package.json', JSON.stringify({ dependencies: { 'fixture-package': '2.0.0' } }));
  await f.put('node_modules/fixture-package/package.json', JSON.stringify({ version: '1.0.0', main: 'index.js' }));
  await f.put('node_modules/fixture-package/index.js', 'module.exports = 1');
  await assert.rejects(payload.verifyPayload(f.resources), /依赖版本不符/);
});

test('runtime validation accepts an application reached through a directory alias', async t => {
  const f = await fixture(t);
  await f.put('package.json', JSON.stringify({ dependencies: { 'fixture-package': '1.0.0' } }));
  await f.put('node_modules/fixture-package/package.json', JSON.stringify({ version: '1.0.0', main: 'index.js' }));
  await f.put('node_modules/fixture-package/index.js', 'module.exports = 1');
  const alias = f.resources + '-alias';
  await fs.symlink(f.resources, alias, 'junction');
  t.after(() => fs.unlink(alias));
  await payload.verifyPayload(alias);
});
