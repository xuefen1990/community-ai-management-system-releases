'use strict';

// Add the desktop workbench callbacks to the authorized housing component during import.
function housingDisposalControls(code) {
  const edits = [
    ['props:{openReviewedImport:Function', 'props:{openBatchDelete:Function,openRecycleBin:Function,openReviewedImport:Function'],
    ['async function ie(Et){if(Et!=="clearAll")return;', 'async function ie(Et){if(Et==="recycleBin"){e.openRecycleBin?.(it);return}if(Et!=="clearAll")return;'],
    ['b(r(ml),{command:"clearAll",', 'e.openRecycleBin?b(r(ml),{command:"recycleBin"},{default:k(()=>[V("房屋回收站")]),_:1}):null,b(r(ml),{command:"clearAll",'],
    ['await pW("properties",Et.id),gt.success("房屋已停用")', 'await aa(pr("properties",Et.id)+"/deactivate",{method:"POST"}),gt.success("房屋已停用")'],
    ['V(" 批量导出 (.xlsx) ",-1)])]),_:1},8,["icon"])', 'V(" 批量导出 (.xlsx) ",-1)])]),_:1},8,["icon"]),e.openBatchDelete?b(r(we),{type:"danger",plain:true,class:"batch-btn-action",onClick:()=>e.openBatchDelete(Fe.value.map(row=>row.id),ut.value,async()=>{We();await it()})},{default:k(()=>[V("批量删除")]),_:1}):null'],
  ];
  for (const [target, replacement] of edits) {
    if (!code.includes(target)) throw Error('房屋批量操作入口与当前组件不匹配');
    code = code.replace(target, replacement);
  }
  return code;
}

module.exports = { housingDisposalControls };
