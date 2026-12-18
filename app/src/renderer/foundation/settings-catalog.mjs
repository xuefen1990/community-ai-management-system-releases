// Keep existing tab IDs so direct links from the desktop and older clients still work.
export const sections = [
  ['常规与外观', [
    ['basic','单位信息','社区 村庄 名称 水印 基础设置'],
    ['mode','工作模式','村委 居委会 切换社区模式'],
    ['appearance','主题与字号','换肤 皮肤 深色 关怀 字体 大字'],
    ['menu','个人菜单','排序 左侧 导航 别名 隐藏 显示 菜单设置'],
  ]],
  ['设备互联', [
    ['lan','电脑共享','局域网 主电脑 连接 IP 电脑配对 扫描'],
    ['mobile','手机互联','手机配对 二维码 扫码 微信 安卓 已配对 同步 冲突 待处理 解绑'],
    ['transfer','临时传文件','手机上传 照片 扫码 文件传输'],
  ]],
  ['账号与权限', [
    ['account','我的账号','授权 登录 退出'],
    ['members','成员权限','子账号 新增成员 账号授权 密码 停用'],
    ['cadres','干部名册','摸底干部 关联档案 开通账号'],
  ]],
  ['业务配置', [
    ['dictionary','字典管理','小组 户主关系 土地 地块 电子档案 值班'],
    ['special','专项标签','专项类别 人员 扩展字段'],
    ['naming','归档命名','文件 自动命名 证件号'],
    ['map','地图服务','天地图 服务密钥 大屏定位 比例尺 村界 社区边界'],
  ]],
  ['AI 助理', [['ai-assistant','AI 服务','智能助理 模型 测试连接 在线 本机 密钥 API 图片识别 GGUF']]],
  ['数据与维护', [
    ['backup','备份与恢复','数据 存储位置 迁移 目录 附件'],
    ['updates','版本与更新','软件升级 检查更新 导入局域网更新包 更新历史 Windows Mac'],
    ['logs','操作日志','审计记录 变更 导出 筛选'],
  ]],
];
export function catalogFor(member) {
  const admin = new Set(['members','cadres']);
  return sections.map(([name,items]) => [name,items.filter(([id]) => !member || !admin.has(id))]);
}
export function searchSettings(groups, input) {
  const normalize = value => value.toLowerCase().replace(/\s/g,'');
  const query = normalize(input);
  if (!query) return [];
  return groups.flatMap(([name,items]) => items.map(([id,label,words])=>({name,id,label,words})))
    .filter(item => normalize(item.name+item.label+item.words).includes(query))
    .sort((a,b) => Number(normalize(b.label).includes(query))-Number(normalize(a.label).includes(query)));
}
