'use strict';

const THEME_PRESETS = {
  mono: DEFAULT_THEME,
  phosphor: {
    bg: '#080c09',
    text: '#c8f5d5',
    accent: '#38d66b',
    warn: '#f0c659',
    danger: '#ff7b7b'
  },
  amber: {
    bg: '#120e0a',
    text: '#f5dfbe',
    accent: '#ffb000',
    warn: '#ffd966',
    danger: '#ff6b5a'
  },
  cyan: {
    bg: '#070d12',
    text: '#c9eef8',
    accent: '#22d3ee',
    warn: '#facc15',
    danger: '#fb7185'
  },
  tokyo: {
    bg: '#11131d',
    text: '#c0caf5',
    accent: '#7aa2f7',
    warn: '#e0af68',
    danger: '#f7768e'
  }
};

function getEntryHost(entry) {
  if (entry && typeof entry.host === 'string' && ALLOWED_HOSTS.includes(entry.host.toLowerCase())) {
    return entry.host.toLowerCase();
  }
  if (entry && typeof entry.link === 'string') {
    try {
      const hostname = new URL(entry.link).hostname.toLowerCase();
      if (ALLOWED_HOSTS.includes(hostname)) return hostname;
    } catch {}
  }
  return currentSettings.host || DEFAULT_HOST;
}

const enabledToggleBtn = document.getElementById('enabledToggleBtn');
const themeToggleBtn = document.getElementById('themeToggleBtn');
const themePanel = document.getElementById('themePanel');
const themeError = document.getElementById('themeError');
const themeResetBtn = document.getElementById('themeResetBtn');
const themeDoneBtn = document.getElementById('themeDoneBtn');
const siteTwitchBtn = document.getElementById('siteTwitchBtn');
const siteYoutubeBtn = document.getElementById('siteYoutubeBtn');
const siteKickBtn = document.getElementById('siteKickBtn');
const autoSpaceBtn = document.getElementById('autoSpaceBtn');
const statusHostLabel = document.getElementById('statusHostLabel');
const statusLabel = document.getElementById('statusLabel');
const hostButtons = Array.from(document.querySelectorAll('.host-btn'));
const noticeBar = document.getElementById('noticeBar');
const historyHeading = document.getElementById('historyHeading');
const historyList = document.getElementById('historyList');
const emptyState = document.getElementById('emptyState');
const clearHistoryBtn = document.getElementById('clearHistoryBtn');

const themeInputs = {
  bg: {
    color: document.getElementById('themeColorBg'),
    hex: document.getElementById('themeHexBg')
  },
  text: {
    color: document.getElementById('themeColorText'),
    hex: document.getElementById('themeHexText')
  },
  accent: {
    color: document.getElementById('themeColorAccent'),
    hex: document.getElementById('themeHexAccent')
  },
  warn: {
    color: document.getElementById('themeColorWarn'),
    hex: document.getElementById('themeHexWarn')
  },
  danger: {
    color: document.getElementById('themeColorDanger'),
    hex: document.getElementById('themeHexDanger')
  }
};

const presetButtons = Array.from(document.querySelectorAll('.preset-btn'));

let currentSettings = normalizeSettings(DEFAULT_SETTINGS);
let noticeTimer = null;
let clearConfirmTimer = null;
let clearConfirming = false;

function isSafeHttpUrl(value) {
  if (typeof value !== 'string' || !value) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function showNotice(message, type = 'success', timeoutMs = 3000) {
  if (noticeTimer) {
    clearTimeout(noticeTimer);
    noticeTimer = null;
  }
  noticeBar.textContent = `> ${message}`;
  noticeBar.className = `notice${type === 'error' ? ' error' : ''}`;
  if (timeoutMs > 0) {
    noticeTimer = setTimeout(() => {
      noticeBar.className = 'notice hidden';
    }, timeoutMs);
  }
}

function formatBytes(bytes) {
  const num = Number(bytes);
  if (!Number.isFinite(num) || num < 0) return '';
  if (num < 1024) return `${num} B`;
  if (num < 1024 * 1024) return `${(num / 1024).toFixed(num < 10240 ? 1 : 0)} KB`;
  return `${(num / (1024 * 1024)).toFixed(1)} MB`;
}

function formatRelativeTime(timestampMs) {
  const ms = Number(timestampMs);
  if (!Number.isFinite(ms) || ms <= 0) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return 'now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h`;
  if (diffSec < 604800) return `${Math.floor(diffSec / 86400)}d`;
  return new Date(ms).toLocaleDateString();
}

function sendMessage(payload) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(payload, (response) => {
      const err = chrome.runtime.lastError;
      if (err) {
        reject(new Error(err.message || 'extension ipc failed'));
        return;
      }
      resolve(response);
    });
  });
}

function setCheckboxUi(button, checked, disabled = false) {
  button.setAttribute('aria-checked', checked ? 'true' : 'false');
  button.disabled = Boolean(disabled);
  const box = button.querySelector('.tui-box');
  if (box) {
    box.textContent = checked ? '[x]' : '[ ]';
    box.classList.toggle('off', !checked);
  }
}

function updateThemeError() {
  const invalidKeys = THEME_KEYS.filter((key) => themeInputs[key].hex.classList.contains('invalid'));
  if (invalidKeys.length === 0) {
    themeError.textContent = '';
    themeError.classList.add('hidden');
  } else {
    themeError.textContent = `> invalid hex (${invalidKeys.join(', ')}) — use #rrggbb or #rgb`;
    themeError.classList.remove('hidden');
  }
}

function syncPresetHighlights(theme) {
  for (const btn of presetButtons) {
    const presetName = btn.getAttribute('data-preset');
    const preset = THEME_PRESETS[presetName];
    const isMatch = preset && THEME_KEYS.every((k) => theme[k] === preset[k]);
    btn.classList.toggle('active', Boolean(isMatch));
  }
}

function applyThemeInputs(theme, forceHexOverwrite = false) {
  for (const key of THEME_KEYS) {
    const value = normalizeHexColor(theme[key], DEFAULT_THEME[key]);
    const pair = themeInputs[key];
    pair.color.value = value;
    if (forceHexOverwrite || document.activeElement !== pair.hex) {
      pair.hex.value = value;
      pair.hex.classList.remove('invalid');
    }
  }
  updateThemeError();
  syncPresetHighlights(theme);
}

const youtubeToggleBtn = document.getElementById('youtubeToggleBtn');
const featureButtons = [...document.querySelectorAll('[data-feature]')];
const discordTab = document.getElementById('discordTab');
const tabs = [...document.querySelectorAll('.tabs button'), discordTab];
let panel = 'youtubePanel';
let mainPanel = 'youtubePanel';

function selectPanel(id) {
  panel = tabs.some(tab => tab.getAttribute('aria-controls') === id) ? id : 'youtubePanel';
  if (panel !== 'discordPanel') mainPanel = panel;
  for (const tab of tabs) {
    const target = tab.getAttribute('aria-controls');
    tab.setAttribute('aria-pressed', String(target === panel));
    document.getElementById(target).classList.toggle('hidden', target !== panel);
  }
  setThemePanelOpen(false);
  updateStatus();
}

function updateStatus() {
  if (panel === 'discordPanel') {
    statusHostLabel.textContent = '[2] Discord';
    statusLabel.textContent = currentSettings.rpcEnabled ? 'ON' : 'OFF';
    statusLabel.classList.toggle('paused', !currentSettings.rpcEnabled);
    document.getElementById('statusMeta').textContent = 'ipc:local';
    refreshRpcStatus();
    return;
  }
  const youtube = panel === 'youtubePanel';
  const enabled = youtube ? currentSettings.youtubeEnabled : currentSettings.enabled;
  const flags = Object.values(youtube ? currentSettings.features : currentSettings.sites);
  const count = flags.filter(Boolean).length;
  statusHostLabel.textContent = youtube ? '[0] youtube.com' : '[1] ' + currentSettings.host;
  statusLabel.textContent = !enabled ? 'PAUSED' : count ? 'LIVE:' + count + '/' + flags.length : 'IDLE';
  statusLabel.classList.toggle('paused', !enabled || !count);
  document.getElementById('statusMeta').textContent = youtube ? 'v' + chrome.runtime.getManifest().version : 'keys:local';
}

function setMaster(button, enabled, name) {
  button.textContent = enabled ? '[ON]' : '[OFF]';
  button.setAttribute('aria-label', name);
  button.setAttribute('aria-pressed', String(enabled));
  button.classList.toggle('on', enabled);
  button.classList.toggle('off', !enabled);
}

const barColor = document.getElementById('barColor');
const barHex = document.getElementById('barHex');
const rainbowBtn = document.getElementById('rainbowBtn');
const resetBarBtn = document.getElementById('resetBarBtn');
const barPreview = document.querySelector('.bar-preview');

function renderBarOptions({ youtubeEnabled, features, rainbow, progressColor }) {
  const disabled = !youtubeEnabled || !features.progress;
  setCheckboxUi(rainbowBtn, rainbow, disabled);
  barColor.disabled = barHex.disabled = resetBarBtn.disabled = disabled;
  barColor.value = progressColor;
  if (document.activeElement !== barHex) {
    barHex.value = progressColor;
    barHex.classList.remove('invalid');
  }
  barPreview.style.backgroundColor = progressColor;
  barPreview.style.backgroundImage = rainbow ? RAINBOW_GRADIENT : 'none';
  barPreview.classList.toggle('rainbow', rainbow);
}

function bindBarOptions() {
  function setColor(progressColor) {
    saveSettings({ progressColor, rainbow: false });
  }
  barColor.addEventListener('input', () => setColor(barColor.value));
  barHex.addEventListener('input', () => {
    const value = barHex.value.trim();
    const color = parseHexColor(value);
    barHex.classList.toggle('invalid', !/^#?[0-9a-f]{0,6}$/i.test(value));
    if (color && value.replace('#', '').length === 6) setColor(color);
  });
  barHex.addEventListener('change', () => {
    const color = parseHexColor(barHex.value);
    if (color) setColor(color);
    barHex.value = color || currentSettings.progressColor;
    barHex.classList.remove('invalid');
  });
  rainbowBtn.addEventListener('click', () => saveSettings({ rainbow: !currentSettings.rainbow }));
  resetBarBtn.addEventListener('click', () => setColor(DEFAULT_SETTINGS.progressColor));
}

const rpcToggle = document.getElementById('rpcToggle');
const rpcId = document.getElementById('rpcId');
const rpcMessage = document.getElementById('rpcMessage');
const rpcKinds = ['rpcVideos', 'rpcMusic'];
const rpcMessages = {
  idle: 'Waiting for playback',
  connecting: 'Connecting to Discord…',
  active: 'Sharing playback on Discord',
  missing: 'Bridge unavailable. Run Install.cmd with this extension ID.',
  offline: 'Start Discord Desktop. Retrying…',
  invalid: 'Discord rejected the Application ID.',
  rejected: 'Discord rejected the activity.',
  error: 'Bridge error. Retrying…'
};

async function refreshRpcStatus() {
  if (panel !== 'discordPanel' || !themePanel.classList.contains('hidden')) return;
  let state = 'idle';
  if (!currentSettings.rpcEnabled) state = 'off';
  else if (!currentSettings.rpcVideos && !currentSettings.rpcMusic) state = 'empty';
  else {
    try { state = (await sendMessage({ action: 'rpcStatus' })).status; }
    catch { state = 'error'; }
  }
  const msg = state === 'off' ? 'Sharing is off' : state === 'empty' ? 'Select what to share' : rpcMessages[state];
  rpcMessage.textContent = '> ' + msg;
  rpcMessage.classList.toggle('error', ['missing','invalid','rejected','error'].includes(state));
}

function bindDiscord(setupHidden) {
  const setupToggle = document.getElementById('setupToggle');
  const setup = document.getElementById('windowsSetup');
  function showSetup(open) {
    setup.hidden = !open;
    setupToggle.setAttribute('aria-expanded', String(open));
    document.getElementById('setupAction').textContent = open ? '[hide]' : '[show]';
  }
  showSetup(!setupHidden);
  setupToggle.addEventListener('click', () => {
    showSetup(setup.hidden);
    chrome.storage.local.set({ rpcSetupHidden: setup.hidden });
  });
  if (DEFAULT_SETTINGS.rpcClientId) {
    document.getElementById('rpcSetup').textContent =
      '2. Start Discord Desktop and enable Share my activity. Click [OFF] above to turn on RPC.';
  }
  document.getElementById('extensionId').textContent = chrome.runtime.id;
  document.getElementById('copyExtensionId').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(chrome.runtime.id); showNotice('extension ID copied'); }
    catch { showNotice('clipboard write failed', 'error'); }
  });
  const readId = () => {
    const id = rpcId.value.trim() || DEFAULT_SETTINGS.rpcClientId;
    if (VALID_RPC_ID.test(id)) return id;
    showNotice('enter a numeric Discord Application ID', 'error');
    rpcId.focus();
    return null;
  };
  document.getElementById('rpcForm').addEventListener('submit', event => {
    event.preventDefault();
    const id = readId();
    if (id) {
      saveSettings({rpcClientId: id});
      showNotice('Application ID saved');
    }
  });
  rpcToggle.addEventListener('click', async () => {
    if (currentSettings.rpcEnabled) return saveSettings({rpcEnabled: false});
    const id = readId();
    if (!id) return;
    try {
      if (!await chrome.permissions.request({permissions: ['nativeMessaging']})) {
        return showNotice('bridge permission declined', 'error');
      }
      await saveSettings({rpcClientId: id, rpcEnabled: true});
    } catch { showNotice('could not enable the Discord bridge', 'error'); }
  });
  for (const key of rpcKinds) {
    document.getElementById(key).addEventListener('click', () => saveSettings({[key]: !currentSettings[key]}));
  }
  setInterval(refreshRpcStatus, 1500);
}

function applySettingsUi(settings, forceHexOverwrite = false) {
  currentSettings = normalizeSettings(settings);
  renderBarOptions(currentSettings);
  setMaster(rpcToggle, currentSettings.rpcEnabled, 'Discord Rich Presence');
  if (document.activeElement !== rpcId) rpcId.value = currentSettings.rpcClientId;
  document.getElementById('rpcForm').classList.toggle('hidden',
    Boolean(DEFAULT_SETTINGS.rpcClientId) && currentSettings.rpcClientId === DEFAULT_SETTINGS.rpcClientId);
  for (const key of rpcKinds) setCheckboxUi(document.getElementById(key), currentSettings[key]);
  setMaster(youtubeToggleBtn, currentSettings.youtubeEnabled, 'YouTube tools');
  setMaster(enabledToggleBtn, currentSettings.enabled, 'Paste uploads');
  for (const button of featureButtons) {
    setCheckboxUi(button, currentSettings.features[button.dataset.feature], !currentSettings.youtubeEnabled);
  }
  setCheckboxUi(siteTwitchBtn, currentSettings.sites.twitch, !currentSettings.enabled);
  setCheckboxUi(siteYoutubeBtn, currentSettings.sites.youtube, !currentSettings.enabled);
  setCheckboxUi(siteKickBtn, currentSettings.sites.kick, !currentSettings.enabled);
  setCheckboxUi(autoSpaceBtn, currentSettings.autoSpace, false);

  for (const btn of hostButtons) {
    const host = btn.getAttribute('data-host');
    const selected = host === currentSettings.host;
    btn.setAttribute('aria-checked', selected ? 'true' : 'false');
    btn.classList.toggle('active', selected);
    const radio = btn.querySelector('.tui-radio');
    if (radio) {
      radio.textContent = selected ? '(*)' : '( )';
      radio.classList.toggle('off', !selected);
    }
  }
  updateStatus();
  applyThemeCss(currentSettings.theme);
  applyThemeInputs(currentSettings.theme, forceHexOverwrite);
}

async function saveSettings(patch, forceHexOverwrite = false) {
  const next = normalizeSettings({
    ...currentSettings,
    ...patch,
    features: { ...currentSettings.features, ...patch.features },
    sites: {
      ...currentSettings.sites,
      ...(patch && patch.sites ? patch.sites : {})
    },
    theme: {
      ...currentSettings.theme,
      ...(patch && patch.theme ? patch.theme : {})
    }
  });
  applySettingsUi(next, forceHexOverwrite);
  await chrome.storage.local.set({ [STORAGE_KEY_SETTINGS]: next });
}

function setThemePanelOpen(open) {
  document.getElementById(panel).classList.toggle('hidden', open);
  const rpcVisible = panel === 'discordPanel' && !open;
  discordTab.classList.toggle('active', rpcVisible);
  discordTab.setAttribute('aria-pressed', String(rpcVisible));
  themePanel.classList.toggle('hidden', !open);
  themeToggleBtn.classList.toggle('active', open);
  themeToggleBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
}

function addInfoRow(panel, label, value) {
  const labelEl = document.createElement('div');
  labelEl.className = 'info-label';
  labelEl.textContent = label;

  const valueEl = document.createElement('div');
  valueEl.className = 'info-value';
  valueEl.textContent = value;

  panel.appendChild(labelEl);
  panel.appendChild(valueEl);
}

function createHistoryItem(entry) {
  const item = document.createElement('article');
  item.className = 'item';

  const top = document.createElement('div');
  top.className = 'item-top';

  const filenameEl = document.createElement('div');
  filenameEl.className = 'filename';
  const displayName = entry.filename || (entry.id ? `${entry.id}${entry.ext || ''}` : 'image');
  filenameEl.textContent = displayName;
  filenameEl.title = displayName;

  const metaEl = document.createElement('div');
  metaEl.className = 'meta';
  const metaParts = [];
  const sizeStr = formatBytes(entry.size);
  if (sizeStr) metaParts.push(sizeStr);
  const timeStr = formatRelativeTime(entry.uploadedAt);
  if (timeStr) metaParts.push(timeStr);
  metaEl.textContent = metaParts.join(' · ');
  if (entry.uploadedAt) {
    metaEl.title = new Date(entry.uploadedAt).toLocaleString();
  }

  top.appendChild(filenameEl);
  top.appendChild(metaEl);

  const linkEl = document.createElement('a');
  linkEl.className = 'item-link';
  if (isSafeHttpUrl(entry.link)) {
    linkEl.href = entry.link;
    linkEl.target = '_blank';
    linkEl.rel = 'noopener noreferrer';
  }
  linkEl.textContent = entry.link || '(missing link)';
  linkEl.title = entry.link || '';

  const actions = document.createElement('div');
  actions.className = 'item-actions';

  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.className = 'tui-btn';
  copyBtn.textContent = '[cp]';
  copyBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(entry.link || '');
      copyBtn.textContent = '[copied]';
      setTimeout(() => {
        if (copyBtn.isConnected) copyBtn.textContent = '[cp]';
      }, 1300);
    } catch {
      showNotice('clipboard write failed', 'error');
    }
  });

  const infoPanel = document.createElement('div');
  infoPanel.className = 'info-panel hidden';

  const infoBtn = document.createElement('button');
  infoBtn.type = 'button';
  infoBtn.className = 'tui-btn';
  infoBtn.textContent = '[info]';
  infoBtn.disabled = !entry.id;

  let infoOpen = false;
  infoBtn.addEventListener('click', async () => {
    if (infoOpen) {
      infoOpen = false;
      infoPanel.className = 'info-panel hidden';
      infoBtn.textContent = '[info]';
      return;
    }

    infoBtn.disabled = true;
    infoBtn.textContent = '[...]';
    infoPanel.textContent = '';

    try {
      const entryHost = getEntryHost(entry);
      const res = await sendMessage({ action: 'getObjectInfo', id: entry.id, host: entryHost });
      if (!res || !res.ok) {
        infoPanel.className = 'info-panel error-state';
        const msg = document.createElement('div');
        msg.textContent = res && res.status === 404
          ? `> 404 not found on ${entryHost} (deleted)`
          : `> ${(res && res.error) || 'object lookup failed'}`;
        infoPanel.appendChild(msg);

        const removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.className = 'tui-btn';
        removeBtn.style.alignSelf = 'flex-start';
        removeBtn.textContent = '[prune local]';
        removeBtn.addEventListener('click', async () => {
          await sendMessage({ action: 'removeHistoryItem', key: entry.key, id: entry.id });
          showNotice('entry removed from local log');
        });
        infoPanel.appendChild(removeBtn);
      } else {
        const info = res.data;
        infoPanel.className = 'info-panel';
        addInfoRow(infoPanel, 'id:', info.id || '-');
        addInfoRow(infoPanel, 'type:', info.type || '-');
        addInfoRow(infoPanel, 'size:', info.size !== null ? `${formatBytes(info.size)} (${info.size} B)` : '-');
        addInfoRow(infoPanel, 'date:', info.date !== null ? new Date(info.date).toLocaleString() : '-');
        addInfoRow(infoPanel, 'md5:', info.md5 || '-');
        if (info.name) {
          addInfoRow(infoPanel, 'name:', info.name);
        }
      }
      infoOpen = true;
      infoBtn.textContent = '[hide]';
    } catch (err) {
      infoPanel.className = 'info-panel error-state';
      infoPanel.textContent = `> ${(err && err.message) || 'failed to load info'}`;
      infoOpen = true;
      infoBtn.textContent = '[hide]';
    } finally {
      infoBtn.disabled = !entry.id;
    }
  });

  const deleteBtn = document.createElement('button');
  deleteBtn.type = 'button';
  deleteBtn.className = 'tui-btn danger';
  deleteBtn.textContent = '[rm]';
  deleteBtn.disabled = !entry.key;
  if (!entry.key) {
    deleteBtn.title = 'No delete key stored for this item.';
  }

  let deleteConfirming = false;
  let deleteResetTimer = null;
  deleteBtn.addEventListener('click', async () => {
    if (!deleteConfirming) {
      deleteConfirming = true;
      deleteBtn.textContent = '[confirm?]';
      deleteBtn.className = 'tui-btn confirm';
      deleteResetTimer = setTimeout(() => {
        deleteConfirming = false;
        if (deleteBtn.isConnected) {
          deleteBtn.textContent = '[rm]';
          deleteBtn.className = 'tui-btn danger';
        }
      }, 3000);
      return;
    }

    if (deleteResetTimer) clearTimeout(deleteResetTimer);
    deleteBtn.disabled = true;
    deleteBtn.textContent = '[del...]';

    try {
      const entryHost = getEntryHost(entry);
      const res = await sendMessage({
        action: 'deleteImage',
        key: entry.key,
        id: entry.id,
        host: entryHost
      });
      if (!res || !res.ok) {
        throw new Error((res && res.error) || 'delete failed');
      }
      showNotice(`deleted ${entry.id || 'image'} from ${entryHost}`);
    } catch (err) {
      deleteConfirming = false;
      if (deleteBtn.isConnected) {
        deleteBtn.disabled = false;
        deleteBtn.textContent = '[rm]';
        deleteBtn.className = 'tui-btn danger';
      }
      showNotice((err && err.message) || 'failed to delete image', 'error', 4500);
    }
  });

  actions.appendChild(copyBtn);
  actions.appendChild(infoBtn);
  actions.appendChild(deleteBtn);

  item.appendChild(top);
  item.appendChild(linkEl);
  item.appendChild(actions);
  item.appendChild(infoPanel);

  return item;
}

function renderHistory(items) {
  const list = Array.isArray(items) ? items : [];
  historyHeading.textContent = `:: uploads (${list.length})`;
  historyList.textContent = '';

  if (list.length === 0) {
    emptyState.classList.remove('hidden');
    clearHistoryBtn.classList.add('hidden');
    return;
  }

  emptyState.classList.add('hidden');
  clearHistoryBtn.classList.remove('hidden');

  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    historyList.appendChild(createHistoryItem(entry));
  }
}

function bindThemeControls() {
  themeToggleBtn.addEventListener('click', () => {
    setThemePanelOpen(themePanel.classList.contains('hidden'));
  });

  themeDoneBtn.addEventListener('click', () => {
    setThemePanelOpen(false);
  });

  themeResetBtn.addEventListener('click', () => {
    saveSettings({ theme: { ...DEFAULT_THEME } }, true);
    showNotice('theme reset to mono');
  });

  for (const btn of presetButtons) {
    btn.addEventListener('click', () => {
      const name = btn.getAttribute('data-preset');
      const preset = THEME_PRESETS[name];
      if (!preset) return;
      saveSettings({ theme: { ...preset } }, true);
    });
  }

  for (const key of THEME_KEYS) {
    const pair = themeInputs[key];

    pair.color.addEventListener('input', () => {
      const parsed = parseHexColor(pair.color.value);
      if (!parsed) return;
      pair.hex.value = parsed;
      pair.hex.classList.remove('invalid');
      updateThemeError();
      saveSettings({ theme: { [key]: parsed } });
    });

    pair.hex.addEventListener('input', () => {
      const raw = pair.hex.value.trim();
      const parsed = parseHexColor(raw);
      if (!parsed) {
        const maybeTyping = /^#?[0-9a-fA-F]{0,5}$/.test(raw);
        pair.hex.classList.toggle('invalid', !maybeTyping && raw.length > 0);
        updateThemeError();
        return;
      }
      pair.hex.classList.remove('invalid');
      pair.color.value = parsed;
      updateThemeError();
      const digitCount = raw.startsWith('#') ? raw.length - 1 : raw.length;
      if (digitCount === 6 || (digitCount === 3 && raw.startsWith('#'))) {
        saveSettings({ theme: { [key]: parsed } });
      }
    });

    pair.hex.addEventListener('blur', () => {
      const parsed = parseHexColor(pair.hex.value);
      if (!parsed) {
        pair.hex.classList.add('invalid');
        updateThemeError();
        return;
      }
      pair.hex.classList.remove('invalid');
      pair.hex.value = parsed;
      pair.color.value = parsed;
      updateThemeError();
      if (currentSettings.theme[key] !== parsed) {
        saveSettings({ theme: { [key]: parsed } }, true);
      }
    });
  }
}

async function init() {
  const data = await chrome.storage.local.get([STORAGE_KEY_SETTINGS, STORAGE_KEY_HISTORY, 'lastPanel', 'mainPanel', 'rpcSetupHidden']);
  for (const button of featureButtons) {
    const key = button.dataset.feature;
    const mark = document.createElement('span');
    mark.className = 'tui-box';
    mark.setAttribute('aria-hidden', 'true');
    button.append(mark, BYE_FEATURES[key]);
    button.addEventListener('click', () => {
      saveSettings({ features: { [key]: !currentSettings.features[key] } });
    });
  }
  youtubeToggleBtn.addEventListener('click', () => {
    saveSettings({ youtubeEnabled: !currentSettings.youtubeEnabled });
  });
  for (const tab of tabs) {
    tab.addEventListener('click', () => {
      const closeRpc = tab === discordTab && tab.classList.contains('active');
      selectPanel(closeRpc ? mainPanel : tab.getAttribute('aria-controls'));
      chrome.storage.local.set({ lastPanel: panel, mainPanel });
    });
  }
  if (data.mainPanel === 'uploadsPanel') mainPanel = 'uploadsPanel';
  selectPanel(data.lastPanel);
  applySettingsUi(data[STORAGE_KEY_SETTINGS] || DEFAULT_SETTINGS, true);
  renderHistory(data[STORAGE_KEY_HISTORY] || []);

  enabledToggleBtn.addEventListener('click', () => {
    saveSettings({ enabled: !currentSettings.enabled });
  });

  siteTwitchBtn.addEventListener('click', () => {
    if (!currentSettings.enabled) return;
    saveSettings({ sites: { twitch: !currentSettings.sites.twitch } });
  });

  siteYoutubeBtn.addEventListener('click', () => {
    if (!currentSettings.enabled) return;
    saveSettings({ sites: { youtube: !currentSettings.sites.youtube } });
  });

  siteKickBtn.addEventListener('click', () => {
    if (!currentSettings.enabled) return;
    saveSettings({ sites: { kick: !currentSettings.sites.kick } });
  });

  autoSpaceBtn.addEventListener('click', () => {
    saveSettings({ autoSpace: !currentSettings.autoSpace });
  });

  for (const btn of hostButtons) {
    btn.addEventListener('click', () => {
      const host = btn.getAttribute('data-host');
      if (!ALLOWED_HOSTS.includes(host) || host === currentSettings.host) return;
      saveSettings({ host });
      showNotice(`upload host set to ${host}`);
    });
  }

  clearHistoryBtn.addEventListener('click', async () => {
    if (!clearConfirming) {
      clearConfirming = true;
      clearHistoryBtn.textContent = '[sure?]';
      clearHistoryBtn.classList.add('clear-confirm');
      clearConfirmTimer = setTimeout(() => {
        clearConfirming = false;
        clearHistoryBtn.textContent = '[clear]';
        clearHistoryBtn.classList.remove('clear-confirm');
      }, 3000);
      return;
    }

    if (clearConfirmTimer) clearTimeout(clearConfirmTimer);
    clearConfirming = false;
    clearHistoryBtn.textContent = '[clear]';
    clearHistoryBtn.classList.remove('clear-confirm');

    try {
      await sendMessage({ action: 'clearHistory' });
      showNotice('local log cleared');
    } catch (err) {
      showNotice((err && err.message) || 'failed to clear log', 'error');
    }
  });

  bindDiscord(data.rpcSetupHidden);
  bindBarOptions();
  bindThemeControls();

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return;
    if (changes[STORAGE_KEY_SETTINGS]) {
      applySettingsUi(changes[STORAGE_KEY_SETTINGS].newValue || DEFAULT_SETTINGS);
    }
    if (changes[STORAGE_KEY_HISTORY]) {
      renderHistory(changes[STORAGE_KEY_HISTORY].newValue || []);
    }
  });
}

init();
