// Browser file-upload adapter only. Android/WeChat pairing and data sync use the LAN workspace services.
export const MOBILE_INTEROP_PROTOCOL_VERSION = 1;

export function createMobileInterop(api) {
  return Object.freeze({
    protocolVersion: MOBILE_INTEROP_PROTOCOL_VERSION,
    scope: 'browser-file-upload',
    capabilities: Object.freeze({ fileUpload: true }),
    async getUploadSession(options) {
      const info = options ? await api.getMobileUploadInfo(options) : await api.getMobileUploadInfo();
      if (!info?.running || !info.token || !info.port) throw new Error(info?.error || '手机上传服务未能启动');
      const addresses = (info.ips || []).filter(ip => typeof ip === 'string' && ip.trim());
      return {
        expiresAt: info.expiresAt,
        ...(options?.ownerKey ? { uploadUrl: info.uploadUrl, qrDataUrl: info.qrDataUrl } : {}),
        addresses: addresses.map(ip => ({
          ip,
          url: `http://${ip.includes(':') ? `[${ip}]` : ip}:${info.port}${info.shortCode ? `/s/${info.shortCode}` : `/mobile_upload.html?token=${encodeURIComponent(info.token)}`}`,
          qrUrl: `http://${ip.includes(':') ? `[${ip}]` : ip}:${info.port}/mobile_upload.html?token=${encodeURIComponent(info.token)}`,
        })),
      };
    },
    onFileReceived(callback) { return api.onMobileFileUploaded(callback); },
  });
}
