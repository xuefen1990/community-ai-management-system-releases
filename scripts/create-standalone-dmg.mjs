// Build the drag-install volume separately from the signed application.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(project, 'app/package.json'));
const app = path.resolve(process.argv[2] || '');
const output = path.resolve(process.argv[3] || '');
if (!app.endsWith('.app') || !output.endsWith('.dmg')) throw Error('Pass a signed .app and output .dmg');
const manifest = JSON.parse(await fs.readFile(path.join(project, 'app/package.json'), 'utf8'));
const config = require('js-yaml').load(await fs.readFile(path.join(project, 'app/electron-builder.dmg.yml'), 'utf8')).dmg;
const title = config.title.replace('${version}', manifest.version);
const vendor = path.join(project, 'app/node_modules/dmg-builder/vendor');
const temporary = await fs.mkdtemp(path.join(project, 'app/.dmg-layout-'));
const source = path.join(temporary, 'source');
const writableImage = path.join(temporary, 'installer.dmg');
let mounted;
function run(command, args, options = {}) {
  const value = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 2 * 1024 * 1024, ...options });
  if (value.status !== 0) throw Error(`${command}: ${value.stderr || value.stdout}`);
  return value.stdout;
}
try {
  await fs.mkdir(source);
  run('/bin/cp', ['-cRp', app, path.join(source, path.basename(app))]);
  for (const item of config.contents.filter(row => row.type === 'link')) await fs.symlink(item.path, path.join(source, item.name || path.basename(item.path)));
  // Use a conventional HFS+ drag-install volume.
  run('hdiutil', ['create', '-srcfolder', source, '-fs', 'HFS+', '-volname', title, '-format', 'UDRW', '-ov', writableImage]);
  const info = require('plist').parse(run('hdiutil', ['attach', writableImage, '-readwrite', '-nobrowse', '-plist']));
  mounted = info['system-entities'].find(row => row['mount-point'])?.['mount-point'];
  if (!mounted) throw Error('Installer volume did not mount');
  const data = JSON.parse(run(require('app-builder-bin').appBuilderPath, ['dmg', '--volume', mounted,
    '--icon', path.join(project, 'app/build/icon.icns'), '--background', path.resolve(project, 'app', config.background)]));
  const locations = config.contents.map(row => `${JSON.stringify(row.name || (row.path ? path.basename(row.path) : path.basename(app)))}: (${row.x}, ${row.y})`).join(',\n');
  const env = { ...process.env, ...Object.fromEntries(Object.entries(data).map(([key,value]) => [key, String(value)])),
    volumePath: mounted, iconSize: String(config.iconSize), iconTextSize: String(config.iconTextSize),
    windowX: '400', windowY: '300', windowWidth: String(config.window.width), windowHeight: String(config.window.height),
    iconLocations: locations, PYTHONPATH: vendor, PYTHONIOENCODING: 'utf8' };
  delete env.backgroundColor;
  run('python3', [path.join(vendor, 'dmgbuild/core.py')], { cwd: vendor, env });
  const bookmark = path.join(temporary, 'background.bookmark');
  run('swift', [path.join(project, 'scripts/create-dmg-bookmark.swift'), data.backgroundFile, bookmark]);
  run('python3', ['-c', `from pathlib import Path
import sys
from ds_store import DSStore, DSStoreEntry
with DSStore.open(sys.argv[1], 'r+') as store:
    store.insert(DSStoreEntry('.', b'pBBk', b'blob', Path(sys.argv[2]).read_bytes()))
`, path.join(mounted, '.DS_Store'), bookmark], { env });
  run('hdiutil', ['detach', mounted]); mounted = null;
  await fs.mkdir(path.dirname(output), { recursive: true });
  run('hdiutil', ['convert', writableImage, '-format', 'UDZO', '-o', output, '-ov']);
  await fs.rm(output + '.blockmap', { force: true });
  console.log(JSON.stringify({ output, filesystem: 'HFS+', window: config.window, iconSize: config.iconSize }));
} finally {
  if (mounted) run('hdiutil', ['detach', mounted]);
  await fs.rm(temporary, { recursive: true, force: true });
}
