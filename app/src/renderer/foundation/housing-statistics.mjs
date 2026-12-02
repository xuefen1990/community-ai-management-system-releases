import { createElementVNode as h, createVNode, onBeforeUnmount, ref, reference297StatisticsBindings, router, watch } from './vendor/assets/foundation-runtime.mjs';
import { requestBusiness, statisticsIdentity } from './map-statistics-api.mjs';

const { vr: EmptyState } = reference297StatisticsBindings;
const number = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });
const fmt = value => number.format(value);
const rate = (part, total) => total > 0 ? Math.round(part / total * 100) : 0;
const percent = (part, total) => rate(part, total) + '%';
const strong = value => h('strong', null, typeof value === 'number' ? fmt(value) : value);
const propertyLabels = { residential: '住宅', shop: '商铺', mixed: '住商混合', office: '办公', warehouse: '仓储', garage: '车库', other: '其他' };
const useLabels = {
  self_occupied: '自住', rented: '出租', partly_rented: '部分出租', vacant: '空置', shop: '经营商铺', other: '其他',
};
const leaseLabels = { overdue: '已到期', month: '30 天内', quarter: '31–90 天', halfYear: '91–180 天', later: '180 天以上', unknown: '未填到期日' };

function openHousing(filter) {
  return router.push({ path: '/community-housing', query: filter ? { filter } : {} });
}

function metricCards(stats) {
  const t = stats.totals;
  const overview = stats.overview;
  const due = overview.leasesDueWithin45Days;
  const cards = [
    { title: '实有房屋与建筑面积', tone: 'emerald', badge: `${fmt(overview.siteCount)} 小区 · ${fmt(overview.buildingCount)} 栋`,
      value: t.propertyCount, unit: '套',
      detail: ['总建筑面积 ', strong(t.area), ' ㎡ · 平均 ', strong(overview.areaCount ? t.area / overview.areaCount : 0), ' ㎡/套'] },
    { title: '房屋入住与空置率', tone: 'blue', badge: `空置 ${percent(t.vacant, t.propertyCount)}`,
      value: rate(t.propertyCount - t.vacant, t.propertyCount), unit: '% 入住',
      detail: ['自住 ', strong(stats.useStatus.self_occupied), ' · 出租 ', strong(t.rented), ' · 空置 ', strong(t.vacant)] },
    { title: '出租屋与在期租约', tone: due ? 'amber' : 'emerald', badge: due ? `临期/超期 ${fmt(due)}` : '租约稳定',
      value: t.rented, unit: `套 / ${fmt(t.activeLeases)} 份租约`, filter: 'rented',
      detail: ['出租占比 ', strong(percent(t.rented, t.propertyCount)), ' · 45天内到期/超期 ', strong(due), ' 份'] },
    { title: '三小场所与经营商铺', tone: 'purple', badge: '专项监管',
      value: t.threeSmall, unit: `家三小 / ${fmt(t.shops)} 商铺`, filter: 'three_small',
      detail: ['三小占商铺比例 ', strong(percent(t.threeSmall, t.shops))] },
    { title: '以房管人与巡查隐患', tone: overview.roomsWithPending ? 'danger' : 'emerald',
      badge: overview.roomsWithPending ? `待处理 ${fmt(t.pending)} 项` : '无待办隐患',
      value: rate(t.linkedRooms, t.propertyCount), unit: '% 已绑人员', filter: 'pending_rectification',
      detail: ['已绑 ', strong(t.linkedRooms), ` 套 (${fmt(t.linkedPeople)} 人) · 涉隐患 `, strong(overview.roomsWithPending), ' 套'] },
  ];
  return h('div', { class: 'housing-stat-metrics' }, cards.map(card =>
    h('button', { type: 'button', class: `housing-stat-card housing-stat-metric tone-${card.tone}`, key: card.title, onClick: () => openHousing(card.filter) }, [
      h('span', { class: 'housing-stat-metric-top' }, [
        h('span', { class: 'housing-stat-metric-title' }, card.title),
        h('span', { class: 'housing-stat-badge' }, card.badge),
      ]),
      h('span', { class: 'housing-stat-value' }, [strong(card.value), h('span', null, card.unit)]),
      h('span', { class: 'housing-stat-metric-detail' }, card.detail),
    ]),
  ));
}

function distribution(title, entries, emptyText) {
  const total = entries.reduce((sum, [, value]) => sum + value, 0);
  return h('section', { class: 'housing-stat-card housing-stat-distribution' }, [
    h('h4', null, title),
    total ? h('ul', null, entries.map(([label, value]) => h('li', { key: label }, [
      h('span', null, label),
      h('span', { class: 'housing-stat-track', 'aria-hidden': 'true' }, [
        h('span', { style: { inlineSize: percent(value, total) } }),
      ]),
      h('strong', null, fmt(value)),
    ]))) : h('p', { class: 'housing-stat-empty' }, emptyText),
  ]);
}

function siteTable(sites, search) {
  const query = search.value.trim().toLocaleLowerCase();
  const visible = sites.filter(site => site.name.toLocaleLowerCase().includes(query));
  const columns = [
    ['小区名称', 'name'], ['楼栋数', 'buildingCount'], ['总套数', 'propertyCount'], ['总面积（㎡）', 'area'], ['空置', 'vacant'], ['出租', 'rented'],
    ['经营房屋', 'shops'], ['三小场所', 'threeSmall'], ['在期租约', 'activeLeases'], ['关联住户的房屋', 'linkedRooms'],
    ['巡查', 'inspections'], ['待整改', 'pending'],
  ];
  return h('section', { class: 'housing-stat-card housing-stat-sites' }, [
    h('header', { class: 'housing-stat-table-header' }, [
      h('h4', { id: 'housing-stats-sites-title' }, '各小区房屋与场所汇总对比'),
      h('input', { type: 'search', 'aria-label': '搜索小区名称', placeholder: '搜索小区名称', value: search.value,
        onInput: event => { search.value = event.target.value; } }),
    ]),
    visible.length ? h('div', { class: 'housing-stat-table-scroll' }, [
      h('table', { 'aria-labelledby': 'housing-stats-sites-title' }, [
        h('thead', null, [h('tr', null, columns.map(([label]) => h('th', { scope: 'col' }, label)))]),
        h('tbody', null, visible.map(site => h('tr', { key: site.id }, [
          h('th', { scope: 'row' }, site.name),
          ...columns.slice(1).map(([, key]) => h('td', null, fmt(site[key]))),
        ]))),
      ]),
    ]) : h('p', { class: 'housing-stat-empty' }, '没有符合条件的小区'),
  ]);
}

export const HousingStatistics = {
  props: { profile: { type: Object, required: true }, year: { type: String, default: '' } },
  setup(props) {
    const data = ref(null);
    const error = ref('');
    const search = ref('');
    let sequence = 0;
    async function load() {
      const current = ++sequence;
      data.value = null;
      error.value = '';
      try {
        const identity = await statisticsIdentity();
        const year = props.year || 'all';
        const next = await requestBusiness({ path: `/api/v3/community-housing/statistics?year=${encodeURIComponent(year)}` });
        if (current !== sequence) return;
        const latestIdentity = await statisticsIdentity();
        if (current !== sequence) return;
        if (identity !== latestIdentity) throw Error('账号已切换');
        data.value = next;
      } catch (failure) {
        if (current !== sequence) return;
        error.value = failure.code === 'FORBIDDEN' ? '当前账号无权查看房屋与场所统计。' : '房屋与场所统计加载失败。';
      }
    }
    watch([() => props.profile, () => props.year], load, { immediate: true });
    onBeforeUnmount(() => { sequence++; });

    return () => {
      const stats = data.value;
      let body;
      if (stats) {
        body = [metricCards(stats)];
        if (props.year) body.push(h('p', { class: 'housing-stat-year' }, `巡查按 ${props.year} 年统计，房屋和租约显示当前登记情况。`));
        if (!stats.totals.propertyCount) body.push(createVNode(EmptyState, { class: 'housing-stat-placeholder', imageSize: 160 }, {
          description: () => h('p', { class: 'housing-stat-placeholder-text' }, [
            '暂无社区房屋数据，请先在「',
            h('button', { type: 'button', class: 'housing-stat-placeholder-link', onClick: () => openHousing() }, '房屋管理'),
            '」中录入小区、楼栋与房屋',
          ]),
        }));
        else body.push(
          h('div', { class: 'housing-stat-charts' }, [
            distribution('房屋用途分布', stats.propertyTypes.map(([key, value]) => [Object.hasOwn(propertyLabels, key) ? propertyLabels[key] : key, value]), '暂无房屋登记'),
            distribution('房屋使用状态分布', Object.entries(useLabels).map(([key, label]) => [label, stats.useStatus[key]]), '暂无房屋登记'),
            distribution('三小场所类别分布', stats.threeSmallTypes, '暂无三小场所登记'),
            distribution('租约到期时间分布', Object.entries(leaseLabels).map(([key, label]) => [label, stats.leaseExpiry[key]]), '暂无租约登记'),
          ]),
          siteTable(stats.sites, search),
        );
      } else {
        body = [h('div', { class: 'housing-stat-card housing-stat-message', role: error.value ? 'alert' : 'status' }, [
          h('p', null, error.value || '正在加载房屋与场所统计…'),
          ...(error.value ? [h('button', { type: 'button', class: 'housing-stat-button', onClick: load }, '重新加载')] : []),
        ])];
      }
      return h('section', { class: 'housing-statistics', 'aria-label': '房屋与场所', 'data-testid': 'housing-statistics' }, body);
    };
  },
};
