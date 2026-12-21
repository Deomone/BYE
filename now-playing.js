(() => {
  'use strict';
  if (chrome.extension.inIncognitoContext) return;

  const musicSite = location.hostname === 'music.youtube.com';
  const text = selector => document.querySelector(selector)?.textContent?.trim() || '';
  const meta = key => document.querySelector('meta[itemprop="' + key + '"]')?.content;
  const clean = value => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, 512) : '';

  function readPlayer() {
    let value = {};
    const receive = event => {
      try { value = JSON.parse(event.detail) || {}; } catch {}
    };
    document.addEventListener('bye:player-data', receive, { once: true });
    document.dispatchEvent(new Event('bye:read-player'));
    document.removeEventListener('bye:player-data', receive);
    return value;
  }

  function currentMedia() {
    const shorts = location.pathname.startsWith('/shorts/');
    if (!musicSite && !shorts && location.pathname !== '/watch') return null;
    const scope = shorts ? document.querySelector('ytd-reel-video-renderer[is-active]') || document : document;
    const video = scope.querySelector('video.html5-main-video') || scope.querySelector('video');
    if (!video || video.paused || video.ended || video.readyState < 2 ||
        video.closest('.ad-showing, .ad-interrupting') || scope.querySelector('#movie_player.ad-showing')) return null;
    const data = readPlayer();
    const urlId = shorts ? location.pathname.split('/')[2] : new URLSearchParams(location.search).get('v');
    const id = musicSite ? data.id || urlId : urlId;
    if (typeof id !== 'string' || !/^[\w-]{11}$/.test(id) || data.hidden) return null;
    if (!musicSite && data.id && id !== data.id) return null;
    if (!musicSite && !shorts && !data.id) {
      const current = document.querySelector('ytd-watch-flexy[video-id]')?.getAttribute('video-id');
      if (current && current !== id) return null;
    }

    const playerBar = 'ytmusic-player-bar ';
    const sameMeta = meta('videoId') === id;
    let title = clean(data.title) || (musicSite ? text(playerBar + '.title') :
      shorts ? scope.querySelector('h2, #title')?.textContent :
      text('ytd-watch-metadata h1, h1.title, ytm-slim-video-metadata-renderer h1'));
    if (!title && sameMeta) title = meta('name');
    let author = clean(data.author) || (musicSite ? text(playerBar + '.byline a') :
      shorts ? scope.querySelector('#channel-name, .ytReelChannelBarViewModelChannelName')?.textContent :
      text('ytd-watch-metadata #owner #channel-name a, #upload-info #channel-name a'));
    title = clean(title);
    author = clean(author);
    if (!title) return null;
    const music = musicSite || data.music === true || / - Topic$/i.test(author) ||
      (sameMeta && meta('genre') === 'Music');
    if (music) {
      author = author.replace(/ - Topic$/i, '');
      const parts = title.match(/^(.{1,100}?)\s+[-–—]\s+(.+)$/);
      if (parts && (!author || author.toLowerCase().replace(/vevo$/, '').trim() === parts[1].toLowerCase())) {
        author = parts[1];
        title = parts[2];
      }
    }
    return { id, title, author, music };
  }

  let settings, interval, port, last = '', heartbeat = 0;
  function stop() {
    port?.disconnect();
    port = null;
    last = '';
  }

  function poll() {
    if (!chrome.runtime?.id) { clearInterval(interval); return; }
    if (!settings?.rpcEnabled || !settings.rpcClientId) return stop();
    const item = currentMedia();
    if (!item || !(item.music ? settings.rpcMusic : settings.rpcVideos)) return stop();
    const key = JSON.stringify(item);
    const now = Date.now();
    if (key === last && now - heartbeat < 15000) return;
    try {
      if (!port) {
        const channel = chrome.runtime.connect({ name: 'bye-playback' });
        port = channel;
        channel.onDisconnect.addListener(() => {
          void chrome.runtime.lastError;
          if (port === channel) { port = null; last = ''; }
        });
      }
      port.postMessage(item);
      last = key;
      heartbeat = now;
    } catch { stop(); }
  }

  function configure(value) {
    settings = normalizeSettings(value);
    clearInterval(interval);
    if (!settings.rpcEnabled || !settings.rpcClientId) return stop();
    interval = setInterval(poll, 1800);
    poll();
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.settings) configure(changes.settings.newValue);
  });
  chrome.storage.local.get('settings').then(({settings: saved}) => {
    if (!settings) configure(saved);
  });
  for (const event of ['playing', 'pause', 'ended', 'emptied', 'yt-navigate-finish']) {
    document.addEventListener(event, () => { if (settings?.rpcEnabled) poll(); }, true);
  }
  window.addEventListener('pagehide', () => { clearInterval(interval); stop(); });
  window.addEventListener('pageshow', () => { if (settings) configure(settings); });
})();
