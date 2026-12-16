import { createElementVNode as h, createVNode, ref, onMounted, onBeforeUnmount } from './vendor/assets/foundation-runtime.mjs';

export function installContractReminders({router,loadScript}) {
  const Reminders={name:'ContractFeeDashboardReminders',setup(){
    const rows=ref([]),error=ref('');let active=true,sequence=0,timer;
    async function refresh(){const ticket=++sequence;try{
      const status=await window.api.getLocalAuthStatus(),account=status?.account;
      if(!active||ticket!==sequence)return;
      if(!status?.authenticated||!['main_account','unit_admin'].includes(account?.role)||String(account.mainAccountId||account.id)!==String(account.id)){rows.value=[];return;}
      await loadScript('../shared/contract-workspace-policy.js');
      const db=await window.communityFoundationApi.readDb({collections:['settings','contractFeeDistributionPlans','contractFeeDistributionBatches','disbursementBatches']});
      const latest=await window.api.getLocalAuthStatus();
      if(!active||ticket!==sequence)return;
      if(!latest?.authenticated||JSON.stringify(latest.account)!==JSON.stringify(account)){rows.value=[];return;}
      rows.value=window.ContractWorkspacePolicy.reminders(db);error.value='';
    }catch(cause){if(active&&ticket===sequence){rows.value=[];error.value=cause.message;}}}
    function clear(){sequence++;rows.value=[];error.value='';}
    function open(row){window.communityPendingFundsReminder=row;router.push('/funds');}
    onMounted(()=>{refresh();timer=setInterval(refresh,60000);window.addEventListener('product-auth-required',clear);window.addEventListener('focus',refresh);window.addEventListener('contract-fee-reminders-changed',refresh);});
    onBeforeUnmount(()=>{active=false;sequence++;clearInterval(timer);window.removeEventListener('product-auth-required',clear);window.removeEventListener('focus',refresh);window.removeEventListener('contract-fee-reminders-changed',refresh);});
    return()=>rows.value.length||error.value?h('section',{class:'community-contract-reminders','aria-label':'承包费发放待办','data-testid':'contract-payment-reminders'},[
      h('header',{},[h('strong',{},'承包费发放待办'),h('span',{},`${rows.value.length}项`)]),
      error.value?h('button',{onClick:refresh},'提醒读取失败，点击重试'):null,
      ...rows.value.map(row=>h('button',{key:row.id,class:'contract-reminder-row',onClick:()=>open(row)},[
        h('strong',{},`${row.year}年 · ${row.name}`),h('span',{},`${row.dueDate} · ${row.remaining<0?'已逾期'+Math.abs(row.remaining)+'天':row.remaining===0?'今日到期':'还有'+row.remaining+'天'}`),
        h('small',{},row.needsAnnualPlan?'尚未建立本年度方案，点击开始准备':`待完成：${row.groups.join('、')}　继续办理 →`),
      ])),
    ]):null;
  }};
  const WorkQueue={name:'OverviewWorkQueue',setup(){
    const tasks=ref([]);
    let active=true, generation=0;
    const request=async path=>{
      const result=await window.api.businessRequest({path:`/api/v3${path}`});
      if(!result?.ok)throw Error('待办暂无法读取');
      return result.data;
    };
    const canView=(account,key)=>account.role!=='member'||account.permissions?.[key]?.includes('view');
    async function refresh(){
      const ticket=++generation;
      try {
        const status=await window.api.getLocalAuthStatus(),account=status?.account;
        if(!active||ticket!==generation)return;
        if(!status?.authenticated||!account?.id){tasks.value=[];return;}
        const identity=JSON.stringify([account.id,account.mainAccountId,account.permissions]);
        const owner=['main_account','unit_admin'].includes(account.role)&&String(account.mainAccountId||account.id)===String(account.id);
        const results=await Promise.allSettled([
          canView(account,'funds')?request('/funds-workbooks?overviewQueue=1'):null,
          canView(account,'certificate')?request('/certificate-ai-drafts?summary=1'):null,
          canView(account,'document')?window.api.listDraftDocuments({status:'draft',ownerUserId:account.id,summary:true}):null,
          owner?request('/dashboard/owner-queue'):null,
        ]);
        if(!active||ticket!==generation)return;
        const latest=await window.api.getLocalAuthStatus();
        if(!active||ticket!==generation)return;
        if(!latest?.authenticated||JSON.stringify([latest.account?.id,latest.account?.mainAccountId,latest.account?.permissions])!==identity){tasks.value=[];return;}
        const [funds,certificate,document,queue]=results.map(result=>result.status==='fulfilled'?result.value:null);
        const docSummary=document?.ok?document.data:null;
        tasks.value=[
          {label:'名单待核对',path:'/funds',...funds?.review},
          {label:'待登记发放',path:'/funds',...funds?.payment},
          {label:'AI 证明草稿',path:'/certificate-workspace',...certificate},
          {label:'公文草稿',path:'/drafting',...docSummary},
        ].filter(item=>item.id&&item.count>0);
        if(Array.isArray(queue)) tasks.value.push(...queue.filter(row=>window.CommunityWorkModeUi?.sectionVisible(row.menu)));
        if(results.some(r=>r.status==='rejected')) tasks.value.push({label:'部分待办未加载，重试',retry:true});
      } catch { if(active&&ticket===generation)tasks.value=[]; }
    }
    function clear(){generation++;tasks.value=[];}
    onMounted(()=>{void refresh();window.addEventListener('focus',refresh);window.addEventListener('product-auth-required',clear);});
    onBeforeUnmount(()=>{active=false;clear();window.removeEventListener('focus',refresh);window.removeEventListener('product-auth-required',clear);});
    return()=>h('section',{class:'community-contract-reminders overview-work-queue','aria-label':'待办工作','data-testid':'overview-work-queue'},[
      h('header',{},[h('strong',{},'待办工作'),h('button',{class:'btn btn-outline',onClick:()=>document.querySelector('.cj-nav button')?.click()},'快速办理')]),
      h('div',{class:'overview-work-queue__items'},!tasks.value.length?'暂无待办提醒':tasks.value.map(task=>h('button',{type:'button',key:task.label,class:'btn btn-outline',
        onClick:()=>task.retry?refresh():router.push({path:task.path,query:task.query||{workItem:task.id}})},[`${task.label} `,h('strong',{},String(task.count??''))]))),
    ]);
  }};
  window.communityOverviewTasks={name:'OverviewTasks',setup(){return()=>[createVNode(WorkQueue),createVNode(Reminders)];}};
}
