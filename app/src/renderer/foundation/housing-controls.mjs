import { createVNode as h, onMounted, ref } from './vendor/assets/foundation-runtime.mjs';

const option = (value, label) => h('option', { value }, label);
const button = (label, action, { primary = false, disabled = false, danger = false } = {}) => h('button', {
  type: 'button', class: ['btn', primary ? 'btn-primary' : 'btn-outline', { 'btn-danger': danger }], disabled, onClick: action,
}, label);
const label = (name, control) => h('label', { class: 'housing-field' }, [h('span', {}, name), control]);
const select = (value, change, choices) => h('select', { value, onChange: event => change(event.target.value) }, choices.map(([key, name]) => option(key, name)));
const input = (value, change, props = {}) => h('input', { value, ...props, onInput: event => change(event.target.value) });
function table(headers, data, key) {
  const amounts = headers.map(title => /（元）$/u.test(title) ? 'property-amount-cell' : undefined);
  return h('div', { class: 'housing-table-scroll', key }, [h('table', {}, [
    h('thead', {}, [h('tr', {}, headers.map((title, index) => h('th', { scope: 'col', class: amounts[index] }, title)))]),
    h('tbody', {}, data.map(row => h('tr', {}, row.map((cell, index) => h('td', { class: amounts[index] }, Array.isArray(cell) ? cell : [cell]))))),
  ])]);
}

export function propertyPager(total, current, change, unit = '条') {
  const count = Math.ceil(total / 50);
  return h('div', { class: 'property-pager' }, [
    h('span', { role: 'status' }, '共 ' + total + ' ' + unit),
    count > 1 && [
      button('上一页', () => change(current - 1), { disabled: current <= 1 }),
      h('span', {}, current + ' / ' + count),
      button('下一页', () => change(current + 1), { disabled: current >= count }),
    ],
  ]);
}

function pages(total, current) {
  const count = Math.max(1, Math.ceil(total / 50));
  if (count === 1) return null;
  return h('div', { class: 'housing-form-row' }, [
    button('上一页', () => { current.value--; }, { disabled: current.value <= 1 }),
    h('span', {}, current.value + ' / ' + count),
    button('下一页', () => { current.value++; }, { disabled: current.value >= count }),
  ]);
}

const pageOf = (items, page) => items.slice((page - 1) * 50, page * 50);
function statusTask() {
  const busy = ref(false), error = ref(''), notice = ref('');
  const run = async handler => {
    if (busy.value) return;
    busy.value = true; error.value = ''; notice.value = '';
    try { return await handler(); }
    catch (cause) { error.value = cause.message; }
    finally { busy.value = false; }
  };
  return { busy, error, notice, run,
    feedback: () => [error.value && h('p', { class: 'housing-error', role: 'alert' }, error.value),
      notice.value && h('p', { role: 'status' }, notice.value), busy.value && h('p', { role: 'status' }, '正在处理…')] };
}

function modal(title, close, render, footer) {
  const dialog = ref(null);
  onMounted(() => dialog.value?.showModal());
  return () => h('dialog', { ref: dialog, class: ['housing-workbench-dialog', footer && 'housing-import-dialog'], 'aria-label': title,
    onCancel: event => { event.preventDefault(); close(); } }, [
    h('header', { class: 'housing-dialog-heading' }, [h('h2', {}, title), footer
      ? h('button', { type: 'button', class: 'housing-import-close', 'aria-label': '关闭', onClick: close }, '×')
      : button('关闭', close)]),
    footer ? h('div', { class: 'housing-import-content' }, render()) : render(),
    footer && h('footer', { class: 'housing-import-actions' }, footer()),
  ]);
}

export { modal, button, label, select, input, table, pages, pageOf, statusTask };
