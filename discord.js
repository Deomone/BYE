const discordStatus = (() => {
  const sources = new Map();
  const validOrigins = new Set(['https://www.youtube.com', 'https://youtube.com',
    'https://m.youtube.com', 'https://music.youtube.com']);
  let settings, host, sent = '', status = 'idle', retryAt = 0, lastUpdate = 0;
  let timer;

  function disconnect() {
    clearTimeout(timer);
    if (host) {
      const current = host;
      host = null;
      const close = setTimeout(() => current.disconnect(), 1500);
      current.onMessage.addListener(msg => {
        if (msg.status === 'cleared') { clearTimeout(close); current.disconnect(); }
      });
      try { current.postMessage({ clear: true }); } catch { current.disconnect(); }
    }
    sent = '';
    lastUpdate = retryAt = 0;
    status = 'idle';
  }

  function failed(reason) {
    host?.disconnect();
    host = null;
    sent = '';
    status = reason;
    retryAt = Date.now() + 12000;
    clearTimeout(timer);
    timer = setTimeout(sync, 12100);
  }

  function connect() {
    try {
      const port = chrome.runtime.connectNative('com.bye.discord');
      host = port;
      port.onMessage.addListener(msg => {
        if (host !== port) return;
        if (msg.status === 'active') status = 'active';
        else failed(['offline', 'invalid', 'rejected'].includes(msg.status) ? msg.status : 'error');
      });
      port.onDisconnect.addListener(() => {
        const error = chrome.runtime.lastError;
        if (host !== port) return;
        host = null;
        failed(error ? 'missing' : 'offline');
      });
    } catch { failed('missing'); }
  }

  function sync() {
    if (!settings) return;
    let selected;
    if (settings.rpcEnabled && settings.rpcClientId) {
      for (const item of sources.values()) {
        if (item.music ? settings.rpcMusic : settings.rpcVideos) selected = item;
      }
    }
    if (!selected) return disconnect();
    const message = { clientId: settings.rpcClientId, ...selected };
    const key = JSON.stringify(message);
    clearTimeout(timer);
    if (key === sent) return;
    const wait = Math.max(lastUpdate + 4000, retryAt) - Date.now();
    if (wait > 0) { timer = setTimeout(sync, wait + 10); return; }
    if (!host) connect();
    if (!host) return;
    try {
      host.postMessage(message);
      sent = key;
      lastUpdate = Date.now();
      status = 'connecting';
    } catch { failed('error'); }
  }

  function configure(value) {
    const next = normalizeSettings(value);
    if (settings && settings.rpcClientId !== next.rpcClientId) disconnect();
    settings = next;
    if (!settings.rpcEnabled) sources.clear();
    sync();
  }

  chrome.runtime.onConnect.addListener(port => {
    if (port.name !== 'bye-playback') return;
    const sender = port.sender;
    if (!sender?.tab || sender.tab.incognito || sender.frameId !== 0 ||
        sender.id !== chrome.runtime.id || !validOrigins.has(sender.origin)) return port.disconnect();
    port.onMessage.addListener(data => {
      if (!data || typeof data.id !== 'string' || !/^[\w-]{11}$/.test(data.id) ||
          typeof data.title !== 'string' || !data.title.trim()) return;
      const item = {
        id: data.id, title: data.title.slice(0, 512),
        author: typeof data.author === 'string' ? data.author.slice(0, 512) : '',
        music: data.music === true, musicSite: sender.origin === 'https://music.youtube.com'
      };
      if (sources.get(port)?.id !== item.id) sources.delete(port);
      sources.set(port, item);
      sync();
    });
    port.onDisconnect.addListener(() => { sources.delete(port); sync(); });
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.settings) configure(changes.settings.newValue);
  });
  chrome.storage.local.get('settings').then(result => { if (!settings) configure(result.settings); });
  chrome.permissions.onRemoved.addListener(({permissions}) => {
    if (permissions?.includes('nativeMessaging')) chrome.storage.local.get('settings').then(result =>
      chrome.storage.local.set({settings: {...normalizeSettings(result.settings), rpcEnabled: false}}));
  });
  return () => status;
})();
