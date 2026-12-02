import fs from 'node:fs/promises';
import { constants } from 'node:fs';

export async function ensureElectronRuntime(executable) {
  await fs.access(executable, constants.X_OK).catch(() => { throw new Error('Electron 开发运行时缺失。请执行 npm run dev:setup，或在 app 目录重新安装 Electron 运行时。'); });
}
