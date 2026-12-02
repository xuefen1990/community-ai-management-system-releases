import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';

// Place each dependency beside its consumer. This preserves the versions
// resolved by the frozen source without replacing an older runtime's shared
// dependency with an incompatible version.
export async function copyJsRuntimeDependency(name, fromDirectory, toModules, ancestors=[]) {
  const resolver=createRequire(path.join(fromDirectory,'package.json'));
  let manifestPath;
  try {manifestPath=resolver.resolve(name+'/package.json');}
  catch(error) {
    if(error.code!=='ERR_PACKAGE_PATH_NOT_EXPORTED')throw error;
    let directory=path.dirname(resolver.resolve(name));
    while(true){
      const candidate=path.join(directory,'package.json');
      try {if(JSON.parse(await fs.readFile(candidate,'utf8')).name===name){manifestPath=candidate;break;}}
      catch(cause){if(cause.code!=='ENOENT')throw cause;}
      const parent=path.dirname(directory);if(parent===directory)throw error;directory=parent;
    }
  }
  const source=path.dirname(manifestPath), manifest=JSON.parse(await fs.readFile(manifestPath,'utf8'));
  if(manifest.gypfile || manifest.os || manifest.cpu || manifest.scripts?.install || manifest.scripts?.postinstall)throw Error('Native or install-time runtime dependency requires a fresh build: '+name);
  if(ancestors.includes(manifestPath))throw Error('Circular runtime dependency requires a fresh build: '+name);
  async function check(directory){for(const row of await fs.readdir(directory,{withFileTypes:true})){if(row.name==='node_modules')continue;const file=path.join(directory,row.name);if(row.isDirectory())await check(file);else if(row.isFile()&&row.name.endsWith('.node'))throw Error('Native runtime dependency requires a fresh build: '+name);}}
  await check(source);
  const target=path.join(toModules,name);await fs.mkdir(path.dirname(target),{recursive:true});
  await fs.rm(target,{recursive:true,force:true});
  await fs.cp(source,target,{recursive:true,dereference:true,filter:file=>path.basename(file)!=='node_modules'&&path.basename(file)!=='.DS_Store'});
  const copied=[{name,version:manifest.version}];
  for(const dependency of Object.keys(manifest.dependencies||{}))copied.push(...await copyJsRuntimeDependency(dependency,source,path.join(target,'node_modules'),[...ancestors,manifestPath]));
  return copied;
}
