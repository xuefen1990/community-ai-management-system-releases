export function printPropertyTable(title, subtitle, tables) {
  const frame = document.createElement('iframe');
  frame.title = title;
  frame.style.cssText = 'position:fixed;bottom:0;right:0;width:1px;height:1px;border:0';
  document.body.append(frame);
  const page = frame.contentDocument;
  function add(parent, tag, text) {
    const node = page.createElement(tag);
    if (text !== undefined) node.textContent = text;
    parent.append(node);
    return node;
  }
  add(page.head, 'title', title);
  add(page.head, 'style', 'body{font:14px system-ui;margin:30px;color:#172337}table{border-collapse:collapse;width:100%;margin:20px 0}td,th{border:1px solid #778497;padding:8px 10px;text-align:left}h1{font-size:23px}');
  add(page.body, 'h1', title);
  add(page.body, 'p', subtitle);
  for (const rows of tables) {
    const grid = add(page.body, 'table');
    rows.forEach((cells, index) => {
      const line = add(grid, 'tr');
      cells.forEach(cell => add(line, index ? 'td' : 'th', cell));
    });
  }
  try { frame.contentWindow.print(); } finally { setTimeout(() => frame.remove(), 1000); }
}
