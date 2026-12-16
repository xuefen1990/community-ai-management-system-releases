import { router, useAppStore, useDialogStore, usePersonnelStore, createElementVNode as h, onMounted, onBeforeUnmount, ref } from './vendor/assets/foundation-runtime.mjs';
import { requestReference, referenceCan, setReferenceContext } from './reference300-api.mjs';
import { createMobileInterop } from './mobile-interop.mjs';

const attachmentTypes = new Map(Object.entries({
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp',
  pdf: 'application/pdf', mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  txt: 'text/plain', csv: 'text/csv', zip: 'application/zip',
}));
const acceptedMimes = new Set(attachmentTypes.values());
const maxAttachmentBytes = 8 * 1024 * 1024;
const previewUrls = new Map();
let zipLibrary;

const housingOrder = new Intl.Collator('zh-CN', { numeric: true });
export const compareHousingLabels = (left, right) => housingOrder.compare(String(left || ''), String(right || ''));

export function useCommunityApp() {
  const shell = useAppStore();
  return { get villageName() { return shell.villageName || ''; },
    get isCommunityMode() { return globalThis.CommunityWorkModeUi?.mode !== 'village'; } };
}

export const useCommunityPeople = () => usePersonnelStore();
export function propertyRepairAction(record, siteId, readOnly) {
  if (!record?.id || !referenceCan('view')) return null;
  const repairId = record.propertyRepairId;
  if (!repairId && (readOnly || !referenceCan('create') || !referenceCan('update', 'visit') ||
    ['已处理','已办结','已完成','已办理'].includes(record.status))) return null;
  const query = { tab: 'repairs', siteId: record.propertyRepairSiteId || siteId };
  if (repairId) query.repairId = repairId;
  else query.sourceId = record.id;
  return h('button', { class: 'btn btn-outline', type: 'button', onClick: () => router.push({ path: '/property-management', query }) },
    repairId ? '查看物业工单' : '转派物业');
}

export const useCommunityRouter = () => router;
export const useCommunityRoute = () => new Proxy({}, { get: (_target, key) => router.currentRoute.value[key] });

export function requestCommunity(input, options = {}) {
  const args = typeof input === 'string' ? { ...options, path: input } : input;
  return requestReference(args);
}

export async function listCadres(options = {}) {
  try {
    const data = await requestCommunity('/duty/people?personType=cadre&limit=' + Number(options.limit || 10000));
    return { ...data, items: (data.items || []).filter(item => item.personType === 'cadre') };
  } catch (error) {
    if (error.code !== 'FORBIDDEN') throw error;
    return { items: [] };
  }
}

export async function startCommunityContext() {
  await setReferenceContext();
}

export const communityNotifications = {
  notify(payload) { return useDialogStore().notify(payload); },
};

async function saveAttachment(file, name = file?.name || '附件') {
  if (!(file instanceof Blob) || file.size < 1 || file.size > maxAttachmentBytes) throw Error('请选择不超过 8 MB 的有效附件');
  const extension = name.split('.').at(-1).toLowerCase();
  const mime = attachmentTypes.get(extension) || (acceptedMimes.has(file.type) ? file.type : '');
  if (!mime) throw Error('请选择常用图片、视频、PDF、文档或压缩包');
  const relativePath = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(Error('无法读取附件，请重新选择'));
    reader.readAsDataURL(file.slice(0, file.size, mime));
  });
  return { ok: true, fileName: name, relativePath, savedPath: relativePath, size: file.size };
}

export const saveVisitAttachment = file => saveAttachment(file);
export const saveMeetingAttachment = (file, name) => saveAttachment(file, name || file?.name);
export async function saveHousingAttachment(file, { category = 'general' } = {}) {
  const { relativePath, fileName, size } = await saveAttachment(file);
  return {
    id: crypto.randomUUID(), name: fileName, category, relativePath, url: relativePath, path: relativePath, size,
    type: relativePath.startsWith('data:image/') ? 'image' : relativePath.startsWith('data:application/pdf') ? 'pdf' : 'document',
    createdAt: new Date().toISOString(),
  };
}

export function attachmentUrl(value) {
  if (typeof value !== 'string') return '';
  if (value.startsWith('blob:')) return value;
  const match = /^data:([a-z0-9.+/-]+);base64,[A-Za-z0-9+/=]+$/iu.exec(value);
  if (!match || !acceptedMimes.has(match[1].toLowerCase())) return '';
  if (value.startsWith('data:image/')) return value;
  if (previewUrls.has(value)) return previewUrls.get(value);
  const bytes = attachmentBytes(value);
  const url = URL.createObjectURL(new Blob([bytes], { type: match[1] }));
  previewUrls.set(value, url);
  if (previewUrls.size > 48) {
    const oldest = previewUrls.keys().next().value;
    URL.revokeObjectURL(previewUrls.get(oldest));
    previewUrls.delete(oldest);
  }
  return url;
}

export function attachmentBytes(value) {
  const separator = value.indexOf(',');
  if (separator < 0 || !value.startsWith('data:')) throw Error('此档案附件请从原记录打开');
  return Uint8Array.from(atob(value.slice(separator + 1)), character => character.charCodeAt(0));
}

export function loadArchiveLibrary() {
  if (window.JSZip) return Promise.resolve(window.JSZip);
  zipLibrary ||= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = new URL('./vendor/js/jszip.min.js', import.meta.url).href;
    script.onload = () => window.JSZip ? resolve(window.JSZip) : reject(Error('压缩工具加载失败'));
    script.onerror = () => { script.remove(); reject(Error('压缩工具加载失败')); };
    document.head.appendChild(script);
  }).catch(error => { zipLibrary = null; throw error; });
  return zipLibrary;
}

export async function openCommunityAttachment(attachment) {
  const url = attachmentUrl(attachment?.relativePath || attachment?.url || attachment?.path);
  if (url) {
    const link = document.createElement('a');
    link.href = url;
    link.download = attachment.name || '附件';
    link.click();
    return true;
  }
  const localPath = attachment?.path || attachment?.savedPath || attachment?.relativePath;
  if (!localPath || /^(?:data|https?|blob):/iu.test(localPath)) return false;
  const result = await window.api.openPath(localPath);
  return result?.ok === true || result?.success === true;
}

export const VisitAttachmentUploadDialog = {
  props: { uploadedCount: { type: Number, default: 0 } },
  emits: ['uploaded', 'close'],
  setup(props, { emit }) {
    const upload = createMobileInterop(window.api);
    const ownerKey = crypto.randomUUID();
    const dialog = ref(null), qr = ref(''), url = ref(''), error = ref('');
    let disposed = false, stop;
    onMounted(async () => {
      dialog.value?.showModal();
      stop = upload.onFileReceived(item => {
        if (disposed || item.ownerKey !== ownerKey || !item.attachmentData) return;
        const mime = attachmentTypes.get(item.name?.split('.').at(-1)?.toLowerCase());
        if (!mime) { error.value = '此文件格式请转为常用格式再上传'; return; }
        emit('uploaded', { ...item, attachmentData: undefined, relativePath: `data:${mime};base64,${item.attachmentData}` });
      });
      try {
        const session = await upload.getUploadSession({ ownerKey });
        if (disposed) return;
        url.value = session.uploadUrl;
        qr.value = session.qrDataUrl;
      } catch (cause) { if (!disposed) error.value = cause.message; }
    });
    onBeforeUnmount(() => { disposed = true; stop?.(); });
    return () => h('dialog', { ref: dialog, class: 'app-release-card', style: { padding: '0' }, 'aria-label': '手机扫码上传',
      onCancel: event => { event.preventDefault(); emit('close'); } }, [
        h('header', { class: 'app-release-header' }, [h('h3', {}, '手机扫码上传')]),
        h('div', { class: 'app-release-body' }, [
          h('p', {}, '手机与电脑连接同一局域网，扫描二维码上传佐证。单个附件最多 8 MB。'),
          qr.value ? h('img', { src: qr.value, width: 190, height: 190, alt: '手机上传二维码', style: { margin: '4px auto' } }) : null,
          url.value ? h('input', { value: url.value, readOnly: true, 'aria-label': '手机上传地址' }) : null,
          h('p', { role: 'status' }, error.value || (url.value ? `当前表单已有 ${props.uploadedCount} 个附件` : '正在获取本机上传地址…')),
        ]),
        h('footer', { class: 'app-release-footer' }, [h('button', { class: 'btn btn-primary', type: 'button', onClick: () => emit('close') }, '关闭')]),
    ]);
  },
};

export const RelatedLandDialog = {
  props: { land: { type: Object, required: true } },
  emits: ['close', 'refresh', 'openHousehold'],
  setup(props, { emit }) {
    const open = async () => {
      const query = props.land.parcelNo || props.land.parcel_code || props.land.name;
      try {
        await window.communityFoundationNavigate({ target: 'tab-land', ...(query ? { filters: { query } } : {}) });
        emit('close');
      } catch (error) { useDialogStore().notify({ type: 'error', message: error.message }); }
    };
    return () => h('div', { class: 'modal-overlay' }, [
      h('section', { class: 'modal-content', role: 'dialog', 'aria-label': '关联地块' }, [
        h('h3', {}, '关联地块'),
        h('p', {}, props.land.name || props.land.parcelName || props.land.parcelNo || '地块'),
        h('button', { class: 'btn btn-outline', type: 'button', onClick: () => emit('close') }, '关闭'),
        h('button', { class: 'btn btn-primary', type: 'button', onClick: open }, '打开土地承包确权'),
      ]),
    ]);
  },
};
