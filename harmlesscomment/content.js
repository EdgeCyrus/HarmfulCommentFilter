(() => {
  if (window.__cleanFeedInstalledV020) return;
  window.__cleanFeedInstalledV020 = true;

  const DEFAULTS = { enabled: true, level: 'medium', snark: false, venting: false, derogatoryLabels: true, customTerms: '' };
  let settings = { ...DEFAULTS };
  const seenText = new WeakMap();
  const collapsed = new Map(); // thread element -> placeholder
  const observedRoots = new WeakSet();
  let scanTimer = 0;
  let scannedTotal = 0;
  let scanPasses = 0;

  const directInsults = [
    /傻逼|傻Ｂ|煞笔|脑残|弱智|智障|蠢货|废物|狗东西|畜生|贱人|狗杂种|垃圾人/,
    /脑子有病|有病吧|滚出去|滚开|去死|你妈的|你他妈/,
    /(?:你|楼主|博主)(?:就是|简直是|这种人是).{0,8}(?:垃圾|废物|脑残|弱智)/
  ];
  // These labels are often used as derogatory group/fan labels in B站争论语境。
  // 仅在用户开启该选项时启用，避免误伤字面讨论。
  const derogatoryLabelPatterns = [
    /孝子/,
    /龟男|龟孙|舔狗|脑补帝|洗地狗|殖人|恨国党/
  ];
  const attackPatterns = [
    /(?:看不懂|不懂|不会).{0,8}(?:就别|还来|闭嘴)/,
    /(?:你这种人|你这种|你就是).{0,12}(?:脑子|智商|人品|素质).{0,5}(?:问题|有问题)?/,
    /(?:急了|破防了).{0,8}(?:吧|了|？|\?)/,
    /(?:少在这|别在这).{0,8}(?:装|叫|吠)/
  ];
  const snarkPatterns = [/笑死你了|典中典|急急急|懂的都懂|经典受害者|经典洗地/];
  const ventPatterns = [/看着就烦|恶心死了|烦不烦啊|纯属发泄/];

  function allOpenRoots(root, callback) {
    const visit = (node) => {
      if (!node) return;
      if (node.shadowRoot && !observedRoots.has(node.shadowRoot)) callback(node.shadowRoot);
      let children;
      try { children = node.querySelectorAll ? node.querySelectorAll('*') : []; } catch (_) { children = []; }
      for (const child of children) {
        if (child.shadowRoot && !observedRoots.has(child.shadowRoot)) callback(child.shadowRoot);
      }
    };
    visit(root);
  }

  function observeRoot(root) {
    if (!root || observedRoots.has(root)) return;
    observedRoots.add(root);
    try {
      new MutationObserver(scheduleScan).observe(root, { childList: true, subtree: true, characterData: true });
    } catch (_) {}
    allOpenRoots(root, observeRoot);
  }

  function getThreadText(thread) {
    const threadRoot = thread.shadowRoot;
    if (!threadRoot) return '';
    const comment = threadRoot.querySelector('bili-comment-renderer');
    const commentRoot = comment?.shadowRoot;
    if (!commentRoot) return '';
    const richText = commentRoot.querySelector('#content bili-rich-text');
    const richRoot = richText?.shadowRoot;
    const body = richRoot?.querySelector('#contents');
    return (body?.innerText || body?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 2000);
  }

  function classify(text) {
    if (!text || text.length < 2) return null;
    if (directInsults.some((r) => r.test(text))) return '明显辱骂 / 人身攻击';
    if (settings.derogatoryLabels && derogatoryLabelPatterns.some((r) => r.test(text))) return '疑似贬损标签（如孝子、龟男）';
    const customTerms = String(settings.customTerms || '').split(/[\n,，、]/).map(x => x.trim()).filter(x => x.length >= 2);
    if (customTerms.some(term => text.toLowerCase().includes(term.toLowerCase()))) return '命中自定义屏蔽词';
    if (settings.level !== 'low' && attackPatterns.some((r) => r.test(text))) return '疑似攻击性表达';
    if (settings.snark && snarkPatterns.some((r) => r.test(text))) return '疑似嘲讽表达';
    if (settings.venting && ventPatterns.some((r) => r.test(text))) return '情绪宣泄';
    return null;
  }

  function collapseThread(thread, reason) {
    if (collapsed.has(thread)) return;
    const placeholder = document.createElement('div');
    placeholder.className = 'cf-placeholder';
    const label = document.createElement('span');
    label.textContent = `🧹 已折叠一条评论｜${reason}`;
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = '仍然查看';
    button.addEventListener('click', () => {
      thread.style.removeProperty('display');
      placeholder.remove();
      collapsed.delete(thread);
      seenText.set(thread, '__manual_show__');
      updateStatus();
    });
    placeholder.append(label, button);
    thread.before(placeholder);
    thread.style.setProperty('display', 'none', 'important');
    collapsed.set(thread, placeholder);
  }

  function restoreAll() {
    for (const [thread, placeholder] of collapsed) {
      thread.style.removeProperty('display');
      placeholder.remove();
    }
    collapsed.clear();
  }

  function findThreads() {
    const result = new Set();
    const comments = document.querySelectorAll('bili-comments');
    comments.forEach((host) => {
      const root = host.shadowRoot;
      if (!root) return;
      root.querySelectorAll('#contents #feed bili-comment-thread-renderer').forEach((thread) => result.add(thread));
    });
    return [...result];
  }

  function updateStatus() {
    let badge = document.getElementById('cleanfeed-status');
    if (!badge) {
      badge = document.createElement('div');
      badge.id = 'cleanfeed-status';
      badge.setAttribute('role', 'status');
      document.documentElement.appendChild(badge);
    }
    badge.textContent = settings.enabled
      ? `清净 0.2.1 · 本轮 ${scanPasses} · 已识别 ${scannedTotal} · 折叠 ${collapsed.size}`
      : '清净已暂停';
  }

  function scan() {
    if (!settings.enabled) { updateStatus(); return; }
    const threads = findThreads();
    for (const thread of threads) {
      observeRoot(thread.shadowRoot);
      const comment = thread.shadowRoot?.querySelector('bili-comment-renderer');
      observeRoot(comment?.shadowRoot);
      const rich = comment?.shadowRoot?.querySelector('#content bili-rich-text');
      observeRoot(rich?.shadowRoot);
      const text = getThreadText(thread);
      if (!text) continue; // component may not have hydrated yet
      const previous = seenText.get(thread);
      if (previous === text || previous === '__manual_show__') continue;
      seenText.set(thread, text);
      scannedTotal++;
      const reason = classify(text);
      if (reason) collapseThread(thread, reason);
    }
    scanPasses++;
    updateStatus();
  }

  function scheduleScan() {
    clearTimeout(scanTimer);
    scanTimer = setTimeout(scan, 180);
  }

  chrome.storage.sync.get(DEFAULTS, (stored) => {
    settings = { ...DEFAULTS, ...stored };
    observeRoot(document);
    scan();
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'sync') return;
    for (const [key, value] of Object.entries(changes)) settings[key] = value.newValue;
    if (!settings.enabled) restoreAll();
    else {
      restoreAll();
      // Re-evaluate existing comments against the updated settings.
      findThreads().forEach((thread) => seenText.delete(thread));
      scan();
    }
    updateStatus();
  });

  // Bilibili mounts the custom element and its nested open shadow roots lazily.
  observeRoot(document);
  setTimeout(scan, 800);
  setTimeout(scan, 2200);
  setTimeout(scan, 5000);
})();
