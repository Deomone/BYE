(() => {
  'use strict';

  const MAX_VISIBLE_TOASTS = 3;
  const MAX_UPLOAD_BYTES = 45 * 1024 * 1024;
  const TOAST_HOST_ID = 'bye-upload-notifications';

  const SITE_CONFIGS = {
    twitch: {
      label: 'Chat',
      selectors: [
        '[data-a-target="chat-input"]',
        '[data-a-target="chat-input-text"]',
        '.chat-wysiwyg-input__editor',
        '[data-test-selector="chat-input"]',
        '.chat-input__textarea',
        '.chat-input',
        '.seventv-chat-input',
        '[data-seventv-chat-input]'
      ].join(', ')
    },
    youtube: {
      label: 'Comment box',
      selectors: [
        'ytd-commentbox',
        'ytd-comment-simplebox-renderer',
        'ytd-comment-dialog-renderer',
        'ytd-comments',
        'ytm-comment-box',
        'ytm-comment-simplebox-renderer',
        'ytm-comment-thread-renderer',
        'ytcp-commentbox',
        'ytcp-comment-textbox',
        'ytcp-comment-reply-dialog',
        'ytcp-comments-section',
        '.comment-simplebox-input'
      ].join(', ')
    },
    kick: {
      label: 'Chat',
      selectors: [
        '[data-testid="chat-input"]',
        '#message-input',
        '.editor-input',
        '[data-chat-entry]',
        '#chatroom-footer',
        '#chatroom',
        '[data-testid="chatroom"]',
        '.chat-input'
      ].join(', ')
    }
  };

  const currentSite = detectSite(window.location.hostname);
  if (!currentSite) return;
  const siteConfig = SITE_CONFIGS[currentSite];

  const IMAGE_EXT_REGEX = /\.(png|apng|jpe?g|gif|webp|avif|bmp|svg|tiff?|ico)$/i;
  const ZERO_WIDTH_REGEX = /[\u200B\u200C\u200D\uFEFF]/g;

  const syntheticEvents = new WeakSet();
  let settings = null;
  let toastHost = null;
  let toastContainer = null;
  let activeToasts = [];

  function applySettings(value) {
    settings = normalizeSettings(value);
    if (toastContainer) applyThemeCss(settings.theme, toastContainer);
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[STORAGE_KEY_SETTINGS]) {
      applySettings(changes[STORAGE_KEY_SETTINGS].newValue);
    }
  });
  chrome.storage.local.get(STORAGE_KEY_SETTINGS).then(result => {
    if (!settings) applySettings(result[STORAGE_KEY_SETTINGS]);
  });

  function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function countOccurrences(haystack, needle) {
    if (!needle) return 0;
    let count = 0;
    let pos = 0;
    while ((pos = haystack.indexOf(needle, pos)) !== -1) {
      count += 1;
      pos += needle.length;
    }
    return count;
  }

  function isElement(node) {
    return node && node.nodeType === Node.ELEMENT_NODE;
  }

  function isEditableElement(el) {
    if (!isElement(el)) return false;
    if (el.tagName === 'TEXTAREA') {
      return !el.disabled && !el.readOnly;
    }
    const contentEditableAttr = el.getAttribute('contenteditable');
    if (
      contentEditableAttr === 'true' ||
      contentEditableAttr === '' ||
      contentEditableAttr === 'plaintext-only'
    ) {
      return true;
    }
    return (
      el.getAttribute('data-slate-editor') === 'true' ||
      el.getAttribute('data-lexical-editor') === 'true'
    );
  }

  function findChatInput(event) {
    const path = typeof event.composedPath === 'function'
      ? event.composedPath()
      : (event.target ? [event.target] : []);

    let candidate = null;
    for (const node of path) {
      if (!isElement(node)) continue;
      if (isEditableElement(node)) {
        candidate = node;
        break;
      }
    }

    if (!candidate) {
      const active = document.activeElement;
      if (isEditableElement(active)) {
        candidate = active;
      }
    }

    if (!candidate) return null;

    if (candidate.matches(siteConfig.selectors)) {
      return candidate;
    }
    if (candidate.closest(siteConfig.selectors)) {
      return candidate;
    }

    for (const node of path) {
      if (!isElement(node)) continue;
      if (node.matches(siteConfig.selectors)) {
        return candidate;
      }
    }

    return null;
  }

  function inferImageMime(file) {
    if (file.type && file.type.startsWith('image/')) {
      return file.type;
    }
    const match = (file.name || '').toLowerCase().match(IMAGE_EXT_REGEX);
    if (!match) return '';
    const ext = match[1];
    if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
    if (ext === 'tif' || ext === 'tiff') return 'image/tiff';
    if (ext === 'svg') return 'image/svg+xml';
    if (ext === 'ico') return 'image/x-icon';
    return `image/${ext}`;
  }

  function isStandaloneImageHtml(html) {
    if (!html || !/<img\b/i.test(html)) return false;
    try {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const body = doc.body;
      if (!body) return false;
      const imgs = body.querySelectorAll('img');
      if (imgs.length === 0) return false;
      if (body.querySelector('table, tr, td, th')) return false;
      const text = (body.textContent || '').replace(ZERO_WIDTH_REGEX, '').trim();
      return text.length === 0;
    } catch {
      return false;
    }
  }

  function extractClipboardImages(clipboardData) {
    if (!clipboardData) return [];

    const images = [];
    if (clipboardData.items && clipboardData.items.length > 0) {
      for (const item of clipboardData.items) {
        if (item.kind !== 'file') continue;
        const file = item.getAsFile();
        if (!file || file.size <= 0) continue;
        const mimeType = inferImageMime(file);
        if (mimeType) {
          images.push({ file, mimeType });
        }
      }
    }

    if (images.length === 0 && clipboardData.files && clipboardData.files.length > 0) {
      for (const file of clipboardData.files) {
        if (!file || file.size <= 0) continue;
        const mimeType = inferImageMime(file);
        if (mimeType) {
          images.push({ file, mimeType });
        }
      }
    }

    if (images.length === 0) return [];

    const plainText = (clipboardData.getData('text/plain') || '').trim();
    if (!plainText) {
      return images;
    }

    const htmlText = clipboardData.getData('text/html') || '';
    if (isStandaloneImageHtml(htmlText)) {
      return images;
    }

    if (
      images.length === 1 &&
      images[0].file.name &&
      plainText === images[0].file.name &&
      !/^image\.[a-z0-9]+$/i.test(images[0].file.name)
    ) {
      return images;
    }

    return [];
  }

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Failed to read image from clipboard.'));
      reader.readAsDataURL(file);
    });
  }

  function sendRuntimeMessage(payload) {
    return new Promise((resolve, reject) => {
      if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.id) {
        reject(new Error('Extension was reloaded — refresh this tab.'));
        return;
      }
      try {
        chrome.runtime.sendMessage(payload, (response) => {
          const lastError = chrome.runtime.lastError;
          if (lastError) {
            const msg = lastError.message || 'Could not communicate with extension.';
            if (/context invalidated/i.test(msg)) {
              reject(new Error('Extension was reloaded — refresh this tab.'));
            } else {
              reject(new Error(msg));
            }
            return;
          }
          resolve(response);
        });
      } catch (err) {
        const msg = err && err.message ? err.message : 'Extension error.';
        if (/context invalidated/i.test(msg)) {
          reject(new Error('Extension was reloaded — refresh this tab.'));
        } else {
          reject(new Error(msg));
        }
      }
    });
  }

  function isInsidePlaceholder(node, root) {
    let cur = node.nodeType === Node.TEXT_NODE ? node.parentElement : node;
    while (cur && cur !== root) {
      if (
        cur.getAttribute('data-slate-placeholder') === 'true' ||
        cur.getAttribute('aria-hidden') === 'true'
      ) {
        return true;
      }
      cur = cur.parentElement;
    }
    return false;
  }

  function getEditorText(editor) {
    if (editor.tagName === 'TEXTAREA' || editor.tagName === 'INPUT') {
      return editor.value || '';
    }
    const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (isInsidePlaceholder(node, editor)) {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    let text = '';
    let current;
    while ((current = walker.nextNode())) {
      text += current.nodeValue || '';
    }
    return text.replace(ZERO_WIDTH_REGEX, '');
  }

  function getAdjacentCharsInEditable(editor) {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return { prev: '', next: '' };
    const range = sel.getRangeAt(0);
    if (!editor.contains(range.startContainer) || !editor.contains(range.endContainer)) {
      return { prev: '', next: '' };
    }

    const extractCleanText = (node, startSlice, endSlice) => {
      let val = node.nodeValue || '';
      if (typeof startSlice === 'number' || typeof endSlice === 'number') {
        val = val.slice(startSlice || 0, endSlice);
      }
      return val.replace(ZERO_WIDTH_REGEX, '');
    };

    const getEdgeChar = (isBefore) => {
      const targetContainer = isBefore ? range.startContainer : range.endContainer;
      const targetOffset = isBefore ? range.startOffset : range.endOffset;

      if (targetContainer.nodeType === Node.TEXT_NODE && !isInsidePlaceholder(targetContainer, editor)) {
        const segment = isBefore
          ? extractCleanText(targetContainer, 0, targetOffset)
          : extractCleanText(targetContainer, targetOffset);
        if (segment.length > 0) {
          return isBefore ? segment[segment.length - 1] : segment[0];
        }
      }

      const edgeRange = document.createRange();
      edgeRange.selectNodeContents(editor);
      if (isBefore) {
        edgeRange.setEnd(targetContainer, targetOffset);
      } else {
        edgeRange.setStart(targetContainer, targetOffset);
      }

      const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          if (isInsidePlaceholder(node, editor)) return NodeFilter.FILTER_REJECT;
          if (!edgeRange.intersectsNode(node)) return NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_ACCEPT;
        }
      });

      const nodes = [];
      let current;
      while ((current = walker.nextNode())) {
        nodes.push(current);
      }

      if (isBefore) {
        for (let i = nodes.length - 1; i >= 0; i--) {
          const n = nodes[i];
          const text = n === targetContainer
            ? extractCleanText(n, 0, targetOffset)
            : extractCleanText(n);
          if (text.length > 0) return text[text.length - 1];
        }
      } else {
        for (let i = 0; i < nodes.length; i++) {
          const n = nodes[i];
          const text = n === targetContainer
            ? extractCleanText(n, targetOffset)
            : extractCleanText(n);
          if (text.length > 0) return text[0];
        }
      }
      return '';
    };

    return {
      prev: getEdgeChar(true),
      next: getEdgeChar(false)
    };
  }

  function applyAutoSpace(editor, rawText) {
    if (!settings.autoSpace) return rawText;

    let prev = '';
    let next = '';

    if (editor.tagName === 'TEXTAREA' || editor.tagName === 'INPUT') {
      const val = editor.value || '';
      const start = typeof editor.selectionStart === 'number' ? editor.selectionStart : val.length;
      const end = typeof editor.selectionEnd === 'number' ? editor.selectionEnd : val.length;
      prev = start > 0 ? val[start - 1] : '';
      next = end < val.length ? val[end] : '';
    } else {
      const adj = getAdjacentCharsInEditable(editor);
      prev = adj.prev;
      next = adj.next;
    }

    const prefix = prev && !/\s/.test(prev) ? ' ' : '';
    const suffix = next && !/\s/.test(next) ? ' ' : '';
    return `${prefix}${rawText}${suffix}`;
  }

  function ensureCaretInEditable(editor) {
    const sel = window.getSelection();
    if (!sel) return;
    if (sel.rangeCount > 0) {
      const existing = sel.getRangeAt(0);
      if (editor.contains(existing.startContainer) && editor.contains(existing.endContainer)) {
        return;
      }
    }
    const range = document.createRange();
    range.selectNodeContents(editor);
    range.collapse(false);
    sel.removeAllRanges();
    sel.addRange(range);
  }

  function setNativeInputValue(el, value) {
    const descriptor = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value');
    if (descriptor && typeof descriptor.set === 'function') {
      descriptor.set.call(el, value);
    } else {
      el.value = value;
    }
  }

  async function insertTextIntoChat(editor, rawLinksText) {
    if (!editor || !editor.isConnected) {
      return { inserted: false, reason: 'editor-gone' };
    }

    const active = document.activeElement;
    if (
      active &&
      active !== editor &&
      !editor.contains(active) &&
      active !== document.body &&
      active !== document.documentElement
    ) {
      return { inserted: false, reason: 'focus-lost' };
    }

    if (active === document.body || active === document.documentElement) {
      editor.focus({ preventScroll: true });
    }

    const beforeText = getEditorText(editor);
    const beforeCount = countOccurrences(beforeText, rawLinksText);
    const textToInsert = applyAutoSpace(editor, rawLinksText);

    if (editor.tagName === 'TEXTAREA') {
      editor.focus({ preventScroll: true });
      try {
        document.execCommand('insertText', false, textToInsert);
      } catch {}

      if (countOccurrences(getEditorText(editor), rawLinksText) > beforeCount) {
        return { inserted: true };
      }

      const currentVal = editor.value || '';
      const start = typeof editor.selectionStart === 'number' ? editor.selectionStart : currentVal.length;
      const end = typeof editor.selectionEnd === 'number' ? editor.selectionEnd : currentVal.length;
      const nextVal = `${currentVal.slice(0, start)}${textToInsert}${currentVal.slice(end)}`;
      setNativeInputValue(editor, nextVal);
      const nextCaret = start + textToInsert.length;
      try {
        editor.setSelectionRange(nextCaret, nextCaret);
      } catch {}
      editor.dispatchEvent(new InputEvent('input', {
        bubbles: true,
        inputType: 'insertText',
        data: textToInsert
      }));

      return {
        inserted: countOccurrences(getEditorText(editor), rawLinksText) > beforeCount,
        reason: 'insert-failed'
      };
    }

    editor.focus({ preventScroll: true });
    ensureCaretInEditable(editor);

    const trySyntheticPaste = async () => {
      let pastePrevented = false;
      try {
        const dt = new DataTransfer();
        dt.setData('text/plain', textToInsert);
        const syntheticPaste = new ClipboardEvent('paste', {
          bubbles: true,
          cancelable: true,
          clipboardData: dt
        });
        syntheticEvents.add(syntheticPaste);
        editor.dispatchEvent(syntheticPaste);
        pastePrevented = syntheticPaste.defaultPrevented;
      } catch {
        pastePrevented = false;
      }

      await delay(45);
      if (countOccurrences(getEditorText(editor), rawLinksText) > beforeCount) {
        return true;
      }

      if (pastePrevented) {
        await delay(90);
        if (countOccurrences(getEditorText(editor), rawLinksText) > beforeCount) {
          return true;
        }
      }

      return false;
    };

    const tryExecCommandInsert = async () => {
      try {
        editor.focus({ preventScroll: true });
        ensureCaretInEditable(editor);
        document.execCommand('insertText', false, textToInsert);
      } catch {}

      await delay(45);
      return countOccurrences(getEditorText(editor), rawLinksText) > beforeCount;
    };

    const isSlateEditor = editor.getAttribute('data-slate-editor') === 'true';
    const inserted = isSlateEditor
      ? (await trySyntheticPaste()) || (await tryExecCommandInsert())
      : (await tryExecCommandInsert()) || (await trySyntheticPaste());

    return inserted ? { inserted: true } : { inserted: false, reason: 'insert-failed' };
  }

  async function copyToClipboard(text) {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {}

    try {
      const helper = document.createElement('textarea');
      helper.value = text;
      helper.setAttribute('readonly', '');
      helper.style.position = 'fixed';
      helper.style.top = '-9999px';
      helper.style.left = '-9999px';
      helper.style.opacity = '0';
      document.body.appendChild(helper);
      const prevFocus = document.activeElement;
      helper.select();
      const copied = document.execCommand('copy');
      helper.remove();
      if (prevFocus && typeof prevFocus.focus === 'function') {
        prevFocus.focus({ preventScroll: true });
      }
      return copied;
    } catch {
      return false;
    }
  }

  function ensureToastContainer() {
    if (toastHost && toastHost.isConnected && toastContainer) {
      return toastContainer;
    }
    const mountParent = document.body || document.documentElement;
    if (!mountParent) return null;

    toastHost = document.createElement('div');
    toastHost.id = TOAST_HOST_ID;
    toastHost.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none;';

    const shadow = toastHost.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = `
      :host { all: initial; }
      * { box-sizing: border-box; }
      .stack {
        --panel: color-mix(in srgb, var(--tui-bg) 94%, var(--tui-accent));
        --header: color-mix(in srgb, var(--tui-bg) 90%, var(--tui-accent));
        --border: color-mix(in srgb, var(--tui-accent) 34%, var(--tui-bg));
        --muted: color-mix(in srgb, var(--tui-text) 68%, var(--tui-bg));
        position: fixed;
        display: flex;
        flex-direction: column;
        gap: 7px;
        width: min(320px, calc(100vw - 24px));
        pointer-events: none;
        color: var(--tui-text);
        font: 12px/1.4 "JetBrains Mono", "Cascadia Code", "Fira Code", ui-monospace, Consolas, monospace;
        direction: ltr;
        text-align: left;
      }
      .toast {
        --state: var(--tui-accent);
        position: relative;
        pointer-events: auto;
        background: var(--panel);
        border: 1px solid color-mix(in srgb, var(--state) 62%, var(--tui-bg));
        box-shadow: 0 5px 16px #0005;
        transition: opacity .16s;
      }
      .toast::after {
        content: "";
        position: absolute;
        inset: 0;
        pointer-events: none;
        background: repeating-linear-gradient(to bottom,
          color-mix(in srgb, var(--tui-accent) 3.5%, transparent) 0 1px, transparent 1px 3px);
      }
      .leaving { opacity: 0; pointer-events: none; }
      .error { --state: var(--tui-danger); }
      .copied, .deleted { --state: var(--tui-warn); }
      .prompt {
        display: flex;
        align-items: center;
        background: var(--header);
        border-bottom: 1px solid var(--border);
        padding: 4px 8px 4px 10px;
        font-size: 11px;
      }
      .user { color: var(--tui-accent); font-weight: 700; }
      .path { color: var(--muted); white-space: pre; }
      .uploading .cmd::after {
        content: "";
        display: inline-block;
        vertical-align: -1px;
        width: 6px;
        height: 11px;
        background: var(--tui-accent);
        margin-left: 5px;
        animation: blink 1.1s steps(2, jump-none) infinite;
      }
      .uploading::before {
        content: "";
        position: absolute;
        bottom: -1px;
        left: 0;
        width: 25%;
        height: 2px;
        background: var(--state);
        animation: sweep 1.35s ease-in-out infinite alternate;
      }
      @keyframes sweep { to { transform: translateX(300%); } }
      @keyframes blink { to { opacity: 0; } }
      .content { padding: 8px 10px 9px; }
      .title { color: var(--state); font-weight: 700; overflow-wrap: anywhere; }
      .title::before { content: "> "; }
      .error .title::before { content: "! "; }
      .detail {
        margin-top: 3px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        color: var(--muted);
        font-size: 11px;
      }
      .error .detail { white-space: normal; overflow-wrap: anywhere; max-height: 6em; overflow-y: auto; }
      .actions { margin-top: 8px; gap: 6px; }
      button {
        line-height: 1.3;
        font-family: inherit;
        font-size: 11px;
        font-weight: 600;
        color: var(--tui-accent);
        background: transparent;
        border: 1px solid var(--border);
        padding: 2px 6px;
        cursor: pointer;
      }
      .close { margin-left: auto; border: 0; padding: 2px 3px; color: var(--muted); }
      button:hover, button:focus-visible { background: var(--tui-accent); color: var(--tui-bg); }
      .danger { color: var(--tui-danger); }
      .danger:hover, .confirm { background: var(--tui-danger); color: var(--tui-bg); }
      @media (prefers-reduced-motion: reduce) {
        .uploading::before, .uploading .cmd::after { animation: none; }
        .toast { transition: none; }
      }
    `;

    toastContainer = document.createElement('div');
    toastContainer.className = 'stack';
    applyThemeCss(settings.theme, toastContainer);
    new ResizeObserver(() => positionToastStack(toastAnchor)).observe(toastContainer);
    shadow.appendChild(style);
    shadow.appendChild(toastContainer);
    mountParent.appendChild(toastHost);
    return toastContainer;
  }

  let toastAnchor = null;
  function positionToastStack(anchorEl) {
    toastAnchor = anchorEl;
    if (!toastContainer) return;
    if (!toastContainer.childElementCount) { toastAnchor = null; return; }
    const margin = 12;
    const vw = window.innerWidth || 1024;
    const vh = window.innerHeight || 768;

    let right = margin;
    let bottom = 72;

    if (anchorEl && anchorEl.isConnected) {
      const rect = anchorEl.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        right = Math.max(margin, Math.min(vw - toastContainer.offsetWidth - margin, vw - rect.right));
        bottom = Math.max(margin, Math.min(vh - toastContainer.offsetHeight - margin, vh - rect.top + 10));
      }
    }

    toastContainer.style.right = `${Math.round(right)}px`;
    toastContainer.style.bottom = `${Math.round(bottom)}px`;
  }

  function createToast(anchorEl) {
    const container = ensureToastContainer();
    if (!container) {
      return {
        update() {},
        dismiss() {}
      };
    }

    while (activeToasts.length >= MAX_VISIBLE_TOASTS) {
      const oldest = activeToasts.shift();
      if (oldest) oldest.dismiss(true);
    }

    const el = document.createElement('div');
    el.className = 'toast uploading';

    const prompt = document.createElement('div');
    prompt.className = 'prompt';
    for (const [name, text] of [['user', 'bye@ext'], ['path', ':~$ '], ['cmd', './upload']]) {
      const part = document.createElement('span');
      part.className = name;
      part.textContent = text;
      prompt.append(part);
    }

    const content = document.createElement('div');
    content.className = 'content';

    const titleEl = document.createElement('div');
    titleEl.className = 'title';

    const detailEl = document.createElement('div');
    detailEl.className = 'detail';

    const actionsEl = document.createElement('div');
    actionsEl.className = 'actions';

    const closeBtn = document.createElement('button');
    closeBtn.className = 'close';
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Dismiss notification');
    closeBtn.textContent = '[x]';
    prompt.append(closeBtn);
    content.setAttribute('role', 'status');
    content.setAttribute('aria-live', 'polite');

    content.appendChild(titleEl);
    content.appendChild(detailEl);
    content.appendChild(actionsEl);
    el.appendChild(prompt);
    el.appendChild(content);
    container.appendChild(el);

    let dismissTimer = null;
    let remainingMs = 0;
    let timerStartedAt = 0;
    let hovered = false;
    let dismissed = false;

    const clearTimer = () => {
      if (dismissTimer) {
        clearTimeout(dismissTimer);
        dismissTimer = null;
      }
    };

    const scheduleDismiss = (ms) => {
      clearTimer();
      remainingMs = ms;
      if (!ms || ms <= 0 || hovered || dismissed) return;
      timerStartedAt = Date.now();
      dismissTimer = setTimeout(() => toastApi.dismiss(), ms);
    };

    function pauseDismiss() {
      hovered = true;
      if (dismissTimer) {
        remainingMs = Math.max(800, remainingMs - (Date.now() - timerStartedAt));
        clearTimer();
      }
    }

    function resumeDismiss() {
      if (el.matches(':hover, :focus-within')) return;
      hovered = false;
      if (remainingMs > 0 && !dismissed) {
        scheduleDismiss(remainingMs);
      }
    }

    el.addEventListener('mouseenter', pauseDismiss);
    el.addEventListener('mouseleave', resumeDismiss);
    el.addEventListener('focusin', pauseDismiss);
    el.addEventListener('focusout', () => queueMicrotask(resumeDismiss));

    const toastApi = {
      update({ state, title, detail = '', actions = [], autoDismissMs = 0 }) {
        if (dismissed) return;
        positionToastStack(anchorEl);
        el.className = `toast ${state || ''}`;

        titleEl.textContent = title || '';
        detailEl.textContent = detail || '';
        detailEl.title = detail || '';
        detailEl.style.display = detail ? 'block' : 'none';

        actionsEl.textContent = '';
        if (actions.length > 0) {
          actionsEl.style.display = 'flex';
          for (const action of actions) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = `btn${action.className ? ` ${action.className}` : ''}`;
            btn.textContent = action.label;
            btn.title = action.title;
            btn.setAttribute('aria-label', action.title);
            btn.addEventListener('click', (e) => {
              e.stopPropagation();
              action.onClick(btn, toastApi);
            });
            actionsEl.appendChild(btn);
          }
        } else {
          actionsEl.style.display = 'none';
        }

        scheduleDismiss(autoDismissMs);
      },
      dismiss(immediate = false) {
        if (dismissed) return;
        dismissed = true;
        clearTimer();
        activeToasts = activeToasts.filter((item) => item !== toastApi);
        if (immediate) {
          el.remove();
          return;
        }
        el.classList.add('leaving');
        setTimeout(() => el.remove(), 170);
      }
    };

    closeBtn.addEventListener('click', () => toastApi.dismiss());
    activeToasts.push(toastApi);
    return toastApi;
  }

  function buildCopyAction(text) {
    return {
      label: '[cp]',
      title: 'Copy link',
      onClick: async (btn) => {
        const ok = await copyToClipboard(text);
        btn.textContent = ok ? '[copied]' : '[failed]';
        setTimeout(() => {
          if (btn.isConnected) btn.textContent = '[cp]';
        }, 1500);
      }
    };
  }

  function buildDeleteAction(record) {
    if (!record || !record.key) return null;
    let confirming = false;
    let resetTimer = null;

    return {
      label: '[rm]',
      title: 'Delete uploaded image',
      className: 'danger',
      onClick: async (btn, toastApi) => {
        if (!confirming) {
          confirming = true;
          btn.textContent = '[confirm?]';
          btn.setAttribute('aria-label', 'Confirm deletion');
          btn.className = 'btn confirm';
          resetTimer = setTimeout(() => {
            confirming = false;
            if (btn.isConnected) {
              btn.textContent = '[rm]';
              btn.setAttribute('aria-label', 'Delete uploaded image');
              btn.className = 'btn danger';
            }
          }, 3000);
          return;
        }

        if (resetTimer) clearTimeout(resetTimer);
        btn.disabled = true;
        btn.textContent = '[deleting]';

        try {
          const targetHost = normalizeHost(record.host);
          const res = await sendRuntimeMessage({
            action: 'deleteImage',
            key: record.key,
            id: record.id,
            host: targetHost
          });
          if (!res || !res.ok) {
            throw new Error((res && res.error) || 'Delete failed.');
          }
          toastApi.update({
            state: 'deleted',
            title: `deleted from ${targetHost}`,
            detail: record.id || '',
            autoDismissMs: 2500
          });
        } catch (err) {
          toastApi.update({
            state: 'error',
            title: 'delete failed',
            detail: err && err.message ? err.message : 'Could not delete image.',
            autoDismissMs: 5000
          });
        }
      }
    };
  }

  async function processImageUpload(editor, imageEntries) {
    const count = imageEntries.length;
    const uploadHost = normalizeHost(settings.host);
    const toast = createToast(editor);

    try {
      const uploadedRecords = [];
      for (let i = 0; i < count; i++) {
        const { file, mimeType } = imageEntries[i];
        const progress = count > 1 ? ' ' + (i + 1) + '/' + count : '';
        toast.update({
          state: 'uploading',
          title: 'uploading' + progress + ' to ' + uploadHost,
          detail: file.name || 'clipboard image'
        });

        if (file.size > MAX_UPLOAD_BYTES) {
          const limitMb = Math.round(MAX_UPLOAD_BYTES / (1024 * 1024));
          throw new Error(`Image exceeds the ${limitMb} MB extension upload limit.`);
        }
        const dataUrl = await readFileAsDataUrl(file);
        const response = await sendRuntimeMessage({
          action: 'uploadImage',
          dataUrl,
          filename: file.name || '',
          mimeType,
          size: file.size,
          host: uploadHost
        });

        if (!response || !response.ok || !response.data || !response.data.link) {
          throw new Error((response && response.error) || 'Upload failed.');
        }

        uploadedRecords.push(response.data);
      }

      const linksText = uploadedRecords.map((r) => r.link).join(' ');
      const insertResult = await insertTextIntoChat(editor, linksText);

      const actions = [buildCopyAction(linksText)];
      if (uploadedRecords.length === 1) {
        const delAction = buildDeleteAction(uploadedRecords[0]);
        if (delAction) actions.push(delAction);
      }

      if (insertResult.inserted) {
        toast.update({
          state: 'success',
          title: count === 1 ? 'link inserted' : count + ' links inserted',
          detail: linksText,
          actions,
          autoDismissMs: 4200
        });
      } else {
        const copied = await copyToClipboard(linksText);
        const reasonText = insertResult.reason === 'focus-lost'
          ? `${siteConfig.label} lost focus`
          : `Could not insert into ${siteConfig.label.toLowerCase()}`;
        toast.update({
          state: 'copied',
          title: copied ? `${reasonText} — link copied` : `${reasonText}`,
          detail: linksText,
          actions,
          autoDismissMs: 8000
        });
      }
    } catch (err) {
      toast.update({
        state: 'error',
        title: `${uploadHost} upload failed`,
        detail: err && err.message ? err.message : 'Unexpected upload error.',
        autoDismissMs: 7000
      });
    }
  }

  function onPasteCapture(event) {
    if (!event || syntheticEvents.has(event)) return;
    if (!settings?.enabled || !settings.sites[currentSite]) return;

    const chatInput = findChatInput(event);
    if (!chatInput) return;

    const images = extractClipboardImages(event.clipboardData);
    if (images.length === 0) return;

    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();

    processImageUpload(chatInput, images);
  }

  document.addEventListener('paste', onPasteCapture, true);
})();
