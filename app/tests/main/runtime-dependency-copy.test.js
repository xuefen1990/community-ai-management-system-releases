'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
test('new JavaScript dependency closure keeps consumer-specific versions and rejects native modules',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'community-dependency-copy-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const write=async(rel,data)=>{const p=path.join(dir,rel);await fs.mkdir(path.dirname(p),{recursive:true});await fs.writeFile(p,JSON.stringify(data));};
 await write('source/package.json',{});await write('source/node_modules/added/package.json',{name:'added',version:'1.0.0',main:'index.js',dependencies:{shared:'2.0.0'}});
 await fs.writeFile(path.join(dir,'source/node_modules/added/index.js'),'module.exports=require("shared").version');
 await write('source/node_modules/shared/package.json',{name:'shared',version:'2.0.0',main:'index.js',exports:'./index.js'});
 await fs.writeFile(path.join(dir,'source/node_modules/shared/index.js'),'module.exports={version:"2.0.0"}');
 await write('target/shared/package.json',{name:'shared',version:'1.0.0',main:'package.json'});
 const {copyJsRuntimeDependency}=await import('../../../scripts/lib/copy-js-runtime-dependency.mjs');
 const copied=await copyJsRuntimeDependency('added',path.join(dir,'source'),path.join(dir,'target'));
 assert.equal(copied.length,2);assert.equal(require(path.join(dir,'target/added')),'2.0.0');assert.equal(require(path.join(dir,'target/shared')).version,'1.0.0');
 await write('source/node_modules/native/package.json',{name:'native',version:'1.0.0',gypfile:true});
 await assert.rejects(copyJsRuntimeDependency('native',path.join(dir,'source'),path.join(dir,'target')),/Native/);
 await assert.rejects(copyJsRuntimeDependency('missing',path.join(dir,'source'),path.join(dir,'target')),/Cannot find module/);
});
