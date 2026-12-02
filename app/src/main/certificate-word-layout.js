'use strict';
const fs=require('node:fs/promises'),nativeFs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {execFile}=require('node:child_process'),{promisify}=require('node:util'),{pathToFileURL}=require('node:url');
const run=promisify(execFile);
const escape=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const decode=s=>s.replace(/&#x([\da-f]+);|&#(\d+);|&(amp|lt|gt|quot|apos);/gi,(_,hex,num,key)=>hex?String.fromCodePoint(parseInt(hex,16)):num?String.fromCodePoint(Number(num)):({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"})[key]);
function substitute(xml, values, { optionalLabels = new Set(), literalEdits = () => [] } = {}) {
 const variables = new Set(), missing = new Set();
 const output = xml.replace(/<w:p\b[\s\S]*?<\/w:p>/g, paragraph => {
  const nodes = [...paragraph.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g)].map(m => ({ index: m.index, raw: m[0], value: decode(m[1]), tag: m[0].slice(0, m[0].indexOf('>') + 1) }));
  let cursor = 0;
  for (const node of nodes) { node.start = cursor; cursor += node.value.length; node.end = cursor; }
  const plain = nodes.map(node => node.value).join(''), edits = [...literalEdits(plain)];
  for (const match of plain.matchAll(/\{([^{}]+)\}/g)) {
   const label = match[1].trim(); variables.add(label);
   if (!values) continue;
   const value = values.get(label);
   if (value == null || value === '' && !optionalLabels.has(label)) { missing.add(label); continue; }
   edits.push({ start: match.index, end: match.index + match[0].length, value: String(value) });
  }
  // Work backwards in the original paragraph coordinates, including phrases split across styled runs.
  for (const edit of edits.sort((a, b) => b.start - a.start)) {
   let inserted = false;
   for (const node of nodes) {
    if (node.end <= edit.start || node.start >= edit.end) continue;
    const a = Math.max(0, edit.start - node.start), b = Math.min(node.value.length, edit.end - node.start);
    node.value = node.value.slice(0, a) + (inserted ? '' : edit.value) + node.value.slice(b); inserted = true;
   }
  }
  for (const node of nodes.reverse()) paragraph = paragraph.slice(0, node.index) + node.tag.replace(/>$/, ' xml:space="preserve">').replace(/xml:space="preserve"([^>]*?) xml:space="preserve"/, 'xml:space="preserve"$1') + escape(node.value) + '</w:t>' + paragraph.slice(node.index + node.raw.length);
  return paragraph;
 });
 return { xml: output, variables: [...variables], missing: [...missing] };
}
function binary(){const candidates=[process.env.COMMUNITY_OFFICE_BINARY,...(process.platform==='darwin'?['/Applications/LibreOffice.app/Contents/MacOS/soffice']:process.platform==='win32'?[path.join(process.env.ProgramFiles||'C:/Program Files','LibreOffice/program/soffice.exe')]:['/usr/bin/libreoffice','/usr/bin/soffice']),...String(process.env.PATH||'').split(path.delimiter).filter(Boolean).map(p=>path.join(p,process.platform==='win32'?'soffice.exe':'soffice'))];return candidates.find(p=>p&&nativeFs.existsSync(p));}
async function pdf(buffer,{converter=binary()}={}){if(!converter)throw Error('本机没有可用的 Word 转换工具；请安装 LibreOffice，或明确选择系统 A4 版式输出');const directory=await fs.mkdtemp(path.join(os.tmpdir(),'community-certificate-word-'));try{const input=path.join(directory,'proof.docx');await fs.writeFile(input,buffer,{mode:0o600});
 const env={...process.env};if(process.platform==='darwin'){
  // Headless Office's fontconfig backend needs an explicit writable cache and
  // the downloaded system CJK font directory. Never install or change fonts.
  const config=path.join(directory,'fonts.conf');await fs.writeFile(config,'<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "urn:fontconfig:fonts.dtd"><fontconfig><dir>/System/Library/Fonts</dir><dir>/System/Library/AssetsV2/com_apple_MobileAsset_Font8</dir><dir>/Library/Fonts</dir><cachedir>'+escape(path.join(directory,'font-cache'))+'</cachedir><alias><family>宋体</family><prefer><family>Songti SC</family></prefer></alias><alias><family>仿宋</family><prefer><family>STFangsong</family></prefer></alias></fontconfig>');env.FONTCONFIG_FILE=config;
 }
 await run(converter,['-env:UserInstallation='+pathToFileURL(path.join(directory,'profile')).href,'--headless','--convert-to','pdf','--outdir',directory,input],{timeout:45000,maxBuffer:1024*1024,windowsHide:true,env});const bytes=await fs.readFile(path.join(directory,'proof.pdf'));if(!bytes.subarray(0,5).equals(Buffer.from('%PDF-')))throw Error('Word 转换未生成有效 PDF');return bytes;}catch(e){throw Error('Word 版式转换失败：'+e.message+'。可明确选择系统 A4 版式输出');}finally{await fs.rm(directory,{recursive:true,force:true});}}
module.exports={substitute,pdf,binary};
