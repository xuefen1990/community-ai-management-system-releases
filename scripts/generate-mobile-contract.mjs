import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const contract = JSON.parse(await fs.readFile(path.join(root, 'shared/mobile/contract.json'), 'utf8'));
if (contract.schemaVersion !== 1 || contract.protocolRevision !== 1 || new Set(contract.features).size !== contract.features.length) throw new Error('移动契约不完整或包含重复功能');
await fs.writeFile(path.join(root, 'app/src/main/mobile-contract.generated.json'), JSON.stringify(contract, null, 2) + '\n');
console.log(`Generated mobile contract ${contract.businessVersion}: ${contract.features.length} features`);

for (const [source,target] of [['sync-policy.json','mobile-sync-policy.generated.json'],['sync-core.js','mobile-sync-core.generated.js']]) await fs.copyFile(path.join(root,'shared/mobile',source),path.join(root,'app/src/main',target));
const residentPolicy=JSON.parse(await fs.readFile(path.join(root,'shared/mobile/resident-policy.json'),'utf8'));
await fs.writeFile(path.join(root,'app/src/shared/resident-policy.generated.js'),`// Generated from shared/mobile/resident-policy.json. Do not edit.\n(function(root){const policy=${JSON.stringify(residentPolicy)};if(typeof module!=='undefined'&&module.exports)module.exports=policy;if(root)root.CommunityResidentPolicy=policy;})(typeof window==='undefined'?globalThis:window);\n`);
const workMode = JSON.parse(await fs.readFile(path.join(root, 'shared/mobile/work-mode.json'), 'utf8'));
await fs.writeFile(path.join(root, 'app/src/shared/work-mode.generated.js'), `// Generated from shared/mobile/work-mode.json. Do not edit.\n(function(root){const policy=${JSON.stringify(workMode)};if(typeof module!=='undefined'&&module.exports)module.exports=policy;if(root)root.CommunityWorkModePolicy=policy;})(typeof window==='undefined'?globalThis:window);\n`);
