'use strict';

(function installUpdateUi() {
  const api = window.api;
  if (!api?.checkForAppUpdate || !api?.onAppUpdateStatus) return;

  function formatBytes(value) {
    if (!value) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB'];
    const index = Math.min(Math.floor(Math.log(value) / Math.log(1024)), units.length - 1);
    return `${(value / (1024 ** index)).toFixed(index ? 1 : 0)} ${units[index]}`;
  }

  function formatReleaseNotes(value) {
    const source = String(value || '').trim();
    if (!source) return '';
    const htmlEntities = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" };
    return source
      .replace(/<br\s*\/?\s*>/giu, '\n')
      .replace(/<\/(?:li|p|div|h[1-6]|ul|ol)\s*>/giu, '\n')
      .replace(/<li\b[^>]*>/giu, '• ')
      .replace(/<[^>]+>/gu, '')
      .replace(/&([a-z]+|#39);/giu, (_, name) => htmlEntities[name.toLowerCase()] || `&${name};`)
      .replace(/^#{1,6}\s*/gmu, '')
      .replace(/^\s*[-*+]\s+/gmu, '• ')
      .replace(/\n{3,}/gu, '\n\n')
      .trim();
  }

  function closeModal() {
    const modal = document.getElementById('appUpdateModal');
    if (!modal) return;
    modal.classList.add('hidden');
    modal.hidden = true;
    modal.style.display = 'none';
  }

  function ensureModal() {
    let modal = document.getElementById('appUpdateModal');
    if (modal) return modal;
    modal = document.createElement('div');
    modal.id = 'appUpdateModal';
    modal.className = 'modal-overlay hidden';
    modal.hidden = true;
    modal.innerHTML = `
      <section class="app-release-card" role="dialog" aria-modal="true" aria-labelledby="appUpdateTitle">
        <header class="app-release-header">
          <h3 id="appUpdateTitle">软件更新</h3>
          <button type="button" id="closeAppUpdateModal" aria-label="关闭更新窗口">×</button>
        </header>
        <div class="app-release-body">
          <section class="app-release-version" aria-label="版本信息">
            <div><span id="appUpdateCurrent"></span><span aria-hidden="true">→</span><strong id="appUpdateVersion"></strong></div>
            <p id="appUpdateDetails"></p>
          </section>
          <section class="app-release-notes" aria-labelledby="appUpdateNotesTitle">
            <h4 id="appUpdateNotesTitle">本次更新</h4>
            <div id="appUpdateNotes" tabindex="0"></div>
          </section>
          <p id="appUpdateMessage" role="status"></p>
          <div id="appUpdateProgressWrap" hidden>
            <progress id="appUpdateProgressBar" max="100" value="0" aria-label="下载进度"></progress>
            <p id="appUpdateProgressText"></p>
          </div>
          <p id="appUpdateError" role="alert"></p>
        </div>
        <footer class="app-release-footer">
          <button type="button" id="deferAppUpdate" class="btn btn-outline">稍后更新</button>
          <button type="button" id="downloadAppUpdate" class="btn btn-primary">立即下载并升级</button>
        </footer>
      </section>`;
    document.body.appendChild(modal);
    modal.querySelector('#closeAppUpdateModal').addEventListener('click', closeModal);
    modal.querySelector('#deferAppUpdate').addEventListener('click', closeModal);
    modal.querySelector('#downloadAppUpdate').addEventListener('click', async () => {
      const button = modal.querySelector('#downloadAppUpdate');
      setUpdating(modal, true);
      modal.querySelector('#appUpdateError').textContent = '';
      modal.querySelector('#appUpdateProgressWrap').hidden = false;
      modal.querySelector('#appUpdateMessage').textContent = '正在下载更新，完成后将自动安装并打开新版。';
      try {
        const result = await api.downloadAppUpdate();
        if (!result.ok) throw new Error(result.error || '更新失败');
      } catch (error) {
        modal.querySelector('#appUpdateError').textContent = error.message || '更新失败';
        setUpdating(modal, false);
        button.textContent = '重试更新';
      }
    });
    return modal;
  }

  function setUpdating(modal, updating) {
    for (const id of ['closeAppUpdateModal', 'deferAppUpdate', 'downloadAppUpdate']) {
      modal.querySelector('#' + id).disabled = updating;
    }
  }

  function showAvailable(status) {
    const modal = ensureModal();
    modal.querySelector('#appUpdateCurrent').textContent = status.currentVersion ? `当前 ${status.currentVersion}` : '当前版本';
    modal.querySelector('#appUpdateVersion').textContent = `新版 ${status.version}`;
    modal.querySelector('#appUpdateDetails').textContent = [
      status.source,
      status.releaseDate && `发布于 ${status.releaseDate.slice(0, 10)}`,
      status.size && `完整包 ${formatBytes(status.size)}`,
    ].filter(Boolean).join(' · ');
    modal.querySelector('#appUpdateMessage').textContent = '点击升级后，软件会自动安装并重新打开。';
    const notes = modal.querySelector('#appUpdateNotes');
    notes.replaceChildren();
    for (const line of (formatReleaseNotes(status.releaseNotes) || '这次更新未附版本说明。').split('\n')) {
      if (!line.trim()) continue;
      const row = document.createElement('p');
      row.textContent = line.trim();
      notes.appendChild(row);
    }
    modal.querySelector('#appUpdateError').textContent = '';
    modal.querySelector('#appUpdateProgressBar').value = 0;
    modal.querySelector('#appUpdateProgressText').textContent = '';
    modal.querySelector('#appUpdateProgressWrap').hidden = true;
    modal.querySelector('#downloadAppUpdate').textContent = '立即下载并升级';
    setUpdating(modal, false);
    modal.hidden = false;
    modal.classList.remove('hidden');
    modal.style.display = 'flex';
    modal.querySelector('#deferAppUpdate').focus();
  }

  function showToast(message, type = 'info') {
    if (typeof window.showToast === 'function') window.showToast(message, type);
  }

  function handleStatus(status) {
    if (status.type === 'available') return showAvailable(status);
    if (status.type === 'startup-verified') return showToast(`已更新至 ${status.currentVersion || status.version}`, 'success');
    if (status.type === 'startup-version-mismatch') return showToast('上次更新未启动目标版本，请重新检查更新。', 'warning');
    const modal = document.getElementById('appUpdateModal');
    if (status.type === 'download-mode' && modal) {
      modal.querySelector('#appUpdateMessage').textContent = status.mode === 'differential' ? '正在下载变化的文件块，完成后自动安装并打开新版。' : `${status.reason}，已切换为完整下载，完成后自动安装。`;
      return;
    }
    if (status.type === 'download-metrics' && modal) {
      modal.querySelector('#appUpdateProgressText').textContent = `实际下载 ${formatBytes(status.networkBytes)}（含块索引及重试）`;
      return;
    }
    if (status.type === 'download-progress' && modal) {
      modal.querySelector('#appUpdateProgressWrap').hidden = false;
      modal.querySelector('#appUpdateProgressBar').value = Math.max(0, Math.min(100, status.percent || 0));
      modal.querySelector('#appUpdateProgressText').textContent = `已下载 ${status.percent.toFixed(1)}% · ${formatBytes(status.transferred)} / ${formatBytes(status.total)} · ${formatBytes(status.bytesPerSecond)}/秒`;
      return;
    }
    if (status.type === 'downloaded' && modal) {
      modal.querySelector('#appUpdateMessage').textContent = '下载完成，正在静默安装并重新打开应用…';
      const button = modal.querySelector('#downloadAppUpdate');
      button.disabled = true;
      button.textContent = '正在安装';
      return;
    }
    if (status.type === 'installing' && modal) {
      modal.querySelector('#appUpdateMessage').textContent = '正在静默安装，新版将自动打开…';
      return;
    }
    if (status.type === 'installation-required') {
      showToast(status.message || '请先正确安装应用后再检查更新', 'info');
      return;
    }
    if (status.type === 'backend-unavailable') {
      showToast(status.message || '更新服务暂时不可用', 'info');
      return;
    }
    if (status.type === 'release-mismatch') {
      showToast('更新发布尚未同步完成，稍后再试。', 'info');
      return;
    }
    if (status.type === 'error' && modal && !modal.classList.contains('hidden')) {
      modal.querySelector('#appUpdateError').textContent = status.message || '更新服务暂时不可用';
      const button = modal.querySelector('#downloadAppUpdate');
      setUpdating(modal, false);
      button.textContent = '重试更新';
    }
  }

  function setManualCheckButtonState(button, checking) {
    button.disabled = checking;
    button.classList.toggle('is-checking', checking);
    button.setAttribute('aria-busy', String(checking));
    button.title = checking ? '正在检查软件新版本' : '检查软件新版本';
    button.innerHTML = `<span class="sidebar-update-btn__icon" aria-hidden="true">⟳</span><span>${checking ? '检查中' : '检查更新'}</span>`;
  }

  function addManualCheckButton() {
    if (document.getElementById('manualUpdateCheckBtn')) return;
    const row = document.querySelector('.sidebar-secondary-actions');
    if (!row) return;
    const button = document.createElement('button');
    button.id = 'manualUpdateCheckBtn';
    button.className = 'sidebar-update-btn';
    button.type = 'button';
    button.title = '检查软件新版本';
    setManualCheckButtonState(button, false);
    button.addEventListener('click', async () => {
      setManualCheckButtonState(button, true);
      try {
        const result = await api.checkForAppUpdate();
        if (result.disabled) showToast('当前为开发版，请在已安装的软件中检查更新', 'info');
        else if (result.installRequired) showToast(result.error || '请先正确安装应用后再检查更新', 'info');
        else if (result.backendUnavailable) showToast(result.error || '更新服务暂时不可用', 'info');
        else if (!result.ok) showToast(result.error || '检查更新失败', 'error');
        else if (result.pendingPackage) showToast('更新安装包尚未准备好，请稍后再试。', 'info');
        else if (result.noPackage) showToast(result.message, 'info');
        else if (!result.hasUpdate) showToast('当前已是最新版本', 'success');
      } catch (error) {
        showToast(error?.message || '检查更新失败', 'error');
      } finally {
        setManualCheckButtonState(button, false);
      }
    });
    row.appendChild(button);
  }

  function initialize() {
    api.onAppUpdateStatus(handleStatus);
    addManualCheckButton();
    // Subscribe first, then check once per desktop-window session. Reloads and
    // logout keep this marker; a new launch checks again. Installation still
    // requires the user's existing "立即更新" action.
    let alreadyChecked = false;
    try {
      alreadyChecked = sessionStorage.getItem('community-startup-update-checked') === '1';
      sessionStorage.setItem('community-startup-update-checked', '1');
    } catch { /* Restricted storage must not block the manual update flow. */ }
    if (!alreadyChecked) setTimeout(() => {
      api.checkForAppUpdate({ quiet: true }).catch(() => {});
    }, 1200);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initialize);
  else initialize();
}());
