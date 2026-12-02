'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
class OrthoTiles {
  constructor(userDataPath) { this.file = path.join(userDataPath, 'settings', 'ortho-tiles.json'); }
  async inspect(directory) {
    const dir = await fs.realpath(directory);
    if (!(await fs.stat(dir)).isDirectory()) throw Error('请选择瓦片目录');
    let meta;
    for (const name of ['metadata.json', 'meta.json', 'tiles.json']) {
      try { const file = await fs.realpath(path.join(dir, name)); if (path.dirname(file) !== dir) throw Error('元数据不能链接到目录外'); const bytes = await fs.readFile(file); if (bytes.length > 1024 * 1024) throw Error('航拍元数据过大'); meta = JSON.parse(bytes.toString('utf8')); break; }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    if (!meta || typeof meta !== 'object') throw Error('目录中缺少 metadata.json、meta.json 或 tiles.json');
    const format = String(meta.tileFormat || meta.format || 'png').toLowerCase();
    if (!['png', 'jpg', 'jpeg', 'webp'].includes(format)) throw Error('航拍瓦片格式须为 png、jpg 或 webp');
    if (meta.minZoom != null && (!Number.isInteger(Number(meta.minZoom)) || Number(meta.minZoom) < 0 || Number(meta.minZoom) > 23)) throw Error('最小层级不正确');
    if (meta.maxZoom != null && (!Number.isInteger(Number(meta.maxZoom)) || Number(meta.maxZoom) < Number(meta.minZoom || 0) || Number(meta.maxZoom) > 23)) throw Error('最大层级不正确');
    if (meta.bounds && (!['minLat', 'maxLat', 'minLon', 'maxLon'].every(k => Number.isFinite(Number(meta.bounds[k]))) || Number(meta.bounds.minLat) >= Number(meta.bounds.maxLat) || Number(meta.bounds.minLon) >= Number(meta.bounds.maxLon))) throw Error('航拍范围不正确');
    return { dir, meta: { ...meta, tileFormat: format }, hasTiles: true, missing: false, lastDir: '' };
  }
  async config() {
    let saved; try { saved = JSON.parse(await fs.readFile(this.file, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw Error('航拍配置读取失败'); }
    if (!saved?.dir) return { dir: '', meta: null, hasTiles: false, missing: false, lastDir: '' };
    try { return await this.inspect(saved.dir); } catch { return { dir: '', meta: null, hasTiles: false, missing: true, lastDir: saved.dir }; }
  }
  async select(directory) {
    const config = await this.inspect(directory);
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    await fs.writeFile(this.file + '.tmp', JSON.stringify({ dir: config.dir }) + '\n', { mode: 0o600 });
    await fs.rename(this.file + '.tmp', this.file);
    return { ...config, success: true };
  }
  async clear() { await fs.rm(this.file, { force: true }); return { success: true, ...await this.config() }; }
  async tile({ x, y, z } = {}) {
    if (![x, y, z].every(Number.isInteger) || z < 0 || z > 23 || x < 0 || y < 0 || x >= 2 ** z || y >= 2 ** z) throw Error('航拍瓦片坐标不正确');
    const config = await this.config();
    if (!config.hasTiles) throw Error('航拍图源目录不可用，请由主账号重新选择');
    const file = await fs.realpath(path.join(config.dir, String(z), String(x), `${y}.${config.meta.tileFormat}`));
    const relative = path.relative(config.dir, file);
    if (relative.startsWith('..') || path.isAbsolute(relative)) throw Error('航拍瓦片不能位于已选目录外');
    const stat = await fs.stat(file);
    if (!stat.isFile() || stat.size > 4 * 1024 * 1024) throw Error('航拍瓦片大小不正确');
    return new Uint8Array(await fs.readFile(file));
  }
}
module.exports = { OrthoTiles };
