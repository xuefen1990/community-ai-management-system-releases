'use strict';

const { randomBytes } = require('node:crypto');

const privateFields = /^(?:name|personname|residentname|receivername|payee|accountname|idcard(?:number)?|identitycard|idnumber|identitynumber|externalidcard|phone(?:number)?|mobile(?:phone)?|contactphone|bank(?:card|account)(?:number)?|cardnumber|householdno|householdid|address|residentialaddress|homeaddress|registeredaddress|birthdate|姓名|居民姓名|收款人|持卡人|身份证(?:号|号码)?|证件号(?:码)?|银行卡(?:号|号码)?|银行账号|电话号码|联系方式|手机(?:号|号码)?|联系电话|户号|出生日期|(?:现居|居住|常住|户籍)?(?:住址|地址))$/iu;
const nameLabels = /((?:居民姓名|人员姓名|当事人|收款人|持卡人|姓名)[：:]\s*)([\p{Script=Han}·]{2,12}(?:(?:、|和|与|及)[\p{Script=Han}·]{2,12})*)(?=[\s、，,。；;）)」』]|$)/gu;
const unpunctuatedNameLabels = /((?:^|[，,；;。\s])(?:居民姓名|人员姓名|姓名)\s*)(?![和与及的])([\p{Script=Han}·]{2,6})(?=[，,。；;\n]|$)/gu;
const residentNames = /((?:请)?(?:帮)?(?:给|为)\s*)([\p{Script=Han}·]{2,6}(?:(?:、|和|与|及)[\p{Script=Han}·]{2,6})?)(?=\s*(?:开具|开一份|开个|开张|开一张|开|办理|拟写|出具|写一份))/gu;
const addresses = /((?:现居(?:住)?(?:地址|地)|居住地址|住址|户籍地址|家庭地址|常住地址|收件地址|地址)\s*(?:为|是|[:：])\s*|(?:目前|现)?居住在|现住(?:在)?|住在)([^\\\n\r，,。；;、！？!?）)」』\x22]{3,180})/gu;
const longNumber = /(?<![\dA-Za-z])\d(?:[ \u3000-]?\d){16}[ \u3000-]?[\dXx](?![\dA-Za-z])|(?<!\d)1(?:[ \u3000-]?\d){10}(?!\d)|(?<!\d)\d(?:[ \u3000-]?\d){11,18}(?!\d)/gu;
const labeledNumber = /((?:身份证(?:号(?:码)?)?|证件号(?:码)?|银行卡(?:号(?:码)?)?|银行账号|户号|联系电话|电话|手机号(?:码)?|联系方式)\s*[:：]\s*)([+\d][\dXx+()（）\- \u3000]{4,31}[\dXx])/gu;
const addressLine = /[\p{Script=Han}0-9]{2,36}(?:路|街|巷|弄|胡同|大道)\d{1,6}(?:号|弄)(?:\d{1,6}(?:幢|栋|单元|楼|号|室))*/gu;

function writingPrivateValues(value, found = new Set()) {
  if (!value || typeof value !== 'object') return found;
  for (const [field, item] of Object.entries(value)) {
    if (item && typeof item === 'object') writingPrivateValues(item, found);
    else if (privateFields.test(field.replace(/[-_\s]/gu, ''))) {
      const text = String(item ?? '').trim();
      if (text.length >= 2 && text.length <= 500) found.add(text);
    }
  }
  return found;
}

function createWritingPrivacy() {
  const nonce = randomBytes(6).toString('hex');
  const tokens = new Map();
  const originals = new Map();
  const registered = new Map();
  const tokenPattern = new RegExp(`\\[\\[LOCAL_${nonce}_\\d+\\]\\]`, 'gu');
  const add = value => {
    const text = String(value ?? '').trim();
    if (text.length < 2 || text.length > 500 || text.includes(`[[LOCAL_${nonce}_`)) return;
    registered.set(text, text);
    registered.set(JSON.stringify(text).slice(1, -1), text);
  };
  const addNames = (_whole, _label, names) => {
    const parts = names.split(/、|和|与|及/u);
    for (const name of parts.every(part => part.length >= 2) ? parts : [names]) add(name);
    return _whole;
  };
  const discover = value => {
    const text = String(value ?? '');
    text.replace(nameLabels, addNames).replace(unpunctuatedNameLabels, addNames).replace(residentNames, addNames);
    for (const match of text.matchAll(addresses)) add(match[2].trim());
    for (const match of text.matchAll(labeledNumber)) add(match[2]);
    for (const match of text.matchAll(longNumber)) add(match[0]);
    for (const match of text.matchAll(addressLine)) add(match[0]);
  };
  const escapeRegExp = value => value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  const maskMessages = (messages, known = []) => {
    for (const value of known) add(value);
    for (const message of messages) discover(message.content);
    if (!registered.size) return messages;
    const originalsInText = new RegExp([...registered.keys()].sort((a, b) => b.length - a.length).map(escapeRegExp).join('|'), 'gu');
    return messages.map(message => ({
      ...message,
      content: message.content.replace(originalsInText, match => {
        const original = registered.get(match);
        if (!tokens.has(original)) {
          const token = `[[LOCAL_${nonce}_${tokens.size + 1}]]`;
          tokens.set(original, token);
          originals.set(token, original);
        }
        return tokens.get(original);
      }),
    })).map((message, index) => index || message.role !== 'system' ? message : ({
      ...message,
      content: message.content + '\n隐私占位符形如 [[LOCAL_...]]，代表本机保存的原值。需要引用时原样复制对应占位符，不要拆分、改写或推测原值。',
    }));
  };
  const restore = value => {
    if (typeof value === 'string') return value.replace(tokenPattern, token => originals.get(token) || '');
    if (Array.isArray(value)) return value.map(restore);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, restore(item)]));
    return value;
  };
  return { maskMessages, restore };
}

module.exports = { createWritingPrivacy, writingPrivateValues };
