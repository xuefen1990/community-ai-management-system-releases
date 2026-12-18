'use strict';

const fs = require('node:fs/promises');
const { createReadStream } = require('node:fs');
const { createHash, randomUUID } = require('node:crypto');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const { createRequire } = require('node:module');
const { load, JSON_SCHEMA } = createRequire(require.resolve('electron-updater/package.json'))('js-yaml');
const { updatePlatform } = require('./backend-update-client');
const { compareVersions, normalizeReleaseNotes } = require('./update-service');

const platforms = {
  'darwin-arm64': { manifest: 'latest-mac.yml', suffix: '-arm64.zip' },
  'win32-x64': { manifest: 'latest.yml', suffix: '-win-x64.exe' },
};
const route = '/api/desktop-update/';
const releaseVersion = /^(?:0|[1-9]\d{0,7})\.(?:0|[1-9]\d{0,7})\.(?:0|[1-9]\d{0,7})$/u;
const limitedText = async (file, maximum) => {
  const stat = await fs.stat(file);
  if (!stat.isFile() || stat.size > maximum) throw Error('更新说明或索引文件大小不正确');
  return fs.readFile(file, 'utf8');
};

function validateMetadata(platform, info) {
  const spec = platforms[platform];
  const file = info?.files?.[0];
  if (!spec || !releaseVersion.test(info?.version || '') || info.files?.length !== 1 ||
      file?.url !== 'community-ai-management-system-' + info.version + spec.suffix ||
      typeof file.sha512 !== 'string' || !/^[A-Za-z0-9+/]{86}==$/u.test(file.sha512) ||
      !Number.isSafeInteger(file.size) || file.size <= 0) throw Error('更新清单中的版本、平台或文件校验信息不正确');
  return {
    version: info.version, files: [{ url: file.url, sha512: file.sha512, size: file.size }],
    path: file.url, sha512: file.sha512,
    releaseDate: typeof info.releaseDate === 'string' && Number.isFinite(Date.parse(info.releaseDate)) ? info.releaseDate : null,
    releaseNotes: normalizeReleaseNotes(info.releaseNotes).slice(0, 12000),
  };
}

async function fileHash(file) {
  const hash = createHash('sha512');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('base64');
}

class LanDesktopUpdateStore {
  constructor(directory) {
    this.directory = directory;
    this.tickets = new Map();
  }

  async importManifest(manifest) {
    const platform = Object.keys(platforms).find(key => platforms[key].manifest === path.basename(manifest));
    if (!platform) throw Error('请选择 latest.yml 或 latest-mac.yml 更新清单');
    const info = validateMetadata(platform, load(await limitedText(manifest, 100 * 1024), { schema: JSON_SCHEMA }));
    const source = path.dirname(manifest);
    if (!info.releaseNotes) {
      info.releaseNotes = (await limitedText(path.join(source, 'release-notes.md'), 48 * 1024)
        .catch(error => { if (error.code === 'ENOENT') return ''; throw error; })).trim().slice(0, 12000);
    }
    if (!info.releaseNotes) throw Error('请将本次更新说明保存为 release-notes.md，放在更新清单旁边');
    const parent = path.join(this.directory, platform);
    await fs.mkdir(parent, { recursive: true, mode: 0o700 });
    const target = path.join(parent, info.version);
    const folder = await fs.mkdtemp(path.join(parent, '.import-'));
    const file = info.files[0];
    try {
      const staged = path.join(folder, file.url);
      await fs.copyFile(path.join(source, file.url), staged);
      if ((await fs.stat(staged)).size !== file.size || await fileHash(staged) !== file.sha512) {
        throw Error('更新包和清单的校验信息不一致，请重新取得更新文件');
      }
      const blockmap = file.url + '.blockmap';
      const blockPath = path.join(source, blockmap);
      const blocks = await fs.stat(blockPath).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
      if (blocks) {
        if (!blocks.isFile() || blocks.size > 8 * 1024 * 1024) throw Error('更新块索引文件大小不正确');
        await fs.copyFile(blockPath, path.join(folder, blockmap));
      }
      await fs.writeFile(path.join(folder, 'release.json'), JSON.stringify(info), { mode: 0o600 });
      try { await fs.rename(folder, target); }
      catch (error) {
        if (!['ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error;
        const current = await this.read(platform, info.version);
        if (!current || current.info.sha512 !== info.sha512) throw Error('这个版本已有不同的更新包，请使用新的版本号');
      }
      return this.list();
    } finally { await fs.rm(folder, { recursive: true, force: true }); }
  }

  async read(platform, version) {
    if (!Object.hasOwn(platforms, platform) || !releaseVersion.test(version)) return null;
    const folder = path.join(this.directory, platform, version);
    try {
      const info = validateMetadata(platform, JSON.parse(await fs.readFile(path.join(folder, 'release.json'), 'utf8')));
      if (info.version !== version) return null;
      const file = path.join(folder, info.path);
      const stat = await fs.stat(file);
      return stat.isFile() && stat.size === info.files[0].size ? { info, file } : null;
    } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  }

  async latest(platform) {
    if (!Object.hasOwn(platforms, platform)) return null;
    const folders = await fs.readdir(path.join(this.directory, platform)).catch(error => {
      if (error.code === 'ENOENT') return []; throw error;
    });
    for (const version of folders.filter(name => releaseVersion.test(name)).sort((a, b) => compareVersions(b, a))) {
      const release = await this.read(platform, version);
      if (release) return release;
    }
    return null;
  }

  async history() {
    const rows = [];
    for (const platform of Object.keys(platforms)) {
      const folders = await fs.readdir(path.join(this.directory, platform), { withFileTypes: true }).catch(error => {
        if (error.code === 'ENOENT') return [];
        throw error;
      });
      for (const folder of folders) {
        if (!folder.isDirectory() || !releaseVersion.test(folder.name)) continue;
        const release = await this.read(platform, folder.name);
        if (!release) continue;
        const { version, releaseDate, releaseNotes, files } = release.info;
        rows.push({ platform, version, releaseDate, releaseNotes, size: files[0].size });
      }
    }
    return rows.sort((a, b) => compareVersions(b.version, a.version));
  }

  async list() {
    const rows = await Promise.all(Object.keys(platforms).map(async platform => {
      const release = await this.latest(platform);
      return release && { platform, version: release.info.version, size: release.info.files[0].size, releaseDate: release.info.releaseDate };
    }));
    return rows.filter(Boolean);
  }

  async offer(platform, currentVersion) {
    if (!releaseVersion.test(currentVersion || '')) throw Error('当前软件版本不正确');
    const latest = await this.latest(platform);
    if (!latest) return { noPackage: true };
    if (compareVersions(latest.info.version, currentVersion) <= 0) return null;
    const now = Date.now();
    for (const [key, value] of this.tickets) if (value.expires <= now) this.tickets.delete(key);
    if (this.tickets.size >= 500) throw Error('局域网更新请求过多，请稍后再试');
    const key = randomUUID();
    this.tickets.set(key, { platform, version: latest.info.version, expires: now + 3600000 });
    return { info: latest.info, key };
  }

  async serve(req, res, pathname) {
    const [key, platform, name, extra] = pathname.slice(route.length).split('/');
    const ticket = this.tickets.get(key);
    const spec = platforms[platform];
    const match = /^community-ai-management-system-(\d+\.\d+\.\d+)(-arm64\.zip|-win-x64\.exe)(\.blockmap)?$/u.exec(name);
    const fail = (status, extraHeaders) => { res.writeHead(status, extraHeaders); res.end(); };
    if (!ticket || ticket.expires <= Date.now() || ticket.platform !== platform || extra !== undefined ||
        !match || match[2] !== spec?.suffix || (!match[3] && match[1] !== ticket.version)) return fail(404);
    const release = await this.read(platform, match[1]);
    if (!release) return fail(404);
    const file = release.file + (match[3] || '');
    const stat = await fs.stat(file).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
    if (!stat?.isFile()) return fail(404);
    const headers = { 'Content-Type': 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
    let start = 0, end = stat.size - 1;
    if (req.headers.range) {
      const range = /^bytes=(\d+)-(\d*)$/u.exec(req.headers.range);
      if (range) {
        start = Number(range[1]);
        if (range[2]) end = Math.min(end, Number(range[2]));
      }
      if (!range || !Number.isSafeInteger(start) || start > end) return fail(416, { 'Content-Range': 'bytes */' + stat.size });
      headers['Content-Range'] = `bytes ${start}-${end}/${stat.size}`;
    }
    headers['Content-Length'] = end - start + 1;
    res.writeHead(req.headers.range ? 206 : 200, headers);
    if (req.method === 'HEAD' || !stat.size) return res.end();
    await pipeline(createReadStream(file, { start, end }), res);
  }
}

class LanDesktopUpdateClient {
  constructor(getOffer) { this.getOffer = getOffer; }

  async check({ currentVersion, platform = updatePlatform() }) {
    const result = await this.getOffer(platform, currentVersion);
    if (!result) return { hasUpdate: false };
    if (result.noPackage) return { hasUpdate: false, noPackage: true };
    const info = validateMetadata(platform, result.info);
    if (!/^[0-9a-f-]{36}$/u.test(result.key)) throw Error('主电脑更新凭据不正确');
    return {
      hasUpdate: compareVersions(info.version, currentVersion) > 0, latestVersion: info.version,
      releaseNotes: info.releaseNotes, updateInfo: info, source: '局域网主电脑',
      url: new URL(route + result.key + '/' + platform + '/', result.baseUrl).toString(),
    };
  }

  async feedOptions(release) {
    const { GenericProvider } = require('electron-updater/out/providers/GenericProvider');
    return { provider: 'custom', url: release.url, updateProvider: class extends GenericProvider {
      constructor(config, updater, options) {
        super(config, updater, { ...options, isUseMultipleRangeRequest: false });
      }
      async getLatestVersion() { return release.updateInfo; }
    } };
  }
}

module.exports = { LanDesktopUpdateClient, LanDesktopUpdateStore, route };
