'use strict';

const { randomBytes, createHash } = require('node:crypto');
const { open, pairId, seal, seedOf } = require('./mini-program-crypto');

const PAIRING_PATH = '/api/desktop/pairing';
const pairingToken = bytes => createHash('sha256').update('desktop-pair-v1\0').update(bytes).digest('hex').slice(0, 48);
const validPort = port => Number.isInteger(port) && port > 0 && port <= 65535;

function privateAddress(address) {
  if (!/^\d{1,3}(?:\.\d{1,3}){3}$/u.test(address)) return false;
  const octets = address.split('.').map(Number);
  const [a, b] = octets;
  return octets.every(n => n <= 255) && (a === 10 || a === 172 && b >= 16 && b <= 31 || a === 192 && b === 168);
}

function createDesktopCode(address, port) {
  if (!privateAddress(address) || !validPort(port)) throw new Error('请先让主电脑连接局域网');
  const bytes = randomBytes(16);
  bytes.set(address.split('.').map(Number));
  bytes.writeUInt16BE(port, 4);
  return { code: bytes.toString('base64url'), token: pairingToken(bytes.subarray(6)) };
}

function readDesktopCode(code) {
  const bytes = Buffer.from(code, 'base64url');
  if (bytes.length !== 16 || bytes.toString('base64url') !== code) throw new Error('请填写主电脑生成的 22 位电脑配对码');
  const address = [...bytes.subarray(0, 4)].join('.');
  const port = bytes.readUInt16BE(4);
  if (!privateAddress(address) || !validPort(port)) throw new Error('配对码中的局域网地址无效');
  return { address, port, token: pairingToken(bytes.subarray(6)) };
}

function bindingEnvelope(token, requestId, issuedAt) {
  return { workspaceId: 'desktop-pairing-v1', mode: 'pair', keyId: pairId(token), requestId, issuedAt };
}

function respondToDesktopPairing(token, challenge, binding) {
  if (!challenge || challenge.keyId !== pairId(token) || !/^[a-f0-9]{32}$/u.test(challenge.requestId || '')
    || !Number.isSafeInteger(challenge.issuedAt) || Math.abs(Date.now() - challenge.issuedAt) > 120000) return null;
  return seal(binding, bindingEnvelope(token, challenge.requestId, challenge.issuedAt), seedOf(token), 'response');
}

async function resolveDesktopCode(code, fetchImpl) {
  const { address, port, token } = readDesktopCode(code);
  const request = bindingEnvelope(token, randomBytes(16).toString('hex'), Date.now());
  let response;
  try {
    response = await fetchImpl(`http://${address}:${port}${PAIRING_PATH}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request),
      redirect: 'error', signal: AbortSignal.timeout(5000),
    });
  } catch {
    throw new Error('无法连接主电脑，请确认两台电脑在同一局域网且主电脑已启用共享');
  }
  if (!response.ok) throw new Error('电脑配对码无效或已过期，请在主电脑重新生成');
  try {
    const envelope = await response.json();
    if (Object.keys(request).some(key => request[key] !== envelope[key])) throw new Error('配对回应不匹配');
    const { workspaceId, ownerId, channelPort, expiresAt } = open(envelope, seedOf(token), 'response');
    if (!/^[a-zA-Z0-9_-]{16,100}$/u.test(workspaceId || '') || typeof ownerId !== 'string' || !ownerId
      || !validPort(channelPort) || !Number.isSafeInteger(expiresAt) || expiresAt <= Date.now()) throw new Error('配对回应无效');
    return { endpoint: `http://${address}:${channelPort}`, workspacePort: port, workspaceId, ownerId, pairingToken: token, expiresAt };
  } catch {
    throw new Error('主电脑身份校验失败，请重新生成电脑配对码');
  }
}

module.exports = { PAIRING_PATH, createDesktopCode, respondToDesktopPairing, resolveDesktopCode };
