const defaults = { enabled: true, level: 'medium', snark: false, venting: false, derogatoryLabels: true, customTerms: '' };
const ids = ['enabled', 'level', 'snark', 'venting', 'derogatoryLabels', 'customTerms'];

function readControl(id, value) {
  const el = document.getElementById(id);
  if (!el) return; // 避免界面控件缺失时弹出页崩溃
  if (el.type === 'checkbox') el.checked = !!value;
  else el.value = value ?? '';
}

chrome.storage.sync.get(defaults, (settings) => {
  for (const id of ids) readControl(id, settings[id]);
});

document.getElementById('save')?.addEventListener('click', () => {
  const settings = {};
  for (const id of ids) {
    const el = document.getElementById(id);
    if (!el) continue;
    settings[id] = el.type === 'checkbox' ? el.checked : el.value;
  }
  chrome.storage.sync.set(settings, () => {
    const button = document.getElementById('save');
    if (!button) return;
    button.textContent = '已保存 ✓';
    setTimeout(() => button.textContent = '保存设置', 1000);
  });
});
