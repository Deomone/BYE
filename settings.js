'use strict';

const ALLOWED_HOSTS = ['kappalol.com', 'kappa.gay', 'kappa.soy', 'failed.gay'];
const DEFAULT_HOST = 'kappa.gay';
const STORAGE_KEY_SETTINGS = 'settings';
const STORAGE_KEY_HISTORY = 'uploadHistory';

const DEFAULT_THEME = {
  bg: '#0a0a0a',
  text: '#e5e5e5',
  accent: '#d4d4d4',
  warn: '#a3a3a3',
  danger: '#f87171'
};

const BYE_FEATURES = {
  timestamps: 'Upload timestamps',
  radio: 'Track radio',
  playback: 'Repeat / auto-scroll button',
  comments: 'Click again to close comments',
  info: 'Keep video info',
  progress: 'Progress bar'
};

const RAINBOW_GRADIENT = 'linear-gradient(90deg, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)';

const BYE_DISCORD_APPLICATION_ID = '1584293632276701356';
const VALID_RPC_ID = /^[1-9][0-9]{16,19}$/;
const DEFAULT_SETTINGS = {
  rpcEnabled: false,
  rpcClientId: BYE_DISCORD_APPLICATION_ID,
  rpcVideos: true,
  rpcMusic: true,
  progressColor: '#ff0033',
  rainbow: false,
  enabled: true,
  autoSpace: true,
  host: DEFAULT_HOST,
  sites: {
    twitch: true,
    youtube: true,
    kick: true
  },
  youtubeEnabled: true,
  features: Object.fromEntries(Object.keys(BYE_FEATURES).map(key => [key, true])),
  theme: DEFAULT_THEME
};

const THEME_KEYS = ['bg', 'text', 'accent', 'warn', 'danger'];

function normalizeHost(value, fallback = DEFAULT_HOST) {
  if (typeof value !== 'string') return fallback;
  const host = value.trim().toLowerCase();
  return ALLOWED_HOSTS.includes(host) ? host : fallback;
}

function parseHexColor(value) {
  if (typeof value !== 'string') return null;
  let trimmed = value.trim();
  if (!trimmed) return null;
  if (!trimmed.startsWith('#')) {
    trimmed = `#${trimmed}`;
  }
  const match = trimmed.match(/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/);
  if (!match) return null;
  const hex = match[1].toLowerCase();
  if (hex.length === 3) {
    return `#${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}`;
  }
  return `#${hex}`;
}

function normalizeHexColor(value, fallback) {
  return parseHexColor(value) || fallback;
}

function normalizeSettings(saved) {
  const obj = saved && typeof saved === 'object' ? saved : {};
  const savedSites = obj.sites && typeof obj.sites === 'object' ? obj.sites : {};
  const savedTheme = obj.theme && typeof obj.theme === 'object' ? obj.theme : {};
  return {
    rpcEnabled: obj.rpcEnabled === true,
    rpcClientId: typeof obj.rpcClientId === 'string' && VALID_RPC_ID.test(obj.rpcClientId) ? obj.rpcClientId : DEFAULT_SETTINGS.rpcClientId,
    rpcVideos: obj.rpcVideos !== false,
    rpcMusic: obj.rpcMusic !== false,
    progressColor: normalizeHexColor(obj.progressColor, DEFAULT_SETTINGS.progressColor),
    rainbow: obj.rainbow === true,
    youtubeEnabled: obj.youtubeEnabled !== false,
    features: Object.fromEntries(Object.keys(BYE_FEATURES).map(key => [key, obj.features?.[key] !== false])),
    enabled: typeof obj.enabled === 'boolean' ? obj.enabled : DEFAULT_SETTINGS.enabled,
    autoSpace: typeof obj.autoSpace === 'boolean' ? obj.autoSpace : DEFAULT_SETTINGS.autoSpace,
    host: normalizeHost(obj.host, DEFAULT_HOST),
    sites: {
      twitch: typeof savedSites.twitch === 'boolean' ? savedSites.twitch : DEFAULT_SETTINGS.sites.twitch,
      youtube: typeof savedSites.youtube === 'boolean' ? savedSites.youtube : DEFAULT_SETTINGS.sites.youtube,
      kick: typeof savedSites.kick === 'boolean' ? savedSites.kick : DEFAULT_SETTINGS.sites.kick
    },
    theme: {
      bg: normalizeHexColor(savedTheme.bg, DEFAULT_THEME.bg),
      text: normalizeHexColor(savedTheme.text, DEFAULT_THEME.text),
      accent: normalizeHexColor(savedTheme.accent, DEFAULT_THEME.accent),
      warn: normalizeHexColor(savedTheme.warn, DEFAULT_THEME.warn),
      danger: normalizeHexColor(savedTheme.danger, DEFAULT_THEME.danger)
    }
  };
}

function applyThemeCss(theme, root = document.documentElement) {
  for (const key of THEME_KEYS) {
    const valid = normalizeHexColor(theme[key], DEFAULT_THEME[key]);
    root.style.setProperty(`--tui-${key}`, valid);
  }
}

function detectSite(hostname) {
  const host = String(hostname || '').toLowerCase();
  if (host === 'twitch.tv' || host.endsWith('.twitch.tv')) return 'twitch';
  if (host === 'youtube.com' || host.endsWith('.youtube.com')) return 'youtube';
  if (host === 'kick.com' || host.endsWith('.kick.com')) return 'kick';
  return null;
}
