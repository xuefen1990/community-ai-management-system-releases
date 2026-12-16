'use strict';
const {createHash}=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');

// Local display and context preferences only. Never duplicate memory text.
class MemoryPreferences {
  constructor(directory) {
    this.file=directory && path.join(directory,'ai-memory-preferences.json');
    this.values={};
    if (this.file && fs.existsSync(this.file)) {
      try { this.values=JSON.parse(fs.readFileSync(this.file,'utf8')); }
      catch { this.unavailable=true; }
    }
  }
  key(actor,id) {
    return createHash('sha256').update(JSON.stringify([actor.key,id])).digest('hex');
  }
  decorate(actor,rows) {
    return rows.map(row=>{
      const pref=this.values?.[this.key(actor,row.id)];
      return {...row,pinned:Boolean(pref?.pinned),expires:pref?.expires||0,
        inactive:Boolean(this.unavailable || (pref?.expires && pref.expires<=Date.now()))};
    }).sort((a,b)=>Number(b.pinned)-Number(a.pinned));
  }
  change(actor,id,kind) {
    if (this.unavailable) throw Error('本机记忆设置暂时不可用');
    const key=this.key(actor,id);
    const pref={...this.values[key]};
    if (kind==='pin') pref.pinned=!pref.pinned;
    else if (kind==='month') pref.expires=Date.now()+30*86400000;
    else if (kind==='always') pref.expires=0;
    else throw Error('无效的记忆设置');
    const next={...this.values,[key]:pref};
    if (this.file) {
      fs.writeFileSync(this.file+'.tmp',JSON.stringify(next),{mode:0o600});
      fs.renameSync(this.file+'.tmp',this.file);
    }
    this.values=next;
  }
}
module.exports={MemoryPreferences};
