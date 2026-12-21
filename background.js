'use strict';

importScripts('settings.js', 'discord.js');

const MAX_HISTORY_ITEMS = 50;
const MAX_UPLOAD_BYTES = 45 * 1024 * 1024;
const UPLOAD_TIMEOUT_MS = 60000;
const REQUEST_TIMEOUT_MS = 15000;

function getApiBase(host) {
  return `https://${normalizeHost(host)}/api`;
}

function rewriteLinkToSelectedHost(link, selectedHost) {
  try {
    const parsed = new URL(link);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return link;
    }
    if (ALLOWED_HOSTS.includes(parsed.hostname.toLowerCase())) {
      parsed.protocol = 'https:';
      parsed.hostname = selectedHost;
      parsed.port = '';
      return parsed.toString();
    }
    return link;
  } catch {
    return link;
  }
}

let historyQueue = Promise.resolve();

function runHistoryOp(operation) {
  const next = historyQueue.then(operation, operation);
  historyQueue = next.catch(() => {});
  return next;
}

function isSafeHttpUrl(value) {
  if (typeof value !== 'string' || !value) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function decodeBase64ToBytes(input) {
  if (typeof input !== 'string' || !input) {
    throw new Error('Missing image data.');
  }
  const commaIdx = input.indexOf(',');
  const base64 = input.startsWith('data:') && commaIdx !== -1
    ? input.slice(commaIdx + 1)
    : input;

  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function sanitizeFilename(name, mimeType) {
  const fallbackExt = mimeTypeToExtension(mimeType);
  const raw = typeof name === 'string' ? name.trim() : '';
  const cleaned = raw.replace(/[\\/:*?"<>|\r\n]+/g, '_').slice(0, 120);
  if (!cleaned) {
    return `pasted-image${fallbackExt}`;
  }
  if (!/\.[a-z0-9]{1,8}$/i.test(cleaned)) {
    return `${cleaned}${fallbackExt}`;
  }
  return cleaned;
}

function mimeTypeToExtension(mimeType) {
  const map = {
    'image/png': '.png',
    'image/apng': '.png',
    'image/jpeg': '.jpg',
    'image/jpg': '.jpg',
    'image/gif': '.gif',
    'image/webp': '.webp',
    'image/avif': '.avif',
    'image/bmp': '.bmp',
    'image/svg+xml': '.svg',
    'image/tiff': '.tiff',
    'image/x-icon': '.ico',
    'image/vnd.microsoft.icon': '.ico'
  };
  return map[String(mimeType || '').toLowerCase()] || '.png';
}

async function fetchWithTimeout(url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (err) {
    if (err && err.name === 'AbortError') {
      throw new Error(`Request timed out after ${Math.round(timeoutMs / 1000)}s.`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function readResponsePayload(response) {
  const text = await response.text();
  if (!text) {
    return { json: null, text: '' };
  }
  try {
    return { json: JSON.parse(text), text };
  } catch {
    return { json: null, text };
  }
}

function formatHttpError(response, payload) {
  const json = payload && payload.json;
  if (json && typeof json === 'object') {
    const serverMsg = json.error || json.message || json.reason;
    if (typeof serverMsg === 'string' && serverMsg.trim()) {
      return serverMsg.trim().slice(0, 180);
    }
  }
  const statusPart = `HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ''}`;
  const snippet = payload && typeof payload.text === 'string'
    ? payload.text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100)
    : '';
  return snippet ? `${statusPart}: ${snippet}` : statusPart;
}

async function getSettings() {
  const result = await chrome.storage.local.get(STORAGE_KEY_SETTINGS);
  return normalizeSettings(result && result[STORAGE_KEY_SETTINGS]);
}

async function handleUploadImage(message, sender) {
  const settings = await getSettings();
  const site = detectSite(new URL(sender.url).hostname);
  if (!settings.enabled || !settings.sites[site]) throw new Error('Image uploads are paused.');

  const mimeType = typeof message.mimeType === 'string' && message.mimeType.startsWith('image/')
    ? message.mimeType
    : 'image/png';
  const filename = sanitizeFilename(message.filename, mimeType);

  const bytes = decodeBase64ToBytes(message.dataUrl);
  if (bytes.byteLength === 0) {
    throw new Error('Clipboard image is empty.');
  }
  if (bytes.byteLength > MAX_UPLOAD_BYTES) {
    const limitMb = Math.round(MAX_UPLOAD_BYTES / (1024 * 1024));
    throw new Error(`Image exceeds the ${limitMb} MB extension upload limit.`);
  }

  const selectedHost = normalizeHost(message.host, settings.host);

  const blob = new Blob([bytes], { type: mimeType });
  const formData = new FormData();
  formData.append('file', blob, filename);

  const response = await fetchWithTimeout(
    `${getApiBase(selectedHost)}/upload`,
    {
      method: 'POST',
      body: formData
    },
    UPLOAD_TIMEOUT_MS
  );

  const payload = await readResponsePayload(response);
  if (!response.ok) {
    throw new Error(formatHttpError(response, payload));
  }

  const data = payload.json;
  if (!data || typeof data !== 'object' || !isSafeHttpUrl(data.link)) {
    throw new Error(`Upload succeeded, but ${selectedHost} returned an invalid response.`);
  }

  const finalLink = rewriteLinkToSelectedHost(data.link, selectedHost);
  const record = {
    id: typeof data.id === 'string' ? data.id : String(data.id ?? ''),
    ext: typeof data.ext === 'string' ? data.ext : mimeTypeToExtension(mimeType),
    type: typeof data.type === 'string' ? data.type : mimeType,
    checksum: typeof data.checksum === 'string' ? data.checksum : '',
    key: typeof data.key === 'string' ? data.key : '',
    host: selectedHost,
    link: finalLink,
    deleteUrl: isSafeHttpUrl(data.delete) ? data.delete : '',
    filename,
    size: bytes.byteLength,
    uploadedAt: Date.now()
  };

  await runHistoryOp(async () => {
    const result = await chrome.storage.local.get(STORAGE_KEY_HISTORY);
    const current = Array.isArray(result[STORAGE_KEY_HISTORY]) ? result[STORAGE_KEY_HISTORY] : [];
    const filtered = current.filter((item) => {
      if (!item || typeof item !== 'object') return false;
      if (record.key && item.key === record.key) return false;
      if (record.id && item.id === record.id && !record.key) return false;
      return true;
    });
    const next = [record, ...filtered].slice(0, MAX_HISTORY_ITEMS);
    await chrome.storage.local.set({ [STORAGE_KEY_HISTORY]: next });
  });

  return record;
}

async function handleDeleteImage(message) {
  const key = typeof message.key === 'string' ? message.key.trim() : '';
  if (!key) {
    throw new Error('Missing delete key for this upload.');
  }

  const settings = await getSettings();
  const targetHost = normalizeHost(message.host, settings.host);

  const response = await fetchWithTimeout(
    `${getApiBase(targetHost)}/delete?key=${encodeURIComponent(key)}`,
    { method: 'GET' },
    REQUEST_TIMEOUT_MS
  );

  const payload = await readResponsePayload(response);
  if (!response.ok) {
    const err = new Error(formatHttpError(response, payload));
    err.status = response.status;
    throw err;
  }

  const data = payload.json;
  if (!data || data.success !== true) {
    throw new Error(`${targetHost} did not confirm deletion.`);
  }

  await removeHistoryEntry({ key });
  return { success: true, host: targetHost };
}

async function handleGetObjectInfo(message) {
  const id = typeof message.id === 'string' ? message.id.trim() : '';
  if (!id) {
    throw new Error('Missing file ID.');
  }

  const settings = await getSettings();
  const targetHost = normalizeHost(message.host, settings.host);

  const response = await fetchWithTimeout(
    `${getApiBase(targetHost)}/object?id=${encodeURIComponent(id)}`,
    { method: 'GET' },
    REQUEST_TIMEOUT_MS
  );

  const payload = await readResponsePayload(response);
  if (!response.ok) {
    const err = new Error(formatHttpError(response, payload));
    err.status = response.status;
    throw err;
  }

  const data = payload.json;
  if (!data || typeof data !== 'object') {
    throw new Error(`${targetHost} returned invalid object metadata.`);
  }

  const parsedDate = Number(data.date);
  const parsedSize = Number(data.size);

  return {
    id: typeof data.id === 'string' ? data.id : String(data.id ?? id),
    host: targetHost,
    type: typeof data.type === 'string' ? data.type : '',
    date: Number.isFinite(parsedDate) ? parsedDate : null,
    size: Number.isFinite(parsedSize) ? parsedSize : null,
    md5: data.checksums && typeof data.checksums.md5 === 'string' ? data.checksums.md5 : '',
    name: typeof data.name === 'string' ? data.name : null
  };
}

async function removeHistoryEntry({ key, id }) {
  await runHistoryOp(async () => {
    const result = await chrome.storage.local.get(STORAGE_KEY_HISTORY);
    const current = Array.isArray(result[STORAGE_KEY_HISTORY]) ? result[STORAGE_KEY_HISTORY] : [];
    const next = current.filter((item) => {
      if (!item || typeof item !== 'object') return false;
      if (key && item.key === key) return false;
      if (!key && id && item.id === id) return false;
      return true;
    });
    await chrome.storage.local.set({ [STORAGE_KEY_HISTORY]: next });
  });
}

chrome.runtime.onInstalled.addListener(async () => {
  const result = await chrome.storage.local.get([STORAGE_KEY_SETTINGS, STORAGE_KEY_HISTORY]);
  const patch = {};
  patch[STORAGE_KEY_SETTINGS] = normalizeSettings(result[STORAGE_KEY_SETTINGS]);
  if (!Array.isArray(result[STORAGE_KEY_HISTORY])) {
    patch[STORAGE_KEY_HISTORY] = [];
  }
  if (Object.keys(patch).length > 0) {
    await chrome.storage.local.set(patch);
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!sender || sender.id !== chrome.runtime.id) {
    return false;
  }
  if (!message || typeof message !== 'object' || typeof message.action !== 'string') {
    return false;
  }

  (async () => {
    switch (message.action) {
      case 'rpcStatus':
        return { status: discordStatus() };
      case 'uploadImage': {
        const record = await handleUploadImage(message, sender);
        return { ok: true, data: record };
      }
      case 'deleteImage': {
        const result = await handleDeleteImage(message);
        return { ok: true, data: result };
      }
      case 'getObjectInfo': {
        const info = await handleGetObjectInfo(message);
        return { ok: true, data: info };
      }
      case 'getSettings': {
        const settings = await getSettings();
        return { ok: true, data: settings };
      }
      case 'removeHistoryItem': {
        await removeHistoryEntry({
          key: typeof message.key === 'string' ? message.key : '',
          id: typeof message.id === 'string' ? message.id : ''
        });
        return { ok: true };
      }
      case 'clearHistory': {
        await runHistoryOp(async () => {
          await chrome.storage.local.set({ [STORAGE_KEY_HISTORY]: [] });
        });
        return { ok: true };
      }
      default:
        return { ok: false, error: `Unknown action: ${message.action}` };
    }
  })()
    .then((response) => sendResponse(response))
    .catch((err) => {
      sendResponse({
        ok: false,
        status: err && typeof err.status === 'number' ? err.status : null,
        error: err && err.message ? err.message : 'Unexpected error.'
      });
    });

  return true;
});
