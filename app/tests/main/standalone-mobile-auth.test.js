'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {forwardStandaloneAuth}=require('../../src/main/standalone-mobile-auth');
test('移动同步会话改密先用原密码向本机验证，不将同步令牌当账号JWT，也不保存密码',async()=>{
  const calls=[], user={id:'member',mainAccountId:'owner',phone:'13900000000',isActive:true};
  const mobile={workspace:{config:{authMode:'standalone',cloudBaseUrl:'http://127.0.0.1:3302',ownerId:'owner'},fetchImpl:async(url,options)=>{calls.push({url,...options});return{ok:true,json:async()=>url.endsWith('/login')?{token:'account-jwt',user}:{success:true}};}},pairings:new Map(),devices:async()=>({device:{userId:'member',keyHash:createHash('sha256').update('secret').digest('hex')}}),syncV2:{authorize:async()=>user}};
  const result=await forwardStandaloneAuth(mobile,{method:'PUT',headers:{authorization:'Bearer mobile2.sync','x-device-id':'device','x-device-key':'secret'}},'/password',{oldPassword:'synthetic-old',newPassword:'synthetic-new'});
  assert.equal(result.success,true);assert.equal(calls.length,2);assert(calls.every(c=>c.url.startsWith('http://127.0.0.1:3302/')));assert.equal(calls[0].headers.Authorization,undefined);assert.equal(calls[1].headers.Authorization,'Bearer account-jwt');assert.equal(JSON.parse(calls[0].body).password,'synthetic-old');
});
