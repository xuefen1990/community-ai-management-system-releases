'use strict';
const path = require('node:path');
const payload = require('../scripts/lib/runtime-payload.cjs');
module.exports = {
  files: payload.files,
  extraResources: payload.extraResources,
  beforePack: async context => { await payload.verifySource(context.packager.info.appDir); },
  afterPack: async context => {
    const resources = context.electronPlatformName === 'darwin'
      ? path.join(context.appOutDir, context.packager.appInfo.productFilename + '.app', 'Contents/Resources')
      : path.join(context.appOutDir, 'resources');
    await payload.verifyPayload(resources);
    await payload.verifyBackendPayload(resources);
  },
};
