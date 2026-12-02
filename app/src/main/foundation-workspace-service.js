'use strict';
const { createHmac, randomBytes } = require('node:crypto');
const { isDeepStrictEqual: same } = require('node:util');
const { fail } = require('./foundation-data-model');
const WorkMode = require('../shared/work-mode');
const clone = value => value === undefined ? undefined : structuredClone(value);
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const identifiable = array => array.every(item => object(item) && item.id != null) && new Set(array.map(item => String(item.id))).size === array.length;
function workspaceCollections(database, collections) {
  if(collections===undefined)return database;
  if(!Array.isArray(collections)||collections.length>64||collections.some(key=>typeof key!=='string'||!/^[a-zA-Z][a-zA-Z0-9_]*$/.test(key)||['constructor','prototype','__proto__'].includes(key)))fail('INVALID_INPUT','业务数据范围不正确');
  return Object.fromEntries([...new Set(collections)].filter(key=>Object.hasOwn(database,key)).map(key=>[key,database[key]]));
}
function collectionPath(key) {
  if (['personnel', 'specialPersonnelProfiles', 'households'].includes(key)) return '/people';
  if (['partyMembers', 'partyActivists'].includes(key)) return '/party/members';
  if (key === 'visitRecords') return '/service-records';
  if (/^(dutyRecords|workItems|workEvidence|workProgressRecords|workResourceEntries|workAcceptances)$/.test(key)) return '/duty/plans';
  if (['lands', 'landParcel'].includes(key)) return '/land-parcels';
  if (/^(finance|resourceContracts|contractFee)/.test(key)) return '/finance-records';
  if (/^(fundsWorkbook|disbursement|farmlandSubsidy)/.test(key)) return '/funds';
  if (key === 'certificates') return '/certificate-records';
  if (key === 'documents' || key === 'aiFileIndexEntries') return '/documents';
  if (/^(document|writingProfiles)/.test(key)) return '/document-drafts';
  return '/system-settings';
}
function writeMethods(before, after, key = '') {
  if (Array.isArray(after) && (before === undefined || Array.isArray(before)) && [before || [], after].every(identifiable)) {
    const original = new Map((before || []).map(item => [String(item.id), item]));
    const next = new Map(after.map(item => [String(item.id), item]));
    const methods = new Set();
    for (const [id, item] of next) {
      if (!original.has(id)) methods.add('POST');
      else if (!same(original.get(id), item)) {
        const previous = original.get(id);
        methods.add(!previous.deletedAt && item.deletedAt ? 'DELETE' : 'PATCH');
        if (key === 'farmlandSubsidyLedgers') {
          const recycled = value => Boolean(value?.recycleInfo?.deletedAt);
          const oldRecords = new Map((previous.records || []).map(record => [String(record.id), record]));
          if (!recycled(previous) && recycled(item) || (item.records || []).some(record => !recycled(oldRecords.get(String(record.id))) && recycled(record))) methods.add('DELETE');
        }
      }
    }
    for (const id of original.keys()) if (!next.has(id)) methods.add('DELETE');
    return methods;
  }
  return new Set(['PATCH']);
}

function mergeWorkspace(before, after, current, location = '工作区') {
  if (same(before, after)) return clone(current);
  if (same(current, before) || same(current, after)) return clone(after);
  if (object(before) && object(after) && object(current)) {
    const result = clone(current);
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
      if (['__proto__', 'constructor', 'prototype'].includes(key)) fail('INVALID_INPUT', '业务字段不正确');
      const value = mergeWorkspace(before[key], after[key], current[key], `${location}.${key}`);
      if (value === undefined) delete result[key]; else result[key] = value;
    }
    return result;
  }
  if (Array.isArray(after) && Array.isArray(current) && (before === undefined || Array.isArray(before)) && [before || [], after, current].every(identifiable)) {
    const original = new Map((before || []).map(item => [String(item.id), item]));
    const desired = new Map(after.map(item => [String(item.id), item]));
    const latest = new Map(current.map(item => [String(item.id), item]));
    const result = new Map(latest);
    for (const id of new Set([...original.keys(), ...desired.keys()])) {
      const value = mergeWorkspace(original.get(id), desired.get(id), latest.get(id), `${location}[${id}]`);
      if (value === undefined) result.delete(id); else result.set(id, value);
    }
    // Respect the editor's displayed order, followed by concurrently added rows.
    return [...new Set([...desired.keys(), ...result.keys()])].filter(id => result.has(id)).map(id => result.get(id));
  }
  fail('VERSION_CONFLICT', `${location} 已被其他页面修改，请重新打开该记录后再保存`);
}
class FoundationWorkspaceService {
  constructor({ store, auth }) { this.store = store; this.auth = auth; this.secret = randomBytes(32); }
  invalidate() { this.secret = randomBytes(32); }
  async identity() {
    const status = await this.auth.status();
    if (!status.authenticated || !['licensed', 'trial'].includes(status.entitlement?.type) || status.account?.mustChangePassword) fail('PRODUCT_AUTH_REQUIRED', status.account?.mustChangePassword ? '首次登录请先修改初始密码' : "请先登录有效的村居账号");
    return JSON.stringify([status.account?.id || status.account?.phone, status.account?.mainAccountId]);
  }
  sign(database, identity) { return createHmac('sha256', this.secret).update(identity).update(JSON.stringify(database)).digest('hex'); }
  async read({collections} = {}) {
    const identity = await this.identity();
    workspaceCollections({}, collections);
    const database = collections && this.store.readCollections
      ? await this.store.readCollections(collections)
      : workspaceCollections(await this.store.read(), collections);
    if (identity !== await this.identity()) fail('WORKSPACE_CHANGED', '账号已切换，请重新打开页面');
    return { database, token: this.sign(database, identity) };
  }
  async write({ before, after, token, collections } = {}) {
    workspaceCollections({},collections);
    const identity = await this.identity();
    if (!object(before) || !object(after) || token !== this.sign(before, identity)) fail('WORKSPACE_CHANGED', '页面数据已失效或账号已切换，请重新打开后保存');
    const outcome = await this.store.update(async current => {
      if (identity !== await this.identity()) fail('WORKSPACE_CHANGED', '账号已切换，请重新打开页面');
      for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
        if (same(before[key], after[key])) continue;
        if (['settings', 'foundationSettings'].includes(key) && before[key]?.[WorkMode.setting] !== after[key]?.[WorkMode.setting]) {
          fail('INVALID_INPUT', '请在菜单设置中切换工作模式');
        }
        if(key==='fundsWorkbookProjects'||key==='fundsWorkbookTemplates')fail('INVALID_INPUT','年度项目请从专用办理入口保存');
        const path = collectionPath(key);
        for (const method of writeMethods(before[key], after[key], key)) await this.auth.authorize({ method, path });
      }
      const merged = mergeWorkspace(before, after, current);
      if (!same(before.farmlandSubsidyLedgers, after.farmlandSubsidyLedgers)) {
        const subsidy = require('../shared/contract-fee-model');
        const previous = new Map((current.farmlandSubsidyLedgers || []).map(ledger => [String(ledger.id), ledger]));
        for (const ledger of merged.farmlandSubsidyLedgers || []) {
          const prior = previous.get(String(ledger.id));
          if (!subsidy.isFarmlandSubsidyRecycled(ledger) && (!prior || subsidy.isFarmlandSubsidyRecycled(prior))) subsidy.assertFarmlandSubsidyYearAvailable(merged.farmlandSubsidyLedgers, ledger.year, ledger.id);
        }
      }
      require('../shared/contract-fee-model').assertContractFeeTransition(current, merged);
      require('../shared/funds-finance-links').assertTransition(current, merged);
      const links=require('./funds-resident-linker');
      let residentLinks;
      if(links.sourceCollections.some(k=>!same(current[k],merged[k]))){
        const prior=clone(merged),report=links.reconcile(merged,{before:current});
        if(report.stats.changed){
          await links.authorizeChanges(prior,merged,request=>this.auth.authorize(request));
          if(typeof this.store.createBackup!=='function')fail('BACKUP_UNAVAILABLE','自动建档前无法创建备份，本次资料未写入');
          const backup=await this.store.createBackup();if(backup?.ok!==true)fail('BACKUP_UNAVAILABLE','自动建档前备份失败，本次资料未写入');
        }
        if(report.stats.processed)residentLinks=report;
      }

      if(identity!==await this.identity())fail('WORKSPACE_CHANGED','账号已切换，本次资料未写入');
      for (const key of Object.keys(current)) delete current[key];
      Object.assign(current, merged);
      return { ok: true, residentLinks };
    });
    const database=workspaceCollections(outcome.data,collections);
    return { ok: true, database, token: this.sign(database, identity), residentLinks:outcome.result?.residentLinks };
  }
}
module.exports = { FoundationWorkspaceService, mergeWorkspace, collectionPath };
