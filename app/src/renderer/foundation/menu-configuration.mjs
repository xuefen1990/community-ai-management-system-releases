const CONFIG_KEY = 'cwt_menu_visibility_config';

// Default presentation only; stable keys, routes and saved aliases stay intact.
const DEFAULT_LABELS = { personnel: '居民档案', 'visit-records': '诉求与巡查' };
const withDefaultLabel = menu => DEFAULT_LABELS[menu.key]
  ? { ...menu, label: DEFAULT_LABELS[menu.key] }
  : menu;

const MENU_GROUPS = [
  { label: '常用', keys: ['overview', 'statistics'] },
  { label: '居民服务', keys: ['personnel', 'community-housing', 'property-management', 'party', 'visit-records', 'village-map'] },
  { label: '办公文书', keys: ['document-drafting', 'meetings', 'certificate-management', 'documents'] },
  { label: '资金土地', keys: ['contract-fees', 'finance', 'land'] },
  { label: '值班事项', keys: ['village-duty', 'work-management', 'custom-ledgers'] },
  { label: '智能与系统', keys: ['ai-assistant-records', 'settings'] },
];
const DEFAULT_MENU_KEYS = MENU_GROUPS.flatMap(group => group.keys);

export function menuGroupLabel(key) {
  const label = MENU_GROUPS.find(group => group.keys.includes(key))?.label || '';
  return globalThis.CommunityWorkModeUi?.text(label) ?? label;
}

export function orderDefaultMenus(menus) {
  const position = new Map(DEFAULT_MENU_KEYS.map((key, index) => [key, index]));
  return [...menus].sort((a, b) =>
    (position.get(a.key) ?? DEFAULT_MENU_KEYS.length) - (position.get(b.key) ?? DEFAULT_MENU_KEYS.length)
    || menus.indexOf(a) - menus.indexOf(b)).map(withDefaultLabel);
}

export function readMenuConfiguration() {
  try {
    const value = JSON.parse(localStorage.getItem(CONFIG_KEY) || '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}

export function sortMenuItems(menus, config = {}, defaults = menus) {
  const defaultPosition = new Map(defaults.map((menu, index) => [menu.key, index]));
  return [...menus].sort((a, b) => {
    const originalA = defaultPosition.get(a.key) ?? menus.indexOf(a);
    const originalB = defaultPosition.get(b.key) ?? menus.indexOf(b);
    const positionA = Number(config[a.key]?.order);
    const positionB = Number(config[b.key]?.order);
    const rankA = Number.isInteger(positionA) && positionA > 0 ? positionA : originalA + 1;
    const rankB = Number.isInteger(positionB) && positionB > 0 ? positionB : originalB + 1;
    return rankA - rankB || originalA - originalB;
  }).map(withDefaultLabel);
}

export function moveMenuRow(rows, key, target) {
  const from = rows.findIndex(row => row.key === key);
  const position = Number(target);
  if (from < 0 || !Number.isInteger(position) || position < 1 || position > rows.length) return rows;
  const reordered = rows.slice();
  const [row] = reordered.splice(from, 1);
  reordered.splice(position - 1, 0, row);
  return reordered.map((item, index) => ({ ...item, order: index + 1 }));
}

export function menuRows(menus, config = {}) {
  return menus.map((menu, index) => ({
    key: menu.key,
    label: DEFAULT_LABELS[menu.key] || menu.label,
    svgContent: menu.svgContent,
    icon: menu.icon,
    visible: globalThis.CommunityWorkModeUi?.menuVisible(menu.key, config[menu.key]?.visible)
      ?? (menu.key === 'settings' || config[menu.key]?.visible !== false),
    customAlias: config[menu.key]?.customAlias || '',
    order: index + 1,
  }));
}

export function menuConfigFromRows(rows) {
  return Object.fromEntries(rows.map((row, index) => [row.key, {
    visible: row.key === 'settings' || row.visible,
    customAlias: row.customAlias.trim(),
    order: index + 1,
  }]));
}
