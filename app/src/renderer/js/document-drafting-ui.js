'use strict';

(function documentDraftingModule() {
  const api = window.api;
  if (!api) return;

  const state = {
    profileKind: 'report', profileDrafts: {},
    view: 'workspace',
    preferredKind: 'report',
    session: { current: null, messages: [], busy: false },
    saveQueue: Promise.resolve(),
    editorView: 'edit',
    pdf: {url:'',page:1,count:0,sequence:0,timer:null},
    layout: null,
    savedSelectionRange: null,
    preview: { mode: 'page', scale: 1, resizeObserver: null, mutationObserver: null, frame: null },
    selectedReferences: new Map(),
    autosaveTimer: null,
  };

  const BUSINESS_LABELS = {
    personnel: "居民档案", households: '家庭档案', partyMembers: '党员信息',
    visitRecords: '民情记录', dutyRecords: '值班记录', finances:'村居财务',propertyFinanceEntries:'物业收支（独立账）',communityMeetings:'会议记录',workItems:'工作事项',propertyRepairs:'物业报修',
    landParcel: '土地记录', certificates: '证明记录', documents: '电子档案',
  };

  const DOCUMENT_LAYOUT_PRESETS = {
    request: { preset: 'request', paper: 'A4', titleFont: 'heiti', titleSize: 22, titleBold: true, bodyFont: 'fangsong', bodySize: 16, lineSpacing: 28.95, firstLineChars: 2, margins: { top: 30, right: 26, bottom: 35, left: 28 }, addressee: '', signatureUnit: '' },
    contract: { preset: 'contract', paper: 'A4', titleFont: 'heiti', titleSize: 22, titleBold: true, bodyFont: 'fangsong', bodySize: 14, lineSpacing: 24, firstLineChars: 2, margins: { top: 24, right: 24, bottom: 24, left: 24 }, addressee: '', signatureUnit: '' },
    report: { preset: 'report', paper: 'A4', titleFont: 'songti', titleSize: 24, titleBold: true, bodyFont: 'fangsong', bodySize: 16, lineSpacing: 28.95, firstLineChars: 2, margins: { top: 25.4, right: 31.75, bottom: 25.4, left: 31.75 }, addressee: '', signatureUnit: '' },
  };

  const DOCUMENT_FONT_FAMILIES = {
    fangsong: '"FangSong_GB2312", "FangSong", "STFangsong", "仿宋", "Songti SC", serif',
    songti: '"Songti SC", "STSong", "宋体", serif',
    heiti: '"Heiti SC", "STHeiti", "黑体", sans-serif',
    kaiti: '"Kaiti SC", "STKaiti", "楷体", serif',
  };

  const A4_ASPECT_RATIO = 297 / 210;

  function todayDateInput() {
    const date = new Date();
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }

  function normalizeDateInput(value) {
    const match = String(value || '').trim().match(/^(\d{4})(?:-|年|\/)(\d{1,2})(?:-|月|\/)(\d{1,2})日?$/u);
    if (!match) return '';
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const date = new Date(year, month - 1, day);
    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return '';
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  function chineseDate(value) {
    const normalized = normalizeDateInput(value) || todayDateInput();
    const [year, month, day] = normalized.split('-').map(Number);
    return `${year}年${month}月${day}日`;
  }

  function escapeHtml(value) {
    return String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
  }

  function safeDocumentHtml(value) {
    if (!window.DOMPurify) throw new Error('公文安全组件未加载，请刷新页面后重试');
    return window.DOMPurify.sanitize(String(value || ''), {
      ALLOWED_TAGS: ['p', 'div', 'br', 'b', 'strong', 'i', 'em', 'u', 'h1', 'h2', 'h3', 'h4', 'ul', 'ol', 'li', 'blockquote', 'span', 'table', 'thead', 'tbody', 'tr', 'td', 'th'],
      ALLOWED_ATTR: ['data-doc-role', 'data-doc-align', 'data-doc-font', 'data-doc-size', 'colspan', 'rowspan'],
    });
  }

  function cloneLayout(layout) {
    return JSON.parse(JSON.stringify(layout || DOCUMENT_LAYOUT_PRESETS.report));
  }

  function layoutPreset(name, current = null) {
    const preset = cloneLayout(DOCUMENT_LAYOUT_PRESETS[name] || DOCUMENT_LAYOUT_PRESETS.report);
    if (current) {
      preset.addressee = current.addressee || preset.addressee;
      preset.signatureUnit = current.signatureUnit || preset.signatureUnit;
      preset.issuedDate = normalizeDateInput(current.issuedDate) || todayDateInput();
    }
    if (!preset.issuedDate) preset.issuedDate = todayDateInput();
    return preset;
  }

  function currentTitle() {
    return document.getElementById('documentTitleInput')?.value.trim() || document.querySelector('#documentEditor [data-doc-role="title"]')?.innerText.trim()
      || state.session.current?.document?.title
      || '';
  }

  function currentLayout() {
    const layout = cloneLayout(state.layout || DOCUMENT_LAYOUT_PRESETS.report);
    layout.issuedDate = normalizeDateInput(layout.issuedDate) || todayDateInput();
    return layout;
  }

  function inferMarginPreset(layout) {
    const margins = layout.margins || {};
    const close = (left, right) => Math.abs(Number(left) - Number(right)) < 0.1;
    const reference = DOCUMENT_LAYOUT_PRESETS[layout.preset]?.margins || DOCUMENT_LAYOUT_PRESETS.report.margins;
    if (Object.keys(reference).every((key) => close(margins[key], reference[key]))) return 'reference';
    if (['top', 'right', 'bottom', 'left'].every((key) => close(margins[key], 25))) return 'standard';
    if (['top', 'right', 'bottom', 'left'].every((key) => close(margins[key], 20))) return 'compact';
    return 'custom';
  }

  function updateEditorLayout() {
    const editor = document.getElementById('documentEditor');
    if (!editor || !state.layout) return;
    const layout = state.layout;
    editor.style.setProperty('--document-body-font', DOCUMENT_FONT_FAMILIES[layout.bodyFont] || DOCUMENT_FONT_FAMILIES.fangsong);
    editor.style.setProperty('--document-body-size', `${layout.bodySize}pt`);
    editor.style.setProperty('--document-line-spacing', `${layout.lineSpacing}pt`);
    editor.style.setProperty('--document-signature-spacing', `${layout.lineSpacing * 2}pt`);
    editor.style.setProperty('--document-title-font', DOCUMENT_FONT_FAMILIES[layout.titleFont] || DOCUMENT_FONT_FAMILIES.heiti);
    editor.style.setProperty('--document-title-size', `${layout.titleSize}pt`);
    editor.style.setProperty('--document-title-weight', layout.titleBold ? '700' : '400');
    editor.style.setProperty('--document-first-indent', `${layout.firstLineChars}em`);
    editor.style.padding = `${layout.margins.top}mm ${layout.margins.right}mm ${layout.margins.bottom}mm ${layout.margins.left}mm`;
    scheduleEditorPreviewUpdate();
  }

  function clampPreviewScale(value) {
    return Math.min(1.25, Math.max(0.35, Number(value) || 1));
  }

  function updateEditorPreview() {
    const editor = document.getElementById('documentEditor');
    const viewport = document.getElementById('documentEditorViewport');
    const stage = document.getElementById('documentEditorStage');
    if (!editor || !viewport || !stage || !editor.offsetWidth) return;
    const paperWidth = editor.offsetWidth;
    const paperHeight = paperWidth * A4_ASPECT_RATIO;
    const availableWidth = Math.max(1, viewport.clientWidth - 30);
    const availableHeight = Math.max(1, viewport.clientHeight - 30);
    if (state.preview.mode === 'page') state.preview.scale = clampPreviewScale(Math.min(availableWidth / paperWidth, availableHeight / paperHeight));
    else if (state.preview.mode === 'width') state.preview.scale = clampPreviewScale(availableWidth / paperWidth);
    else if (state.preview.mode === 'actual') state.preview.scale = 1;
    const contentHeight = Math.max(paperHeight, editor.scrollHeight);
    editor.style.transform = `scale(${state.preview.scale})`;
    stage.style.width = `${Math.ceil(paperWidth * state.preview.scale)}px`;
    stage.style.height = `${Math.ceil(contentHeight * state.preview.scale)}px`;
    const percentage = Math.round(state.preview.scale * 100);
    const value = document.getElementById('documentPreviewZoomValue');
    if (value) value.textContent = `${percentage}%`;
    const modeSelect = document.getElementById('documentPreviewZoomMode');
    if (modeSelect) modeSelect.value = state.preview.mode;
  }

  function scheduleEditorPreviewUpdate() {
    if (state.preview.frame) window.cancelAnimationFrame?.(state.preview.frame);
    const run = () => {
      state.preview.frame = null;
      updateEditorPreview();
    };
    state.preview.frame = window.requestAnimationFrame ? window.requestAnimationFrame(run) : window.setTimeout(run, 0);
  }

  function setPreviewMode(mode) {
    if (!['page', 'width', 'actual', 'manual'].includes(mode)) return;
    state.preview.mode = mode;
    scheduleEditorPreviewUpdate();
  }

  function adjustPreviewScale(change) {
    state.preview.mode = 'manual';
    state.preview.scale = clampPreviewScale(state.preview.scale + change);
    scheduleEditorPreviewUpdate();
  }

  function applyLayoutToUi(layout) {
    state.layout = cloneLayout(layout || DOCUMENT_LAYOUT_PRESETS.report);
    state.layout.issuedDate = normalizeDateInput(state.layout.issuedDate) || todayDateInput();
    const setValue = (id, value) => { const element = document.getElementById(id); if (element) element.value = String(value); };
    setValue('documentLayoutPreset', state.layout.preset);
    setValue('documentAddressee', state.layout.addressee);
    setValue('documentSignatureUnit', state.layout.signatureUnit);
    setValue('documentIssuedDate', state.layout.issuedDate);
    setValue('documentTitleFont',state.layout.titleFont);setValue('documentTitleSize',state.layout.titleSize);setValue('documentExactLineSpacing',state.layout.lineSpacing);setValue('documentFirstIndent',state.layout.firstLineChars);
    setValue('documentInlineFont', state.layout.bodyFont);
    setValue('documentInlineSize', state.layout.bodySize);setValue('documentBodySize',state.layout.bodySize);document.querySelectorAll('[data-document-margin]').forEach(n=>{n.value=state.layout.margins[n.dataset.documentMargin];});
    setValue('documentLineSpacing', state.layout.lineSpacing);
    const marginPreset = inferMarginPreset(state.layout);
    const marginSelect = document.getElementById('documentMarginPreset');
    if (marginSelect) {
      if (marginPreset === 'custom' && !marginSelect.querySelector('option[value="custom"]')) marginSelect.insertAdjacentHTML('beforeend', '<option value="custom">自定义设置</option>');
      marginSelect.value = marginPreset;
    }
    updateEditorLayout();
  }

  function syncIdentityFieldsToEditor() {
    const editor = document.getElementById('documentEditor');
    const addressee = editor?.querySelector('[data-doc-role="addressee"]');
    const signature = editor?.querySelector('[data-doc-role="signature"]');
    const issuedDate = editor?.querySelector('[data-doc-role="date"]');
    if (addressee) addressee.textContent = `${state.layout.addressee}：`;
    if (signature) signature.textContent = state.layout.signatureUnit;
    if (issuedDate) issuedDate.textContent = chineseDate(state.layout.issuedDate);
  }

  function syncIdentityFieldsFromEditor() {
    const title=document.querySelector('#documentEditor [data-doc-role="title"]');if(title)document.getElementById('documentTitleInput').value=title.innerText.trim();
    const editor = document.getElementById('documentEditor');
    const addressee = editor?.querySelector('[data-doc-role="addressee"]')?.innerText.trim().replace(/[：:]$/u, '');
    const signature = editor?.querySelector('[data-doc-role="signature"]')?.innerText.trim();
    const issuedDate = normalizeDateInput(editor?.querySelector('[data-doc-role="date"]')?.innerText.trim());
    if (addressee) state.layout.addressee = addressee;
    if (signature) state.layout.signatureUnit = signature;
    if (issuedDate) state.layout.issuedDate = issuedDate;
    const addresseeInput = document.getElementById('documentAddressee');
    const signatureInput = document.getElementById('documentSignatureUnit');
    const issuedDateInput = document.getElementById('documentIssuedDate');
    if (addresseeInput && addressee) addresseeInput.value = addressee;
    if (signatureInput && signature) signatureInput.value = signature;
    if (issuedDateInput && issuedDate) issuedDateInput.value = issuedDate;
  }

  function selectedRangeInsideEditor() {
    const selection = window.getSelection?.();
    const editor = document.getElementById('documentEditor');
    const rangeIsUsable = (range) => Boolean(range?.commonAncestorContainer?.isConnected && editor?.contains(range.commonAncestorContainer));
    if (selection && selection.rangeCount && !selection.isCollapsed) {
      const range = selection.getRangeAt(0);
      if (rangeIsUsable(range)) return range;
    }
    return rangeIsUsable(state.savedSelectionRange) && !state.savedSelectionRange.collapsed ? state.savedSelectionRange : null;
  }

  function clearInlineOverrides(attribute) {
    const editor = document.getElementById('documentEditor');
    if (!editor) return;
    editor.querySelectorAll(`[${attribute}]`).forEach((element) => element.removeAttribute(attribute));
    editor.querySelectorAll('span:not([data-doc-font]):not([data-doc-size])').forEach((span) => span.replaceWith(...span.childNodes));
    editor.normalize();
  }

  function applyInlineFormat(attribute, value) {
    const range = selectedRangeInsideEditor();
    if (!range) {
      state.savedSelectionRange = null;
      clearInlineOverrides(attribute);
      if (attribute === 'data-doc-font') {
        state.layout.bodyFont = value;
        state.layout.titleFont = value;
      } else {
        state.layout.bodySize = Number(value);
        state.layout.titleSize = Number(value);
      }
      applyLayoutToUi(state.layout);
      queueAutosave();
      return;
    }
    const span = document.createElement('span');
    span.setAttribute(attribute, String(value));
    try {
      range.surroundContents(span);
    } catch {
      span.append(range.extractContents());
      range.insertNode(span);
    }
    span.querySelectorAll(`[${attribute}]`).forEach((element) => element.removeAttribute(attribute));
    span.querySelectorAll('span:not([data-doc-font]):not([data-doc-size])').forEach((element) => element.replaceWith(...element.childNodes));
    const selection = window.getSelection();
    selection.removeAllRanges();
    const nextRange = document.createRange();
    nextRange.selectNodeContents(span);
    selection.addRange(nextRange);
    state.savedSelectionRange = nextRange.cloneRange();
    scheduleEditorPreviewUpdate();
    queueAutosave();
  }

  function applyParagraphAlignment(alignment) {
    const selection = window.getSelection?.();
    let node = selection?.anchorNode;
    if (node?.nodeType === Node.TEXT_NODE) node = node.parentElement;
    const editor = document.getElementById('documentEditor');
    const block = node?.closest?.('p,h1,h2,h3,h4,li,blockquote');
    if (block && editor.contains(block)) {
      block.dataset.docAlign = alignment;
      queueAutosave();
    }
    editor.focus();
  }

  function renderConversation(){
    const slot=document.getElementById('documentConversationMessages');if(!slot)return;
    slot.innerHTML=state.session.messages.map(m=>`<article class="document-message ${m.role==='user'?'is-user':''}"><small>${m.role==='user'?'我':'AI 助手'}</small><p>${escapeHtml(m.content)}</p></article>`).join('')+(state.session.busy?'<p role="status">正在拟写，请稍候…</p>':'');
    document.getElementById('documentDirectIntro').hidden=state.session.messages.length>0;
    slot.scrollTop=slot.scrollHeight;
  }
  function renderUploadedReferences(){
    const slot=document.getElementById('documentUploadedReferences');if(!slot)return;

    const refs=[...state.selectedReferences.values()];
    slot.replaceChildren();
    for(const ref of refs){
      const row=document.createElement('section');row.className='document-uploaded-reference';
      const label=ref.name||ref.title||'历史公文';
      row.innerHTML='<header><b>'+escapeHtml(label)+'</b><button>移除</button></header>';
      row.querySelector('button').onclick=()=>{
        state.selectedReferences.delete(referenceKey(ref));
        renderUploadedReferences();updateReferenceCount();queueAutosave();
      };
      if(ref.type!=='business'){
        row.insertAdjacentHTML('beforeend','<select aria-label="材料用途"><option value="fact">本次事实</option><option value="style">仅参考写法</option></select>');
        const mode=row.querySelector('select');mode.value=ref.mode||'fact';
        mode.onchange=()=>{ref.mode=mode.value;queueAutosave();};
      }
      if(ref.type==='material'){
        const field=document.createElement('textarea');field.value=ref.text;field.dataset.materialText=String(slot.children.length);field.setAttribute('aria-label','参考文件文字');
        const hint=document.createElement('small');
        const describe=()=>{hint.textContent=(ref.truncated?'仅截取部分内容，请核实。':'')+(field.value.length>8000?'事实引用限前 8000 字，可在上方精简。':'');};
        field.oninput=()=>{ref.text=field.value;describe();queueAutosave();};describe();row.append(field,hint);
      }
      slot.append(row);
    }
    byId('documentRecommendedReferences').querySelectorAll('input').forEach(n=>n.checked=state.selectedReferences.has('document:'+n.dataset.referenceDocumentId+':'+n.dataset.referenceVersionId));
    byId('documentBusinessReferences').querySelectorAll('input').forEach(n=>n.checked=state.selectedReferences.has('business:'+byId('documentBusinessCollection').value+':'+n.dataset.businessId));
  }
  async function importMaterials(files){
    const target=state.session;
    if(target.busy||target.pending||target.importing||target.current?.document.readOnly||target.current?.document.status==='final')return;
    target.importing=true;
    byId('documentUploadReference').textContent='读取中…';
    byId('dwUpload').textContent='读取中…';
    byId('documentConversationSendBtn').disabled=true;
    try{
      const incoming=[];
      if(files){
        if(files.length>20)throw Error('一次最多拖入 20 份材料');
        for(const file of files){
          if(file.size>20*1024*1024)throw Error('每份材料不能超过 20 MB');
          incoming.push(await callApi('selectDraftReference',{name:file.name,bytes:new Uint8Array(await file.arrayBuffer())}));
        }
      }else{
        const result=await callApi('selectDraftReference');
        if(result.canceled)return;
        incoming.push(...(result.files||[result]));
      }
      if(target!==state.session)return;
      if(incoming.length+state.selectedReferences.size>20)throw Error('本稿最多引用 20 项资料，请先移除不需要的材料');
      for(const file of incoming){
        let name=file.name,index=1;
        while(state.selectedReferences.has('material:'+name))name=file.name+' ('+(++index)+')';
        state.selectedReferences.set('material:'+name,{type:'material',name,text:file.text,mode:'fact',truncated:file.truncated});
      }
      renderUploadedReferences();updateReferenceCount();queueAutosave();openPane('references');
    }finally{
      target.importing=false;
      if(target===state.session){byId('documentUploadReference').textContent='上传参考文件';byId('dwUpload').textContent='＋ 上传材料';updateDraftStatus();}
    }
  }
  function renderFacts(){
    const fields=state.session.current?.document.fieldSnapshot||{};
    const labels={title:'标题',period:'期间',recipient:'报送对象',background:'背景',keyPoints:'事项要求',partyA:'甲方',partyB:'乙方',subject:'标的或服务',amount:'金额',term:'期限',location:'地点',payment:'付款',acceptance:'验收要求',rights:'权利义务',breach:'违约责任',dispute:'争议解决',signingDate:'签署日期'};
    document.getElementById('documentFactsSummary').innerHTML=Object.entries(fields).filter(([key,value])=>labels[key]&&value).map(([key,value])=>`<div><b>${labels[key]}</b><p>${escapeHtml(value)}</p></div>`).join('')||'可先描述事项，生成后在这里核对提取的资料。需要修改时继续对话补充即可。';
  }

  function renderPending(){
    let panel=document.getElementById('documentPendingResult');
    if(!panel){
      panel=document.createElement('section');panel.id='documentPendingResult';
      byId('documentConversationMessages').after(panel);
    }
    const target=state.session,pending=target.pending;
    panel.hidden=!pending;
    panel.replaceChildren();
    if(!pending)return;
    const {selection,range,original,result}=pending;
    panel.innerHTML='<strong>'+(range?'选段改写':'全文修改建议')+'</strong><details '+(range?'open':'')+'><summary>原文</summary><pre>'+escapeHtml(selection||original.contentText)+'</pre></details><b>建议替换为</b><pre>'+escapeHtml(range?result.text:result.version.contentText)+'</pre><div><button class="btn btn-primary" data-apply-draft>'+(range?'采纳本段':'应用新稿')+'</button> <button class="btn btn-outline" data-keep-draft>保留原稿</button></div>';
    const resolve=async apply=>{
      if(target.busy||target!==state.session)return;
      target.busy=true;updateDraftStatus();
      const editor=byId('documentEditor');
      try{
        if(apply){
          if(editor.innerHTML!==original.contentHtml||(range&&(!editor.contains(range.commonAncestorContainer)||range.toString()!==selection)))throw Error('原稿已变化，请保留原稿后重新提出修改要求');
          const before=await saveVersion(true);
          if(target!==state.session)return;
          if(range){
            range.deleteContents();range.insertNode(document.createTextNode(result.text));
            syncIdentityFieldsFromEditor();
            try{await saveVersion(true);}catch(err){editor.innerHTML=original.contentHtml;syncIdentityFieldsFromEditor();throw err;}
          }else{
            await restoreVersion(result.version.id);
            if(target!==state.session)return;
            showSourceSummary(result);
          }
          if(target!==state.session)return;
          target.undo={versionId:before.id,after:editor.innerHTML};
          byId('dwUndo').hidden=false;
          invalidateChecks();
        }
        target.pending=null;renderPending();scheduleRealPreview();
        byId('documentAutosaveStatus').textContent=apply?'已采纳 · 可撤销':'已保留原稿';
      }catch(error){showMessage(error.message,'error');}
      finally{target.busy=false;if(target===state.session)updateDraftStatus();}
    };
    panel.querySelector('[data-apply-draft]').onclick=()=>resolve(true);
    panel.querySelector('[data-keep-draft]').onclick=()=>resolve(false);
  }

  function clearPdf(){
    state.pdf.sequence++;clearTimeout(state.pdf.timer);if(state.pdf.url)URL.revokeObjectURL(state.pdf.url);state.pdf.url='';state.pdf.page=1;state.pdf.count=0;
    const panel=document.getElementById('documentRealPreview');if(panel)panel.innerHTML='<p class="document-preview-empty">生成或填写正文后，在这里查看真实 A4 分页。</p>';
    updatePdfControls();
  }
  function updatePdfControls(){
    const page=document.getElementById('documentPdfPages');if(page)page.textContent=state.pdf.count?`${state.pdf.page} / ${state.pdf.count} 页`:'A4 · 纵向';
    const prev=document.getElementById('documentPdfPrev'),next=document.getElementById('documentPdfNext');if(prev)prev.disabled=state.pdf.page<=1;if(next)next.disabled=!state.pdf.count||state.pdf.page>=state.pdf.count;
  }
  function showPdfPage(){
    const frame=document.querySelector('#documentRealPreview iframe');if(frame)frame.src=state.pdf.url+`#page=${state.pdf.page}&toolbar=0&navpanes=0&view=${state.preview.mode==='width'?'FitH':'Fit'}`;updatePdfControls();
  }
  function scheduleRealPreview(){
    clearTimeout(state.pdf.timer);state.pdf.sequence++;
    if(state.editorView!=='preview')return;
    state.pdf.timer=setTimeout(()=>refreshRealPreview().catch(error=>{const status=document.getElementById('documentPdfStatus');if(status)status.textContent='预览未完成：'+error.message;}),450);
  }
  async function refreshRealPreview(){
    const target=state.session,snapshot=workspaceSnapshot(),sequence=++state.pdf.sequence;
    if(!snapshot.contentText.trim()){clearPdf();return;}
    const status=document.getElementById('documentPdfStatus');status.textContent='正在更新预览…';
    const result=await callApi('previewDraftDocument',{documentId:target.current?.document.id,title:snapshot.title,contentHtml:snapshot.contentHtml,layout:snapshot.layout});
    if(sequence!==state.pdf.sequence||target!==state.session)return;
    const bytes=Uint8Array.from(atob(result.pdfBase64),c=>c.charCodeAt(0)),url=URL.createObjectURL(new Blob([bytes],{type:'application/pdf'}));
    if(state.pdf.url)URL.revokeObjectURL(state.pdf.url);state.pdf.url=url;state.pdf.count=result.pageCount;state.pdf.page=Math.min(state.pdf.page,result.pageCount)||1;
    document.getElementById('documentRealPreview').innerHTML='<iframe title="公文 A4 真实分页预览"></iframe>';showPdfPage();status.textContent='预览已更新';
  }
  function setDocumentView(view){
    state.editorView=view;document.querySelectorAll('[data-document-view]').forEach(n=>n.classList.toggle('active',n.dataset.documentView===view));
    document.getElementById('documentEditorViewport').hidden=view!=='edit';document.querySelector('.document-editor-toolbar').hidden=view!=='edit';document.getElementById('documentRealPreviewWrap').hidden=view!=='preview';
    if(view==='preview')scheduleRealPreview();else scheduleEditorPreviewUpdate();
  }
  function bindWorkspaceTools(){
    const editorPanel=document.querySelector('.document-editor-panel');
    document.querySelector('.document-view-tabs').insertAdjacentHTML('beforeend','<input id="documentTitleInput" aria-label="文稿标题" placeholder="文稿标题（生成后可修改）">');
    bind('documentTitleInput','input',event=>{let title=document.querySelector('#documentEditor [data-doc-role="title"]');if(title)title.textContent=event.target.value;queueAutosave();});
    const refs=document.querySelector('[data-document-pane-body="references"]');refs.insertAdjacentHTML('afterbegin','<button id="documentUploadReference" class="btn btn-outline">上传参考文件</button><small class="document-reference-help">支持 Word (.docx)、Excel、CSV、TXT、MD。Mac 可识别图片和 PDF 前 30 页。每份 ≤ 20 MB，最多 20 项。发送时将所选资料用于 AI 拟写，请核对文字及用途。</small><div id="documentUploadedReferences"></div>');
    bind('documentUploadReference','click',()=>importMaterials());
    bind('tab-document-drafting','dragover',e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault();});
    bind('tab-document-drafting','drop',e=>{if(e.dataTransfer.files.length){e.preventDefault();return importMaterials([...e.dataTransfer.files]);}});
    const pdf=document.createElement('section');pdf.id='documentRealPreviewWrap';pdf.hidden=true;pdf.innerHTML='<div class="document-pdf-toolbar"><span id="documentPdfStatus">A4 打印预览</span><div><button id="documentPdfPrev">‹</button><span id="documentPdfPages">A4 · 纵向</span><button id="documentPdfNext">›</button><button id="documentPdfFitWidth">适合宽度</button><button id="documentPdfFitPage">整页</button><button id="documentPdfRefresh">刷新预览</button></div></div><div id="documentRealPreview"></div>';
    editorPanel.insertBefore(pdf,document.getElementById('documentSourceSummary'));
    bind('documentLearnStyle','change',queueAutosave);bind('documentSaveNow','click',flushDraft);bind('documentSaveDraftBtn','click',flushDraft);bind('documentPdfRefresh','click',refreshRealPreview);bind('documentPdfFitWidth','click',()=>{state.preview.mode='width';showPdfPage();});bind('documentPdfFitPage','click',()=>{state.preview.mode='page';showPdfPage();});
    bind('documentPdfPrev','click',()=>{if(state.pdf.page>1){state.pdf.page--;showPdfPage();}});bind('documentPdfNext','click',()=>{if(state.pdf.page<state.pdf.count){state.pdf.page++;showPdfPage();}});
    document.querySelectorAll('[data-document-view]').forEach(n=>n.addEventListener('click',()=>setDocumentView(n.dataset.documentView)));
    document.querySelectorAll('[data-document-pane]').forEach(n=>n.addEventListener('click',()=>{document.querySelectorAll('[data-document-pane]').forEach(tab=>tab.classList.toggle('active',tab===n));document.querySelectorAll('[data-document-pane-body]').forEach(p=>p.hidden=p.dataset.documentPaneBody!==n.dataset.documentPane);}));
    document.getElementById('documentConversationInput').addEventListener('input',queueAutosave);
    const preset=document.getElementById('documentLayoutPreset');preset.innerHTML='<option value="report">报告常用格式</option><option value="contract">合同常用格式</option>';
    document.getElementById('documentFormatPanel').insertAdjacentHTML('beforeend',`<label>标题字体<select id="documentTitleFont">${Object.entries({heiti:'黑体',songti:'宋体',fangsong:'仿宋',kaiti:'楷体'}).map(([v,n])=>`<option value="${v}">${n}</option>`).join('')}</select></label><label>标题字号（磅）<input id="documentTitleSize" type="number" min="9" max="42" value="24"></label><label>正文行距（磅）<input id="documentExactLineSpacing" type="number" min="12" max="72" step="0.5" value="29"></label><label>首行缩进（字）<input id="documentFirstIndent" type="number" min="0" max="4" value="2"></label><button id="documentSaveLayoutDefaults" type="button">保存为本类常用格式</button>`);
    for(const[id,key]of [['documentTitleFont','titleFont'],['documentTitleSize','titleSize'],['documentExactLineSpacing','lineSpacing'],['documentFirstIndent','firstLineChars']])bind(id,'change',event=>{state.layout[key]=event.target.type==='number'?Number(event.target.value):event.target.value;updateEditorLayout();queueAutosave();});
    bind('documentSaveLayoutDefaults','click',async()=>{await callApi('saveDraftLayoutDefaults',{documentKind:state.preferredKind,layout:currentLayout()});showMessage(`已保存${state.preferredKind==='contract'?'合同':'报告'}常用格式，新建时自动沿用`);});
    const format=document.getElementById('documentFormatPanel');format.insertAdjacentHTML('beforeend',`<label>正文字号（磅）<input id="documentBodySize" type="number" min="9" max="42" value="16"></label>${['top','bottom','left','right'].map((key,i)=>`<label>${['上','下','左','右'][i]}边距（毫米）<input data-document-margin="${key}" type="number" min="10" max="50" value="25"></label>`).join('')}`);
    bind('documentBodySize','change',event=>{state.layout.bodySize=Math.min(42,Math.max(9,Number(event.target.value)||16));updateEditorLayout();queueAutosave();});format.querySelectorAll('[data-document-margin]').forEach(n=>n.addEventListener('change',()=>{state.layout.margins[n.dataset.documentMargin]=Math.min(50,Math.max(10,Number(n.value)||25));updateEditorLayout();queueAutosave();}));
    renderConversation();renderPending();
  }

  function sectionMarkup() {
    return `<section class="tab-content hidden" id="tab-document-drafting">
      <div class="content-header document-drafting-header">
        <div><h2>公文拟写</h2><p class="text-secondary">描述需要办理的事项，生成报告或合同，核对后导出打印。</p></div>
        <div class="document-header-actions"><button class="btn btn-outline" id="cjFocusWrite" aria-pressed="false">专注编辑</button><button class="btn btn-outline" id="documentProfileBtn">我的写作偏好</button><button class="btn btn-outline" id="documentHistoryBtn">文稿库</button><button class="btn btn-primary" id="documentNewDraftBtn">＋ 新建公文</button></div>
      </div>
      <div id="documentWorkspaceView" class="document-workspace-view">
        <div class="document-conversation-grid">
          <aside class="document-chat-panel">
            <div class="document-chat-header"><div><strong>🤖 AI 公文助手</strong><small>说清事项和要求，AI 立即生成完整公文</small></div><span id="documentDraftStatus" class="badge badge-info">新公文</span></div>
            <div class="document-kind-switch" aria-label="公文类型">
              <button class="active" id="documentKindReport" data-document-kind="report">报告</button>
              <button id="documentKindContract" data-document-kind="contract">合同</button>
            </div>
            <div class="document-side-tabs"><button data-document-pane="chat" class="active">对话</button><button data-document-pane="facts">事项资料</button><button data-document-pane="references">参考资料</button></div>
            <section data-document-pane-body="facts" hidden><div id="documentFactsSummary" class="document-facts-summary">生成后可在这里核对事项资料；缺失内容可继续对话补充。</div><div id="documentSignatureFields" class="document-signature-fields">
              <div class="document-signature-fields-heading"><b>报告落款</b><span>默认带入，可修改</span></div>
              <div class="document-signature-field-grid"><label><span>署名</span><input id="documentSignatureUnit" class="document-control" value="" placeholder="请填写单位名称"></label><label><span>日期</span><input id="documentIssuedDate" class="document-control" type="date"></label></div>
            </div>
            </section><section data-document-pane-body="chat" class="document-dialogue"><div id="documentConversationMessages" class="document-conversation-messages"></div><div id="documentDirectIntro" class="document-direct-intro">
              <b>今天需要拟写什么？</b>
              <p>直接说明事项、对象和要求。请示、通知、总结等由内容判断，无需选择模板。</p>
              <div class="document-prompt-examples"><button data-example="虚构示例：写一份关于青禾村居便民活动室修缮费用的请示，说明事项、预算和拨付要求；实际使用时请替换名称和金额。">费用请示示例</button><button data-example="虚构示例：写一份青禾村居保洁服务合同，已知内容直接写入，缺少的关键条款标记待补充；实际使用时请替换项目资料。">服务合同示例</button></div>
            </div>
            <div class="document-chat-composer">
              <label for="documentConversationInput" id="documentConversationLabel">描述需要拟写的内容</label>
              <textarea id="documentConversationInput" rows="5" placeholder="虚构示例：写一份青禾村居便民活动室修缮费用的请示，说明修缮事项和预算，请求按程序拨付；实际使用时请替换为真实资料。"></textarea>
              <div class="document-composer-actions"><span id="documentReferenceCount">未引用历史资料</span><button class="btn btn-primary" id="documentConversationSendBtn">✦ 开始 AI 拟写</button></div>
              <div class="document-chat-hint"><span>Enter 发送 · Shift + Enter 换行</span><span class="ai-token-status-line" data-ai-token-status aria-live="polite"><span data-ai-token-used>本次消耗 — Token</span><span aria-hidden="true">·</span><span data-ai-token-remaining>余量读取中</span></span></div>
            </div>
            </section><section data-document-pane-body="references" hidden><div class="document-advanced-settings">
              <strong>仅引用本次选中的资料</strong>
              <label class="document-field-label" for="documentVisibility">可见范围</label>
              <select id="documentVisibility" class="document-control"><option value="shared">村居共享</option><option value="private">仅自己可见</option></select>
              <label class="document-field-label" for="documentHistoryReferenceQuery">手动查找历史公文</label>
              <div class="document-inline-picker"><input id="documentHistoryReferenceQuery" class="document-control" placeholder="输入标题或事项关键词"><button class="btn btn-outline" id="documentRefreshRecommendationsBtn">查找</button></div>
              <div id="documentRecommendedReferences" class="document-reference-list"></div>
              <label class="document-field-label" for="documentBusinessCollection">选择业务资料</label>
              <div class="document-inline-picker"><select id="documentBusinessCollection" class="document-control">${Object.entries(BUSINESS_LABELS).map(([value, label]) => `<option value="${value}">${label}</option>`).join('')}</select><button class="btn btn-outline" id="documentLoadBusinessBtn">加载</button></div>
              <div id="documentBusinessReferences" class="document-reference-list"></div>
            </div></section>
          </aside>
          <main class="document-editor-panel"><div class="document-view-tabs"><button data-document-view="edit" class="active">编辑正文</button><button data-document-view="preview">A4 打印预览</button><span id="documentPreviewStatus"></span></div>
            <div class="document-editor-toolbar"><div class="document-format-toolbar"><select id="documentInlineFont" aria-label="字体"><option value="fangsong">仿宋</option><option value="songti">宋体</option><option value="heiti">黑体</option><option value="kaiti">楷体</option></select><select id="documentInlineSize" aria-label="字号"><option value="22">二号</option><option value="18">小二</option><option value="16">三号</option><option value="15">小三</option><option value="14">四号</option><option value="12">小四</option></select><button type="button" data-editor-command="bold"><b>B</b></button><button type="button" data-editor-command="insertUnorderedList">• 列表</button><button type="button" data-editor-align="left">左对齐</button><button type="button" data-editor-align="center">居中</button><button type="button" data-editor-align="right">右对齐</button><button type="button" id="documentFormatToggle">版式设置</button></div><div class="document-editor-meta"><div class="document-preview-toolbar" aria-label="A4 预览缩放"><select id="documentPreviewZoomMode" aria-label="预览比例"><option value="page">适合页面</option><option value="width">适合宽度</option><option value="actual">100%</option><option value="manual" hidden>自定义</option></select><button type="button" id="documentPreviewZoomOut" title="缩小预览">−</button><span id="documentPreviewZoomValue">100%</span><button type="button" id="documentPreviewZoomIn" title="放大预览">＋</button></div><span id="documentAutosaveStatus">等待描述</span></div></div>
            <div id="documentFormatPanel" class="document-format-panel hidden"><label>参考版式<select id="documentLayoutPreset"><option value="report">报告常用排版</option><option value="contract">合同常用排版</option><option value="request" hidden>原请示排版</option></select></label><label>抬头<input id="documentAddressee" value=""></label><label>正文行距<select id="documentLineSpacing"><option value="28.95">固定 29 磅</option><option value="24">固定 24 磅</option><option value="32">固定 32 磅</option><option value="36">固定 36 磅</option></select></label><label>页边距<select id="documentMarginPreset"><option value="reference">参考样稿</option><option value="standard">标准</option><option value="compact">紧凑</option></select></label><button type="button" class="btn btn-outline" id="documentRestoreLayoutBtn">恢复常用排版</button><button type="button" id="documentSaveLayoutDefaultsBtn">保存为本类默认排版</button><small>无选区时字体字号作用于全文；选中文字后只调整选中内容。</small></div>
            <div id="documentContractWarning" class="document-contract-warning hidden">合同由 AI 辅助生成，请重点核对主体、金额、期限、付款、违约责任和争议解决条款。</div>
            <div id="documentEditorViewport" class="document-editor-viewport"><div id="documentEditorStage" class="document-editor-stage"><div id="documentEditor" class="document-editor" contenteditable="true" data-placeholder="在这里输入正文，或让 AI 助手拟写"></div></div></div>
            <div id="documentSourceSummary" class="document-source-summary hidden"></div>
            <div class="document-editor-footer"><div><button class="btn btn-outline" id="documentSaveDraftBtn">保存</button><details class="document-more-actions"><summary>更多</summary><div><button class="btn btn-outline" id="documentCopyBtn">复制</button><button class="btn btn-outline" id="documentSaveVersionBtn">保存新版本</button><button class="btn btn-outline" id="documentVersionsBtn">版本记录</button></div></details><button class="btn btn-outline" id="documentPrintBtn">打印</button><button class="btn btn-outline" id="documentExportWordBtn">导出 Word</button><button class="btn btn-outline" id="documentExportPdfBtn">导出 PDF</button></div><div class="document-finalize-actions"><label title="测试文稿或不想学习的文稿请取消勾选"><input id="documentLearnStyle" type="checkbox" checked> 学习此定稿</label><button class="btn btn-primary" id="documentFinalizeBtn">标记定稿</button></div></div>
          </main>
        </div>
      </div>
      <div id="documentHistoryView" class="document-history-view hidden"><div class="document-history-heading"><button class="btn btn-outline" id="documentBackToWorkspaceBtn">← 返回拟写</button><h3>文稿库</h3></div><div class="document-history-filters"><input id="documentHistoryQuery" class="document-control" placeholder="搜索标题或正文"><select id="documentHistoryKind" class="document-control"><option value="">全部类型</option><option value="report">报告</option><option value="contract">合同</option></select><select id="documentHistoryStatus" class="document-control"><option value="">全部状态</option><option value="draft">草稿</option><option value="final">定稿</option><option value="archived">已归档</option></select><button class="btn btn-primary" id="documentHistorySearchBtn">查询</button></div><div id="documentHistoryList" class="document-history-list"><div class="document-empty">暂无公文记录</div></div></div>
      <div id="documentVersionsPanel" class="document-profile-panel hidden"><div class="document-profile-card"><div class="document-card-title"><span>版本记录</span><button class="btn btn-text" id="documentVersionsCloseBtn">关闭</button></div><div id="documentVersionsList" class="document-version-list"></div></div></div>
      <div id="documentProfilePanel" class="document-profile-panel hidden"><div class="document-profile-card document-memory-card">
        <div class="document-card-title"><strong>我的写作记忆</strong><button class="btn btn-outline" id="documentProfileCloseBtn">关闭</button></div>
        <div class="document-memory-kind"><button data-profile-kind="report">报告记忆</button><button data-profile-kind="contract">合同记忆</button></div>
        <p id="documentProfileSummary" class="document-help"></p>
        <p class="document-help">本机积累写法，不训练模型。本次明确要求优先；在线生成时发送所需偏好和历史写法摘要。</p>
        <div class="document-memory-options"><label><input id="documentProfileLearning" type="checkbox"> 从认可的定稿学习</label><label><input id="documentProfileAutoReference" type="checkbox"> 自动参考本人同类成稿写法</label><label>常用语气<select id="documentProfileTone"><option>正式务实</option><option>简洁明确</option><option>严谨规范</option></select></label></div>
        <div class="document-card-title"><strong>已经记住的写法</strong><button id="documentMemoryAdd" class="btn btn-outline">＋ 添加记忆</button></div>
        <div id="documentMemoryList"></div>
        <p class="document-help">可以修改或删除；输入框仅填写写法要求，例如“不要空话套话”，不填写本次姓名、金额或日期。对话中明确说“以后都……”的常见写法要求，在本稿定稿后记住。</p>
        <details class="document-memory-sources"><summary>学习来源与排除</summary><div id="documentMemorySources"></div></details>
        <div class="document-profile-actions"><button class="btn btn-outline" id="documentProfileResetBtn">清空本类记忆</button><button class="btn btn-primary" id="documentProfileSaveBtn">保存记忆</button></div>
      </div></div>
    </section>`;
  }

  function showMessage(message, type = 'success') {
    message=String(message || '').replace(/^(?:Error invoking remote method ['"][^'"]+['"]:\s*(?:Error:\s*)?|Error:\s*)+/u,'');
    if (typeof window.showToast === 'function') window.showToast(message, type);
    else if (type === 'error') window.alert(message);
  }

  async function callApi(name, ...args) {
    if (typeof api[name] !== 'function') throw new Error('当前版本缺少公文拟写接口');
    const response = await api[name](...args);
    if (response?.ok === false) throw new Error(response.error || '操作失败');
    return response?.ok === true && Object.hasOwn(response, 'data') ? response.data : response;
  }

  function referenceKey(reference) {
    if(reference.type==='material')return 'material:'+reference.name;
    return reference.type === 'document'
      ? `document:${reference.documentId}:${reference.versionId}`
      : `business:${reference.collection}:${reference.recordIds?.join(',')}`;
  }

  function updateReferenceCount() {
    const count = state.selectedReferences.size;
    document.getElementById('documentReferenceCount').textContent = count ? `已确认引用 ${count} 项资料` : '未选资料';
    pane('references').textContent='本稿资料'+(count?' '+count:'');
  }

  function updateKindUi(kind = state.preferredKind) {
    state.preferredKind = kind;
    document.querySelectorAll('[data-document-kind]').forEach((button) => button.classList.toggle('active', button.dataset.documentKind === kind));
    const effectiveKind = state.session.current?.document?.documentKind || (kind === 'auto' ? null : kind);
    document.getElementById('documentContractWarning')?.classList.toggle('hidden', effectiveKind !== 'contract');
    document.getElementById('documentSignatureFields')?.classList.toggle('hidden', effectiveKind === 'contract');
  }

  function updateDraftStatus() {
    const documentValue = state.session.current?.document;
    const badge = document.getElementById('documentDraftStatus');
    const isFinal = documentValue?.status === 'final'||!!documentValue?.readOnly||!!state.session.pending;
    document.getElementById('documentLearnStyle').disabled=Boolean(isFinal||state.session.busy);
    document.getElementById('documentTitleInput').disabled=Boolean(isFinal||state.session.busy);
    badge.textContent = !documentValue ? '新公文' : `${documentValue.documentKind === 'contract' ? '合同' : '报告'} · ${documentValue.readOnly?'只读':documentValue.status==='final'?'已定稿':'草稿'}`;
    document.getElementById('documentEditor').contentEditable = isFinal || state.session.busy ? 'false' : 'true';
    document.getElementById('documentFinalizeBtn').textContent = documentValue?.readOnly?'共享只读':documentValue?.status==='final'?'取消定稿后编辑':'核对并定稿';
    document.getElementById('documentConversationSendBtn').disabled = Boolean(isFinal || state.session.busy);
    document.getElementById('documentSaveVersionBtn').disabled = Boolean(isFinal || state.session.busy);
    document.getElementById('documentSignatureUnit').disabled = Boolean(isFinal || state.session.busy);
    document.getElementById('documentIssuedDate').disabled = Boolean(isFinal || state.session.busy);
    document.querySelectorAll('#documentFormatPanel input, #documentFormatPanel select, #documentFormatPanel button, .document-format-toolbar select, .document-format-toolbar button').forEach((control) => { control.disabled = Boolean(isFinal || state.session.busy); });
    document.getElementById('documentConversationLabel').textContent = documentValue?.workingContentText ? '补充修改要求' : '描述需要拟写的内容';
    document.getElementById('documentConversationInput').placeholder = documentValue?.workingContentText
      ? '例如：语气更正式，增加分期付款依据，并结合当前正文重新生成全文……'
      : "虚构示例：写一份青禾村居便民活动室修缮费用的请示，说明修缮事项和预算，请求按程序拨付；实际使用时请替换为真实资料。";
    document.getElementById('documentConversationInput').disabled=Boolean(isFinal||state.session.busy);
    document.querySelectorAll('[data-document-kind]').forEach(n=>n.disabled=Boolean(documentValue?.workingContentText||isFinal||state.session.busy));
    byId('dwVerified').disabled=!!(isFinal||state.session.busy);
    if(state.session.importing)byId('documentConversationSendBtn').disabled=true;
    byId('documentFinalizeBtn').disabled=!!(documentValue?.readOnly||state.session.pending||state.session.busy);
    byId('dwBlank').disabled=!!state.session.busy;
    byId('dwGenres').querySelectorAll('button').forEach(n=>n.disabled=!!state.session.busy);
    byId('documentVisibility').disabled=!!(isFinal||state.session.busy);
    bodyFor('references').querySelectorAll('button,input,select,textarea').forEach(n=>n.disabled=!!(isFinal||state.session.busy));
    byId('dwRelated').disabled=!!(state.session.pending||state.session.busy||documentValue?.readOnly);
    for(const id of ['dwUpload','dwUndo','documentSaveDraftBtn'])byId(id).disabled=!!(isFinal||state.session.busy);
    byId('dwExport').querySelector('summary').textContent=documentValue?.status==='final'?'导出 / 打印':'导出草稿 / 打印';
    byId('documentVersionsBtn').disabled=!!(state.session.pending||state.session.busy);
    byId('documentConversationSendBtn').textContent=state.session.busy?'处理中…':documentValue?.workingContentText?'发送修改要求':'开始拟写';
    updateKindUi(state.preferredKind);refreshChecks();
  }

  function setBusy(button, busy, busyLabel) {
    if (!button) return;
    if (busy) button.dataset.originalText = button.textContent;
    button.disabled = busy;
    button.textContent = busy ? busyLabel : (button.dataset.originalText || button.textContent);
  }

  function showCurrentSources(){
    const {document:doc,versions,references}=state.session.current;
    const ids=new Set(versions.find(v=>v.id===doc.currentVersionId)?.referenceIds||[]);
    const rows=references.filter(r=>ids.has(r.id)||r.documentVersionId===doc.currentVersionId);
    showSourceSummary({references:rows,omitted:rows.filter(r=>r.omitted)});
  }
  function showSourceSummary(result) {
    const container = document.getElementById('documentSourceSummary');
    const omittedIds=new Set((result.omitted||[]).map(r=>r.sourceRecordId));
    const references = (result.references || []).filter(r=>!omittedIds.has(r.sourceRecordId));
    container.classList.toggle('hidden', references.length === 0 && !(result.omitted || []).length);
    container.innerHTML = `<b>本稿参考来源</b>${references.length ? `<ul>${references.map((reference) => `<li>${reference.sourceType==='style'?'自动参考写法：':reference.mode==='style'?'仅参考写法：':''}${escapeHtml(reference.sourceTitle)}</li>`).join('')}</ul>` : '<p>本稿未引用历史或业务资料。</p>'}${(result.omitted || []).length ? `<p class="document-warning-text">因上下文长度限制，未使用：${result.omitted.map((item) => escapeHtml(item.sourceTitle)).join('、')}</p>` : ''}`;
  }

  async function submitConversation(messageOverride=null,direct=false) {
    const input=document.getElementById('documentConversationInput'),message=String(messageOverride??input.value).trim(),target=state.session,original=workspaceSnapshot(),references=[...state.selectedReferences.values()];
    if(!message){showMessage('请先描述拟写事项或修改要求','error');return;}
    if(target.busy||target.importing||target.pending||target.current?.document.readOnly||target.current?.document.status==='final')return;
    const paragraph=message.match(/第([一二三四五六七八九十]|\d+)段(?!至|到)/);
    if(original.contentText.trim()&&paragraph&&/修改|改写|润色|精简|扩写|纠错|压缩|优化|改成|改为/.test(message)&&!/(全文|整篇|[、和至到-]第?[\d一二三四五六七八九十]+段)/.test(message)){
      const index=Number(paragraph[1])||'零一二三四五六七八九十'.indexOf(paragraph[1]);
      const blocks=[...byId('documentEditor').querySelectorAll(':scope > p,:scope > div')].filter(n=>n.textContent.trim()&&!n.querySelector('table,p,div')&&!['title','signature','date','addressee','recipient','signature-unit'].includes(n.dataset.docRole));
      const block=blocks[index-1];
      if(!block){showMessage('找不到指定的正文段落，请选中文字后再改','error');return;}
      setDocumentView('edit');
      const range=document.createRange();range.selectNodeContents(block);
      await askAssistant('fragment',message,range);
      if(target===state.session&&target.pending){input.value='';target.messages.push({role:'user',content:message});renderConversation();await saveEditorDraft();}
      return;
    }
    if(!direct&&!original.contentText.trim()&&/起草|帮我|拟写|申请|费用|服务合同|协议|签订|撰写|写一/.test(message)){
      const questions=window.DocumentReview.clarify(message,original.documentKind);
      if(questions.length){
        openPane('chat');
        byId('dwClarify').querySelector('p').textContent=questions.join('？')+'？';
        byId('dwClarify').hidden=false;input.focus();return;
      }
    }
    byId('dwClarify').hidden=true;
    target.busy=true;updateDraftStatus();
    try {
      await flushDraft();
      if(target.messages.at(-1)?.role!=='user'||target.messages.at(-1).content!==message)target.messages.push({role:'user',content:message});
      if(target===state.session)renderConversation();
      const result=await callApi('converseDraftDocument',{documentId:target.current?.document.id||null,message,reviewChanges:!!original.contentText.trim(),preferredKind:original.documentKind,confirmedReferences:references,layout:original.layout});
      if(!result.version)throw new Error('AI 未返回有效正文，请重新发送');
      target.current={document:result.document,versions:[result.version,...(target.current?.versions||[])],references:target.current?.references||[]};
      target.messages.push({role:'assistant',content:result.assistantMessage||'已生成，请核对正文。'});
      target.busy=false;
      if(target!==state.session)return;
      window.communityAiTokenStatus?.record({...result.routing,actualTokens:result.routing?.actualTokens??result.usage?.total_tokens});
      input.value='';
      if(original.contentText.trim()){
        target.pending={original,result};openPane('chat');renderPending();
      }else{
        document.getElementById('documentEditor').innerHTML=safeDocumentHtml(result.version.contentHtml);document.getElementById('documentTitleInput').value=result.document.title||'';applyLayoutToUi(result.document.layout);enterWorkspace(false);invalidateChecks();showSourceSummary(result);setDocumentView('preview');
      }
      renderConversation();updateDraftStatus();renderFacts();await saveEditorDraft();scheduleRealPreview();
    }catch(error){
      target.busy=false;
      if(target===state.session){if(target.current?.document){const latest=await callApi('getDraftDocument',target.current.document.id).catch(()=>null);if(latest&&latest.document.workingContentHtml===target.current.document.workingContentHtml)target.current=latest;}
      input.value=message;document.getElementById('documentAutosaveStatus').textContent='拟写未完成，内容已保留';showMessage(error.message,'error');renderConversation();await saveEditorDraft().catch(()=>{});}
    }finally{target.busy=false;if(target===state.session)updateDraftStatus();}
  }

  async function refreshRecommendations() {
    const query = document.getElementById('documentHistoryReferenceQuery').value.trim();
    const items = await callApi('recommendDraftReferences', { documentId: state.session.current?.document.id, query: { title: query, keyPoints: query } });
    const container = document.getElementById('documentRecommendedReferences');
    container.innerHTML = items.length ? items.slice(0, 6).map((item) => `<label class="document-reference-item"><input type="checkbox" data-reference-document-id="${escapeHtml(item.documentId)}" data-reference-version-id="${escapeHtml(item.versionId)}"><span><b>${escapeHtml(item.title)}</b><small>${escapeHtml((item.reasons || []).join(' · ') || '相关历史')}</small></span></label>`).join('') : '<div class="document-empty-small">没有找到相关历史公文</div>';
    renderUploadedReferences();
  }

  async function loadBusinessSources() {
    const collection = document.getElementById('documentBusinessCollection').value;
    const records = await callApi('listDraftBusinessSources',{collection,query:byId('dwQuery').value});
    if(collection!==byId('documentBusinessCollection').value)return;
    const container = document.getElementById('documentBusinessReferences');
    container.innerHTML = records.length ? records.map((record) => `<label class="document-reference-item"><input type="checkbox" data-business-id="${escapeHtml(record.id)}"><span><b>${escapeHtml(record.title)}</b><small>${escapeHtml(record.summary)}</small></span></label>`).join('') : '<div class="document-empty-small">该分类暂无可选数据</div>';
    renderUploadedReferences();
  }

  function readEditorText(){
    const editor=byId('documentEditor');
    if(editor.getClientRects().length)return editor.innerText;
    const copy=editor.cloneNode(true);
    copy.querySelectorAll('br,p,h1,h2,h3,h4,li,div,tr').forEach(n=>n.after('\n'));
    copy.querySelectorAll('td,th').forEach(n=>n.after('\t'));
    return copy.textContent.trim();
  }
  function workspaceSnapshot() {
    return { input: document.getElementById('documentConversationInput').value, messages: structuredClone(state.session.messages),
      title: currentTitle(), contentHtml: document.getElementById('documentEditor').innerHTML, contentText:readEditorText(),
      layout: currentLayout(), pendingReferences:structuredClone([...state.selectedReferences.values()]), styleLearningAllowed:document.getElementById('documentLearnStyle')?.checked!==false, visibility: document.getElementById('documentVisibility').value, documentKind: state.preferredKind };
  }
  function saveEditorDraft() {
    const target=state.session,snapshot=workspaceSnapshot();
    if(target.current?.document.readOnly||target.current?.document.status==='final'||(!target.current&&!snapshot.input.trim()&&!snapshot.contentText.trim()&&!snapshot.pendingReferences.length))return state.saveQueue;
    const status=document.getElementById('documentAutosaveStatus');status.textContent='保存中…';
    const run=state.saveQueue.catch(()=>{}).then(async()=>{
      if(!target.current){target.current=await callApi('createDraftDocument',{documentKind:snapshot.documentKind,fields:{title:snapshot.title||('新建'+(snapshot.documentKind==='contract'?'合同':'报告'))},layout:snapshot.layout,visibility:snapshot.visibility,workspace:{input:snapshot.input,messages:snapshot.messages}});}
      const saved=await callApi('saveDraftDocument',{documentId:target.current.document.id,documentKind:snapshot.documentKind,title:snapshot.title||target.current.document.title,visibility:snapshot.visibility,contentHtml:snapshot.contentHtml,contentText:snapshot.contentText,layout:snapshot.layout,workspace:{input:snapshot.input,messages:snapshot.messages},expectedUpdatedAt:target.current.document.updatedAt,pendingReferences:snapshot.pendingReferences,styleLearningAllowed:snapshot.styleLearningAllowed});
      target.current.document=saved;
      if(target===state.session){status.textContent='已自动保存';updateDraftStatus();}
      return saved;
    });
    state.saveQueue=run;
    return run.catch(error=>{if(target===state.session){status.textContent='保存失败，当前输入仍保留';showMessage(error.message,'error');}throw error;});
  }
  function queueAutosave() {
    if(state.session.current?.document.readOnly||state.session.current?.document.status==='final'||state.session.busy)return;
    invalidateChecks();
    document.getElementById('documentAutosaveStatus').textContent='有未保存修改';
    clearTimeout(state.autosaveTimer);
    state.autosaveTimer=setTimeout(()=>saveEditorDraft().catch(()=>{}),500);
    scheduleRealPreview();
  }
  async function flushDraft(){clearTimeout(state.autosaveTimer);await saveEditorDraft();await state.saveQueue;}

  async function saveVersion(silent=false) {
    const target=state.session,snapshot=workspaceSnapshot();
    await flushDraft();
    if(!target.current?.document)throw new Error('请先填写文稿内容');
    if(target!==state.session||snapshot.contentHtml!==byId('documentEditor').innerHTML)throw Error('文稿已经变化，请重新核对');
    const version=await callApi('saveDraftVersion',{documentId:target.current.document.id,expectedUpdatedAt:target.current.document.updatedAt,contentHtml:snapshot.contentHtml,contentText:snapshot.contentText,layout:snapshot.layout,changeOrigin:'human',changeSummary:'人工保存版本'});
    target.current=await callApi('getDraftDocument',target.current.document.id);
    if(target===state.session){document.getElementById('documentAutosaveStatus').textContent=`已保存版本 ${version.versionNumber}`;if(silent!==true)showMessage('文稿已保存');}
    return version;
  }

  async function toggleFinalStatus(confirmed=false) {
    if(!state.session.current?.document)await flushDraft();
    if (!state.session.current?.document) throw new Error('请先生成公文');
    if(state.session.busy||state.session.pending||state.session.current.document.readOnly)return;
    if (state.session.current.document.status === 'final') {
      if (!window.confirm('取消定稿后才能继续编辑，确认继续吗？')) return;
      state.session.current.document = await callApi('reopenDraftDocument', state.session.current.document.id);
      invalidateChecks();updateDraftStatus();
      return;
    }
    if(confirmed!==true){openPane('facts');return;}
    if(refreshChecks().some(i=>i.block)||!byId('dwVerified').checked||state.session.pending||state.session.busy)return;
    const target=state.session;
    target.busy=true;updateDraftStatus();
    try{
      const version=await saveVersion(true);
      if(target!==state.session||!byId('dwVerified').checked)return;
      target.current.document=await callApi('finalizeDraftDocument',{versionId:version.id,documentId:target.current.document.id,learnStyle:byId('documentLearnStyle').checked});
      if(target!==state.session)return;
      invalidateChecks();
    }finally{target.busy=false;if(target===state.session)updateDraftStatus();}
    showMessage(state.session.current.document.styleLearningApplied?'文稿已定稿，写作记忆已更新':'文稿已定稿，本稿未加入写作学习');
  }

  async function copyCurrent() {
    const text = readEditorText().trim();
    if (!text) throw new Error('当前没有可复制的正文');
    await navigator.clipboard.writeText(text);
    showMessage('正文已复制');
  }

  async function exportCurrent(format) {
    if(!state.session.current?.document)await flushDraft();
    if (!state.session.current?.document) throw new Error('请先生成公文');
    if(state.session.pending||state.session.busy)throw Error('请先完成改稿核对');
    await flushDraft();
    const result = await callApi('exportDraftDocument', { documentId: state.session.current.document.id, format });
    if (!result.canceled) showMessage(`${format === 'pdf' ? 'PDF' : 'Word'} 已导出`);
  }

  async function printCurrent() {
    if(!state.session.current?.document)await flushDraft();
    if (!state.session.current?.document) throw new Error('请先生成公文');
    if(state.session.pending||state.session.busy)throw Error('请先完成改稿核对');
    await flushDraft();
    const result = await callApi('printDraftDocument', { documentId: state.session.current.document.id });
    if (result?.preview) showMessage('已打开真实 A4 打印预览，可在预览窗口中继续打印');
  }

  function showVersions() {
    if (!state.session.current?.document) throw new Error('当前还没有版本记录');
    const items = state.session.current.versions || [];
    document.getElementById('documentVersionsList').innerHTML = items.length ? items.map((version) => `<div class="document-version-item"><div><b>版本 ${version.versionNumber}</b><small>${escapeHtml(version.changeSummary || '')} · ${escapeHtml(new Date(version.createdAt).toLocaleString('zh-CN'))}</small></div><button class="btn btn-outline" data-restore-version-id="${escapeHtml(version.id)}">恢复此版本</button></div>`).join('') : '<div class="document-empty-small">暂无版本</div>';
    if(state.session.current.document.readOnly||state.session.current.document.status==='final')byId('documentVersionsList').querySelectorAll('button').forEach(n=>n.remove());
    document.getElementById('documentVersionsPanel').classList.remove('hidden');
  }

  async function restoreVersion(versionId) {
    const target=state.session;await flushDraft();
    await callApi('restoreDraftVersion',{documentId:target.current.document.id,versionId,expectedUpdatedAt:target.current.document.updatedAt});
    target.current=await callApi('getDraftDocument',target.current.document.id);
    if(target!==state.session)return;
    document.getElementById('documentVersionsPanel').classList.add('hidden');
    document.getElementById('documentEditor').innerHTML=safeDocumentHtml(target.current.document.workingContentHtml);
    byId('documentTitleInput').value=target.current.document.title||'';renderFacts();invalidateChecks();showCurrentSources();
    target.undo=null;byId('dwUndo').hidden=true;
    applyLayoutToUi(target.current.document.layout);scheduleRealPreview();updateDraftStatus();if(!target.pending)byId('documentAutosaveStatus').textContent='已恢复版本';
  }

  function historyCard(item) {
    return `<article class="document-history-card"><div class="document-history-main"><div class="document-history-title"><span class="badge ${item.documentKind === 'contract' ? 'badge-warning' : 'badge-info'}">${item.documentKind === 'contract' ? '合同' : '报告'}</span><b>${escapeHtml(item.title)}</b></div><p>${item.status === 'final' ? '已定稿' : '草稿'} · ${item.visibility === 'private' ? '仅自己' : "村居共享"}</p><small>更新于 ${escapeHtml(new Date(item.updatedAt).toLocaleString('zh-CN'))}</small></div><div class="document-history-actions"><button class="btn btn-outline" data-history-action="open" data-document-id="${escapeHtml(item.id)}">继续编辑</button><button class="btn btn-outline" data-history-action="report" data-document-id="${escapeHtml(item.id)}">基于此文写报告</button><button class="btn btn-outline" data-history-action="contract" data-document-id="${escapeHtml(item.id)}">基于此文写合同</button><button class="btn btn-outline" data-history-action="word" data-document-id="${escapeHtml(item.id)}">Word</button><button class="btn btn-outline" data-history-action="archive" data-document-id="${escapeHtml(item.id)}">归档</button></div></article>`;
  }

  async function loadHistory() {
    const filters = { query: document.getElementById('documentHistoryQuery').value, documentKind: document.getElementById('documentHistoryKind').value, status: document.getElementById('documentHistoryStatus').value };
    if(filters.status==='archived'){filters.archived=true;filters.status='';}
    const items = await callApi('listDraftDocuments', filters);
    document.getElementById('documentHistoryList').innerHTML = items.length ? items.map(historyCard).join('') : '<div class="document-empty">暂无符合条件的公文记录</div>';
    byId('documentHistoryList').querySelectorAll('.document-history-card').forEach((card,i)=>{
      const item=items[i],action=card.querySelector('[data-history-action=archive]');
      if(item.readOnly)action.remove();
      else if(item.archivedAt){action.dataset.historyAction='restore';action.textContent='取消归档';}
      if(item.readOnly||item.status==='final')card.querySelector('[data-history-action=open]').textContent='查看';
    });
  }

  function switchView(view) {
    state.view = view;
    document.getElementById('documentWorkspaceView').classList.toggle('hidden', view !== 'workspace');
    document.getElementById('documentHistoryView').classList.toggle('hidden', view !== 'history');
    if (view === 'history') return loadHistory();
    scheduleEditorPreviewUpdate();
    return Promise.resolve();
  }

  async function openDocument(documentId) {
    if(state.session.busy)await state.saveQueue;else await flushDraft();state.session={current:null,messages:[],busy:false};
    state.session.current = await callApi('getDraftDocument', documentId);
    document.getElementById('documentLearnStyle').checked=state.session.current.document.styleLearningAllowed!==false;
    state.session.messages=state.session.current.document.workspace?.messages || state.session.current.messages || [];
    byId('documentBusinessReferences').replaceChildren();byId('documentRecommendedReferences').replaceChildren();
    document.getElementById('documentConversationInput').value=state.session.current.document.workspace?.input||'';
    renderConversation();renderFacts();renderPending();clearPdf();
    document.getElementById('documentTitleInput').value=state.session.current.document.title||'';
    state.savedSelectionRange = null;
    state.preferredKind = state.session.current.document.documentKind;
    state.selectedReferences.clear();
    for (const reference of state.session.current.document.pendingReferences || []) if(reference.type!=='style')state.selectedReferences.set(referenceKey(reference), reference);
    const currentVersion = state.session.current.versions.find((version) => version.id === state.session.current.document.currentVersionId);
    document.getElementById('documentEditor').innerHTML = safeDocumentHtml(state.session.current.document.workingContentHtml ?? currentVersion?.contentHtml ?? '');
    applyLayoutToUi(state.session.current.document.layout || currentVersion?.layoutSnapshot || DOCUMENT_LAYOUT_PRESETS.report);
    document.getElementById('documentVisibility').value = state.session.current.document.visibility;
    renderUploadedReferences();updateReferenceCount();
    showCurrentSources();
    updateDraftStatus();
    document.getElementById('documentAutosaveStatus').textContent = `已打开 · ${state.session.current.versions.length} 个版本`;
    await switchView('workspace');enterWorkspace(!byId('documentEditor').innerText.trim()&&!state.session.current.document.readOnly);invalidateChecks();scheduleRealPreview();
  }

  async function handleHistoryAction(event) {
    const button = event.target.closest('[data-history-action]');
    if (!button) return;
    const { historyAction: action, documentId } = button.dataset;
    if (action === 'open') await openDocument(documentId);
    else if (action === 'report' || action === 'contract') {
      const result = await callApi('createDraftFromHistory', { sourceDocumentId: documentId, targetTemplateId: action === 'report' ? 'report-free' : 'contract-free' });
      await openDocument(result.document.id);
    } else if (action === 'word') {
      const result = await callApi('exportDraftDocument', { documentId, format: 'docx' });
      if (!result.canceled) showMessage('Word 已导出');
    } else if(action==='restore'){
      await callApi('archiveDraftDocument',documentId,true);
      if(state.session.current?.document.id===documentId)state.session.current=await callApi('getDraftDocument',documentId);
      await loadHistory();
    } else if (action === 'archive' && window.confirm('确认归档这份公文吗？')) {
      await callApi('archiveDraftDocument', documentId);
      if(state.session.current?.document.id===documentId){state.session.current=await callApi('getDraftDocument',documentId);}
      await loadHistory();
    }
  }

  async function resetDraft() {
    if(document.getElementById('documentConversationInput')){if(state.session.busy)await state.saveQueue;else await flushDraft();}
    state.session = {current:null,messages:[],busy:false};
    byId('documentVisibility').value='private';
    state.preferredKind = 'report';
    document.getElementById('documentLearnStyle').checked=true;
    state.savedSelectionRange = null;
    state.preview.mode = 'width';
    state.selectedReferences.clear();
    byId('dwQuery').value='';byId('documentHistoryReferenceQuery').value='';
    document.getElementById('documentConversationInput').value = '';
    document.getElementById('documentEditor').innerHTML = '';document.getElementById('documentTitleInput').value='';renderUploadedReferences();
    document.getElementById('documentSourceSummary').classList.add('hidden');
    document.getElementById('documentRecommendedReferences').innerHTML = '';
    document.getElementById('documentBusinessReferences').innerHTML = '';
    try {
      applyLayoutToUi(await callApi('getDraftLayoutDefaults', { templateId: 'report-free' }));
    } catch {
      applyLayoutToUi(DOCUMENT_LAYOUT_PRESETS.report);
    }
    renderConversation();renderFacts();renderPending();clearPdf();
    updateReferenceCount();
    updateDraftStatus();
    document.getElementById('documentAutosaveStatus').textContent = '等待描述';
    await switchView('workspace');enterWorkspace(true);invalidateChecks();
  }

  async function openMaterialHandoff(prepared = {}) {
    const payload = prepared.payload || prepared;
    await resetDraft();
    const input = document.getElementById('documentConversationInput');
    if (!input) throw new Error('公文拟写输入框尚未加载，请重试');
    const excerpt = String(payload.text || '').trim().slice(0, 20_000);
    input.value = `请根据下面这份已经人工核对的材料起草公文。不得补造材料中没有的事实；缺少文种、收文单位或具体要求时先向我提问。\n\n材料名称：${payload.fileName || '未命名材料'}\n识别用途：${payload.classification?.name || '公文材料'}\n\n核对内容：\n${excerpt}`;
    const summary = document.getElementById('documentSourceSummary');
    if (summary) {
      summary.textContent = `已带入人工核对材料：${payload.fileName || '未命名材料'}。发送前可以继续补充要求。`;
      summary.classList.remove('hidden');
    }
    input.focus();
  }

  function readProfileForm(){
    const current=state.profileDrafts[state.profileKind];if(!current)return;
    current.memories=[...document.querySelectorAll('[data-memory-row]')].map(row=>({id:row.dataset.memoryRow,text:row.querySelector('textarea').value}));
    current.preferredTone=document.getElementById('documentProfileTone').value;
    current.learnFromFinals=document.getElementById('documentProfileLearning').checked;
    current.autoReference=document.getElementById('documentProfileAutoReference').checked;
    current.excludedDocumentIds=[...document.querySelectorAll('[data-memory-source]:not(:checked)')].map(input=>input.dataset.memorySource);
  }
  function renderProfileForm(){
    const profile=state.profileDrafts[state.profileKind];
    document.querySelectorAll('[data-profile-kind]').forEach(button=>button.classList.toggle('active',button.dataset.profileKind===state.profileKind));
    document.getElementById('documentProfileSummary').textContent=`${state.profileKind==='contract'?'合同':'报告'}：已参考 ${profile.finalizedCount||0} 份定稿，其中 ${profile.manualEditCount||0} 份经过人工修改。`;
    document.getElementById('documentProfileTone').value=profile.preferredTone||'正式务实';
    document.getElementById('documentProfileLearning').checked=profile.learnFromFinals!==false;
    document.getElementById('documentProfileAutoReference').checked=profile.autoReference!==false;
    document.getElementById('documentMemoryList').innerHTML=profile.memories.length?profile.memories.map(memory=>`<div class="document-memory-row" data-memory-row="${escapeHtml(memory.id||'')}"><div><small>${escapeHtml(memory.origin||'人工设置')}</small><textarea aria-label="写作记忆" maxlength="500">${escapeHtml(memory.text)}</textarea></div><button class="btn btn-outline" data-memory-remove>删除</button></div>`).join(''):'<p class="document-help">暂无记忆，认可定稿后逐步积累，也可以直接添加。</p>';
    document.getElementById('documentMemorySources').innerHTML=(profile.sources||[]).map(source=>`<label><input type="checkbox" data-memory-source="${escapeHtml(source.documentId)}" ${source.excluded?'':'checked'} ${source.optedOut?'disabled':''}><span>${escapeHtml(source.title)}${source.optedOut?'（本稿未启用学习）':''}</span></label>`).join('')||'<p class="document-help">暂无定稿来源</p>';
  }
  async function switchProfileKind(kind){
    readProfileForm();state.profileKind=kind;
    if(!state.profileDrafts[kind])state.profileDrafts[kind]=await callApi('getWritingProfile',{documentKind:kind});
    renderProfileForm();
  }
  async function openProfile(){
    state.profileDrafts={};state.profileKind=state.preferredKind==='contract'?'contract':'report';
    state.profileDrafts[state.profileKind]=await callApi('getWritingProfile',{documentKind:state.profileKind});
    renderProfileForm();document.getElementById('documentProfilePanel').classList.remove('hidden');
  }
  async function saveProfile(){
    readProfileForm();
    for(const [documentKind,profile] of Object.entries(state.profileDrafts))await callApi('saveWritingProfile',{documentKind,memories:profile.memories,preferredTone:profile.preferredTone,learnFromFinals:profile.learnFromFinals,autoReference:profile.autoReference,excludedDocumentIds:profile.excludedDocumentIds});
    showMessage('写作记忆已保存，下次拟写时使用');document.getElementById('documentProfilePanel').classList.add('hidden');
  }

  function bind(id, event, handler) {
    document.getElementById(id)?.addEventListener(event, async (domEvent) => {
      try { await handler(domEvent); } catch (error) { showMessage(error.message, 'error'); }
    });
  }

  function injectPage(container) {
    if (!document.getElementById('tab-document-drafting')) {
      if (container) {
        container.insertAdjacentHTML('beforeend', sectionMarkup());
        container.querySelector('#tab-document-drafting')?.classList.remove('hidden');
      } else document.getElementById('tab-certificate')?.insertAdjacentHTML('beforebegin', sectionMarkup());
    }
    const quickRow = document.querySelector('.wb-quick-buttons-row');
    if (quickRow && !document.getElementById('workbenchDocumentDraftingBtn')) {
      const button = document.createElement('button');
      button.className = 'action-card-btn';
      button.id = 'workbenchDocumentDraftingBtn';
      button.innerHTML = '<span class="icon-circle bg-green">文</span><span>公文拟写</span>';
      button.addEventListener('click', () => window.switchTab?.('tab-document-drafting'));
      quickRow.appendChild(button);
    }
  }

  function bindReferenceLists() {
    document.getElementById('documentRecommendedReferences').addEventListener('change', (event) => {
      const input = event.target.closest('[data-reference-document-id]');
      if (!input) return;
      const reference = { type:'document',title:input.closest('label').querySelector('b').textContent, documentId: input.dataset.referenceDocumentId, versionId: input.dataset.referenceVersionId, selectedBy: 'user' };
      if(input.checked&&state.selectedReferences.size>=20){input.checked=false;showMessage('每稿最多 20 项资料','error');return;}
      if (input.checked) state.selectedReferences.set(referenceKey(reference), reference);
      else state.selectedReferences.delete(referenceKey(reference));
      renderUploadedReferences();updateReferenceCount();queueAutosave();
    });
    document.getElementById('documentBusinessReferences').addEventListener('change', (event) => {
      const input = event.target.closest('[data-business-id]');
      if (!input) return;
      const collection = document.getElementById('documentBusinessCollection').value;
      if(input.checked&&['propertyFinanceEntries','finances'].includes(collection)&&[...state.selectedReferences.values()].some(r=>r.collection!==collection&&['propertyFinanceEntries','finances'].includes(r.collection))){
        input.checked=false;showMessage('请分稿引用物业收支和村居财务','error');return;
      }
      const reference = { type: 'business', collection, recordIds: [input.dataset.businessId], title:BUSINESS_LABELS[collection]+' · '+input.closest('label').querySelector('b').textContent, selectedBy: 'user' };
      if(input.checked&&state.selectedReferences.size>=20){input.checked=false;showMessage('每稿最多 20 项资料','error');return;}
      if (input.checked) state.selectedReferences.set(referenceKey(reference), reference);
      else state.selectedReferences.delete(referenceKey(reference));
      renderUploadedReferences();updateReferenceCount();queueAutosave();
    });
  }


  const byId=id=>document.getElementById(id);
  const workbench=()=>byId('tab-document-drafting');
  const pane=name=>workbench().querySelector('[data-document-pane="'+name+'"]');
  const bodyFor=name=>workbench().querySelector('[data-document-pane-body="'+name+'"]');
  function focusMode(focus){
    workbench().querySelector('.document-conversation-grid').classList.toggle('cj-writing',focus);
    byId('cjFocusWrite').setAttribute('aria-pressed',String(focus));
    byId('cjFocusWrite').textContent=focus?'打开 AI 助手':'专注编辑';
    scheduleEditorPreviewUpdate();
  }
  function openPane(name){
    focusMode(false);
    pane(name).click();
  }
  function enterWorkspace(start){
    workbench().classList.toggle('dw-start',start);
    byId('documentUploadReference').textContent='上传参考文件';byId('dwUpload').textContent='＋ 上传材料';
    byId('dwClarify').hidden=true;
    byId('dwSelection').hidden=true;
    byId('dwInstruction').hidden=true;byId('dwCustom').value='';
    byId('dwAudit').textContent='';
    byId('dwUndo').hidden=true;
    byId('documentFormatPanel').classList.add('hidden');
    openPane('chat');
    setDocumentView('edit');
    if(start) loadRecent().catch(()=>byId('dwLatest').textContent='未能加载最近文稿，请在文稿库内重试');
    if(!start && innerWidth<1100)focusMode(true);
    refreshChecks();
  }
  async function loadRecent(){
    const list=await callApi('listDraftDocuments',{recent:true});
    byId('dwLatest').innerHTML=list.slice(0,4).map(item=>'<button data-recent="'+escapeHtml(item.id)+'"><span>'+escapeHtml(item.title||'未命名文稿')+'</span><small>'+ (item.status==='final'?'已定稿':'草稿')+'</small><time>'+escapeHtml(new Date(item.updatedAt).toLocaleDateString('zh-CN'))+'</time></button>').join('')||'<p>保存的草稿会显示在这里，方便下次继续写。</p>';
  }
  function refreshChecks(){
    const text=readEditorText();
    const issues=window.DocumentReview.review(text,state.preferredKind,state.session.current?.document.fieldSnapshot,[...state.selectedReferences.values()]);
    byId('dwCount').textContent=text.replace(/\s/g,'').length+' 字';
    pane('facts').textContent='核对'+(text&&issues.length?' '+issues.length:'');
    byId('dwIssues').replaceChildren();
    for(const issue of issues){
      const row=document.createElement(issue.target?'button':'p');
      row.className=issue.block?'dw-error':'dw-note';
      row.textContent=(issue.block?'需修正 · ':'请留意 · ')+issue.label+(issue.target?'  ↗':'');
      if(issue.target) row.onclick=()=>{
        setDocumentView('edit');
        if(innerWidth<1100)focusMode(true);
        const walker=document.createTreeWalker(byId('documentEditor'),NodeFilter.SHOW_TEXT);
        const nodes=[]; let node,full='';
        while((node=walker.nextNode())){nodes.push({node,start:full.length});full+=node.data;}
        const start=full.indexOf(issue.target),end=start+issue.target.length;
        if(start<0)return;
        const first=nodes.findLast(n=>n.start<=start),last=nodes.findLast(n=>n.start<end);
        const range=document.createRange();
        range.setStart(first.node,start-first.start);range.setEnd(last.node,end-last.start);
        window.getSelection().removeAllRanges();window.getSelection().addRange(range);
        first.node.parentElement.scrollIntoView({block:'center'});
      };
      byId('dwIssues').append(row);
    }
    if(!issues.length)byId('dwIssues').textContent='基础检查未发现异常，请人工核实人名、日期、金额及落款。';
    if(state.selectedReferences.size){
      const sources=document.createElement('button');
      sources.className='btn btn-outline';sources.textContent='查看本稿资料（'+state.selectedReferences.size+'）';
      sources.onclick=()=>openPane('references');byId('dwIssues').append(sources);
    }
    const locked=state.session.current?.document.readOnly||state.session.current?.document.status==='final';
    byId('dwConfirm').disabled=!!(locked||state.session.pending||state.session.busy||issues.some(i=>i.block)||!byId('dwVerified').checked);
    byId('dwAuditBtn').disabled=!!(locked||!text.trim()||state.session.busy||state.session.pending);
    byId('dwApproval').hidden=!!locked;
    return issues;
  }
  function invalidateChecks(){
    byId('dwVerified').checked=false;
    byId('dwAudit').textContent='';
    refreshChecks();
  }
  async function askAssistant(intent,message,range){
    const target=state.session,original=workspaceSnapshot();
    if(target.busy||target.importing||target.pending||target.current?.document.readOnly||target.current?.document.status==='final')return;
    const selection=range?range.toString():original.contentText;
    if(!selection.trim())throw Error('请先选择正文');
    target.busy=true;
    byId('dwSelection').hidden=true;
    updateDraftStatus();
    try{
      await flushDraft();
      const result=await callApi('converseDraftDocument',{documentId:target.current.document.id,intent,selection,message});
      if(target!==state.session)return;
      window.communityAiTokenStatus?.record({...result.routing,actualTokens:result.routing?.actualTokens??result.usage?.total_tokens});
      if(intent==='audit'){byId('dwAudit').textContent=result.text;return;}
      target.pending={original,range,selection,result};
      openPane('chat');renderPending();
    }finally{
      target.busy=false;
      if(target===state.session)updateDraftStatus();
    }
  }
  function bindSelection(){
    const editor=byId('documentEditor'), tools=byId('dwSelection');
    let range;
    function offer(){
      const selection=window.getSelection();
      tools.hidden=true;
      if(!editor.isContentEditable||!selection?.rangeCount||selection.isCollapsed||!editor.contains(selection.anchorNode)||!editor.contains(selection.focusNode))return;
      range=selection.getRangeAt(0).cloneRange();
      if(!range.toString().trim())return;
      tools.hidden=false;
      const rect=range.getBoundingClientRect();
      tools.style.left=Math.max(8,Math.min(innerWidth-tools.offsetWidth-8,rect.left))+'px';
      tools.style.top=Math.max(8,rect.top-tools.offsetHeight-6)+'px';
    }
    editor.addEventListener('mouseup',offer);
    editor.addEventListener('keyup',offer);
    byId('documentEditorViewport').addEventListener('scroll',()=>tools.hidden=true);
    workbench().addEventListener('pointerdown',e=>{if(!tools.contains(e.target))tools.hidden=true;});
    bind('dwSelection','click',async e=>{
      const action=e.target.closest('button')?.textContent;
      if(!action||!range)return;
      if(action==='自定义'){byId('dwInstruction').hidden=false;byId('dwCustom').focus();return;}
      const message=action==='提交'?byId('dwCustom').value.trim():action;
      if(!message)return;
      if(range.cloneContents().querySelector('p,div,h1,h2,li,tr,td'))throw Error('请在同一段或同一表格单元内选择文字，避免破坏排版');
      byId('dwInstruction').hidden=true;byId('dwCustom').value='';
      await askAssistant('fragment',message,range);
    });
    bind('dwUndo','click',async()=>{
      const target=state.session;
      if(target.undo&&!target.busy&&!target.pending&&target.current.document.status!=='final'){
        if(editor.innerHTML!==target.undo.after)throw Error('正文已有修改，请使用版本记录恢复');
        await restoreVersion(target.undo.versionId);
        if(target===state.session){target.undo=null;byId('dwUndo').hidden=true;invalidateChecks();}
      }
    });
  }
  function setupWorkbench(){
    const root=workbench(),composer=root.querySelector('.document-chat-composer'),input=byId('documentConversationInput');
    const heading=root.querySelector('.document-drafting-header>div');
    heading.querySelector('p').remove();
    byId('documentAutosaveStatus').setAttribute('role','status');
    heading.append(byId('documentTitleInput'),byId('documentDraftStatus'),byId('documentAutosaveStatus'));
    root.querySelector('label[for=documentVisibility]').remove();
    byId('documentVisibility').setAttribute('aria-label','可见范围');
    root.querySelector('.document-header-actions').prepend(byId('documentVisibility'));
    byId('documentVisibility').value='private';
    bind('documentVisibility','change',()=>{
      if(byId('documentVisibility').value==='shared'&&!window.confirm('共享后，其他账号可查看正文和后续修改。确认共享这份文稿吗？'))byId('documentVisibility').value='private';
      queueAutosave();
    });
    root.querySelector('.document-chat-header').innerHTML='<strong>✧　AI 公文助手</strong><button id="dwClose" aria-label="收起助手">×</button>';
    bind('dwClose','click',()=>focusMode(true));
    byId('documentBusinessCollection').parentElement.insertAdjacentHTML('beforebegin','<input class="document-control" id="dwQuery" placeholder="按关键词查找业务记录" aria-label="业务关键词">');
    bind('documentBusinessCollection','change',()=>byId('documentBusinessReferences').replaceChildren());
    bodyFor('references').insertAdjacentHTML('afterbegin','<button id="dwReturn" class="btn btn-outline">← 返回对话</button> ');
    bind('dwReturn','click',()=>openPane('chat'));
    pane('references').textContent='本稿资料';pane('references').after(pane('facts'));
    bodyFor('references').append(byId('documentFactsSummary'),byId('documentSignatureFields'),byId('documentSourceSummary'));
    bodyFor('facts').innerHTML='<h3>正文核对</h3><div id="dwIssues"></div><button class="btn btn-outline" id="dwAuditBtn">AI 复核全文</button><pre id="dwAudit"></pre><section id="dwApproval"><label><input type="checkbox" id="dwVerified"> 我已核对正文、关键数据和落款</label><button class="btn btn-primary" id="dwConfirm">确认定稿</button></section>';
    byId('dwApproval').prepend(byId('documentLearnStyle').parentElement);
    bind('dwVerified','change',refreshChecks);
    bind('dwConfirm','click',()=>toggleFinalStatus(true));
    bind('dwAuditBtn','click',()=>askAssistant('audit','复核此文稿，列明需要核实的事项'));
    pane('facts').addEventListener('click',refreshChecks);
    const footer=root.querySelector('.document-editor-footer>div');
    footer.insertAdjacentHTML('afterbegin','<span id="dwCount"></span><button class="btn btn-outline" hidden id="dwUndo">撤销改稿</button>');
    footer.insertAdjacentHTML('beforeend','<details class="document-more-actions" id="dwExport"><summary>导出 / 打印</summary><div></div></details>');
    byId('dwExport').querySelector('div').append(byId('documentExportWordBtn'),byId('documentExportPdfBtn'),byId('documentPrintBtn'));
    footer.insertBefore(byId('documentVersionsBtn'),byId('dwExport'));
    footer.querySelector('.document-more-actions>div').insertAdjacentHTML('beforeend','<button class="btn btn-outline" id="dwRelated">起草配套文稿</button>');
    root.querySelectorAll('.document-more-actions').forEach(n=>n.addEventListener('click',e=>{if(e.target.closest('button'))n.open=false;}));
    byId('documentDirectIntro').innerHTML='<h2>今天需要拟写什么材料？</h2><p>描述要办的事，也可以拖入材料或引用系统记录。</p>';
    composer.insertAdjacentHTML('beforebegin','<div id="dwClarify" hidden><b>建议补充</b><p></p><button id="dwSkip">暂不补充，直接生成初稿</button></div>');
    composer.querySelector('.document-composer-actions').insertAdjacentHTML('afterbegin','<button id="dwUpload">＋ 上传材料</button><button id="dwSources">引用资料</button>');
    composer.insertAdjacentHTML('afterend','<section id="dwShortcuts"><div id="dwGenres"></div><div class="dw-section"><b>最近文稿</b><button id="dwAll">查看文稿库 →</button></div><div id="dwLatest"></div></section>');
    byId('dwGenres').innerHTML=window.DocumentReview.genres.map(g=>'<button>'+g+'</button>').join('');
    bind('dwGenres','click',e=>{
      if(e.target.tagName!=='BUTTON')return;
      const genre=e.target.textContent;
      input.value='请起草一份'+genre+'。'+input.value.replace(/^请起草一份[^。]+。/,'');
      state.session.explicitKind=false;
      input.dispatchEvent(new Event('input'));input.focus();
    });
    byId('dwUpload').insertAdjacentHTML('beforebegin','<button id="dwBlank">空白起草</button>');
    bind('dwBlank','click',()=>{if(state.session.busy)return;enterWorkspace(false);byId('documentEditor').focus();});
    bind('dwAll','click',()=>byId('documentHistoryBtn').click());
    bind('dwSkip','click',()=>submitConversation(null,true));
    bind('dwUpload','click',()=>byId('documentUploadReference').click());
    bind('dwSources','click',()=>openPane('references'));
    bind('dwLatest','click',e=>{const item=e.target.closest('[data-recent]');if(item)return openDocument(item.dataset.recent);});
    bind('dwRelated','click',async()=>{
      const source=workspaceSnapshot();
      if(!source.contentText.trim())throw Error('请先填写本稿内容');
      await resetDraft();
      for(const ref of source.pendingReferences.slice(0,19))state.selectedReferences.set(referenceKey(ref),ref);
      const material={type:'material',name:'前稿 · '+source.title,text:source.contentText,mode:'fact'};
      state.selectedReferences.set(referenceKey(material),material);
      renderUploadedReferences();updateReferenceCount();
      input.value='请根据前稿和本稿资料起草配套材料，未发生的事项不得写为已完成。文种及要求为';
      input.focus();queueAutosave();
    });
    input.addEventListener('input',()=>{
      byId('dwClarify').hidden=true;
      if(state.session.explicitKind||state.session.current?.document.workingContentText)return;
      const kind=window.DocumentReview.classify(input.value);
      if(state.preferredKind!==kind){updateKindUi(kind);applyLayoutToUi(DOCUMENT_LAYOUT_PRESETS[kind]);}
    });
    root.insertAdjacentHTML('beforeend','<div hidden id="dwSelection"><button>润色</button><button>精简</button><button>扩写</button><button>纠错</button><button>自定义</button><div id="dwInstruction" hidden><input id="dwCustom" aria-label="改写要求" placeholder="输入改写要求"><button>提交</button></div></div>');
    bindSelection();
    root.addEventListener('keydown',e=>{
      if(!e.ctrlKey&&!e.metaKey||e.isComposing||state.view!=='workspace')return;
      if(e.key.toLowerCase()==='s'){e.preventDefault();flushDraft().catch(()=>{});}
      if(e.key.toLowerCase()==='p'&&!root.classList.contains('dw-start')){e.preventDefault();setDocumentView('preview');}
    });
  }


  async function initialize(container) {
    injectPage(container instanceof Element ? container : null);
    if (!document.getElementById('tab-document-drafting')) return;
    bind('documentConversationSendBtn', 'click', () => submitConversation());
    bind('documentNewDraftBtn', 'click', resetDraft);
    bindWorkspaceTools();
    setupWorkbench();
    bind('documentHistoryBtn','click',async()=>{if(!state.session.busy)await flushDraft();await switchView('history');});
    bind('documentBackToWorkspaceBtn', 'click', () => switchView('workspace'));
    bind('documentRefreshRecommendationsBtn', 'click', refreshRecommendations);
    bind('documentLoadBusinessBtn', 'click', loadBusinessSources);
    bind('documentSaveVersionBtn', 'click', saveVersion);
    bind('documentVersionsBtn', 'click', showVersions);
    bind('documentVersionsCloseBtn', 'click', () => document.getElementById('documentVersionsPanel').classList.add('hidden'));
    bind('documentFinalizeBtn', 'click', toggleFinalStatus);
    bind('documentCopyBtn', 'click', copyCurrent);
    bind('documentPrintBtn', 'click', printCurrent);
    bind('documentExportWordBtn', 'click', () => exportCurrent('docx'));
    bind('documentExportPdfBtn', 'click', () => exportCurrent('pdf'));
    bind('documentHistorySearchBtn', 'click', loadHistory);
    bind('cjFocusWrite', 'click', event => {
      const grid = document.querySelector('.document-conversation-grid');
      if (!grid) return;
      focusMode(!grid.classList.contains('cj-writing'));
    });
    bind('documentProfileBtn', 'click', openProfile);
    bind('documentProfileCloseBtn', 'click', () => document.getElementById('documentProfilePanel').classList.add('hidden'));
    bind('documentProfileSaveBtn', 'click', saveProfile);
    document.querySelectorAll('[data-profile-kind]').forEach(button=>button.addEventListener('click',()=>switchProfileKind(button.dataset.profileKind).catch(error=>showMessage(error.message,'error'))));
    bind('documentMemoryAdd','click',()=>{readProfileForm();state.profileDrafts[state.profileKind].memories.push({id:'manual-'+crypto.randomUUID(),text:'',origin:'人工设置'});renderProfileForm();document.querySelector('#documentMemoryList .document-memory-row:last-child textarea')?.focus();});
    bind('documentMemoryList','click',event=>{if(!event.target.closest('[data-memory-remove]'))return;event.target.closest('[data-memory-row]').remove();readProfileForm();});
    bind('documentProfileResetBtn','click',async()=>{if(window.confirm('清空本类记忆并排除旧学习来源，保留历史文稿和另一类记忆，确认继续吗？')){const kind=state.profileKind;await callApi('resetWritingProfile',{documentKind:kind});state.profileDrafts[kind]=await callApi('getWritingProfile',{documentKind:kind});renderProfileForm();showMessage('已清空本类记忆');}});
    document.querySelectorAll('[data-document-kind]').forEach(button=>button.addEventListener('click',async()=>{if(state.session.current?.document.workingContentText){showMessage('已有文稿类型保持不变，新建时可选择另一类型');return;}state.session.explicitKind=true;updateKindUi(button.dataset.documentKind);applyLayoutToUi(await callApi('getDraftLayoutDefaults',{templateId:button.dataset.documentKind+'-free'}));queueAutosave();}));
    document.getElementById('documentConversationInput').addEventListener('keydown', (event) => {
      // Enter sends; Shift+Enter inserts a line break in the AI composer.
      // Do not intercept the Enter used to confirm Chinese IME composition.
      if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      submitConversation().catch((error) => showMessage(error.message, 'error'));
    });
    document.getElementById('documentDirectIntro').addEventListener('click', (event) => {
      const example = event.target.closest('[data-example]');
      if (example) document.getElementById('documentConversationInput').value = example.dataset.example;
    });
    document.getElementById('documentHistoryList').addEventListener('click', (event) => handleHistoryAction(event).catch((error) => showMessage(error.message, 'error')));
    document.getElementById('documentVersionsList').addEventListener('click', (event) => { const button = event.target.closest('[data-restore-version-id]'); if (button) restoreVersion(button.dataset.restoreVersionId).catch((error) => showMessage(error.message, 'error')); });
    document.getElementById('documentEditor').addEventListener('input', () => { syncIdentityFieldsFromEditor(); scheduleEditorPreviewUpdate(); queueAutosave(); });
    document.querySelectorAll('[data-editor-command]').forEach((button) => button.addEventListener('click', () => { document.execCommand(button.dataset.editorCommand, false); document.getElementById('documentEditor').focus(); queueAutosave(); }));
    document.querySelectorAll('[data-editor-align]').forEach((button) => button.addEventListener('click', () => applyParagraphAlignment(button.dataset.editorAlign)));
    document.addEventListener('selectionchange', () => {
      const selection = window.getSelection?.();
      const editor = document.getElementById('documentEditor');
      if (selection?.rangeCount && editor.contains(selection.getRangeAt(0).commonAncestorContainer)) {
        state.savedSelectionRange = selection.isCollapsed ? null : selection.getRangeAt(0).cloneRange();
      }
    });
    document.addEventListener('pointerdown', (event) => {
      const editor = document.getElementById('documentEditor');
      if (!editor || editor.contains(event.target) || event.target.closest?.('#documentInlineFont, #documentInlineSize')) return;
      state.savedSelectionRange = null;
    });
    bind('documentFormatToggle', 'click', () => document.getElementById('documentFormatPanel').classList.toggle('hidden'));
    bind('documentInlineFont', 'change', (event) => applyInlineFormat('data-doc-font', event.target.value));
    bind('documentInlineSize', 'change', (event) => applyInlineFormat('data-doc-size', event.target.value));
    bind('documentPreviewZoomMode', 'change', (event) => setPreviewMode(event.target.value));
    bind('documentPreviewZoomOut', 'click', () => adjustPreviewScale(-0.1));
    bind('documentPreviewZoomIn', 'click', () => adjustPreviewScale(0.1));
    bind('documentLayoutPreset', 'change', (event) => { applyLayoutToUi(layoutPreset(event.target.value, state.layout)); syncIdentityFieldsToEditor(); queueAutosave(); });
    bind('documentRestoreLayoutBtn', 'click', () => { applyLayoutToUi(layoutPreset(document.getElementById('documentLayoutPreset').value, state.layout)); syncIdentityFieldsToEditor(); queueAutosave(); showMessage('已恢复参考样稿版式'); });
    bind('documentAddressee', 'input', (event) => { state.layout.addressee = event.target.value.trim() || DOCUMENT_LAYOUT_PRESETS[state.layout.preset].addressee; syncIdentityFieldsToEditor(); queueAutosave(); });
    bind('documentSignatureUnit', 'input', (event) => { state.layout.signatureUnit = event.target.value.trim() || DOCUMENT_LAYOUT_PRESETS[state.layout.preset].signatureUnit; syncIdentityFieldsToEditor(); queueAutosave(); });
    bind('documentIssuedDate', 'change', (event) => { state.layout.issuedDate = normalizeDateInput(event.target.value) || todayDateInput(); syncIdentityFieldsToEditor(); queueAutosave(); });
    bind('documentLineSpacing', 'change', (event) => { state.layout.lineSpacing = Number(event.target.value); applyLayoutToUi(state.layout); queueAutosave(); });
    bind('documentMarginPreset', 'change', (event) => {
      if (event.target.value === 'reference') state.layout.margins = cloneLayout(DOCUMENT_LAYOUT_PRESETS[state.layout.preset].margins);
      else if (event.target.value === 'standard') state.layout.margins = { top: 25, right: 25, bottom: 25, left: 25 };
      else if (event.target.value === 'compact') state.layout.margins = { top: 20, right: 20, bottom: 20, left: 20 };
      applyLayoutToUi(state.layout);
      queueAutosave();
    });
    const previewViewport = document.getElementById('documentEditorViewport');
    const editor = document.getElementById('documentEditor');
    if (typeof ResizeObserver === 'function') {
      state.preview.resizeObserver = new ResizeObserver(scheduleEditorPreviewUpdate);
      state.preview.resizeObserver.observe(previewViewport);
      state.preview.resizeObserver.observe(editor);
    } else window.addEventListener('resize', scheduleEditorPreviewUpdate);
    if (typeof MutationObserver === 'function') {
      state.preview.mutationObserver = new MutationObserver(scheduleEditorPreviewUpdate);
      state.preview.mutationObserver.observe(editor, { childList: true, subtree: true, characterData: true });
    }
    bindReferenceLists();
    await resetDraft();
    void window.communityAiTokenStatus?.refresh();
  }

  window.DocumentDrafting = { openDocument, openMaterialHandoff, mount: initialize, startNew: resetDraft, flush: flushDraft };
  if (!window.communityFoundation) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initialize, { once: true });
    else initialize();
  }
}());
