'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { createRequire } = require('node:module');
const project = path.resolve(__dirname, '../..');
const semver = createRequire(path.join(project, 'app/package.json'))('semver');
const featureManifest = require('../../app/src/shared/desktop-features.json');
const excludedSourceFiles = [
  'src/renderer/foundation/vendor/assets/index-BXDL0R6w.js',
  'src/renderer/foundation/custom-ledger-workspace.mjs',
  'src/renderer/foundation/custom-ledger.css',
  // Retired pre-foundation UI is retained only in historical test fixtures.
  'src/renderer/js/local-auth-ui.js',
  'src/renderer/js/party-stage-stat-cards.js',
  'src/renderer/js/household-membership.js',
  'src/renderer/js/personnel-data-compatibility.js',
  'src/renderer/js/personnel-directory-ui.js',
  'src/renderer/js/personnel-excel-import.js',
  'src/renderer/js/personnel-import-merge.js',
  'src/renderer/js/personnel-search.js',
  'src/shared/special-personnel-profiles.js',
];
const files = ['src/**/*', 'package.json', '!**/.DS_Store', ...excludedSourceFiles.map(file => '!' + file)];
const extraResources = [{ from: '../backend', to: 'backend', filter: ['package.json', 'src/**/*', 'node_modules/**/*', '!data/**/*', '!.env*', '!**/*.log', '!tests/**/*'] }];
const browserOnlyPackages = ['dompurify', 'echarts', 'zrender'];

function requiredFiles() {
  return [...new Set([...featureManifest.coreFiles, ...featureManifest.features.flatMap(feature => feature.files)])];
}

async function verifyFiles(read, { compact = false } = {}) {
  for (const file of requiredFiles()) {
    const bytes = await read(file);
    if (!bytes?.length) throw Error(`运行包缺少必要功能文件：${file}`);
  }
  const packaged = JSON.parse((await read('src/shared/desktop-features.json')).toString());
  if (JSON.stringify(packaged) !== JSON.stringify(featureManifest)) throw Error('运行包功能清单与当前源码不一致');
  if (compact) for (const file of excludedSourceFiles) {
    if (await read(file)) throw Error(`运行包仍包含历史参考文件：${file}`);
  }
  return { features: featureManifest.features.map(feature => feature.key), requiredFiles: requiredFiles().length };
}

async function readOptional(file) {
  try { return await fs.readFile(file); } catch (error) { if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null; throw error; }
}

async function verifySource(appDirectory) {
  return verifyFiles(file => readOptional(path.join(appDirectory, file)));
}

async function verifyBackendPayload(resources) {
  const directory = path.join(resources, 'backend');
  for (const file of ['package.json', 'src/index.js', 'src/routes/authRoutes.js', 'node_modules/iconv-lite/encodings/index.js']) {
    if (!(await readOptional(path.join(directory, file)))?.length) throw Error(`运行包缺少账号服务文件：${file}`);
  }
  const manifest = JSON.parse(await fs.readFile(path.join(directory, 'package.json'), 'utf8'));
  const resolver = createRequire(path.join(directory, 'package.json'));
  const realDirectory = await fs.realpath(directory);
  for (const name of [...Object.keys(manifest.dependencies || {}), 'body-parser', 'iconv-lite/encodings']) {
    const resolved = await fs.realpath(resolver.resolve(name));
    const relative = path.relative(realDirectory, resolved);
    if (relative.startsWith('..') || path.isAbsolute(relative)) throw Error(`账号服务依赖解析到包外：${name}`);
  }
  return { backendDependencies: Object.keys(manifest.dependencies || {}) };
}

async function payloadReader(resources) {
  const unpacked = path.join(resources, 'app');
  if (await readOptional(path.join(unpacked, 'package.json'))) return { appDirectory: unpacked, read: file => readOptional(path.join(unpacked, file)) };
  const archive = path.join(resources, 'app.asar');
  const asar = createRequire(path.join(project, 'app/package.json'))('@electron/asar');
  return { archive, read: async file => {
    try { return asar.extractFile(archive, file); }
    catch (error) { if (/not found|does not exist|ENOENT/.test(error.message)) return null; throw error; }
  } };
}

async function verifyPayload(resources, { compact = true } = {}) {
  const payload = await payloadReader(resources);
  const result = await verifyFiles(payload.read, { compact });
  const manifest = JSON.parse((await payload.read('package.json')).toString());
  for (const name of Object.keys(manifest.dependencies || {})) {
    const entry = await payload.read(`node_modules/${name}/package.json`);
    if (!entry) throw Error(`运行包缺少依赖：${name}`);
    const pkg = JSON.parse(entry.toString());
    if (!semver.satisfies(pkg.version || '', manifest.dependencies[name])) throw Error(`运行依赖版本不符：${name}`);
    if (payload.appDirectory) {
      const resolved = createRequire(path.join(payload.appDirectory, 'package.json')).resolve(name);
      const actual = await fs.realpath(resolved);
      const relative = path.relative(await fs.realpath(payload.appDirectory), actual);
      if (relative.startsWith('..') || path.isAbsolute(relative)) throw Error(`运行依赖解析到包外：${name}`);
    } else {
      const exported = typeof pkg.exports === 'string' ? pkg.exports : pkg.exports?.['.'];
      const main = pkg.main || (typeof exported === 'string' ? exported : exported?.import) || 'index.js';
      let found = false;
      for (const suffix of ['', '.js', '/index.js']) if (await payload.read(`node_modules/${name}/${main.replace(/^\.\//, '')}${suffix}`)) { found = true; break; }
      if (!found) throw Error(`运行依赖入口缺失：${name}`);
    }
  }
  if (compact) {
    if (await readOptional(path.join(resources, 'app.asar.original'))) throw Error('运行包仍包含旧参考程序备份');
    for (const name of browserOnlyPackages) if (await payload.read(`node_modules/${name}/package.json`)) throw Error(`运行包重复携带浏览器资源的生成依赖：${name}`);
  }
  return { ...result, dependencies: Object.keys(manifest.dependencies || {}), version: manifest.version };
}

async function compactResources(resources) {
  const manifest = JSON.parse((await fs.readFile(path.join(resources, 'app/package.json'))).toString());
  for (const name of browserOnlyPackages) if (manifest.dependencies?.[name]) throw Error(`请先将浏览器生成依赖归类后再精简：${name}`);
  const excluded = ['app.asar.original', ...excludedSourceFiles.map(file => 'app/' + file), ...browserOnlyPackages.map(name => 'app/node_modules/' + name)];
  const removed = [];
  for (const file of excluded) {
    const target = path.join(resources, file);
    try { await fs.lstat(target); } catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    await fs.rm(target, { recursive: true, force: true }); removed.push(file);
  }
  async function removeFinderFiles(directory) {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const target = path.join(directory, entry.name);
      if (entry.name === '.DS_Store' && entry.isFile()) { await fs.rm(target); removed.push(path.relative(resources, target)); }
      else if (entry.isDirectory()) await removeFinderFiles(target);
    }
  }
  await removeFinderFiles(path.join(resources, 'app/src'));
  return { removed };
}

module.exports = { files, extraResources, excludedSourceFiles, browserOnlyPackages, featureManifest, requiredFiles, verifyFiles, verifySource, verifyPayload, verifyBackendPayload, compactResources };
