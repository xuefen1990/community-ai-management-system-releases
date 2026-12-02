import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
export function foundationExports(source, parse) {
  const nodes = parse(source, { ecmaVersion:'latest', sourceType:'module' }).body.filter(node => node.type.startsWith('Export'));
  const names = new Set(nodes.flatMap(node => (node.specifiers || []).map(item => item.exported.name)));
  if (!['app','router','useDialogStore'].every(name => names.has(name))) throw new Error('基础界面导出不完整，已停止刷新以保留原文件');
  return '\n' + nodes.map(node => source.slice(node.start,node.end)).join('\n') + '\n';
}
export async function refreshFoundation(project) {
  const root = path.join(project, 'app/src/renderer/foundation/vendor');
  const metadata = JSON.parse(await fs.readFile(path.join(root, 'provenance.json'), 'utf8'));
  const original = await fs.readFile(path.join(root, metadata.originalBundle), 'utf8');
  const target = path.join(root, 'assets/foundation-runtime.mjs');
  const current = await fs.readFile(target, 'utf8');
  const { parse } = require(path.join(project, 'app/node_modules/acorn'));
  const exports = foundationExports(current, parse);
  if (original.split('B1.mount("#app");').length !== 2) throw new Error('基础界面挂载入口发生变化，请检查适配脚本');
  const adapter = path.join(project, 'scripts/foundation-adaptations.cjs');
  delete require.cache[require.resolve(adapter)];
  const next = require(adapter)(original.replace('B1.mount("#app");', '')) + exports;
  if (next !== current) await fs.writeFile(target, next);
}
