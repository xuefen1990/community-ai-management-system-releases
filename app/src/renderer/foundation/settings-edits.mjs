import { onBeforeUnmount } from './vendor/assets/foundation-runtime.mjs';

// Only mounted editors participate. Never put form values or keys in a shared cache.
const editors = new Set();
export function watchSettingsEdits(isDirty, isBusy = () => false, save) {
  const editor = { isDirty, isBusy, save };
  editors.add(editor);
  onBeforeUnmount(() => editors.delete(editor));
}
export function hasSettingsEdits() {
  return [...editors].some(editor => editor.isDirty());
}
function chooseBeforeLeaving(canSave) {
  return new Promise(resolve => {
    const dialog = document.createElement('dialog');
    dialog.className = 'cfg-leave';
    dialog.setAttribute('aria-labelledby','cfg-leave-title');
    const title = document.createElement('h3');
    title.id='cfg-leave-title';
    title.textContent='本页有未保存的修改';
    const description=document.createElement('p');
    description.textContent=canSave?'离开前是否保存？':'放弃后将丢失本次修改，继续编辑可以保留当前输入。';
    const actions=document.createElement('footer');
    const choices=[['stay','继续编辑'],['discard','放弃修改']];
    if(canSave)choices.push(['save','保存并离开']);
    for(const [id,label] of choices){
      const button=document.createElement('button');
      button.type='button';
      button.textContent=label;
      button.dataset.choice=id;
      button.className=id==='save'?'btn btn-primary':'btn btn-outline';
      button.onclick=()=>dialog.close(id);
      actions.append(button);
    }
    dialog.append(title,description,actions);
    dialog.onclose=()=>{dialog.remove();resolve(dialog.returnValue);};
    document.body.append(dialog);
    dialog.showModal();
  });
}
let asking = false;
export async function mayLeaveSettings(dialogs) {
  if (asking) return false;
  if ([...editors].some(editor => editor.isBusy())) {
    dialogs.notify({ type: 'warning', message: '正在处理设置，请稍候再切换。' });
    return false;
  }
  if (!hasSettingsEdits()) return true;
  asking = true;
  try {
    const dirty = [...editors].filter(editor=>editor.isDirty());
    const choice=await chooseBeforeLeaving(dirty.every(editor=>editor.save));
    if(choice==='discard')return true;
    if(choice!=='save')return false;
    for(const editor of dirty) if(editors.has(editor)) await editor.save();
    return !hasSettingsEdits();
  } finally { asking = false; }
}
