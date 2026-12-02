import {createVNode as h,ref,onMounted,reference297LedgerBindings as bindings,useAppStore} from './vendor/assets/foundation-runtime.mjs';
import {CustomLedgerReferenceView,useCustomLedgerReminders} from './vendor/custom-ledger-297.mjs';
import {initializeLedgerAccess,canLedger,deletedLedgerItems,restoreLedgerItem} from './custom-ledger-reference-api.mjs';
const {be:Button,ma:Dialog}=bindings;
export const CustomLedgerPage={name:'CommunityCustomLedgerPage',setup(){
  const ready=ref(false),error=ref(''),trash=ref(false),deleted=ref([]),recovering=ref(false),generation=ref(0);
  onMounted(async()=>{try{const access=await initializeLedgerAccess();if(!access.allowed)throw Error('当前账号没有自定义台账查看权限');await window.communityLoadLedgerAssets();ready.value=true;}catch(cause){error.value=cause.message;}});
  async function openTrash(){try{deleted.value=await deletedLedgerItems();trash.value=true;}catch(cause){window.showToast?.(cause.message,'error');}}
  async function restore(item){if(recovering.value)return;recovering.value=true;try{await restoreLedgerItem(item);deleted.value=await deletedLedgerItems();generation.value++;window.showToast?.('已恢复');}catch(cause){window.showToast?.(cause.message,'error');}finally{recovering.value=false;}}
  return()=>h('div',{class:'community-custom-ledger-page'},[
    error.value?h('p',{role:'alert'},error.value):ready.value?h(CustomLedgerReferenceView,{key:generation.value}):h('p',{role:'status'},'正在加载自定义台账…'),
    ready.value?h(Button,{class:'custom-ledger-recovery-entry',text:true,onClick:openTrash},()=> '已删除数据'):null,
    h(Dialog,{modelValue:trash.value,'onUpdate:modelValue':v=>trash.value=v,title:'已删除数据',width:'620px',alignCenter:true,destroyOnClose:true},{default:()=>deleted.value.length?h('ul',{class:'custom-ledger-recovery-list'},deleted.value.map(item=>h('li',{key:item.kind+item.id},[h('span',null,`${item.kind==='ledger'?'台账':'记录'}：${item.name||'未命名'}`),h(Button,{disabled:!canLedger('update'),loading:recovering.value,onClick:()=>restore(item)},()=> '恢复')]))):h('p',null,'暂无已删除数据'),footer:()=>h(Button,{onClick:()=>trash.value=false},()=> '关闭')})
  ]);
}};
export function installReferenceLedgerReminders(){
  const store=useCustomLedgerReminders(),shell=useAppStore();let busy=false,disposed=false,queued=false;
  const paint=()=>{const label=shell.allMenus.find(m=>m.key==='custom-ledgers')?.label||'自定义台账';document.querySelectorAll('aside button[data-custom-ledger-reminders]').forEach(b=>b.removeAttribute('data-custom-ledger-reminders'));if(store.summary.totalAttention){const button=[...document.querySelectorAll('aside button')].find(b=>b.textContent.trim()===label);button?.setAttribute('data-custom-ledger-reminders',String(store.summary.totalAttention));}};
  const refresh=async()=>{if(disposed||document.visibilityState==='hidden')return;if(busy){queued=true;return;}busy=true;try{const access=await initializeLedgerAccess();if(access.allowed)await store.refresh(true);else store.clear();paint();}catch{store.clear();paint();}finally{busy=false;if(queued){queued=false;queueMicrotask(refresh);}}};
  const observer=new MutationObserver(paint);observer.observe(document.body,{childList:true,subtree:true});
  const timer=setInterval(refresh,60000);window.addEventListener('focus',refresh);window.addEventListener('custom-module-reminders-changed',refresh);
  document.addEventListener('visibilitychange',refresh);void refresh();
  return()=>{disposed=true;clearInterval(timer);observer.disconnect();window.removeEventListener('focus',refresh);window.removeEventListener('custom-module-reminders-changed',refresh);document.removeEventListener('visibilitychange',refresh);};
}
