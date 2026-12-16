'use strict';

(function exposeCertificateManagementUI(root) {
  const model = () => root.CertificateManagementModel;
  const modeLabel = value => root.CommunityWorkModeUi?.text(value) ?? value;
  const displayTemplate = (item, field = 'name') => item.builtin ? modeLabel(item[field]) : item[field];
  const previewContent = (version, draft) => model().renderCertificateContent(version, draft, { mode: root.CommunityWorkModeUi?.mode });
  const state = { host: null, activeTab: 'issue', templates: [], records: [], selectedTemplate: null, draft: null,
    candidates: {}, searches: {}, searchSequences: {}, searchErrors: {}, loading: false, message: '', messageType: '', recordFilters: { keyword: '', status: '', templateId: '', startDate: '', endDate: '' },
    aiPanel:'chat',viewMode:'edit',draftDirty:false,recordOffset:0,recordLimit:20,recordTotal:0,templateKeyword: '', templateSuggestOpen:false, templateSuggestIndex:-1, templateComposing:false, templateEditor: null, issuedRecord: null, operatorName: '', organizationName: '', aiDraft: null, aiCompletedRecord: null, aiTemplateConflict: null };
  const text = value => value == null ? '' : String(value);
  const escape = value => text(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
  const certificateBodyHtml = value => text(value).replaceAll(/\r\n?/gu, '\n').split(/\n+/u)
    .map(line => line.trim()).filter(Boolean).map(line => `<p>${escape(line)}</p>`).join('');
  const requestId = () => root.crypto?.randomUUID?.() || `certificate-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const today = () => model().localIsoDate();
  const chineseDate = value => model().formatCertificateDate(value);

  async function api(method, path, body) {
    const result = await root.api.businessRequest({ method, path: `/api/v3${path}`, ...(body === undefined ? {} : { body }) });
    if (!result?.ok) throw new Error(result?.error?.message || result?.error || '证明资料操作失败');
    return result.data;
  }
  async function ipc(name, value) {
    const result = await root.api[name](value);
    if (!result?.ok) throw new Error(result?.error || `${name} 操作失败`);
    return result.data;
  }

  async function documentOutput(name,value){try{return await ipc(name,value);}catch(error){if(!/Word.*(转换|文件缺失|转换工具|人工修改不同)/.test(error.message))throw error;if(!await ask(error.message+'。是否仅本次改用系统 A4 版式？原记录和原模板保持保存。',{title:'选择输出版式'}))throw error;return ipc(name,{...value,useSystemLayout:true});}}

  function notify(message,type='success'){
    state.message=message;state.messageType=type;const target=state.host?.querySelector('[data-cm-message]');if(target){target.textContent=message;target.className='cm-toast cm-toast-'+type;target.hidden=false;}
    clearTimeout(notify.timer);notify.timer=setTimeout(()=>{state.message='';const t=state.host?.querySelector('[data-cm-message]');if(t){t.hidden=true;t.textContent='';}},5000);
  }
  let saveQueue=Promise.resolve(),draftTimer;
  function markDraft(){if(!state.draft||state.issuedRecord)return;state.draftDirty=true;const label=state.host?.querySelector('[data-cm-save-state]');if(label)label.textContent='有未保存修改';clearTimeout(draftTimer);draftTimer=setTimeout(()=>saveOrdinaryDraft().catch(e=>notify('草稿保存失败：'+e.message,'error')),1200);}
  function saveOrdinaryDraft(){clearTimeout(draftTimer);saveQueue=saveQueue.catch(()=>{}).then(async()=>{
    if(!state.draft||state.issuedRecord||!state.draftDirty&&state.draft.id)return;
    const target=state.draft,payload=structuredClone(target);delete payload.version;const fingerprint=JSON.stringify(target);payload.status='draft';
    const saved=target.id?await api('PATCH','/certificate-records/'+encodeURIComponent(target.id),{baseVersion:target.version,changes:payload}):await api('POST','/certificate-records',payload);
    const next=saved.item||saved.record;if(state.draft===target){const changed=JSON.stringify(target)!==fingerprint;Object.assign(target,{id:next.id,version:next.version,updatedAt:next.updatedAt});state.draftDirty=changed;const l=state.host?.querySelector('[data-cm-save-state]');if(l)l.textContent=changed?'有未保存修改':'草稿已保存';if(changed)markDraft();}
  });return saveQueue;}
  async function ask(message,{title='请确认',input=false,value=''}={}){return new Promise(resolve=>{state.overlayResolve=resolve;state.overlay={title,body:input?`<label class="cm-field"><span>${escape(message)}</span><input data-overlay-value value="${escape(value)}"></label>`:`<p>${escape(message)}</p>`,action:'confirm-overlay',label:input?'确定':'确认'};render();});}

  async function loadTemplates() {
    const data = await api('GET', '/certificate-templates'); state.templates = data.items || [];
  }

  async function loadRecords() {
    const params = new URLSearchParams({ limit: String(state.recordLimit),offset:String(state.recordOffset) });
    if (state.recordFilters.keyword) params.set('keyword', state.recordFilters.keyword);
    if (state.recordFilters.status) params.set('status', state.recordFilters.status);
    if (state.recordFilters.templateId) params.set('templateId', state.recordFilters.templateId);
    if (state.recordFilters.startDate) params.set('startDate', state.recordFilters.startDate);
    if (state.recordFilters.endDate) params.set('endDate', state.recordFilters.endDate);
    const data = await api('GET', `/certificate-records?${params}`); state.records = data.items || [];state.recordTotal=data.total||0;
  }

  function freshAiDraft() {
    return { draftId:requestId(),messages: [], input: '', title: '', content: '', residentNames: [], subjects: {}, candidates: {}, recommendedTemplateId: '',
      draftMode: 'temporary', manualValues: {}, system: { organizationName: state.organizationName, issuedDate: today() },
      needsMoreInfo: false, questions: [], loading: false, error: '', changeSummary: '', sourceMaterial: null, updatedAt: '' };
  }

  function aiForStorage(draft = state.aiDraft || freshAiDraft()) {
    return { draftId:draft.draftId,input:draft.input, messages: draft.messages, title: draft.title, content: draft.content, residentNames: draft.residentNames, subjects: draft.subjects,
      candidates: draft.candidates, recommendedTemplateId: draft.recommendedTemplateId, draftMode: draft.draftMode, manualValues: draft.manualValues,
      system: draft.system, needsMoreInfo: draft.needsMoreInfo, questions: draft.questions, changeSummary: draft.changeSummary,
      sourceMaterial: draft.sourceMaterial,previous:draft.previous,operationUuid:draft.operationUuid,issuanceTemplateId:draft.issuanceTemplateId };
  }

  const aiVersions=new Map(),aiSaved=new Map();let aiSaveQueue=Promise.resolve(),aiPreview;
  function meaningfulAi(d){return Boolean(d&&(text(d.input).trim()||text(d.content).trim()||text(d.title).trim()||d.messages?.length||Object.keys(d.subjects||{}).length||d.sourceMaterial));}
  function aiSaveStatus(message){const n=state.host?.querySelector('[data-ai-save-state]');if(n)n.textContent=message;}
  function saveAiDraft(target=state.aiDraft){if(target?.draftId===state.aiDraft?.draftId)clearTimeout(scheduleAiSave.timer);if(!meaningfulAi(target))return aiSaveQueue;
    aiSaveQueue=aiSaveQueue.catch(()=>{}).then(async()=>{const payload=aiForStorage(target),fingerprint=JSON.stringify(payload);if(aiSaved.get(target.draftId)===fingerprint)return;if(state.aiDraft?.draftId===target.draftId)aiSaveStatus('正在保存…');const result=await api('PUT','/certificate-ai-draft',{...payload,...(aiVersions.has(target.draftId)?{baseVersion:aiVersions.get(target.draftId)}:{})});aiVersions.set(target.draftId,result.draft.version);aiSaved.set(target.draftId,fingerprint);if(state.aiDraft?.draftId===target.draftId)aiSaveStatus(JSON.stringify(aiForStorage())===fingerprint?'草稿已保存':'有未保存修改');});return aiSaveQueue;
  }
  function scheduleAiSave(){const target=state.aiDraft;aiSaveStatus('有未保存修改');clearTimeout(scheduleAiSave.timer);scheduleAiSave.timer=setTimeout(()=>saveAiDraft(target).catch(error=>{if(state.aiDraft?.draftId===target?.draftId){aiSaveStatus('保存失败');notify('草稿保存失败：'+error.message,'error');}}),350);}
  async function loadAiDraft(id){const data=await api('GET','/certificate-ai-drafts/'+encodeURIComponent(id)),defaults=freshAiDraft();state.aiDraft={...defaults,...data.draft,loading:false,system:{...defaults.system,...data.draft.system}};aiVersions.set(state.aiDraft.draftId,data.draft.version);aiSaved.set(state.aiDraft.draftId,JSON.stringify(aiForStorage()));state.aiCompletedRecord=null;state.aiPanel='chat';state.activeTab='ai';aiPreview?.reset();render();}
  async function startAiDraft(){await saveAiDraft();state.aiDraft=freshAiDraft();if(state.pendingAction?.scope!=='general')delete state.host.dataset.cmBusy;state.aiCompletedRecord=null;state.aiTemplateConflict=null;state.aiPanel='chat';state.message='';state.candidates={};state.searches={};state.searchSequences={};state.searchErrors={};aiPreview?.reset();}
  async function showAiDrafts(){try{await saveAiDraft();}catch(error){notify('当前修改尚未保存，仍保留在本页：'+error.message,'error');}const data=await api('GET','/certificate-ai-drafts');state.overlay={title:'AI 草稿箱',body:data.items.length?`<p>选择未完成的办理继续，正式开具记录请到“开具记录”查看。</p><div class="cm-ai-draft-list">${data.items.map(d=>`<button data-action="ai-resume" data-id="${escape(d.draftId)}"><strong>${escape(d.title)}</strong><span>${escape(d.names.join('、')||'尚未填写人员')}</span><small>${escape(d.updatedAt.replace('T',' ').slice(0,16))}</small></button>`).join('')}</div>`:'<p>暂无未完成的 AI 草稿。</p>',action:'close-overlay',label:'关闭'};render();}

  function activeAiTemplate() {
    return state.templates.find(item => item.id === state.aiDraft?.recommendedTemplateId) || null;
  }

  function aiPreviewContent(draft = state.aiDraft || freshAiDraft()) {
    return root.CertificateConversation.render(draft);
  }

  async function findAiResidentCandidates(draft=state.aiDraft){const entries=await Promise.all(Object.entries(draft.subjects||{}).filter(([,p])=>p?.name&&!p.id).map(async([key,p])=>{const data=await api('GET','/certificate-residents?keyword='+encodeURIComponent(p.name));return [key,data.items||[]];}));draft.candidates={...draft.candidates,...Object.fromEntries(entries)};}

  async function sendAiCertificateMessage(message) {
    const target=state.aiDraft,content=text(message||target?.input);if(!content||target.loading)return;
    target.input='';target.error='';target.loading=true;if(target.messages.at(-1)?.role!=='user'||target.messages.at(-1).content!==content)target.messages.push({role:'user',content});render();scheduleAiSave();let resultDraft=target;
    try{const templates=state.templates.filter(item=>!item.aiTemporary).map(item=>({id:item.id,name:item.name,category:item.category,title:item.title,content:item.content,fields:item.fields}));
      const result=await root.api.draftCertificateWithAi({messages:target.messages,templates,context:root.CertificateConversation.context({...target,content:aiPreviewContent(target)})});
      const actualTokens=Number(result.routing?.actualTokens||result.usage?.total_tokens||0);root.communityAiTokenStatus?.record({...result.routing,actualTokens,remainingTokens:result.routing?.remainingTokens??result.quotaSnapshot?.remainingTokens});
      target.messages.push({role:'assistant',content:result.reply,actualTokens});const previous={title:target.title,content:target.content,manualValues:structuredClone(target.manualValues),subjects:structuredClone(target.subjects)};
      resultDraft=Object.assign(root.CertificateConversation.merge(target,result,target.messages.filter(m=>m.role==='user').map(m=>m.content).join('\n')),{previous,error:'',loading:false});await findAiResidentCandidates(resultDraft);
    }catch(error){target.error=root.CertificateConversation.errorMessage(error);target.input=content;target.loading=false;}
    finally{resultDraft.loading=false;if(state.aiDraft?.draftId===target.draftId){state.aiDraft=resultDraft;scheduleAiSave();render();const messages=state.host?.querySelector('.cm-ai-messages');if(messages)messages.scrollTop=messages.scrollHeight;}else await saveAiDraft(resultDraft).catch(()=>{});}
  }

  function activeVersion() {
    if(state.draft?.templateSnapshot)return state.draft.templateSnapshot;
    const template = state.selectedTemplate; if (!template) return null;
    return template.versions?.find(item => item.versionNumber === state.draft?.templateVersion) || template.versions?.at(-1) || template;
  }

  async function refreshOrganizationName() {
    const settings = await api('GET', '/system-settings').catch(() => null);
    const configuredName = settings?.items?.find(item => item.key === 'village_name');
    if (configuredName) state.organizationName = text(configuredName.value).trim();
    else {
      const profile = await api('GET', '/dashboard/profile');
      state.organizationName = text(profile?.profile?.villageName).trim();
    }
  }

  async function selectTemplate(id, preserveSubjects = false) {
    const template = state.templates.find(item => item.id === id); if (!template) return;
    await refreshOrganizationName();
    const oldSubjects = preserveSubjects ? state.draft?.subjects || {} : {};
    state.selectedTemplate = template; state.draft = model().createCertificateDraft(template, {
      subjects: oldSubjects, values: {}, system: { issuedDate: today(), organizationName: state.organizationName, operatorName: state.operatorName }
    });
    state.templateKeyword='';state.templateSuggestOpen=false;state.templateSuggestIndex=-1;state.draftDirty=false;state.searches = {}; state.candidates = {}; state.searchSequences = {}; state.searchErrors = {}; state.issuedRecord = null; render();
  }

  function availableTemplates() { return state.templates.filter(t => t.status === 'active' && !t.aiTemporary); }
  function matchingTemplates() {
    const query = state.templateKeyword.trim().toLocaleLowerCase();
    return availableTemplates().filter(t => !query || [t.name, t.title, t.category, displayTemplate(t), displayTemplate(t, 'title'), displayTemplate(t, 'category')].some(value => text(value).toLocaleLowerCase().includes(query)));
  }
  function templateOptions() {
    return '<option value="">请选择证明类型</option>' + availableTemplates().map(t => `<option value="${escape(t.id)}" ${t.id===state.selectedTemplate?.id?'selected':''}>${escape(displayTemplate(t))}</option>`).join('');
  }
  function templateSuggestions() {
    const items = matchingTemplates();
    if (!items.length) return '<div class="cm-template-no-results" role="status">没有找到相关证明，请换个关键词。</div>';
    return items.map((t, index) => `<button type="button" role="option" id="cm-template-option-${index}" aria-selected="${index===state.templateSuggestIndex}" data-action="select-template" data-id="${escape(t.id)}"><strong>${escape(displayTemplate(t))}</strong><span>${escape(displayTemplate(t, 'category') || '其他证明')}</span></button>`).join('');
  }
  function updateTemplateSuggestions() {
    const input = state.host?.querySelector('[data-template-search]'), list = state.host?.querySelector('[data-template-suggestions]');
    if (!input || !list) return;
    list.innerHTML = templateSuggestions(); list.hidden = !state.templateSuggestOpen;
    input.setAttribute('aria-expanded', String(state.templateSuggestOpen));
    if (state.templateSuggestOpen && state.templateSuggestIndex >= 0) input.setAttribute('aria-activedescendant', 'cm-template-option-' + state.templateSuggestIndex);
    else input.removeAttribute('aria-activedescendant');
    const count = state.host.querySelector('[data-template-match-count]');
    if (count) count.textContent = state.templateKeyword.trim() ? `找到 ${matchingTemplates().length} 个相关证明` : `${availableTemplates().length} 个可用模板`;
  }
  function closeTemplateSuggestions() { state.templateSuggestOpen=false;state.templateSuggestIndex=-1;updateTemplateSuggestions(); }
  function searchTemplates(input) {
    state.templateKeyword=input.value;state.templateSuggestIndex=-1;state.templateSuggestOpen=true;updateTemplateSuggestions();
  }
  function templateChooser(){return `<section class="cm-template-chooser cm-compact-chooser"><label>证明类型 <select data-cm-template>${templateOptions()}</select></label><div class="cm-template-autocomplete"><input data-template-search role="combobox" aria-label="搜索证明名称或分类" aria-autocomplete="list" aria-controls="cm-template-suggestions" aria-expanded="${state.templateSuggestOpen}" autocomplete="off" placeholder="输入证明名称，实时选择" value="${escape(state.templateKeyword)}"><div id="cm-template-suggestions" data-template-suggestions class="cm-template-suggestions" role="listbox" aria-label="匹配的证明模板" ${state.templateSuggestOpen?'':'hidden'}>${templateSuggestions()}</div></div><small data-template-match-count>${availableTemplates().length} 个可用模板</small><span data-cm-save-state>${state.draftDirty?'有未保存修改':state.draft?.id?'草稿已保存':'新建证明'}</span></section>`;}

  function candidateList(subjectKey) {
    const candidates = state.candidates[subjectKey] || [];
    if (state.searchErrors[subjectKey]) return `<div class="cm-candidate-message is-error">${escape(state.searchErrors[subjectKey])}</div>`;
    if (!text(state.searches[subjectKey]).trim()) return '';
    if (!candidates.length) return `<div class="cm-candidate-message">${escape(modeLabel('没有找到符合条件的居民，可继续输入身份证号缩小范围。'))}</div>`;
    return `<div class="cm-candidates" role="listbox">${candidates.map(item => `<button data-action="choose-resident" data-subject="${escape(subjectKey)}" data-id="${escape(item.id)}"><strong>${escape(item.name)}</strong><span>${escape(item.idCardHint || '身份证号未登记')}</span><em>${escape(item.villageGroup || modeLabel("未登记居民小组"))}</em></button>`).join('')}</div>`;
  }

  function subjectDisplayFields(subjectKey) {
    const version = activeVersion();
    return (version?.fields || []).filter(field => {
      if (field.source === 'manual' || field.source === 'system' || field.type === 'resident' || /\.name$/u.test(field.key || '')) return false;
      if (field.subjectKey === subjectKey || text(field.key).startsWith(`${subjectKey}.`)) return true;
      return subjectKey === 'person1' && ['household', 'land'].includes(field.source);
    });
  }

  function subjectBlock(subject,ai=false) {
    const draft=ai?state.aiDraft:state.draft,selected=draft?.subjects?.[subject.key];
    const controls=selected?`<div class="cm-selected-resident"><div><strong>${escape(selected.name||'请补充姓名')}</strong><span>${selected.source==='manual'?'本次手动填写':'来自一户一档'}${selected.fieldSources?' · 含本次补充':''}</span></div><button data-action="edit-subject" data-subject="${escape(subject.key)}" data-ai="${ai?'1':''}">补充／修改</button><button data-action="${ai?'ai-reselect-resident':'reselect-resident'}" data-subject="${escape(subject.key)}">重新选择</button></div>
      <div class="cm-readonly-grid cm-needed-fields"><label><span>身份证号</span><input readonly value="${escape(selected.idCard||'未填写')}"></label><label><span>${(globalThis.CommunityWorkModeUi?.text("居民小组")??"居民小组")}</span><input readonly value="${escape(selected.villageGroup||'未填写')}"></label></div>
      ${!ai?subjectDisplayFields(subject.key).filter(f=>!['idCard','villageGroup'].includes(f.key.split('.').at(-1))).map(f=>`<label class="cm-field"><span>${escape(f.label)}</span><input readonly value="${escape(fieldValue(f))}"></label>`).join(''):''}
      ${selected.id?`<button class="cm-text-action" data-action="open-resident" data-id="${escape(selected.id)}">去一户一档查看或更正</button>`:''}`:
      `<label class="cm-resident-search"><span>输入姓名、身份证号或户号</span><input data-resident-search="${escape(subject.key)}" data-ai-search="${ai?'1':''}" value="${escape(state.searches[subject.key]||'')}" placeholder="输入第一个字即可实时搜索"></label><div class="cm-candidate-slot" data-candidate-slot="${escape(subject.key)}">${candidateList(subject.key)}</div><button class="cm-text-action" data-action="edit-subject" data-subject="${escape(subject.key)}" data-ai="${ai?'1':''}">档案里没有？临时人员开具</button>`;
    return `<section class="cm-form-section" data-subject="${escape(subject.key)}"><div class="cm-section-title"><strong>${escape(modeLabel(subject.label))}</strong></div>${controls}</section>`;
  }
  function subjectDialog(key,ai=false){
    const draft=ai?state.aiDraft:state.draft,person=draft?.subjects?.[key]||{};state.personEditor={key,ai,person:structuredClone(person),extras:ai?[]:subjectDisplayFields(key).filter(f=>!/^person[1-6]\.(name|idCard|villageGroup|address|gender|birthDate|phone|ethnicity|householdNo)$/.test(f.key))};
    const fields=[['name','姓名'],['idCard','身份证号'],['villageGroup','居民小组'],['address','地址'],['gender','性别'],['birthDate','出生日期'],['phone','联系电话'],['ethnicity','民族'],['householdNo','户号']];
    state.overlay={title:'本次证明的人员资料',body:`<p>${(globalThis.CommunityWorkModeUi?.text("仅用于本次证明，不覆盖居民档案。")??"仅用于本次证明，不覆盖居民档案。")}</p><form data-person-form class="cm-field-grid">${fields.map(([k,l])=>`<label class="cm-field"><span>${l}</span><input name="${k}" value="${escape(person[k]||'')}" ${k==='birthDate'?'type="date"':''}></label>`).join('')}${state.personEditor.extras.map(f=>`<label class="cm-field"><span>${escape(f.label)}</span><input data-person-extra="${escape(f.key)}" value="${escape(fieldValue(f))}"></label>`).join('')}</form>`,action:'save-subject',label:'确认资料'};render();
  }

  function fieldValue(field) { return model().resolveFieldValue(field, state.draft || {}); }
  function manualField(field) {
    const value = state.draft?.values?.[field.key] ?? '';
    const required = field.required ? '<b>*</b>' : '';
    if (field.type === 'textarea') return `<label class="cm-field cm-span-2"><span>${escape(modeLabel(field.label))}${required}</span><textarea data-field="${escape(field.key)}" placeholder="请输入${escape(modeLabel(field.label))}">${escape(value)}</textarea></label>`;
    if (field.type === 'select' && Array.isArray(field.options)) return `<label class="cm-field"><span>${escape(modeLabel(field.label))}${required}</span><select data-field="${escape(field.key)}"><option value="">请选择</option>${field.options.map(option => `<option ${text(value) === text(option) ? 'selected' : ''}>${escape(option)}</option>`).join('')}</select></label>`;
    return `<label class="cm-field"><span>${escape(modeLabel(field.label))}${required}</span><input type="${field.type === 'date' ? 'date' : field.type === 'number' ? 'number' : 'text'}" data-field="${escape(field.key)}" value="${escape(value)}" placeholder="请输入${escape(modeLabel(field.label))}"></label>`;
  }

  function issueWorkspace(record=state.issuedRecord) {
    if(record)return `<section class="cm-completed"><h2>✓ 证明已开具</h2><p>${escape(record.personName)} · ${escape(record.internalRecordNo)}</p><p>原文和资料已保存，可重新打印；为其他人员办理请开下一份。</p><button data-action="reprint-record" data-id="${escape(record.id)}">重新打印</button><button data-action="export-record" data-format="docx" data-id="${escape(record.id)}">导出 Word</button><button data-action="export-record" data-format="pdf" data-id="${escape(record.id)}">导出 PDF</button><button class="cm-primary" data-action="next-certificate">开下一份</button></section>`;
    if (!state.selectedTemplate || !state.draft) return `<div class="cm-empty cj-templates"><h3>常用证明</h3><p>选择模板后关联人员，核对后再开具。</p>
      <div class="cj-grid">${availableTemplates().slice(0,9).map(t=>`<button type="button" data-action="select-template" data-id="${escape(t.id)}">${escape(displayTemplate(t))}</button>`).join('') || '暂无可用模板，请在模板管理中添加。'}</div></div>`;
    const version = activeVersion(); const validation = model().validateCertificateDraft(state.draft, version); const preview = state.draft.outputOverride||previewContent(version, state.draft);
    const manual = (version.fields || []).filter(field => field.source === 'manual');
    return `<div class="cm-workspace"><div class="cm-form-column"><div class="cm-workspace-heading"><div><span class="cm-kicker">第二步</span><h2>填写并核对资料</h2></div><span class="cm-version">第 ${version.versionNumber || 1} 版</span></div>
      ${(version.subjects || []).map(subject=>subjectBlock(subject)).join('')}
      ${manual.length ? `<section class="cm-form-section"><div class="cm-section-title"><div><span class="cm-step-dot"></span>需要人工填写</div><span class="cm-source cm-source-manual">人工填写</span></div><div class="cm-field-grid">${manual.map(manualField).join('')}</div></section>` : ''}
      <section class="cm-form-section"><div class="cm-section-title"><div><span class="cm-step-dot"></span>证明落款</div><span class="cm-source cm-source-system">默认带入，可修改</span></div><div class="cm-field-grid"><label class="cm-field"><span>署名</span><input data-system-field="organizationName" value="${escape(state.draft.system?.organizationName || state.organizationName)}"></label><label class="cm-field"><span>日期</span><input type="date" data-system-field="issuedDate" value="${escape(state.draft.system?.issuedDate || today())}"></label></div></section>
      <section class="cm-check-panel ${validation.ok ? 'is-ok' : ''}"><strong>${validation.ok ? '✓ 资料已填写完整，可以开具' : `还需完成 ${validation.errors.length} 项`}</strong>${validation.ok ? '' : `<ul>${validation.errors.map(item => `<li>${escape(modeLabel(item))}</li>`).join('')}</ul>`}</section></div>
      <aside class="cm-preview-column ${state.viewMode==='preview'?'is-preview':'is-edit'}"><div class="cm-preview-head"><div><span class="cm-kicker">第三步</span><h2>A4 实时预览</h2></div><div><button data-action="view-edit">正文编辑</button><button data-action="view-preview">A4 预览</button></div></div><div class="cm-ordinary-editor"><label class="cm-field"><span>证明标题</span><input data-proof-title value="${escape(preview.title)}"></label><label class="cm-field"><span>证明正文</span><textarea data-proof-body>${escape(preview.content)}</textarea></label><button data-action="refresh-body">按资料更新正文</button><small>修改正文后将保留本次修改；需要重新套用资料时点击更新。</small></div>
        <div data-proof-pdf class="cm-pdf-preview" ${state.viewMode==='preview'?'':'hidden'}></div><article class="cm-a4" hidden><h1>${escape(preview.title)}</h1><div data-preview-content>${certificateBodyHtml(preview.content)}</div><footer><span data-preview-organization>${escape(state.draft.system?.organizationName || '')}</span><br><span data-preview-date>${escape(chineseDate(state.draft.system?.issuedDate || ''))}</span></footer></article></aside></div>
      <div class="cm-actionbar"><div><strong>${escape(displayTemplate(state.selectedTemplate))}</strong><span>${state.issuedRecord ? `已保存：${escape(state.issuedRecord.internalRecordNo)}` : validation.ok ? '等待确认开具' : '请先补充必填资料'}</span></div><div><button data-action="save-draft">保存草稿</button><button class="cm-primary" data-action="issue-print" ${validation.ok ? '' : 'disabled'}>确认开具并打印</button></div></div>`;
  }

  function recordActions(item){const id=escape(item.id);return item.status==='draft'?`<button data-action="resume-draft" data-id="${id}">继续办理</button><button data-action="view-record" data-id="${id}">查看</button>`:`<button data-action="view-record" data-id="${id}">查看</button><button data-action="reprint-record" data-id="${id}">重新打印</button><details><summary>更多</summary><div><button data-action="export-record" data-format="docx" data-id="${id}">导出 Word</button><button data-action="export-record" data-format="pdf" data-id="${id}">导出 PDF</button><button data-action="copy-record" data-id="${id}">复制开具</button>${item.status!=='已作废'?`<button class="danger" data-action="void-record" data-id="${id}">作废</button>`:''}</div></details>`;}

  function recordsPage() {
    return `<section class="cm-page"><div class="cm-toolbar"><div><h2>开具记录</h2><p>查询、重打、导出、复制或作废已经办理的证明。</p></div><button data-action="review-history-links">${(globalThis.CommunityWorkModeUi?.text("检查居民关联")??"检查居民关联")}</button></div><div class="cm-filter cm-record-filter"><input data-testid="input-certificate-record-search" data-filter="keyword" value="${escape(state.recordFilters.keyword)}" placeholder="姓名、身份证号或内部编号"><select data-filter="templateId"><option value="">全部证明类型</option>${state.templates.map(item => `<option value="${escape(item.id)}" ${state.recordFilters.templateId === item.id ? 'selected' : ''}>${escape(item.name)}</option>`).join('')}</select><select data-filter="status"><option value="">全部状态</option><option ${state.recordFilters.status === '有效' ? 'selected' : ''}>有效</option><option ${state.recordFilters.status === 'draft' ? 'selected' : ''} value="draft">草稿</option><option ${state.recordFilters.status === '已作废' ? 'selected' : ''}>已作废</option></select><input type="date" data-filter="startDate" value="${escape(state.recordFilters.startDate)}" title="开始日期"><span>至</span><input type="date" data-filter="endDate" value="${escape(state.recordFilters.endDate)}" title="结束日期"><button data-action="search-records">查询</button></div>
      <div class="cm-table-wrap"><table><thead><tr><th>证明类型</th><th>当事人</th><th>开具日期</th><th>经办人</th><th>内部编号</th><th>状态</th><th>操作</th></tr></thead><tbody>${state.records.length ? state.records.map(item => `<tr><td><strong>${escape(item.templateName || '历史证明')}</strong><small>${item.templateVersion ? `第 ${item.templateVersion} 版` : '历史资料'}</small></td><td>${escape(item.personName || '-')}<small>${escape(item.idCard || '')}</small></td><td>${escape(text(item.issuedAt || item.createdAt).replace('T', ' ').slice(0, 16))}</td><td>${escape(item.operatorName || '当前操作员')}</td><td>${escape(item.internalRecordNo || '-')}</td><td><span class="cm-status cm-status-${item.status === '已作废' ? 'void' : item.status === 'draft' || item.status === '草稿' ? 'draft' : 'active'}">${escape(item.status === 'draft' ? '草稿' : item.status || '有效')}</span></td><td class="cm-row-actions">${recordActions(item)}</td></tr>`).join('') : '<tr><td colspan="7" class="cm-table-empty">暂无符合条件的开具记录</td></tr>'}</tbody></table></div><footer class="cm-pager"><span>共 ${state.recordTotal} 条 · 第 ${Math.floor(state.recordOffset/state.recordLimit)+1} / ${Math.max(1,Math.ceil(state.recordTotal/state.recordLimit))} 页</span><button data-action="records-prev" ${state.recordOffset?'':'disabled'}>上一页</button><button data-action="records-next" ${state.recordOffset+state.recordLimit<state.recordTotal?'':'disabled'}>下一页</button></footer></section>`;
  }

  function templatePage() {
    return `<section class="cm-page"><div class="cm-toolbar"><div><h2>证明模板</h2><p>系统模板和自建模板都可以编辑，发布后形成连续版本。</p></div><div><button data-action="restore-templates">恢复系统模板</button> <button class="cm-primary" data-action="new-template">＋ 新建模板</button></div></div>
      <div class="cm-template-admin">${state.templates.filter(item => !item.aiTemporary).map(item => `<article><div><span class="cm-status ${item.status === 'draft' ? 'cm-status-draft' : item.status === 'inactive' ? 'cm-status-void' : 'cm-status-active'}">${item.status === 'draft' ? '草稿' : item.status === 'inactive' ? '已停用' : '使用中'}</span><strong>${escape(item.name)}</strong><p>${escape(item.category)} · 第 ${item.currentVersion || 1} 版 · ${item.wordPath ? '已配置 Word 版式' : '系统 A4 版式'}</p></div><div><button data-action="edit-template" data-id="${escape(item.id)}">${item.status === 'draft' ? '核对并发布' : '编辑'}</button><button data-action="copy-template" data-id="${escape(item.id)}">复制</button>${item.status === 'draft' ? '' : `<button data-action="toggle-template" data-id="${escape(item.id)}">${item.status === 'inactive' ? '启用' : '停用'}</button>`}${item.builtin ? '' : `<button class="danger" data-action="delete-template" data-id="${escape(item.id)}">删除</button>`}</div></article>`).join('')}</div></section>`;
  }

  function aiResidentPanel(subjectKey, name, index) {
    const selected = state.aiDraft?.subjects?.[subjectKey];
    const candidates = state.aiDraft?.candidates?.[subjectKey] || [];
    if (selected) return `<article class="cm-ai-resident is-confirmed"><div><span>第 ${index + 1}${(globalThis.CommunityWorkModeUi?.text(" 位居民 · 已确认")??" 位居民 · 已确认")}</span><strong>${escape(selected.name)}</strong><small>${escape(selected.idCard ? `${selected.idCard.slice(0, 6)}……${selected.idCard.slice(-4)}` : '身份证号未登记')} · ${escape(selected.villageGroup || "未登记居民小组")}</small></div><button data-action="ai-reselect-resident" data-subject="${escape(subjectKey)}">重新选择</button></article>`;
    return `<article class="cm-ai-resident"><div><span>AI 识别到第 ${index + 1}${(globalThis.CommunityWorkModeUi?.text(" 位居民")??" 位居民")}</span><strong>${escape(name)}</strong><small>${candidates.length === 1 ? '找到 1 位，也请人工确认' : candidates.length ? `找到 ${candidates.length} 位同名居民，请选择` : '一户一档中没有找到，请核对姓名'}</small></div></article>
      ${candidates.length ? `<div class="cm-ai-candidates">${candidates.map(item => `<button data-action="ai-choose-resident" data-subject="${escape(subjectKey)}" data-id="${escape(item.id)}"><strong>${escape(item.name)}</strong><span>${escape(item.idCardHint || '身份证号未登记')}</span><em>${escape(item.villageGroup || "未登记居民小组")}</em></button>`).join('')}</div>` : ''}`;
  }

  function aiCertificatePage() {
    state.aiDraft ||= freshAiDraft();
    if(state.aiCompletedRecord)return issueWorkspace(state.aiCompletedRecord);
    const draft=state.aiDraft,matched=activeAiTemplate(),issues=root.CertificateConversation.issues({...draft,content:aiPreviewContent()}),ready=Boolean(text(draft.content).trim()&&!draft.loading&&!issues.length);
    const residentPanels=Object.entries(draft.subjects||{}).map(([key,p],i)=>{state.candidates[key]=draft.candidates?.[key]||[];return `<details ${!p.id?'open':''}><summary>${escape(p.name||'待填写人员')} · ${p.id?'已关联':'手动资料／待匹配'}</summary>${subjectBlock({key,label:'第'+(i+1)+'位当事人'},true)}${!p.id?(draft.candidates?.[key]||[]).map(c=>`<button data-action="ai-choose-resident" data-subject="${key}" data-id="${escape(c.id)}">${escape(c.name)} · ${escape(c.villageGroup||'未登记组')} · ${escape(c.idCardHint||'')}</button>`).join(''):''}</details>`;}).join('');
    const pane=name=>state.aiPanel===name?'':'hidden';
    return `<section class="cm-ai-page cm-ai-live-layout" data-ai-session="${escape(draft.draftId)}"><div class="cm-ai-page-head"><h2>AI 对话开具</h2><div><span data-ai-save-state>${aiSaved.has(draft.draftId)?'草稿已保存':'新办理 · 自动保存'}</span><button data-action="ai-drafts">草稿箱</button><button data-action="ai-new">＋ 新开一份</button></div></div>
      <div class="cm-ai-layout"><section class="cm-ai-side"><nav class="cm-ai-pane-tabs" aria-label="本次办理"><button data-action="ai-pane" data-pane="chat" class="${state.aiPanel==='chat'?'is-active':''}" aria-selected="${state.aiPanel==='chat'}">对话</button><button data-action="ai-pane" data-pane="people" class="${state.aiPanel==='people'?'is-active':''}" aria-selected="${state.aiPanel==='people'}">人员资料${Object.keys(draft.subjects||{}).length?' · '+Object.keys(draft.subjects).length:''}</button><button data-action="ai-pane" data-pane="edit" class="${state.aiPanel==='edit'?'is-active':''}" aria-selected="${state.aiPanel==='edit'}">正文修改</button></nav>
        <div data-ai-pane="chat" ${pane('chat')} class="cm-ai-chat">
          ${draft.sourceMaterial?`<div class="cm-ai-source-material"><span>本次材料：${escape(draft.sourceMaterial.fileName||'未命名材料')}</span></div>`:''}
          <div class="cm-ai-messages">${draft.messages.length?draft.messages.map(item=>`<div class="cm-ai-message ${item.role==='user'?'is-user':'is-assistant'}"><span>${item.role==='user'?'我':'AI 助手'}</span><p>${escape(item.content)}</p></div>`).join(''):'<div class="cm-ai-welcome"><strong>今天需要开具什么证明？</strong><p>说明姓名、办理用途和实际情况。可从居民库选择人员，也可手动补充资料。</p></div>'}${draft.loading?'<div class="cm-ai-thinking" role="status">正在起草，请稍候…</div>':''}</div>
          ${draft.error?`<div class="cm-ai-error">${escape(draft.error)}</div>`:''}${draft.questions?.length?`<div class="cm-ai-questions"><strong>选填建议 · ${draft.questions.length} 项</strong><span>以下信息可按需补充，未填写也可开具；空缺字段打印为横线。</span>${draft.questions.map(q=>`<span>${escape(q)}</span>`).join('')}<button data-action="ai-pane" data-pane="people">补充人员资料</button><button data-action="ai-dismiss-suggestions" ${draft.loading?'disabled':''}>收起选填提示</button></div>`:''}
          <div class="cm-ai-composer"><textarea data-ai-input placeholder="说明开具事项，或继续补充、修改…">${escape(draft.input||'')}</textarea><div class="cm-ai-composer-meta"><div class="cm-ai-composer-help"><span>Enter 发送 · Shift + Enter 换行</span><span>人员资料可在本机填写。已识别的敏感信息用占位符发给在线 AI。</span><span class="ai-token-status-line" data-ai-token-status aria-live="polite"><span data-ai-token-used>本次用量 — Token</span><span aria-hidden="true"> · </span><span data-ai-token-remaining>余量读取中</span></span></div><button class="cm-primary" data-action="ai-send" ${draft.loading?'disabled':''}>发送</button></div></div>
        </div>
        <div data-ai-pane="people" ${pane('people')} class="cm-ai-people-pane"><div class="cm-ai-residents"><h3>本次当事人</h3>${residentPanels||'<p class="cm-muted">尚未填写人员。可以先对话说明姓名，或直接添加。</p>'}<button data-action="ai-add-subject" ${draft.loading?'disabled':''}>＋ 添加人员</button></div>${Object.keys(draft.manualValues||{}).length?`<section class="cm-form-section"><h3>本次事项资料</h3>${Object.entries(draft.manualValues).map(([k,v])=>`<label class="cm-field"><span>${escape(k)}</span><textarea data-ai-manual-field="${escape(k)}" ${draft.loading?'disabled':''}>${escape(v)}</textarea></label>`).join('')}</section>`:''}</div>
        <div data-ai-pane="edit" ${pane('edit')} class="cm-ai-editor"><div class="cm-ai-edit-tools"><button data-action="ai-undo" ${!draft.previous||draft.loading?'disabled':''}>撤回上一版</button><button data-action="ai-regenerate" ${draft.loading||!draft.messages.length?'disabled':''}>重新生成整篇</button></div><label class="cm-field"><span>证明标题</span><input data-ai-title ${draft.loading?'disabled':''} value="${escape(draft.title||'')}" placeholder="生成后可修改"></label><label class="cm-field cm-ai-body-field"><span>证明正文</span><textarea data-ai-content ${draft.loading?'disabled':''} placeholder="生成后可修改，右侧自动预览">${escape(draft.content||'')}</textarea></label><div class="cm-ai-signature-fields"><label class="cm-field"><span>署名</span><input data-ai-system-field="organizationName" value="${escape(draft.system?.organizationName||state.organizationName)}"></label><label class="cm-field"><span>日期</span><input type="date" data-ai-system-field="issuedDate" value="${escape(draft.system?.issuedDate||today())}"></label></div>${draft.changeSummary?`<small>${escape(draft.changeSummary)}</small>`:''}</div>
      </section><section class="cm-ai-result is-preview"><div class="cm-ai-result-head"><div><strong>A4 打印预览</strong><span data-ai-preview-status>等待生成正文</span></div><div class="cm-ai-preview-tools"><button data-action="ai-preview-prev" title="上一页" disabled>‹</button><span data-ai-preview-pages>A4 · 纵向</span><button data-action="ai-preview-next" title="下一页" disabled>›</button><button data-action="ai-preview-fit" data-fit="width">适合宽度</button><button data-action="ai-preview-fit" data-fit="page">整页</button><button data-action="ai-preview-retry" title="重新生成本机预览">刷新</button></div></div><div data-ai-pdf class="cm-ai-pdf"><div class="cm-ai-blank-paper" aria-label="空白 A4 纸"><span>在左侧说明开具事项，生成后在这里预览</span></div></div></section></div>
      <div class="cm-ai-actions"><div><strong>${ready?'正文已就绪，请核对后开具':draft.loading?'正在拟写，完成后请核对':draft.error?'拟写未完成，可继续发送':draft.content?'请补充并核对资料':'新建证明'}</strong><span>${matched?'模板：'+escape(matched.name)+' · ':''}${draft.error?'已保留本次对话和输入内容':draft.content?(issues[0]?escape(issues[0]):'本次资料与正文将随证明保存'):'本次对话和人员为空白，可从草稿箱继续以前的办理'}</span></div><div><button data-action="ai-save">保存草稿</button><details class="cm-ai-more"><summary>更多</summary><div><button data-action="ai-save-template-issue" ${ready?'':'disabled'}>保存为模板并开具</button></div></details><button class="cm-primary" data-action="ai-issue-single" ${ready?'':'disabled'}>确认开具并打印</button></div></div>
    </section>`;
  }

  function overlayDialog(){const o=state.overlay;if(!o)return '';return `<div class="cm-modal" role="dialog" aria-modal="true"><div class="cm-dialog cm-small-dialog"><header><h2>${escape(o.title)}</h2><button data-action="close-overlay" aria-label="关闭">×</button></header><div class="cm-dialog-body">${o.body}</div><footer><button data-action="close-overlay">取消</button><button class="cm-primary" data-action="${o.action}">${escape(o.label||'确认')}</button></footer></div></div>`;}
  function editorCopy(item){const editor=structuredClone(item),v=editor.versions.at(-1);if(editor.editingDraft){Object.assign(editor,editor.editingDraft);editor.versions=[...editor.versions.slice(0,-1),{...v,...editor.editingDraft}];}return editor;}
  function editorDialog() {
    const item = state.templateEditor; if (!item) return '';
    const version = item.versions?.at(-1) || item; const fields = version.fields || [];
    return `<div class="cm-modal" role="dialog"><div class="cm-dialog"><header><div><span>模板设计</span><h2>${item.id ? '编辑证明模板' : '新建证明模板'}</h2></div><button data-action="close-template-editor">×</button></header><div class="cm-dialog-body"><div class="cm-editor-grid">
      <section><label class="cm-field"><span>模板名称 *</span><input data-template-prop="name" value="${escape(item.name || '')}"></label><label class="cm-field"><span>模板分类</span><input data-template-prop="category" value="${escape(item.category || '')}"></label><label class="cm-field"><span>证明标题 *</span><input data-template-prop="title" value="${escape(version.title || '')}"></label><label class="cm-field"><span>证明正文 *</span><textarea class="cm-content-editor" data-template-prop="content">${escape(version.content || '')}</textarea></label></section>
      <section><div class="cm-section-heading"><div><h3>字段设置</h3><p>字段可改名、排序并插入正文，工作人员无需接触代码。</p></div><button data-action="add-template-field">＋ 新增字段</button></div><div class="cm-field-editor">${fields.map((field, index) => `<div><input class="cm-field-name" data-template-field-label="${index}" value="${escape(field.label)}"><select data-template-field-source="${index}"><option value="manual" ${field.source === 'manual' ? 'selected' : ''}>人工填写</option><option value="archive" ${field.source === 'archive' ? 'selected' : ''}>${(globalThis.CommunityWorkModeUi?.text("居民档案")??"居民档案")}</option><option value="household" ${field.source === 'household' ? 'selected' : ''}>家庭档案</option><option value="land" ${field.source === 'land' ? 'selected' : ''}>土地档案</option><option value="system" ${field.source === 'system' ? 'selected' : ''}>系统自动</option></select>${field.source === 'archive' ? `<select data-template-field-subject="${index}" title="${(globalThis.CommunityWorkModeUi?.text("该字段属于哪位居民")??"该字段属于哪位居民")}"><option value="person1" ${field.subjectKey === 'person1' ? 'selected' : ''}>${(globalThis.CommunityWorkModeUi?.text("第一位居民")??"第一位居民")}</option><option value="person2" ${field.subjectKey === 'person2' ? 'selected' : ''}>${(globalThis.CommunityWorkModeUi?.text("第二位居民")??"第二位居民")}</option><option value="person3" ${field.subjectKey === 'person3' ? 'selected' : ''}>${(globalThis.CommunityWorkModeUi?.text("第三位居民")??"第三位居民")}</option></select>` : '<span></span>'}<label><input type="checkbox" data-template-field-required="${index}" ${field.required ? 'checked' : ''}>必填</label><span class="cm-field-actions"><button title="上移" data-action="move-template-field" data-direction="-1" data-index="${index}">↑</button><button title="下移" data-action="move-template-field" data-direction="1" data-index="${index}">↓</button><button title="插入正文" data-action="insert-template-field" data-index="${index}">插入</button><button class="cm-field-remove" data-action="remove-template-field" data-index="${index}">删除</button></span></div>`).join('')}</div><details class="cm-template-layout"><summary>纸张与字体格式（系统 A4 版式）</summary><div class="cm-field-grid">${[['titleFont','标题字体','font'],['titleSize','标题字号','number'],['bodyFont','正文字体','font'],['bodySize','正文字号','number'],['lineSpacing','行距（磅）','number'],['firstLineChars','首行缩进（字）','number'],['signatureGapLines','落款间隔（行）','number'],['top','上边距（毫米）','margin'],['bottom','下边距（毫米）','margin'],['left','左边距（毫米）','margin'],['right','右边距（毫米）','margin']].map(([k,l,t])=>`<label class="cm-field"><span>${l}</span>${t==='font'?`<select data-layout-key="${k}">${[['songti','宋体'],['fangsong','仿宋'],['heiti','黑体'],['kaiti','楷体']].map(([v,n])=>`<option value="${v}" ${version.layout?.[k]===v?'selected':''}>${n}</option>`).join('')}</select>`:`<input type="number" data-layout-key="${k}" data-layout-margin="${t==='margin'?'1':''}" value="${t==='margin'?version.layout?.margins?.[k]??24:version.layout?.[k]??16}">`}</label>`).join('')}</div></details><div class="cm-word-panel"><strong>Word 正式版式</strong><span>${item.wordPath ? '已配置，可替换或移除' : '未配置，将使用系统 A4 版式'}</span><span><button data-action="upload-template-word">${item.wordPath ? '替换 Word 版式' : '上传 Word 版式'}</button>${item.wordPath ? '<button data-action="remove-template-word">移除版式</button>' : ''}</span></div></section></div></div><footer><button data-action="close-template-editor">取消</button><button data-action="save-template-draft">保存草稿</button><button class="cm-primary" data-action="publish-template">发布新版本</button></footer></div></div>`;
  }

  function recordDialog(record) {
    const content = record.outputSnapshot?.content || record.content || '该历史记录没有保存正文快照。';
    return `<div class="cm-modal" role="dialog"><div class="cm-dialog cm-record-dialog"><header><div><span>${escape(record.internalRecordNo || '历史证明')}</span><h2>${escape(record.templateName || '证明详情')}</h2></div><button data-action="close-record">×</button></header><div class="cm-dialog-body"><article class="cm-a4"><h1>${escape(record.outputSnapshot?.title || record.title || record.templateName || '证明')}</h1><div>${certificateBodyHtml(content)}</div></article></div><footer><button data-action="close-record">关闭</button><button data-action="reprint-record" data-id="${escape(record.id)}">重新打印</button><button class="cm-primary" data-action="copy-record" data-id="${escape(record.id)}">复制开具</button></footer></div></div>`;
  }

  function aiTemplateConflictDialog() {
    const conflict = state.aiTemplateConflict; if (!conflict) return '';
    return `<div class="cm-modal" role="dialog" aria-modal="true"><div class="cm-dialog cm-conflict-dialog"><header><div><span>发现已有证明模板</span><h2>不再建立重复模板</h2></div><button data-action="ai-conflict-cancel">×</button></header><div class="cm-dialog-body"><p>系统发现“<strong>${escape(conflict.templateName)}</strong>”与本次 AI 拟写的证明相同或属于同一模板。</p><div class="cm-conflict-options"><article><strong>使用现有模板开具</strong><span>保留现有模板，本次证明按右侧已经核对的正文开具。</span><button data-action="ai-conflict-use" data-id="${escape(conflict.templateId)}">使用现有模板</button></article><article><strong>更新现有模板后开具</strong><span>把当前 AI 正文发布为该模板的新版本，以后继续使用新内容。</span><button class="cm-primary" data-action="ai-conflict-update" data-id="${escape(conflict.templateId)}">更新并开具</button></article></div></div><footer><button data-action="ai-conflict-cancel">取消</button></footer></div></div>`;
  }

  function ensureAiPreview(){if(aiPreview)return;aiPreview=root.CertificateAiPreview.create({getHost:()=>state.host,getSnapshot:()=>state.activeTab==='ai'&&!state.aiCompletedRecord&&state.aiDraft?{session:state.aiDraft.draftId,value:{draft:{subjects:state.aiDraft.subjects,system:state.aiDraft.system,outputOverride:{title:state.aiDraft.title,content:text(state.aiDraft.content).trim()?aiPreviewContent():''}},template:activeAiTemplate()||{name:state.aiDraft.title,title:state.aiDraft.title,content:state.aiDraft.content,fields:[]},aiReviewed:true,inline:true}}:null,request:value=>ipc('printCertificateDocument',{previewDraft:value})});}
  function render() {
    if(!state.host)return;ensureAiPreview();const focused=state.host.contains(document.activeElement)&&document.activeElement.hasAttribute('data-ai-input')?{start:document.activeElement.selectionStart,end:document.activeElement.selectionEnd}:null;
    const ai=state.activeTab==='ai',html=`<main class="cm-shell ${ai?'cm-ai-active':''}"><header class="cm-header"><div><span class="cm-eyebrow">村居办事工作台</span><h1>证明管理</h1><p>${(globalThis.CommunityWorkModeUi?.text("选择证明、关联居民、核对内容，直接开具并打印。")??"选择证明、关联居民、核对内容，直接开具并打印。")}</p></div></header><nav class="cm-tabs"><button data-tab="issue" class="${['issue','ai'].includes(state.activeTab)?'is-active':''}">开具证明</button><button data-tab="records" class="${state.activeTab==='records'?'is-active':''}">开具记录</button><button data-tab="templates" class="${state.activeTab==='templates'?'is-active':''}">模板管理</button></nav><div data-cm-message class="cm-toast cm-toast-${state.messageType}" ${state.message?'':'hidden'}>${escape(state.message)}</div>${['issue','ai'].includes(state.activeTab)?`<div class="cm-mode-bar"><button data-action="mode-template" class="${!ai?'cm-primary':''}">按模板填写</button><button data-action="mode-ai" class="${ai?'cm-primary':''}">AI 对话开具</button></div>`:''}${state.activeTab==='issue'?`${templateChooser()}${issueWorkspace()}`:ai?aiCertificatePage():state.activeTab==='records'?recordsPage():templatePage()}${overlayDialog()}${editorDialog()}${state.viewRecord?recordDialog(state.viewRecord):''}${aiTemplateConflictDialog()}</main>`;
    const previous=state.host.querySelector('[data-ai-session]');
    if(ai&&!state.aiCompletedRecord&&previous?.dataset.aiSession===state.aiDraft.draftId){const next=document.createElement('template');next.innerHTML=html;for(const selector of ['.cm-ai-side','.cm-ai-page-head','.cm-ai-actions']){const old=previous.querySelector(selector),fresh=next.content.querySelector(selector);old.replaceChildren(...fresh.childNodes);}const shell=state.host.querySelector('.cm-shell');shell.querySelectorAll('.cm-modal').forEach(n=>n.remove());for(const modal of next.content.querySelectorAll('.cm-modal'))shell.appendChild(modal);}
    else state.host.innerHTML=html;
    const shell=state.host.querySelector('.cm-shell');shell?.style.setProperty('--cm-page-left',Math.max(10,state.host.getBoundingClientRect().left+10)+'px');root.communityAiTokenStatus?.sync();aiPreview.sync();if(focused&&state.aiPanel==='chat'){const input=state.host.querySelector('[data-ai-input]');input?.focus({preventScroll:true});input?.setSelectionRange(focused.start,focused.end);}
  }

  function updateResidentCandidates(subjectKey) {
    const slot = state.host?.querySelector(`[data-candidate-slot="${CSS.escape(subjectKey)}"]`);
    if (slot) slot.innerHTML = candidateList(subjectKey);
  }

  async function searchResident(subjectKey, value) {
    state.searches[subjectKey] = value; clearTimeout(searchResident.timers?.[subjectKey]); searchResident.timers ||= {};
    const keyword = text(value).trim();
    const sequence = (state.searchSequences[subjectKey] || 0) + 1; state.searchSequences[subjectKey] = sequence;
    state.searchErrors[subjectKey] = '';
    if (!keyword) { state.candidates[subjectKey] = []; updateResidentCandidates(subjectKey); return; }
    searchResident.timers[subjectKey] = setTimeout(async () => {
      try {
        const data = await api('GET', `/certificate-residents?keyword=${encodeURIComponent(keyword)}`);
        if (state.searchSequences[subjectKey] !== sequence) return;
        state.candidates[subjectKey] = data.items || []; state.searchErrors[subjectKey] = ''; updateResidentCandidates(subjectKey);
      } catch (error) {
        if (state.searchSequences[subjectKey] !== sequence) return;
        state.candidates[subjectKey] = []; state.searchErrors[subjectKey] = `查询失败：${error.message}`; updateResidentCandidates(subjectKey);
      }
    }, 120);
  }

  async function issueAiCertificate(saveReusable, duplicateDecision = '', duplicateTemplateId = '') {
    const aiDraft = state.aiDraft;const issues=root.CertificateConversation.issues({...aiDraft,content:aiPreviewContent()});if(issues.length)throw Error(issues.join('；'));if(state.aiCompletedRecord)return;if(aiDraft.loading)throw Error('正文正在拟写，请稍候'); if (!text(aiDraft?.content).trim()) throw new Error('请先让 AI 拟写证明正文');
    const generated = model().createTemplateFromAiDraft({ ...aiDraft, subjects: aiDraft.subjects,
      templateName: saveReusable ? aiDraft.title : `AI 临时证明 · ${aiDraft.title || '未命名'}`, category: saveReusable ? 'AI 自建模板' : 'AI 临时证明' });
    let duplicate = state.templates.find(item => item.id === duplicateTemplateId)
      || model().findDuplicateCertificateTemplate(generated, state.templates, aiDraft.recommendedTemplateId);
    if (saveReusable && duplicate && !duplicateDecision) {
      state.aiTemplateConflict = { templateId: duplicate.id, templateName: duplicate.name };
      render(); return;
    }
    if (saveReusable && !duplicate && !await ask('当前没有相同模板。系统会把真实姓名和身份证号替换成可填写字段，并建立新模板。确认保存并开具吗？')) return;
    let template=aiDraft.issuanceTemplateId?state.templates.find(t=>t.id===aiDraft.issuanceTemplateId):duplicate;
    if (duplicate && duplicateDecision === 'update') {
      const updated = await api('POST', `/certificate-templates/${encodeURIComponent(duplicate.id)}/publish`, { baseVersion: duplicate.version,
        changes: { title: generated.title, content: generated.content, fields: generated.fields, subjects: generated.subjects } });
      template = updated.template || updated.item;
    }
    if (!template) {
      const templatePayload = { name: generated.name, category: generated.category, title: generated.title, content: generated.content,
        fields: generated.fields, subjects: generated.subjects, status: saveReusable ? 'active' : 'inactive', aiTemporary: !saveReusable };
      const created = await api('POST', '/certificate-templates', templatePayload); template = created.template || created.item;
    }
    const values = {};
    const generatedManualValues = new Map((generated.fields || []).filter(field => field.source === 'manual')
      .map(field => [field.key, aiDraft.manualValues?.[field.label] || '']));
    const suppliedManualValues = Object.values(aiDraft.manualValues || {}).filter(value => text(value));
    const templateManualFields = (template.fields || []).filter(field => field.source === 'manual');
    for (const field of templateManualFields) values[field.key] = aiDraft.manualValues?.[field.label]
      || generatedManualValues.get(field.key) || (templateManualFields.length === 1 && suppliedManualValues.length === 1 ? suppliedManualValues[0] : '');
    const certificateDraft = model().createCertificateDraft(template, { subjects: aiDraft.subjects, values,
      system: { issuedDate: aiDraft.system?.issuedDate || today(), organizationName: aiDraft.system?.organizationName || state.organizationName, operatorName: state.operatorName } });
    aiDraft.issuanceTemplateId=template.id;aiDraft.operationUuid||=requestId();await saveAiDraft(aiDraft);
    const issued = await api('POST', '/certificate-records', { ...certificateDraft, issue: true, aiReviewed: true, operationUuid: aiDraft.operationUuid||=requestId(), operatorName: state.operatorName,
      outputOverride: { title: aiDraft.title || generated.title, content: aiPreviewContent() }, sourceMaterial: aiDraft.sourceMaterial || null });
    state.aiCompletedRecord = issued.record || issued.item;
    state.aiTemplateConflict = null;
    clearTimeout(scheduleAiSave.timer);await api('DELETE','/certificate-ai-draft',{draftId:aiDraft.draftId});
    state.aiDraft = freshAiDraft(); await loadTemplates();render();
    notify(`证明已开具，内部编号：${state.aiCompletedRecord.internalRecordNo}`);
    try { await documentOutput('printCertificateDocument', { recordId: state.aiCompletedRecord.id }); }
    catch (error) { notify(`证明已保存，可从开具记录重新打印：${error.message}`, 'error'); }
  }

  async function handleClick(button) {
    const action = button.dataset.action;
    if(action==='close-overlay'){const done=state.overlayResolve;state.overlayResolve=null;state.overlay=null;render();done?.(false);return;}
    if(action==='confirm-overlay'){const done=state.overlayResolve,result=state.host.querySelector('[data-overlay-value]')?.value??true;state.overlayResolve=null;state.overlay=null;render();done?.(result);return;}
    if(action==='ai-add-subject'){state.aiDraft||=freshAiDraft();const key=Array.from({length:6},(_,i)=>'person'+(i+1)).find(k=>!state.aiDraft.subjects?.[k]);if(!key)throw Error('每份证明最多6位当事人');subjectDialog(key,true);return;}
    if(action==='ai-dismiss-suggestions'){state.aiDraft.questions=[];scheduleAiSave();render();return;}
    if(action==='ai-undo'){if(!state.aiDraft.previous)throw Error('暂无上一版');Object.assign(state.aiDraft,state.aiDraft.previous,{previous:null});scheduleAiSave();render();return;}
    if(action==='mode-template'||action==='mode-ai'){const next=action==='mode-ai'?'ai':'issue';if(state.activeTab===next)return;await saveOrdinaryDraft();await saveAiDraft();if(next==='ai')await startAiDraft();state.activeTab=next;render();if(next==='ai')void root.communityAiTokenStatus?.refresh();return;}
    if(action==='ai-drafts'){await showAiDrafts();return;}
    if(action==='ai-resume'){try{await saveAiDraft();}catch(error){if(!await ask('当前修改暂未保存。是否先另存一份草稿，再恢复所选草稿？'))return;const copy={...structuredClone(state.aiDraft),draftId:requestId()};delete copy.operationUuid;delete copy.issuanceTemplateId;await saveAiDraft(copy);}state.overlay=null;await loadAiDraft(button.dataset.id);return;}
    if(action==='ai-save'){if(!meaningfulAi(state.aiDraft)){notify('填写办理内容后会自动保存');return;}await saveAiDraft();notify('草稿已保存到草稿箱');return;}
    if(action==='ai-pane'){state.aiPanel=button.dataset.pane;for(const pane of state.host.querySelectorAll('[data-ai-pane]'))pane.hidden=pane.dataset.aiPane!==state.aiPanel;for(const tab of state.host.querySelectorAll('[data-action="ai-pane"]')){tab.classList.toggle('is-active',tab.dataset.pane===state.aiPanel);tab.setAttribute('aria-selected',String(tab.dataset.pane===state.aiPanel));}return;}
    if(action==='ai-preview-prev'||action==='ai-preview-next'){aiPreview.move(action==='ai-preview-next'?1:-1);return;}
    if(action==='ai-preview-fit'){aiPreview.setFit(button.dataset.fit);return;}
    if(action==='ai-preview-retry'){aiPreview.retry();return;}
    if(action==='view-edit'||action==='view-preview'){state.viewMode=action==='view-edit'?'edit':'preview';render();if(state.viewMode==='preview')await loadProofPreview();return;}
    if(action==='preview-system-layout'){await loadProofPreview(true);return;}
    if(action==='refresh-body'){if(state.draft.outputOverride&&!await ask('将根据当前资料重新生成正文，替换本次手工修改，继续吗？'))return;delete state.draft.outputOverride;markDraft();render();return;}
    if(action==='edit-subject'){subjectDialog(button.dataset.subject,button.dataset.ai==='1');return;}
    if(action==='save-subject'){
      const p=Object.fromEntries(new FormData(state.host.querySelector('[data-person-form]')).entries()),editor=state.personEditor;
      if(!p.name.trim())throw Error('请填写姓名');p.idCard=p.idCard.replace(/\s/g,'').toUpperCase();if(p.idCard&&!root.CommunityIdentityCard.validate(p.idCard).valid)throw Error('身份证号格式或校验位不正确，请核对');
      const next={...editor.person,...p,source:editor.person.id?'archive':'manual',temporary:!editor.person.id,fieldSources:{...editor.person.fieldSources}};for(const [k,v]of Object.entries(p))if(v!==editor.person[k])next.fieldSources[k]='manual';
      const draft=editor.ai?state.aiDraft:state.draft;if(!editor.ai){draft.values||={};for(const field of state.host.querySelectorAll('[data-person-extra]'))draft.values[field.dataset.personExtra]=field.value;}draft.subjects||={};draft.subjects[editor.key]=next;if(editor.ai)scheduleAiSave();else markDraft();state.overlay=null;render();return;
    }
    if(action==='next-certificate'){state.draftDirty=false;state.aiCompletedRecord=null;if(state.activeTab==='ai'){await startAiDraft();render();return;}state.issuedRecord=null;await selectTemplate(state.selectedTemplate.id);return;}
    if(action==='resume-draft'){await saveOrdinaryDraft();const {item}=await api('GET','/certificate-records/'+encodeURIComponent(button.dataset.id));if(item.status!=='draft')throw Error('此证明已经开具，请查看原件');state.draft=item;state.selectedTemplate=state.templates.find(t=>t.id===item.templateId)||{id:item.templateId,name:item.templateName,versions:[item.templateSnapshot]};state.issuedRecord=null;state.activeTab='issue';render();return;}
    if(action==='records-prev'||action==='records-next'){state.recordOffset=Math.max(0,state.recordOffset+(action==='records-next'?1:-1)*state.recordLimit);await loadRecords();render();return;}
    if (button.dataset.tab) {
      await saveOrdinaryDraft();await saveAiDraft();
      state.activeTab = button.dataset.tab;
      if (state.activeTab === 'records') await loadRecords(); if (state.activeTab === 'templates') await loadTemplates(); render(); return;
    }
    if (action === 'ai-send') { await sendAiCertificateMessage(); return; }
    if(action==='ai-new'){await startAiDraft();render();return;}
    if (action === 'ai-regenerate') {
      if (!await ask('重新生成会覆盖右侧当前正文，已经人工修改的内容也会被替换。确认继续吗？')) return;
      await sendAiCertificateMessage('请根据已经确认的事实重新生成整篇证明，不要编造任何资料。'); return;
    }
    if (action === 'ai-choose-resident') {
      const data = await api('GET', `/certificate-residents/${encodeURIComponent(button.dataset.id)}/context`);
      state.aiDraft.subjects[button.dataset.subject] = data.snapshot; scheduleAiSave(); render(); return;
    }
    if (action === 'ai-reselect-resident') { delete state.aiDraft.subjects[button.dataset.subject]; scheduleAiSave(); render(); return; }
    if (action === 'ai-issue-single') { await issueAiCertificate(false); return; }
    if (action === 'ai-save-template-issue') { await issueAiCertificate(true); return; }
    if (action === 'ai-conflict-cancel') { state.aiTemplateConflict = null; render(); return; }
    if (action === 'ai-conflict-use') { state.aiTemplateConflict = null; await issueAiCertificate(true, 'use', button.dataset.id); return; }
    if (action === 'ai-conflict-update') { state.aiTemplateConflict = null; await issueAiCertificate(true, 'update', button.dataset.id); return; }
    if (action === 'select-template') {
      closeTemplateSuggestions();
      if(!availableTemplates().some(t=>t.id===button.dataset.id))return;
      if(state.selectedTemplate?.id===button.dataset.id&&!state.issuedRecord){state.templateKeyword='';const input=state.host.querySelector('[data-template-search]');if(input)input.value='';updateTemplateSuggestions();return;}
      await saveOrdinaryDraft();const preserve=Boolean(state.draft&&Object.keys(state.draft.subjects||{}).length);
      await selectTemplate(button.dataset.id, preserve); return;
    }
    if (action === 'reselect-resident') { Object.assign(state.draft,model().replaceSubject(state.draft, button.dataset.subject, null));markDraft(); render(); return; }
    if (action === 'open-resident') { root.communityFoundationOpenResident?.(button.dataset.id); return; }
    if (action === 'choose-resident') {
      if(state.activeTab==='ai'){const data=await api('GET',`/certificate-residents/${encodeURIComponent(button.dataset.id)}/context`);state.aiDraft.subjects[button.dataset.subject]=data.snapshot;scheduleAiSave();render();return;}
      const data = await api('GET', `/certificate-residents/${encodeURIComponent(button.dataset.id)}/context`);
      Object.assign(state.draft,model().replaceSubject(state.draft, button.dataset.subject, data.snapshot)); markDraft();state.candidates[button.dataset.subject] = []; render(); return;
    }
    if (action === 'temporary-resident') {
      subjectDialog(button.dataset.subject);return;
    }
    if (action === 'save-draft') {await saveOrdinaryDraft();notify('草稿已保存');return;}
    if (action === 'print-preview') {state.viewMode='preview';render();await loadProofPreview();return;}
    if (action === 'issue-print') {
      if (state.issuedRecord) return; button.disabled = true;
      try {
        await saveOrdinaryDraft();const operationUuid = state.draft.operationUuid || requestId(); state.draft.operationUuid = operationUuid;
        const data = state.draft.id ? await api('POST', `/certificate-records/${state.draft.id}/issue`, { baseVersion: state.draft.version, operationUuid, changes: state.draft })
          : await api('POST', '/certificate-records', { ...state.draft, issue: true, operationUuid });
        state.issuedRecord = data.record || data.item; render();notify(`证明已开具，内部编号：${state.issuedRecord.internalRecordNo}`);
        try { await documentOutput('printCertificateDocument', { recordId: state.issuedRecord.id }); }
        catch (printError) { notify(`证明已保存，可从开具记录重新打印：${printError.message}`, 'error'); }
      } catch (error) { notify(error.message, 'error'); } return;
    }
    if(action==='review-history-links'){const review=await api('GET','/certificate-records/link-review?limit=200');state.overlay={title:'历史证明与居民档案关联',body:`<p>${(globalThis.CommunityWorkModeUi?.text("已按居民编号或唯一身份证号关联 ")??"已按居民编号或唯一身份证号关联 ")}${review.linked} 人次，待核对 ${review.total} 人次。</p><p>${(globalThis.CommunityWorkModeUi?.text("历史原文和居民资料保持保存。同名不会自动关联，请到居民档案核实身份证后重新检查。")??"历史原文和居民资料保持保存。同名不会自动关联，请到居民档案核实身份证后重新检查。")}</p>${review.items.map(p=>`<p><strong>${escape(p.name)}</strong> · ${escape(p.internalRecordNo||'历史证明')} · ${escape(p.idCardHint)}</p>`).join('')}${review.total>review.items.length?'<p>仅展示前200项，可按姓名在开具记录中查询。</p>':''}`,action:'close-overlay',label:'完成'};render();return;}
    if (action === 'search-records') { state.recordOffset=0;await loadRecords(); render(); return; }
    if (action === 'view-record') { state.viewRecord = state.records.find(item => item.id === button.dataset.id); render(); return; }
    if (action === 'close-record') { state.viewRecord = null; render(); return; }
    if (action === 'reprint-record') { await documentOutput('printCertificateDocument', { recordId: button.dataset.id }); return; }
    if (action === 'export-record') {
      const result = await documentOutput('exportCertificateDocument', { recordId: button.dataset.id, format: button.dataset.format });
      if (!result.canceled) notify(result.archiveWarning || `已导出${button.dataset.format === 'pdf' ? ' PDF' : ' Word'}${result.archived ? '，并归档到原 AI 任务' : ''}`, result.archiveWarning ? 'error' : 'success');
      return;
    }
    if (action === 'copy-record') { await saveOrdinaryDraft();const data = await api('POST', `/certificate-records/${encodeURIComponent(button.dataset.id)}/copy`, {}); await loadTemplates(); state.draft = data.draft; state.draft.system = { issuedDate: today(), organizationName: state.organizationName, operatorName: state.operatorName, ...(state.draft.system || {}) }; state.selectedTemplate = state.templates.find(item => item.id === state.draft.templateId); state.activeTab = 'issue'; state.viewRecord = null; render(); return; }
    if (action === 'void-record') { const reason = await ask('请输入作废原因',{title:'作废证明',input:true}); if (!reason) return; const record = state.records.find(item => item.id === button.dataset.id); await api('POST', `/certificate-records/${encodeURIComponent(record.id)}/void`, { baseVersion: record.version, reason }); await loadRecords(); render();notify('证明已作废'); return; }
    if (action === 'new-template') { state.templateEditor = model().normalizeCertificateTemplate({ id: '', name: '', category: '其他证明', title: '', content: '', fields: [] }); render(); return; }
    if (action === 'edit-template') { state.templateEditor=editorCopy(state.templates.find(item=>item.id===button.dataset.id)); render(); return; }
    if (action === 'close-template-editor') { state.templateEditor = null; render(); return; }
    if (action === 'copy-template') { const item = state.templates.find(row => row.id === button.dataset.id); await api('POST', `/certificate-templates/${encodeURIComponent(item.id)}/copy`, { baseVersion: item.version }); await loadTemplates();render(); notify('模板副本已建立'); return; }
    if (action === 'toggle-template') { const item = state.templates.find(row => row.id === button.dataset.id); await api('POST', `/certificate-templates/${encodeURIComponent(item.id)}/status`, { baseVersion: item.version, status: item.status === 'inactive' ? 'active' : 'inactive' }); await loadTemplates();render(); notify(item.status === 'inactive' ? '模板已启用' : '模板已停用'); return; }
    if (action === 'restore-templates') { if (!await ask('恢复系统模板的默认内容吗？自建模板会保留。')) return; await api('POST', '/certificate-templates/restore-defaults', {}); await loadTemplates();render(); notify('系统模板已恢复默认'); return; }
    if (action === 'delete-template') { const item = state.templates.find(row => row.id === button.dataset.id); if (!await ask(`删除未使用模板“${item.name}”吗？`)) return; await api('DELETE', `/certificate-templates/${encodeURIComponent(item.id)}`, { baseVersion: item.version }); await loadTemplates();render(); notify('模板已删除'); return; }
    if (action === 'add-template-field') { const label = await ask('请输入字段名称',{title:'新增字段',input:true}); if (!label) return; const version = state.templateEditor.versions.at(-1); version.fields.push(model().defaultFieldForVariable(label)); render(); return; }
    if (action === 'remove-template-field') { state.templateEditor.versions.at(-1).fields.splice(Number(button.dataset.index), 1); render(); return; }
    if (action === 'move-template-field') { const fields = state.templateEditor.versions.at(-1).fields; const from = Number(button.dataset.index); const to = from + Number(button.dataset.direction); if (to < 0 || to >= fields.length) return; [fields[from], fields[to]] = [fields[to], fields[from]]; fields.forEach((field, index) => { field.order = index; }); render(); return; }
    if (action === 'insert-template-field') { const field = state.templateEditor.versions.at(-1).fields[Number(button.dataset.index)]; const version = state.templateEditor.versions.at(-1); version.content += `{${field.label}}`; render(); return; }
    if (action === 'upload-template-word') {
      if (!state.templateEditor.id) { notify('请先保存模板，再上传 Word 版式', 'error'); return; }
      const ed=state.templateEditor,v=ed.versions.at(-1);await api('PATCH','/certificate-templates/'+encodeURIComponent(ed.id),{baseVersion:ed.version,changes:{name:ed.name,category:ed.category,title:v.title,content:v.content,fields:v.fields,layout:v.layout}});
      const result = await ipc('selectCertificateWordTemplate', { templateId: state.templateEditor.id });
      await loadTemplates();state.templateEditor=editorCopy(state.templates.find(t=>t.id===ed.id));render();if(!result.canceled)notify(`Word 版式已保存，识别到 ${result.variables.length} 个字段`);
      return;
    }
    if (action === 'remove-template-word') {
      const editor = state.templateEditor; await api('PATCH', `/certificate-templates/${encodeURIComponent(editor.id)}`, { baseVersion: editor.version, changes: { wordPath: '', filePath: '' } });
      await loadTemplates(); state.templateEditor = editorCopy(state.templates.find(item => item.id === editor.id));render(); notify('Word 版式已移除，将使用系统 A4 版式'); return;
    }
    if (action === 'save-template-draft' || action === 'publish-template') {
      const editor = state.templateEditor; const version = editor.versions.at(-1); const changes = { name: editor.name, category: editor.category, title: version.title, content: version.content, fields: version.fields,layout:version.layout,wordPath:version.wordPath||editor.wordPath||'',subjects:version.subjects };
      if (!editor.name || !version.title || !version.content) { notify('请填写模板名称、标题和正文', 'error'); return; }
      if (!editor.id) await api('POST', '/certificate-templates', { ...changes, status: action === 'publish-template' ? 'active' : 'draft' });
      else if (action === 'publish-template') await api('POST', `/certificate-templates/${encodeURIComponent(editor.id)}/publish`, { baseVersion: editor.version, changes });
      else await api('PATCH', `/certificate-templates/${encodeURIComponent(editor.id)}`, { baseVersion: editor.version, changes });
      state.templateEditor = null; await loadTemplates();render(); notify(action === 'publish-template' ? '模板新版本已发布' : '模板草稿已保存'); return;
    }
  }

  let previewUrl=null,previewSequence=0;
  async function loadProofPreview(useSystemLayout=false){const seq=++previewSequence,ai=state.activeTab==='ai',draft=ai?{subjects:state.aiDraft.subjects,system:state.aiDraft.system,outputOverride:{title:state.aiDraft.title,content:aiPreviewContent()}}:state.draft,template=ai?activeAiTemplate()||{name:state.aiDraft.title,content:aiPreviewContent(),fields:[]}:state.selectedTemplate;
    const box=state.host.querySelector('[data-proof-pdf]');if(!box)return;box.textContent='正在生成与正式打印一致的分页预览…';
    try{const result=await ipc('printCertificateDocument',{previewDraft:{draft:structuredClone(draft),template:structuredClone(template),aiReviewed:ai,inline:true,useSystemLayout}});if(seq!==previewSequence||state.viewMode!=='preview')return;
      if(previewUrl)URL.revokeObjectURL(previewUrl);const bytes=Uint8Array.from(atob(result.pdfBase64),c=>c.charCodeAt(0));previewUrl=URL.createObjectURL(new Blob([bytes],{type:'application/pdf'}));box.textContent='';const frame=document.createElement('iframe');frame.src=previewUrl;frame.title='A4真实分页预览';frame.style='width:100%;height:72vh;border:0';box.appendChild(frame);
    }catch(error){if(seq!==previewSequence)return;box.textContent=error.message;if(/Word|版式|转换/.test(error.message)){const b=document.createElement('button');b.dataset.action='preview-system-layout';b.textContent='本次明确改用系统 A4 版式预览';box.appendChild(b);}}
  }
  function updateAiReadiness(){if(state.activeTab!=='ai')return;const d=state.aiDraft,issues=root.CertificateConversation.issues({...d,content:aiPreviewContent()}),ready=Boolean(text(d.content).trim()&&!d.loading&&!issues.length);for(const action of ['ai-issue-single','ai-save-template-issue']){const b=state.host?.querySelector('[data-action="'+action+'"]');if(b)b.disabled=!ready;}const label=state.host?.querySelector('.cm-ai-actions strong');if(label)label.textContent=ready?'正文已就绪，请核对后开具':d.loading?'正在拟写，完成后请核对':'请补充并核对资料';}
  function updateProofValidation(){if(!state.draft||state.issuedRecord)return;const v=model().validateCertificateDraft(state.draft,activeVersion()),b=state.host.querySelector('[data-action="issue-print"]'),p=state.host.querySelector('.cm-check-panel');if(b)b.disabled=!v.ok;if(p){p.classList.toggle('is-ok',v.ok);p.innerHTML=v.ok?'<strong>✓ 资料已填写完整，可以开具</strong>':`<strong>还需完成 ${v.errors.length} 项</strong><ul>${v.errors.map(e=>`<li>${escape(e)}</li>`).join('')}</ul>`;}}
  function bind() {
    if(state.host.dataset.cmBound)return;state.host.dataset.cmBound='1';
    state.host.addEventListener('click',async event=>{const b=event.target.closest('button');if(!b||b.disabled)return;const modal=['confirm-overlay','close-overlay','save-subject','ai-pane','ai-preview-prev','ai-preview-next','ai-preview-fit','ai-preview-retry'].includes(b.dataset.action),scope=state.activeTab==='ai'?state.aiDraft?.draftId:'general';if(state.pendingAction&&!modal&&(state.pendingAction.scope==='general'||state.pendingAction.scope===scope)){notify('正在处理上一项操作，请稍候','info');return;}const action=b.dataset.action,locking=!modal,token=requestId();if(locking){state.pendingAction={action:action||b.dataset.tab,scope,token};state.host.dataset.cmBusy=state.pendingAction.action||'busy';b.disabled=true;}try{await handleClick(b);}catch(e){notify(e.message,'error');}finally{if(locking&&state.pendingAction?.token===token){state.pendingAction=null;delete state.host.dataset.cmBusy;}if(b.isConnected)b.disabled=false;}});
    state.host.addEventListener('input', event => {
      if(event.target.hasAttribute('data-proof-body')||event.target.hasAttribute('data-proof-title')){const v=state.draft.outputOverride||previewContent(activeVersion(),state.draft);state.draft.outputOverride={title:event.target.hasAttribute('data-proof-title')?event.target.value:v.title,content:event.target.hasAttribute('data-proof-body')?event.target.value:v.content};markDraft();}
      if (event.target.dataset.residentSearch) searchResident(event.target.dataset.residentSearch, event.target.value);
      if (event.target.hasAttribute('data-ai-input')) {state.aiDraft.input = event.target.value;scheduleAiSave();}
      if(event.target.hasAttribute('data-ai-manual-field')){state.aiDraft.manualValues[event.target.dataset.aiManualField]=event.target.value;scheduleAiSave();aiPreview.sync();updateAiReadiness();}
      if (event.target.hasAttribute('data-ai-title')) { state.aiDraft.title = event.target.value; const preview = state.host.querySelector('[data-ai-preview-title]'); if (preview) preview.textContent = event.target.value || '证明'; scheduleAiSave();aiPreview.sync();updateAiReadiness(); }
      if (event.target.hasAttribute('data-ai-content')) { state.aiDraft.content = event.target.value; const preview = state.host.querySelector('[data-ai-preview-content]'); if (preview) preview.innerHTML = certificateBodyHtml(aiPreviewContent()); scheduleAiSave();aiPreview.sync();updateAiReadiness(); }
      if (event.target.dataset.aiSystemField) {
        state.aiDraft.system ||= {}; state.aiDraft.system[event.target.dataset.aiSystemField] = event.target.value;
        const preview = state.host.querySelector(event.target.dataset.aiSystemField === 'organizationName' ? '[data-ai-preview-organization]' : '[data-ai-preview-date]');
        if (preview) preview.textContent = event.target.dataset.aiSystemField === 'issuedDate' ? chineseDate(event.target.value) : event.target.value;
        scheduleAiSave();aiPreview.sync();updateAiReadiness();
      }
      if (event.target.dataset.systemField) {
        state.draft.system ||= {}; state.draft.system[event.target.dataset.systemField] = event.target.value;markDraft();
        const preview = state.host.querySelector(event.target.dataset.systemField === 'organizationName' ? '[data-preview-organization]' : '[data-preview-date]');
        if (preview) preview.textContent = event.target.dataset.systemField === 'issuedDate' ? chineseDate(event.target.value) : event.target.value;
      }
      if (event.target.hasAttribute('data-template-search')) { state.templateKeyword=event.target.value;if(!event.isComposing&&!state.templateComposing)searchTemplates(event.target); }
      if (event.target.dataset.field) {
        const key = event.target.dataset.field;
        state.draft.values[key] = event.target.value;markDraft();
        const preview = state.host.querySelector('[data-preview-content]');
        if (preview) preview.innerHTML = certificateBodyHtml((state.draft.outputOverride||previewContent(activeVersion(), state.draft)).content);const editor=state.host.querySelector('[data-proof-body]');if(editor&&!state.draft.outputOverride)editor.value=previewContent(activeVersion(),state.draft).content;updateProofValidation();
      }
      if (event.target.dataset.filter) state.recordFilters[event.target.dataset.filter] = event.target.value;
      if(event.target.dataset.layoutKey){const v=state.templateEditor.versions.at(-1),k=event.target.dataset.layoutKey;v.layout||=root.CertificateLayout.normalize();if(event.target.dataset.layoutMargin)v.layout.margins[k]=Number(event.target.value);else v.layout[k]=event.target.value;}
      if (event.target.dataset.templateProp) { const key = event.target.dataset.templateProp; if (['title', 'content'].includes(key)) state.templateEditor.versions.at(-1)[key] = event.target.value; else state.templateEditor[key] = event.target.value; }
      if (event.target.dataset.templateFieldSource) {
        const field = state.templateEditor.versions.at(-1).fields[Number(event.target.dataset.templateFieldSource)]; field.source = event.target.value; field.readOnly = field.source !== 'manual';
        if (field.source === 'archive') Object.assign(field, model().bindResidentField(field, field.subjectKey || 'person1'));
        render();
      }
      if (event.target.dataset.templateFieldSubject) {
        const field = state.templateEditor.versions.at(-1).fields[Number(event.target.dataset.templateFieldSubject)];
        Object.assign(field, model().bindResidentField(field, event.target.value));
      }
      if (event.target.dataset.templateFieldLabel) {
        const field = state.templateEditor.versions.at(-1).fields[Number(event.target.dataset.templateFieldLabel)]; const oldLabel = field.label; field.label = event.target.value;
        if (oldLabel && oldLabel !== field.label) state.templateEditor.versions.at(-1).content = state.templateEditor.versions.at(-1).content.split(`{${oldLabel}}`).join(`{${field.label}}`);
      }
      if (event.target.dataset.templateFieldRequired) state.templateEditor.versions.at(-1).fields[Number(event.target.dataset.templateFieldRequired)].required = event.target.checked;
    });
    state.host.addEventListener('change', event => {
      if(event.target.hasAttribute('data-cm-template'))handleClick({dataset:{action:'select-template',id:event.target.value}}).catch(e=>notify(e.message,'error'));
      if (event.target.dataset.field) { state.draft.values[event.target.dataset.field] = event.target.value; markDraft();updateProofValidation(); }
      if (event.target.dataset.filter) state.recordFilters[event.target.dataset.filter] = event.target.value;
    });
    state.host.addEventListener('focusin', event => {
      if(event.target.hasAttribute('data-template-search')){state.templateSuggestOpen=true;state.templateSuggestIndex=-1;updateTemplateSuggestions();}
    });
    state.host.addEventListener('focusout', event => {
      if(event.target.closest('.cm-template-autocomplete')&&!event.relatedTarget?.closest?.('.cm-template-autocomplete'))closeTemplateSuggestions();
    });
    state.host.addEventListener('pointerdown', event => {
      if(event.target.closest('[data-template-suggestions] button'))event.preventDefault();
    });
    state.host.addEventListener('compositionstart', event => {if(event.target.hasAttribute('data-template-search'))state.templateComposing=true;});
    state.host.addEventListener('compositionend', event => {if(event.target.hasAttribute('data-template-search')){state.templateComposing=false;searchTemplates(event.target);}});
    state.host.addEventListener('keydown', event => {
      if(event.target.hasAttribute('data-template-search')){
        if(event.isComposing||event.keyCode===229||state.templateComposing)return;
        if(event.key==='Escape'){event.preventDefault();closeTemplateSuggestions();return;}
        if(event.key==='ArrowDown'||event.key==='ArrowUp'){
          event.preventDefault();const items=matchingTemplates();state.templateSuggestOpen=true;
          state.templateSuggestIndex=!items.length?-1:state.templateSuggestIndex<0?(event.key==='ArrowDown'?0:items.length-1):(state.templateSuggestIndex+(event.key==='ArrowDown'?1:-1)+items.length)%items.length;
          updateTemplateSuggestions();state.host.querySelector('[data-template-suggestions] [aria-selected="true"]')?.scrollIntoView({block:'nearest'});return;
        }
        if(event.key==='Enter'&&state.templateSuggestOpen&&matchingTemplates().length){event.preventDefault();const index=Math.max(0,state.templateSuggestIndex);state.host.querySelector('#cm-template-option-'+index)?.click();return;}
      }
      // Enter sends; Shift+Enter inserts a line break in the AI composer.
      // Do not intercept the Enter used to confirm Chinese IME composition.
      if (!event.target.hasAttribute('data-ai-input') || event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
      event.preventDefault(); sendAiCertificateMessage().catch(error => { state.aiDraft.error = error.message; state.aiDraft.loading = false; render(); });
    });
  }

  async function mount(host) {
    state.host = host; bind(); state.loading = true; render();
    try {
      const [, account] = await Promise.all([
        refreshOrganizationName(), root.api.getLocalAuthStatus?.().catch(() => ({}))
      ]);
      // Fill only an empty, unfinished form; keep manually edited signatures.
      if (state.draft && !text(state.draft.system?.organizationName).trim() && !state.issuedRecord) {
        state.draft.system = { ...state.draft.system, organizationName: state.organizationName };
      }
      state.operatorName = account?.account?.name || account?.account?.phone || '当前操作员';
      await loadTemplates();if(state.activeTab==='records')await loadRecords();if(state.activeTab==='ai')await startAiDraft();
    } catch (error) { state.message = error.message; state.messageType = 'error'; }
    finally { state.loading = false; render();if(state.activeTab==='ai')void root.communityAiTokenStatus?.refresh(); }
  }

  async function openRecords(keyword = '') {
    state.activeTab = 'records';
    state.recordFilters.keyword = text(keyword);state.recordOffset=0;
    await loadRecords();
    render();
  }

  async function openMaterialHandoff(prepared = {}) {
    const payload = prepared.payload || prepared;
    state.activeTab = 'ai';
    state.aiCompletedRecord = null;
    await startAiDraft();
    const templateHint = text(payload.classification?.templateHint);
    const matched = templateHint && state.templates.find(item => text(item.name).includes(templateHint));
    state.aiDraft.sourceMaterial = { fileId: payload.sourceFileId || '', fileName: payload.fileName || '',
      classificationName: payload.classification?.name || '证明材料' };
    if (matched) state.aiDraft.recommendedTemplateId = matched.id;
    const excerpt = text(payload.text).slice(0, 12_000);
    state.aiDraft.input = `请根据下面这份已经人工核对的材料拟写证明。不得补造材料中没有的事实；信息不足时先向我提问。\n\n材料名称：${payload.fileName || '未命名材料'}\n识别用途：${payload.classification?.name || '证明材料'}${templateHint ? `\n建议模板：${templateHint}` : ''}\n\n核对内容：\n${excerpt}`;
    scheduleAiSave();
    render();
    state.host?.querySelector('[data-ai-input]')?.focus();
  }

  async function openTemplateIntake({ templateId } = {}) {
    await loadTemplates(); state.activeTab = 'templates';
    const template = state.templates.find(item => item.id === templateId);
    if (!template) throw new Error('模板草稿没有找到，请刷新模板管理后重试');
    state.templateEditor=editorCopy(template);render();
  }

  async function flush(){await saveOrdinaryDraft();await saveAiDraft();}
  async function activate(){if(state.activeTab==='ai'){await startAiDraft();render();}}
  root.document?.addEventListener('pointerdown',event=>{if(state.templateSuggestOpen&&!event.target.closest('.cm-template-autocomplete'))closeTemplateSuggestions();});
  root.addEventListener('resize',()=>state.host?.querySelector('.cm-shell')?.style.setProperty('--cm-page-left',Math.max(10,state.host.getBoundingClientRect().left+10)+'px'));
  root.addEventListener('beforeunload',event=>{if(state.draftDirty||state.aiDraft?.loading){event.preventDefault();event.returnValue='';}});
  root.CertificateManagementUI = Object.freeze({ mount, openRecords, openMaterialHandoff, openTemplateIntake,openAiDraft:loadAiDraft,flush,activate });
})(window);
