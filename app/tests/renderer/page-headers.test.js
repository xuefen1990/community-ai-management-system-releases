'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
test('每个桌面菜单均有统一标题定位策略，资金/证明/设置保留功能切换栏',async()=>{
 const {pageHeaderPolicies}=await import('../../src/renderer/foundation/page-headers.mjs');const features=require('../../src/shared/desktop-features.json').features;
 for(const feature of features)assert(pageHeaderPolicies[feature.route]?.title,feature.route);
 for(const route of ['/funds','/certificate-workspace','/settings','/assistant-records'])assert(pageHeaderPolicies[route].nav);
});
