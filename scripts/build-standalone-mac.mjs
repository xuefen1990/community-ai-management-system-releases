#!/usr/bin/env node
// Build a full standalone DMG from a verified prior standalone runtime.
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import payload from './lib/runtime-payload.cjs';
import {copyJsRuntimeDependency} from './lib/copy-js-runtime-dependency.mjs';
import { createUpdateBlockmap } from './update-blockmap.mjs';
const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const baseline = process.argv[2];
const withUpdate = process.argv.includes('--with-update');
if (!baseline || !baseline.endsWith('.app')) throw Error('Usage: node scripts/build-standalone-mac.mjs <verified-standalone-baseline.app> [--with-update]');
const manifest = JSON.parse(await fs.readFile(path.join(project,'app/package.json'),'utf8'));
const previous = JSON.parse(await fs.readFile(path.join(baseline,'Contents/Resources/app/package.json'),'utf8'));
const addedRuntimeDependencies = Object.entries(manifest.dependencies || {}).filter(([name, version]) => previous.dependencies?.[name] !== version);
await payload.verifySource(path.join(project, 'app'));
const runtime = path.join(project,'app/.runtime/村居AI管理系统.app');
const output = path.join(project,'app/release',`村居AI管理系统-${manifest.version}-arm64.dmg`);
function run(command,args,cwd=project) { const r=spawnSync(command,args,{cwd,stdio:'inherit',env:{...process.env,CSC_IDENTITY_AUTO_DISCOVERY:'false'}});if(r.error || r.status !== 0) throw Error(`${command} failed: ${r.status}`); }
await fs.rm(path.dirname(runtime),{recursive:true,force:true}); await fs.mkdir(path.dirname(runtime),{recursive:true});
run('/bin/cp',['-cRp',baseline,runtime]);
async function writable(dir) { for(const e of await fs.readdir(dir,{withFileTypes:true})) {const p=path.join(dir,e.name);if(e.isSymbolicLink())continue;const stat=await fs.stat(p);await fs.chmod(p,stat.mode|0o600|(e.isDirectory()?0o100:0));if(e.isDirectory()) await writable(p);} }
await writable(runtime);
const resources=path.join(runtime,'Contents/Resources');
if (withUpdate) {
  await fs.writeFile(path.join(resources, 'app-update.yml'), [
    'provider: generic',
    'url: https://xuefeng0901.cn/api/update/electron/',
    'updaterCacheDirName: community-ai-management-system-updater',
    '',
  ].join('\n'));
}
// Pure JavaScript additions may be copied with their exact dependency closure.
// Native additions are rejected by the copier and require a fresh runtime.
for(const [name] of addedRuntimeDependencies) {
  const copied=await copyJsRuntimeDependency(name,path.join(project,'app'),path.join(resources,'app/node_modules'));
  console.log(JSON.stringify({addedRuntimeDependency:name,copied}));
}
for(const rel of ['app/src','backend/src']) {await fs.rm(path.join(resources,rel),{recursive:true,force:true});await fs.cp(path.join(project,rel),path.join(resources,rel),{recursive:true,verbatimSymlinks:true});}
for(const rel of ['app/package.json','backend/package.json']) await fs.copyFile(path.join(project,rel),path.join(resources,rel));
await payload.compactResources(resources);
await payload.verifyPayload(resources);
await payload.verifyBackendPayload(resources);
const info=path.join(runtime,'Contents/Info.plist');
run('/usr/libexec/PlistBuddy',['-c',`Set :CFBundleShortVersionString ${manifest.version}`,info]);
run('/usr/libexec/PlistBuddy',['-c',`Set :CFBundleVersion ${manifest.version}`,info]);
run(process.execPath,['-e',"for(const n of Object.keys(require('./package.json').dependencies))require.resolve(n);"],path.join(resources,'app'));
run(process.execPath,['-e',"require('express');require('body-parser');require('iconv-lite/encodings');"],path.join(resources,'backend'));
run('xattr',['-cr',runtime]);
run('codesign',['--force','--deep','--sign','-',runtime]);
run('codesign',['--force','--sign','-','-r=designated => identifier \"com.community.ai.management\"',runtime]);
run('codesign',['--verify','--deep','--strict','--verbose=2',runtime]);
await fs.mkdir(path.dirname(output),{recursive:true});
run('/usr/bin/xcrun',['swift',path.join(project,'scripts/create-dmg-background.swift'),path.join(project,'app/build/dmg-background.png')]);
run(process.execPath,[path.join(project,'scripts/create-standalone-dmg.mjs'),runtime,output]);
await fs.access(output);
if (withUpdate) {
  const updateName = `community-ai-management-system-${manifest.version}-arm64.zip`;
  const updatePath = path.join(path.dirname(output), updateName);
  await fs.rm(updatePath, { force: true });
  run('ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', runtime, updatePath]);
  run('unzip', ['-tqq', updatePath]);
  await createUpdateBlockmap(updatePath);
  const archive = await fs.readFile(updatePath);
  const sha512 = createHash('sha512').update(archive).digest('base64');
  await fs.writeFile(path.join(path.dirname(output), 'latest-mac.yml'), [
    `version: ${manifest.version}`,
    'files:',
    `  - url: ${updateName}`,
    `    sha512: ${sha512}`,
    `    size: ${archive.length}`,
    `path: ${updateName}`,
    `sha512: ${sha512}`,
    `releaseDate: ${new Date().toISOString()}`,
    '',
  ].join('\n'));
}
console.log(JSON.stringify({version:manifest.version,output,runtime}));
