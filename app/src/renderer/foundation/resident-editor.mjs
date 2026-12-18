import { onMounted, onBeforeUnmount, ref, useDialogStore } from './vendor/assets/foundation-runtime.mjs';
import { toIpcData } from './ipc-data.mjs';

const tabs = [['accounts','收款账户'],['custom','扩展资料'],['payments','费用发放记录'],['operations','操作记录'],['sources','来源与更正记录']];
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
let profileAssets;
let loadProfileAssets;
export function loadResidentProfileAssets(){return loadProfileAssets?.()||Promise.reject(new Error('居民资料组件尚未就绪'));}
export function installResidentEditor(loadScript, peopleStore) {
  loadProfileAssets=()=>profileAssets||=loadScript('../shared/chinese-identity-card.js').then(()=>loadScript('../shared/resident-policy.generated.js')).then(()=>loadScript('../shared/resident-location.js')).then(()=>loadScript('../shared/contract-fee-model.js')).then(()=>loadScript('../shared/resident-record-presentation.js')).then(()=>loadScript('js/resident-subsidy-profile.js')).catch(error=>{profileAssets=null;throw error;});
  window.communityCreateResidentEditor = options => {
    const { person, form, active, scroll, navigate, emit } = options;
    const saving = ref(false), identityEditing = ref(false), dialogs = useDialogStore();
    let initialPerson, initialDefinitions;
    let draft, snapshot, originalForm = JSON.stringify(form), touched = false, mounted = false, disposed = false;
    let root, sidebar, errorBox, pendingClose = false, saved = false, refreshed = false, sectionMode = false;
    let locationRoot; const locationTouched = new Set();
    async function installLocationFields() {
      await loadResidentProfileAssets();
      for(let attempt=0;attempt<80&&!document.getElementById('sec_basic');attempt++)await new Promise(resolve=>setTimeout(resolve,20));
      if(disposed||!document.getElementById('sec_basic'))return;
      locationRoot=document.createElement('section');locationRoot.className='resident-location-fields';
      const title=document.createElement('h4');title.className='section-title';title.textContent='户籍与居住归属';locationRoot.appendChild(title);
      const initial=initialPerson||person||{};
      for(const [key,label] of [['registeredGroup','户籍所属组'],['residentialCommunity','居住小区']]){
        const holder=document.createElement('label');holder.textContent=label;
        const input=document.createElement('input');input.dataset.residentLocationField=key;input.setAttribute('aria-label',label);input.value=String(initial[key]||initial[key==='registeredGroup'?'registered_group':'residential_community']||'');input.placeholder=key==='registeredGroup'?'例如：东一组':'例如：运河雅居';
        input.addEventListener('input',()=>{touched=true;locationTouched.add(key);});holder.appendChild(input);locationRoot.appendChild(holder);
      }
      const legacy=String(initial.village_group||initial.villageGroupName||'').trim();
      const hint=document.createElement('p');hint.className='text-secondary';hint.textContent=legacy?`原有分组“${legacy}”保留，${window.ResidentLocation.suggestion(legacy)}。确认后可填写上方字段；补贴、承包费的办理归属单独保存在业务台账。`:'户籍组与居住小区分别登记；本次补贴或承包费归属保存在业务台账。';locationRoot.appendChild(hint);
      document.getElementById('sec_basic').appendChild(locationRoot);
    }
    function selectSection(id='sec_basic') {
      if(!scroll.value||!root)return;
      active.value=id;
      const extra=tabs.some(([key])=>id===`sec_${key}`);
      for(const section of scroll.value.children) {
        const visible=section===errorBox|| (section===root?extra:section.id===id||(id==='sec_tags'&&section.id.startsWith('subform_')));
        section.classList.toggle('community-editor-section-hidden',!visible);
      }
      for(const section of root.querySelectorAll(':scope > .form-section-block'))section.classList.toggle('community-editor-section-hidden',section.id!==(id==='sec_custom'?'sec_accounts':id));
      const accountHost=root.querySelector('[data-editor-content="accounts"]');
      for(const [index,section] of [...(accountHost?.querySelectorAll(':scope > .resident-profile-section')||[])].entries())section.classList.toggle('community-editor-section-hidden',index!==(id==='sec_custom'?1:0));
      scroll.value.dataset.editorSection=id;
      scroll.value.scrollTop=0;syncNav();
    }
    const ready = person ? Promise.all([
      window.api.businessRequest({path:`/api/v3/people/editor?id=${encodeURIComponent(person.id)}`}).then(result=>{if(!result.ok)throw new Error(result.error.message);return result.data;}),
      loadResidentProfileAssets(),
    ]).then(([data])=>{snapshot=data; initialPerson=structuredClone(data.person);initialDefinitions=structuredClone(data.customFields); if(data.version!==person.version)throw new Error('居民资料已更新，请关闭窗口并刷新后编辑');return data;}) : Promise.resolve();
    ready.catch(()=>{});
    function showError(error) { if(errorBox){errorBox.hidden=false;errorBox.textContent=error.message||String(error);} else dialogs.notify({type:'error',message:error.message||String(error)}); }
    function clearError() { if(errorBox){errorBox.hidden=true;errorBox.textContent='';} }
    function beginIdentityCorrection() {
      const hint=document.querySelector('#idCardHint');
      if(identityEditing.value)return;
      identityEditing.value=true;if(hint){hint.disabled=true;hint.setAttribute('aria-disabled','true');}clearError();
      requestAnimationFrame(()=>{
        const current=document.querySelector('input#p_id_card')||document.querySelector('#p_id_card input');
        current?.focus();current?.select();current?.closest('.el-input')?.classList.add('resident-identity-correcting');
      });
    }
    function installIdentityCorrection() {
      const hint=document.querySelector('#idCardHint');
      if(!hint)return false;
      if(!hint.dataset.residentCorrectIdentity) {
        hint.dataset.residentCorrectIdentity='true';hint.setAttribute('role','button');hint.tabIndex=0;hint.setAttribute('aria-label','更正身份证号');
        hint.addEventListener('click',beginIdentityCorrection);
        hint.addEventListener('keydown',event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();beginIdentityCorrection();}});
      }
      return true;
    }
    function render(tab) {
      if(!root||!draft)return;
      const key=tab==='custom'?'accounts':tab;
      const host=root.querySelector(`[data-editor-content="${key}"]`);
      if(!host)return;
      const inputs=[...host.querySelectorAll('[data-resident-new-card],[data-resident-new-bank],[data-resident-new-account-name]')].map(input=>[input.attributes[0].name,input.value]);
      draft.render(host,key);
      if(key==='accounts') {
        const sections=host.querySelectorAll(':scope > .resident-profile-section');
        if(sections[1])sections[1].id='sec_custom';
        const existing=new Set((snapshot.person.bankAccounts||[]).map(a=>a.cardNumber));
        if(!existing.has(inputs[0]?.[1])) for(const [attribute,value] of inputs){const input=host.querySelector(`[${attribute}]`);if(input)input.value=value;}
        host.querySelectorAll('[data-resident-save-custom-fields]').forEach(button=>button.remove());
        host.querySelectorAll('[data-resident-save-account-edit]').forEach(button=>button.textContent='完成账户编辑');
      }
      host.querySelectorAll('.resident-profile-section > .cf-section-head h4').forEach(heading=>heading.classList.add('section-title'));
      if(sectionMode)selectSection(active.value);
    }
    const handleInput = event => {
      touched = true;
      if(event.target.matches('[data-resident-custom-field]')) {
        snapshot.person.customFields ||= {};
        snapshot.person.customFields[event.target.dataset.residentCustomField]=event.target.value;
      }
    };
    const syncNav = () => { sidebar?.querySelectorAll('[data-editor-nav]').forEach(button=>button.classList.toggle('active',button.dataset.editorNav===active.value)); };
    onMounted(async()=>{
      mounted=true;
      if(!person){await installLocationFields().catch(showError);return;}
      await ready.catch(error=>{showError(error);});
      await installLocationFields().catch(showError);
      for(let attempt=0;attempt<100&&!document.querySelector('#foundation-resident-extra-root');attempt++)await new Promise(resolve=>setTimeout(resolve,20));
      if(disposed)return;
      sidebar=document.querySelector('[data-testid="person-form-sidebar"]');
      root=document.querySelector('#foundation-resident-extra-root');
      if(!root||!scroll.value){showError(new Error('编辑窗口未就绪，请重新打开'));return;}
      errorBox=document.createElement('div');errorBox.className='resident-editor-error';errorBox.hidden=true;scroll.value.prepend(errorBox);
      scroll.value.appendChild(root);
      try {
        await ready;if(disposed)return;
        // The draft belongs to this dialog only. It never mutates the shared
        // workspace or writes a card before the native Confirm Save button.
        draft=window.createResidentEditorDraft(snapshot.person,snapshot.customFields,render);
        for(let attempt=0;attempt<20&&!installIdentityCorrection();attempt++)await new Promise(resolve=>setTimeout(resolve,20));
        for(const [key,label] of tabs) {
          const button=document.createElement('button');button.type='button';button.className='modal-nav-link';for(const attr of sidebar.querySelector('.modal-nav-link')?.attributes||[])if(attr.name.startsWith('data-v-'))button.setAttribute(attr.name,'');button.dataset.editorNav=`sec_${key}`;button.textContent=label;
          button.addEventListener('click',()=>{navigate(`sec_${key}`);syncNav();});sidebar.appendChild(button);
          if(key==='custom')continue;
          const section=document.createElement('section');section.id=`sec_${key}`;section.className='form-section-block';
          const heading=document.createElement('h4');heading.className='section-title';heading.textContent=label;
          const content=document.createElement('div');content.dataset.editorContent=key;content.className='resident-profile-body';
          if(['operations','sources'].includes(key))section.appendChild(heading);section.appendChild(content);root.appendChild(section);render(key);
        }
        root.addEventListener('input',handleInput);root.addEventListener('change',handleInput);
        sectionMode=true;root.closest('.person-form-el-dialog')?.classList.add('community-editor-tabs');selectSection('sec_basic');
        if(window.communityResidentInitialSection?.id===person.id){const section=window.communityResidentInitialSection.section;window.communityResidentInitialSection=null;requestAnimationFrame(()=>{navigate(section);syncNav();});}
      }catch(error){showError(error);}
    });
    onBeforeUnmount(()=>{disposed=true;locationRoot?.remove();draft?.dispose();scroll.value?.removeEventListener('scroll',syncNav);root?.remove();sidebar?.querySelectorAll('[data-editor-nav]').forEach(button=>button.remove());if(person)window.dispatchEvent(new CustomEvent('community-resident-editor-closed',{detail:{id:person.id,saved,refreshed}}));});
    return { saving, identityEditing, beginIdentityCorrection, get sectionMode(){return sectionMode;},selectSection, async handle(event,payload) {
      if(event==='close') {
        if(saving.value||pendingClose)return;
        pendingClose=true;
        try {
          const dirty=touched||JSON.stringify(form)!==originalForm||draft && (!same(snapshot.person, initialPerson)||!same(draft.database.residentCustomFields,initialDefinitions));
          if(dirty&&!await dialogs.confirm('还有未保存的修改，关闭后将放弃这些修改。是否关闭？',{title:'放弃修改'}))return;
          emit('close');
        }finally{pendingClose=false;}
        return;
      }
      if(event==='save'&&locationTouched.size){payload ||= {};payload.fields ||= {};for(const input of locationRoot?.querySelectorAll('[data-resident-location-field]')||[])if(locationTouched.has(input.dataset.residentLocationField))payload.fields[input.dataset.residentLocationField]=input.value.trim();}
      if(event!=='save'||!person){emit(event,payload);return;}
      if(saving.value)return;saving.value=true;
      try {
        clearError();
        await ready;if(!draft)throw new Error('账户资料仍在载入，请稍后保存');draft.collect(root);render("accounts");
        const accountChanges={};for(const key of ['bankAccounts','bank_card','bank_account','bankCard','residentOperationLog'])if(!same(snapshot.person[key],initialPerson[key]))accountChanges[key]=snapshot.person[key]??null;
        const previousIdentity=window.CommunityIdentityCard.normalize(initialPerson.idCard||initialPerson.id_card), requestedIdentity=window.CommunityIdentityCard.normalize(payload?.fields?.idCard??payload?.fields?.id_card);
        const identityChanged=previousIdentity!==requestedIdentity;
        let identityChangeConfirmation;
        if(identityChanged) {
          if(!identityEditing.value)throw new Error('请先点击“更正身份证号”，再修改身份证号码');
          const profile=window.CommunityIdentityCard.validate(requestedIdentity);
          if(!profile.valid)throw new Error(`身份证号${profile.reason}`);
          payload.fields.idCard=profile.normalized;delete payload.fields.id_card;payload.fields.birthDate=profile.birthDate;payload.fields.gender=profile.gender;
          const name=String(payload.fields.name||initialPerson.name||'该居民').trim();
          if(!await dialogs.confirm(`请仔细核对：${name}的身份证号将由 ${previousIdentity||'未登记'} 更正为 ${profile.normalized}，出生日期同步为 ${profile.birthDate}，性别同步为${profile.gender}。是否继续？`,{title:'第一次确认：核对身份证更正'}))return;
          if(!await dialogs.confirm(`再次确认更正${name}的身份证号。居民内部编号不会改变，银行卡、家庭关系和历史发放记录将继续保留。确认后立即保存。`,{title:'第二次确认：确认保存'}))return;
          identityChangeConfirmation={firstConfirmed:true,secondConfirmed:true,previousIdCard:previousIdentity,newIdCard:profile.normalized};
        }
        const body=toIpcData({...payload,id:person.id,accountChanges,identityChangeConfirmation,customFields:draft.database.residentCustomFields,customFieldsVersion:snapshot.customFieldsVersion,customValues:snapshot.person.customFields||{}});
        const response=await window.api.businessRequest({method:'PATCH',path:'/api/v3/people/editor',body});
        if(!response.ok)throw new Error(response.error.message);
        saved=true;
        // Do not let a detail dialog capture the previous tag values during refresh.
        try { await peopleStore.load({force:true}); refreshed=!peopleStore.error; }
        catch { /* The write is committed. Never ask the user to save it a second time. */ }
        emit('close');
        if(!refreshed){dialogs.notify({type:'warning',message:'资料已保存，列表刷新失败，请刷新后再查看。'});return;}
        dialogs.notify({type:'success',message:identityChanged?(globalThis.CommunityWorkModeUi?.text("身份证号已更正，居民关联资料保持不变")??"身份证号已更正，居民关联资料保持不变"):(globalThis.CommunityWorkModeUi?.text("居民资料与收款账户已保存")??"居民资料与收款账户已保存")});
      }catch(error){showError(error);}finally{saving.value=false;}
    } };
  };
}
