(() => {
  const groups = [
    { keys: ["timestamps", "playback", "comments", "info"], start: startTools },
    { keys: ["progress"], start: startSeekBar },
    { keys: ["radio"], start: startRadio }
  ];

  function configure(saved) {
    const settings = normalizeSettings(saved);
    const { youtubeEnabled, features } = settings;
    for (const group of groups) {
      const active = group.keys.filter(key => youtubeEnabled && features[key]).join(",");
      if (group.active === active) {
        group.update?.(settings);
        continue;
      }
      group.controller?.abort();
      group.active = active;
      group.update = null;
      if (!active) continue;
      group.controller = new AbortController();
      group.update = group.start(features, group.controller.signal);
      group.update?.(settings);
    }
  }

  let initialized = false;
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes[STORAGE_KEY_SETTINGS]) return;
    initialized = true;
    configure(changes[STORAGE_KEY_SETTINGS].newValue);
  });
  chrome.storage.local.get(STORAGE_KEY_SETTINGS).then(result => {
    if (!initialized) configure(result[STORAGE_KEY_SETTINGS]);
  });
})();

function startTools(features, signal) {
  const cache = new Map();

  const fmt = (d) =>
    d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "medium" });

  const isShorts = () => location.pathname.startsWith("/shorts");

  const videoId = () => {
    const u = new URL(location.href);
    return u.pathname === "/watch" ? u.searchParams.get("v") : null;
  };

  function getDate(id) {
    if (!cache.has(id)) {
      const p = (async () => {
        const r = await fetch("/watch?v=" + id, { credentials: "same-origin", signal });
        const t = await r.text();
        const m =
          t.match(/"publishDate":"([^"]+)"/) ||
          t.match(/"uploadDate":"([^"]+)"/) ||
          t.match(/itemprop="uploadDate" content="([^"]+)"/);
        return m ? m[1] : null;
      })();
      p.catch(() => cache.delete(id));
      cache.set(id, p);
    }
    return cache.get(id);
  }

  const style = document.createElement("style");
  style.textContent = `
    .bye-glyph{display:block;width:24px;height:24px;color:inherit}
    .bye-glyph svg{display:block;width:100%;height:100%}
  `;
  if (features.playback) document.head.appendChild(style);

  let tipEl = null;
  let hoverLeaf = null;

  function showTip(target, text) {
    if (!tipEl) {
      tipEl = document.createElement("div");
      tipEl.style.cssText =
        "position:fixed;z-index:2147483647;pointer-events:none;display:none;" +
        "background:rgba(97,97,97,.9);color:#fff;border-radius:4px;padding:8px;" +
        "font:400 12px/16px Roboto,Arial,sans-serif;white-space:nowrap;";
      document.body.appendChild(tipEl);
    }
    tipEl.textContent = text;
    tipEl.style.display = "block";
    const anchor =
      target.dataset.yutSide === "left" ? target.querySelector("button") || target : target;
    const r = anchor.getBoundingClientRect();
    const w = tipEl.offsetWidth;
    const h = tipEl.offsetHeight;
    let left;
    let top;
    if (target.dataset.yutSide === "left") {
      left = r.left - w - 8;
      top = r.top + (r.height - h) / 2;
    } else {
      left = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, innerWidth - w - 8));
      top = r.bottom + 8;
    }
    tipEl.style.left = left + "px";
    tipEl.style.top = top + "px";
  }

  const hideTip = () => {
    hoverLeaf = null;
    if (tipEl) tipEl.style.display = "none";
  };

  const CONTAINERS =
    "yt-lockup-view-model, ytd-rich-item-renderer, ytd-video-renderer, " +
    "ytd-grid-video-renderer, ytd-compact-video-renderer, ytd-playlist-video-renderer";
  const LEAF_SEL =
    ".yt-content-metadata-view-model__metadata-text, .inline-metadata-item";
  const ROW_SEL = ".yt-content-metadata-view-model__metadata-row, #metadata-line";

  function timeLeaf(target) {
    if (!target.closest) return null;
    const box = target.closest(CONTAINERS);
    if (!box) return null;
    let leaf = target.closest(LEAF_SEL);
    if (leaf) {
      const row = leaf.closest(ROW_SEL) || leaf.parentElement;
      const all = [...row.querySelectorAll(LEAF_SEL)].filter((x) =>
        x.textContent.trim()
      );
      if (all.length < 2 || all[all.length - 1] !== leaf) return null;
    } else {
      leaf = target;
      if (leaf.children.length || !/\bago\b|назад/i.test(leaf.textContent)) return null;
    }
    const t = leaf.textContent.trim();
    if (t.length > 40 || !/\d/.test(t) || /view|watching|просмотр/i.test(t)) return null;
    return { leaf, box };
  }

  function idFromBox(box) {
    const a = box.querySelector('a[href*="watch?v="], a[href*="/shorts/"]');
    if (!a) return null;
    try {
      const u = new URL(a.href);
      return (
        u.searchParams.get("v") ||
        (u.pathname.match(/^\/shorts\/([\w-]{11})/) || [])[1] ||
        null
      );
    } catch {
      return null;
    }
  }

  document.addEventListener(
    "mouseover",
    (e) => {
      const t = e.target.closest && e.target.closest("[data-yut-tip]");
      if (t) {
        hoverLeaf = null;
        showTip(t, t.dataset.yutTip);
        return;
      }
      const hit = features.timestamps && timeLeaf(e.target);
      if (!hit) {
        hideTip();
        return;
      }
      const { leaf, box } = hit;
      if (hoverLeaf === leaf) return;
      const id = idFromBox(box);
      if (!id) {
        hideTip();
        return;
      }
      hoverLeaf = leaf;
      showTip(leaf, "Loading…");
      getDate(id)
        .then((iso) => {
          if (hoverLeaf !== leaf) return;
          const d = iso ? new Date(iso) : null;
          if (!d || isNaN(d)) return hideTip();
          showTip(leaf, fmt(d));
        })
        .catch(() => {
          if (hoverLeaf === leaf) hideTip();
        });
    },
    { capture: true, signal }
  );
  window.addEventListener("scroll", hideTip, { capture: true, signal });

  const TIP_SEL =
    "ytd-watch-info-text tp-yt-paper-tooltip, ytd-watch-metadata tp-yt-paper-tooltip";
  const INFO_SEL =
    "ytd-watch-metadata #info-container #info, ytd-watch-info-text #info";
  const DETAILS_ROOTS =
    "ytd-structured-description-content-renderer, ytd-engagement-panel-section-list-renderer";

  function lastTextNode(root) {
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let n;
    let last = null;
    while ((n = w.nextNode())) if (n.nodeValue.trim()) last = n;
    return last;
  }

  function dateSpan(info) {
    const spans = [...info.querySelectorAll(":scope > span")].filter((s) =>
      s.textContent.trim()
    );
    return spans.length > 1 ? spans[spans.length - 1] : info;
  }

  const sameDay = (a, b) =>
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate();

  const changes = new Map();

  function patch(node, value, attribute = null) {
    const original = attribute ? node.getAttribute(attribute) : node.nodeValue;
    if (original === value) return;
    let edits = changes.get(node);
    if (!edits) changes.set(node, edits = new Map());
    const previous = edits.get(attribute);
    edits.set(attribute, { original: previous?.value === original ? previous.original : original, value });
    if (!attribute) node.nodeValue = value;
    else if (value === null) node.removeAttribute(attribute);
    else node.setAttribute(attribute, value);
  }

  function restoreDates(detachedOnly = false) {
    for (const [node, edits] of changes) {
      if (detachedOnly && node.isConnected) continue;
      for (const [attr, { original, value }] of edits) {
        if ((attr ? node.getAttribute(attr) : node.nodeValue) !== value) continue;
        if (!attr) node.nodeValue = original;
        else if (original === null) node.removeAttribute(attr);
        else node.setAttribute(attr, original);
      }
      changes.delete(node);
    }
  }

  function tagDetailDates(d, iso, time) {
    const isoDay = new Date(iso.slice(0, 10) + "T00:00:00");
    document.querySelectorAll(DETAILS_ROOTS).forEach((root) => {
      const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let n;
      while ((n = w.nextNode())) {
        const t = n.nodeValue.trim();
        if (t.length < 6 || t.length > 24 || !/\d{4}/.test(t)) continue;
        const el = n.parentElement;
        if (!el || el.closest("tp-yt-paper-tooltip")) continue;
        const p = new Date(t);
        if (isNaN(p) || (!sameDay(p, d) && !sameDay(p, isoDay))) continue;
        const text = t + ", " + time;
        patch(el, text, "data-yut-tip");
      }
    });
  }

  let busy = false;
  let previousId = null;
  async function updateVideo() {
    const id = videoId();
    restoreDates(id === previousId);
    previousId = id;
    if (!id || busy) return;
    busy = true;
    try {
      const iso = await getDate(id).catch(() => null);
      if (signal.aborted || !iso || id !== videoId()) return;
      const d = new Date(iso);
      if (isNaN(d)) return;
      const time = d.toLocaleTimeString(undefined, { timeStyle: "medium" });
      const suffix = ", " + time;

      tagDetailDates(d, iso, time);
      let patched = false;
      document.querySelectorAll(TIP_SEL).forEach((tip) => {
        const host = tip.querySelector("#tooltip") || tip;
        const node = lastTextNode(host);
        if (!node || !/\d/.test(node.nodeValue)) return;
        patched = true;
        if (!node.nodeValue.trimEnd().endsWith(suffix)) {
          patch(node, node.nodeValue.trimEnd() + suffix);
        }
      });

      document.querySelectorAll(INFO_SEL).forEach((info) => {
        const el = dateSpan(info);
        patch(el, null, "title");
        patch(el, patched ? null : "Uploaded: " + fmt(d), "data-yut-tip");
      });
    } finally {
      busy = false;
    }
  }

  const MODE_KEY = "bye-shorts-mode";
  const MODES = {
    scroll: { label: "Scroll", tip: "Change mode to Repeat" },
    repeat: { label: "Repeat", tip: "Change mode to Auto-Scroll" },
  };

  const SVG_NS = "http://www.w3.org/2000/svg";

  function svgIcon(parts) {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    parts.forEach(([tag, attrs]) => {
      const el = document.createElementNS(SVG_NS, tag);
      Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v));
      svg.appendChild(el);
    });
    return svg;
  }

  const ICONS = {
    scroll: () =>
      svgIcon([["polygon", { points: "8,3.5 16,3.5 16,11.5 20,11.5 12,20.5 4,11.5 8,11.5" }]]),
    repeat: () =>
      svgIcon([
        ["path", { d: "M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" }],
        ["path", { d: "M21 3v5h-5" }],
      ]),
  };

  let mode = "repeat";
  try {
    mode = localStorage.getItem(MODE_KEY) === "scroll" ? "scroll" : "repeat";
  } catch {}

  const ACTION_SEL = "button-view-model.ytwReelActionBarViewModelHostDesktopActionButton";
  const COMMENT_ICON = 'svg path[d^="M1 6a4 4 0 014-4h14"]';

  function isCommentsButton(vm) {
    if (!vm || vm.closest(".bye-auto")) return false;
    const b = vm.querySelector("button");
    if (!b) return false;
    if (/comment/i.test(b.getAttribute("aria-label") || "")) return true;
    return !!vm.querySelector(COMMENT_ICON);
  }

  let videoCache = null;
  let videoCacheAt = 0;

  function activeVideo() {
    const now = performance.now();
    if (videoCache && videoCache.isConnected && now - videoCacheAt < 250) return videoCache;
    const vids = [...document.querySelectorAll("video")].filter((v) => {
      const r = v.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.top < innerHeight * 0.75 && r.bottom > innerHeight * 0.25;
    });
    videoCache = vids.find((v) => !v.paused) || vids[0] || null;
    videoCacheAt = now;
    return videoCache;
  }

  const originalLoops = new Map();
  function setLoop(video, loop) {
    if (video.loop === loop) return;
    if (!originalLoops.has(video)) originalLoops.set(video, video.loop);
    video.loop = loop;
  }

  function restoreLoops(all) {
    for (const [video, loop] of originalLoops) {
      if (!all && video.isConnected) continue;
      video.loop = loop;
      originalLoops.delete(video);
    }
  }

  function paintButtons() {
    const m = MODES[mode];
    document.querySelectorAll(".bye-auto").forEach((b) => {
      const g = b.querySelector(".bye-glyph");
      const l = b.querySelector(".ytSpecButtonShapeWithLabelLabel span");
      const btn = b.querySelector("button");
      if (g) g.replaceChildren(ICONS[mode]());
      if (l) l.textContent = m.label;
      if (btn) btn.setAttribute("aria-label", m.tip);
      b.dataset.yutTip = m.tip;
    });
  }

  function buildButton(item) {
    const b = item.cloneNode(true);
    b.classList.add("bye-auto");
    b.dataset.yutSide = "left";
    b.removeAttribute("id");
    const icon = b.querySelector(".ytIconWrapperHost");
    if (icon) {
      icon.replaceChildren();
      icon.style.display = "flex";
      icon.style.alignItems = "center";
      icon.style.justifyContent = "center";
      const g = document.createElement("span");
      g.className = "bye-glyph";
      icon.appendChild(g);
    }
    b.addEventListener(
      "click",
      (e) => {
        e.stopPropagation();
        e.preventDefault();
        mode = mode === "scroll" ? "repeat" : "scroll";
        try {
          localStorage.setItem(MODE_KEY, mode);
        } catch {}
        paintButtons();
        const v = activeVideo();
        if (v) setLoop(v, mode === "repeat");
        showTip(b, b.dataset.yutTip);
      },
      true
    );
    return b;
  }

  function injectButtons() {
    document.querySelectorAll(ACTION_SEL).forEach((vm) => {
      if (!isCommentsButton(vm)) return;
      let item = vm;
      while (item.parentElement && item.parentElement.children.length < 3) {
        item = item.parentElement;
      }
      const bar = item.parentElement;
      if (!bar || bar.querySelector(".bye-auto")) return;
      bar.insertBefore(buildButton(item), bar.firstElementChild);
      paintButtons();
    });
  }

  function goNext() {
    const btn =
      document.querySelector("#navigation-button-down button") ||
      document.querySelector('button[aria-label="Next video"]') ||
      document.querySelector("#navigation-button-down");
    if (btn) {
      btn.click();
      return;
    }
    const init = {
      key: "ArrowDown",
      code: "ArrowDown",
      keyCode: 40,
      which: 40,
      bubbles: true,
      cancelable: true,
    };
    document.body.dispatchEvent(new KeyboardEvent("keydown", init));
  }

  let advancedKey = "";
  let lastKey = "";
  let lastTime = 0;

  function advance() {
    const key = location.pathname;
    if (advancedKey === key) return;
    advancedKey = key;
    goNext();
  }

  function checkAdvance() {
    const v = activeVideo();
    if (!v) return;
    const key = location.pathname;
    if (key !== lastKey) {
      lastKey = key;
      advancedKey = "";
      lastTime = 0;
    }
    const wantLoop = mode === "repeat";
    setLoop(v, wantLoop);
    if (mode !== "scroll") return;
    const d = v.duration;
    if (!d || !isFinite(d)) return;
    const wrapped = lastTime > d * 0.8 && v.currentTime < 0.6;
    const nearEnd = v.currentTime >= d - 0.3;
    lastTime = v.currentTime;
    if (wrapped || nearEnd || v.ended) advance();
  }

  document.addEventListener(
    "ended",
    (e) => {
      if (features.playback && mode === "scroll" && isShorts() && e.target instanceof HTMLVideoElement) {
        advance();
      }
    },
    { capture: true, signal }
  );

  function openCommentsPanel() {
    const open = [...document.querySelectorAll("ytd-engagement-panel-section-list-renderer")].filter(
      (p) => {
        const vis = p.getAttribute("visibility");
        return p.getClientRects().length > 0 && (!vis || vis.includes("EXPANDED"));
      }
    );
    return open.find((p) => /comment/i.test(p.getAttribute("target-id") || "")) || null;
  }

  function closeButtonOf(panel) {
    return (
      panel.querySelector("#visibility-button button") ||
      panel.querySelector('ytd-engagement-panel-title-header-renderer button[aria-label*="lose" i]')
    );
  }

  document.addEventListener(
    "click",
    (e) => {
      if (!features.comments || !isShorts() || !e.target.closest) return;
      const vm = e.target.closest(ACTION_SEL);
      if (!vm || !isCommentsButton(vm)) return;
      const panel = openCommentsPanel();
      if (!panel) return;
      const close = closeButtonOf(panel);
      if (!close) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      close.click();
    },
    { capture: true, signal }
  );

  const INFO_BOX = ".ytReelPlayerOverlayViewModelMetadataContainer";

  let infoPos = null;
  let infoSnap = null;
  let ghost = null;
  let ghostText = "";
  let hiddenReal = null;
  let originalVisibility = "";

  function currentBox() {
    const boxes = [...document.querySelectorAll(INFO_BOX)];
    return (
      boxes.find((b) => {
        const r = b.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && r.top < innerHeight && r.bottom > 0;
      }) ||
      boxes[0] ||
      null
    );
  }

  function unhideReal() {
    if (hiddenReal) {
      if (hiddenReal.style.visibility === "hidden") hiddenReal.style.visibility = originalVisibility;
      hiddenReal = null;
    }
  }

  function removeGhost() {
    unhideReal();
    if (ghost) {
      ghost.remove();
      ghost = null;
      ghostText = "";
    }
  }

  function signature(node) {
    const imgs = [...node.querySelectorAll("img")].map(
      (i) => (i.currentSrc || i.src) + (i.classList.contains("ytCoreImageLoaded") ? "1" : "0")
    );
    return node.textContent + "|" + imgs.join("|");
  }

  function syncGhost(box) {
    let text = box ? box.textContent : "";
    let node = box;
    let sig = box ? signature(box) : "";
    if (!text.trim() && infoSnap && infoSnap.key === location.pathname) {
      text = infoSnap.text;
      node = infoSnap.node;
      sig = infoSnap.sig;
    }
    if (!node || !text.trim()) {
      removeGhost();
      return;
    }
    if (!ghost) {
      ghost = document.createElement("div");
      document.body.appendChild(ghost);
    }
    const pos = infoPos || {
      left: 24,
      bottom: 24,
      width: Math.min(697, innerWidth * 0.4),
    };
    ghost.style.cssText =
      "position:fixed;z-index:2147483000;box-sizing:border-box;padding:8px;border-radius:12px;" +
      "color:#fff;font-family:Roboto,Arial,sans-serif;background:rgba(0,0,0,.55);" +
      "left:" + pos.left + "px;bottom:" + pos.bottom + "px;width:max-content;max-width:" + pos.width + "px;";
    if (ghostText !== sig) {
      const c = node.cloneNode(true);
      c.style.removeProperty("visibility");
      c.style.setProperty("background", "none");
      c.style.setProperty("backdrop-filter", "none");
      c.style.setProperty("width", "auto");
      c.querySelectorAll(
        "yt-subscribe-button-view-model, .ytReelChannelBarViewModelReelSubscribeButton"
      ).forEach((el) => el.remove());
      ghost.replaceChildren(c);
      ghostText = sig;
    }
    if (box && hiddenReal !== box) {
      unhideReal();
      originalVisibility = box.style.visibility;
      box.style.setProperty("visibility", "hidden");
      hiddenReal = box;
    }
  }

  function keepShortsInfo() {
    const open = !!openCommentsPanel();
    const box = currentBox();

    if (!open) {
      removeGhost();
      if (box && box.getClientRects().length > 0) {
        const r = box.getBoundingClientRect();
        infoPos = { left: r.left, bottom: innerHeight - r.bottom, width: r.width };
        const text = box.textContent;
        const sig = signature(box);
        const key = location.pathname;
        if (!infoSnap || infoSnap.key !== key || infoSnap.sig !== sig) {
          infoSnap = { key, text, sig, node: box.cloneNode(true) };
        }
      }
      return;
    }

    syncGhost(box);
  }

  function shortsTick() {
    const shorts = isShorts();
    restoreLoops(!shorts);
    if (!shorts) {
      removeGhost();
      return;
    }
    if (features.playback) {
      injectButtons();
      checkAdvance();
    }
    if (features.info) keepShortsInfo();
  }

  let dateTimer, shortsTimer;
  if (features.timestamps) {
    dateTimer = setInterval(updateVideo, 1000);
    window.addEventListener("yt-navigate-finish", updateVideo, { signal });
    updateVideo();
  }
  if (features.playback || features.info) {
    shortsTimer = setInterval(shortsTick, 200);
    shortsTick();
  }
  signal.addEventListener("abort", () => {
    clearInterval(dateTimer);
    clearInterval(shortsTimer);
    hideTip();
    tipEl?.remove();
    style.remove();
    restoreDates();
    restoreLoops(true);
    removeGhost();
    document.querySelectorAll(".bye-auto").forEach(button => button.remove());
  });
}

function startSeekBar(_features, signal) {
  const style = document.createElement("style");
  style.textContent = `
    ytd-shorts [class*="progress-bar" i],
    ytd-shorts [class*="progressbar" i],
    ytd-shorts yt-progress-bar,
    ytd-shorts yt-progress-bar-line{visibility:hidden!important}
    .sb-hit{position:fixed;z-index:2147483000;display:none;overflow:hidden;cursor:pointer;touch-action:none}
    .sb-band{position:absolute;left:0;right:0;bottom:0;box-sizing:border-box;border-bottom:3px solid rgba(255,255,255,.3);transition:border-bottom-width .1s}
    .sb-fill{border-bottom-color:var(--bye-progress)}
    .sb-rainbow .sb-fill{
      border-bottom-color:transparent;
      background-image:${RAINBOW_GRADIENT};
      background-origin:border-box;
      mask:linear-gradient(#fff 0 0) padding-box,linear-gradient(#fff 0 0);
      mask-composite:exclude;
    }
    .sb-dot{position:absolute;border-radius:50%;background:var(--bye-progress);transition:width .1s,height .1s}
    .sb-time{position:fixed;z-index:2147483000;display:none;opacity:0;pointer-events:none;box-sizing:border-box;padding:4px 8px;border-radius:6px;background:rgba(0,0,0,.4);backdrop-filter:blur(3px);color:#fff;font:500 12px/16px Roboto,Arial,sans-serif;transition:opacity .15s}
  `;
  document.head.appendChild(style);

  const hit = document.createElement("div");
  hit.className = "sb-hit";
  const band = document.createElement("div");
  band.className = "sb-band";
  const fill = document.createElement("div");
  fill.className = "sb-band sb-fill";
  const dot = document.createElement("div");
  dot.className = "sb-dot";
  hit.append(band, fill, dot);
  const time = document.createElement("div");
  time.className = "sb-time";
  document.body.append(hit, time);

  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  let rainbow = false;
  function updateColor(settings) {
    rainbow = settings.rainbow;
    hit.classList.toggle("sb-rainbow", rainbow);
    hit.style.setProperty("--bye-progress", settings.progressColor);
    if (!rainbow) {
      put(dot, "backgroundColor", "");
      put(fill, "backgroundPositionX", "");
    }
  }

  const THIN = 3;
  const THICK = 5;

  let mx = -1;
  let my = -1;
  let dragging = false;
  let current = null;
  let running = false;
  let cached = { v: null, el: null, radius: 12, at: 0 };
  let vid = null;
  let vidAt = 0;
  const applied = new WeakMap();

  function put(el, prop, value) {
    let c = applied.get(el);
    if (!c) {
      c = {};
      applied.set(el, c);
    }
    if (c[prop] === value) return;
    c[prop] = value;
    el.style[prop] = value;
  }

  document.addEventListener(
    "pointermove",
    (e) => {
      mx = e.clientX;
      my = e.clientY;
    },
    { capture: true, signal }
  );
  document.documentElement.addEventListener("mouseleave", () => {
    mx = -1;
    my = -1;
  }, { signal });

  const clock = (s) => {
    const t = Math.max(0, Math.floor(s));
    const h = Math.floor(t / 3600);
    const m = Math.floor((t % 3600) / 60);
    const r = t % 60;
    const pad = (n) => (n < 10 ? "0" + n : "" + n);
    return h ? h + ":" + pad(m) + ":" + pad(r) : m + ":" + pad(r);
  };

  const isShorts = () => location.pathname.startsWith("/shorts");

  function activeVideo() {
    const now = performance.now();
    if (vid && vid.isConnected && now - vidAt < 300) return vid;
    const vids = [...document.querySelectorAll("video")].filter((v) => {
      const r = v.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.top < innerHeight * 0.75 && r.bottom > innerHeight * 0.25;
    });
    vid = vids.find((v) => !v.paused) || vids[0] || null;
    vidAt = now;
    return vid;
  }

  function roundedBox(v) {
    let el = v;
    for (let i = 0; i < 8 && el && el !== document.body; i++) {
      const raw = getComputedStyle(el).borderBottomLeftRadius;
      const rad = parseFloat(raw);
      if (rad > 0 && !raw.includes("%")) return { el, radius: rad };
      el = el.parentElement;
    }
    return { el: v, radius: 12 };
  }

  function hideAll() {
    put(hit, "display", "none");
    put(time, "display", "none");
  }

  function frame() {
    if (signal.aborted) return;
    if (!isShorts()) {
      running = false;
      current = null;
      hideAll();
      return;
    }

    const v = activeVideo();
    if (!v || !isFinite(v.duration) || v.duration <= 0) {
      current = null;
      hideAll();
      requestAnimationFrame(frame);
      return;
    }
    current = v;

    const now = performance.now();
    if (cached.v !== v || now - cached.at > 1000) {
      const rb = roundedBox(v);
      cached = { v, el: rb.el, radius: rb.radius, at: now };
    }

    const r = cached.el.getBoundingClientRect();
    const left = Math.max(r.left, 0);
    const right = Math.min(r.right, innerWidth);
    const bottom = Math.min(r.bottom, innerHeight);
    const W = right - left;
    if (W <= 0) {
      hideAll();
      requestAnimationFrame(frame);
      return;
    }

    const R = r.bottom <= innerHeight + 1 ? Math.min(cached.radius, W / 2) : 0;
    const hover = dragging || hit.matches(":hover");
    const T = hover ? THICK : THIN;
    const size = hover ? 12 : 9;
    const hitH = R + 14;
    const frac = Math.min(Math.max(v.currentTime / v.duration, 0), 1);
    const pct = frac * 100;
    const corner = "0 0 " + R + "px " + R + "px";

    put(hit, "display", "block");
    put(hit, "left", left + "px");
    put(hit, "top", bottom - hitH + "px");
    put(hit, "width", W + "px");
    put(hit, "height", hitH + "px");
    put(hit, "borderRadius", corner);

    [band, fill].forEach((b) => {
      put(b, "height", Math.max(R, T) + "px");
      put(b, "borderRadius", corner);
      put(b, "borderBottomWidth", T + "px");
    });
    put(fill, "clipPath", "inset(0 " + (100 - pct) + "% 0 0)");

    if (rainbow) {
      const phase = reducedMotion.matches ? 0 : (now % 6000) / 6000;
      put(fill, "backgroundPositionX", -phase * W + "px");
      put(dot, "backgroundColor", "hsl(" + (frac + phase) * 360 + " 100% 50%)");
    }
    const x = frac * W;
    const edge = Math.min(x, W - x);
    const lift = R > 0 && edge < R ? R - Math.sqrt(R * R - (R - edge) * (R - edge)) : 0;
    const cy = lift + T / 2;
    put(dot, "width", size + "px");
    put(dot, "height", size + "px");
    put(dot, "left", x - size / 2 + "px");
    put(dot, "bottom", cy - size / 2 + "px");

    const inside =
      dragging || (mx >= r.left && mx <= r.right && my >= r.top && my <= r.bottom);
    put(time, "display", "block");
    put(time, "opacity", inside ? "1" : "0");
    put(time, "left", left + 12 + "px");
    put(time, "top", bottom - 20 - 24 + "px");
    const label = clock(v.currentTime) + " / " + clock(v.duration);
    if (time.textContent !== label) time.textContent = label;

    requestAnimationFrame(frame);
  }

  function ensureRunning() {
    if (running || !isShorts()) return;
    running = true;
    requestAnimationFrame(frame);
  }

  function seekTo(clientX) {
    if (!current) return;
    const r = hit.getBoundingClientRect();
    if (!r.width) return;
    const f = Math.min(Math.max((clientX - r.left) / r.width, 0), 1);
    current.currentTime = f * current.duration;
  }

  const endDrag = () => {
    dragging = false;
    hit.classList.remove("sb-drag");
  };

  hit.addEventListener("pointerdown", (e) => {
    dragging = true;
    hit.classList.add("sb-drag");
    try {
      hit.setPointerCapture(e.pointerId);
    } catch {}
    seekTo(e.clientX);
    e.preventDefault();
    e.stopPropagation();
  });
  hit.addEventListener("pointermove", (e) => {
    if (dragging) seekTo(e.clientX);
  });
  hit.addEventListener("pointerup", endDrag);
  hit.addEventListener("pointercancel", endDrag);
  hit.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
  });

  window.addEventListener("yt-navigate-finish", ensureRunning, { signal });
  const interval = setInterval(ensureRunning, 1000);
  signal.addEventListener("abort", () => {
    clearInterval(interval);
    hit.remove();
    time.remove();
    style.remove();
  });
  ensureRunning();
  return updateColor;
}

function startRadio(features, signal) {
  const PATHS = ["M474.52 318.12C501.79 327.19 517.66 356.16 510.13 384.29L489.27 462.15C482.86 486.08 461.11 502.79 436.36 502.79C432.68 502.79 428.99 502.4 425.36 501.65C421.32 507.5 414.59 511.21 407.19 511.21H407.18C405.26 511.21 403.33 510.96 401.45 510.46L360.85 499.58C355.14 498.05 350.37 494.39 347.42 489.28C344.47 484.17 343.69 478.21 345.22 472.5L390.55 303.3C393.14 293.65 401.92 286.91 411.9 286.91C413.46 286.91 415.02 287.08 416.56 287.42C424.93 251.91 424.05 223.79 423.76 218.2L423.74 217.84C423.73 217.42 423.72 217.02 423.72 216.63C423.72 174.7 407.94 136.39 382.03 107.29C381.22 106.38 380.4 105.48 379.58 104.59C379.43 104.44 379.29 104.28 379.14 104.12C378.24 103.16 377.33 102.22 376.41 101.28C376.34 101.21 376.28 101.14 376.21 101.07C346.48 70.96 306.27 53.37 264.04 52.09C263.9 52.08 263.77 52.08 263.63 52.07C262.18 52.03 260.73 52.01 259.27 52.01C259.25 52.01 259.23 52.01 259.21 52.01L258.94 52.01L258.67 52.01C258.65 52.01 258.63 52.01 258.61 52.01H258.58C257.14 52.01 255.69 52.03 254.25 52.07C254.1 52.08 253.96 52.08 253.81 52.09C213.04 53.33 174.15 69.78 144.76 98.02C144.72 98.07 144.67 98.11 144.62 98.16C143.67 99.07 142.73 100 141.8 100.94C141.59 101.16 141.38 101.38 141.17 101.6C140.4 102.38 139.65 103.17 138.9 103.96C138.62 104.25 138.36 104.54 138.09 104.83C137.4 105.58 136.71 106.33 136.03 107.09C110.01 136.22 94.17 174.61 94.17 216.62C94.17 217.02 94.16 217.42 94.14 217.82L94.12 218.23C93.84 223.72 92.96 251.66 101.22 286.95C110.53 287.42 118.92 293.81 121.46 303.29L156.17 432.85L156.17 432.85C158.45 441.35 160.73 449.85 163.01 458.35L163.01 458.36L166.8 472.5C169.95 484.27 162.94 496.42 151.16 499.57L110.56 510.45C108.65 510.97 106.73 511.21 104.84 511.21C97.57 511.21 90.74 507.58 86.64 501.65C82.97 502.41 79.27 502.79 75.59 502.79C66.09 502.79 56.72 500.3 48.27 495.43C35.6 488.11 26.53 476.29 22.74 462.15L1.88 384.29C-5.66 356.17 10.2 327.2 37.48 318.12C37.73 314.89 38.68 311.73 40.35 308.84C42.88 304.46 46.76 301.15 51.4 299.33C41.85 258.9 42.47 225.85 42.95 215.97C43.11 160.96 64 110.73 98.18 72.65C98.35 72.41 98.54 72.18 98.74 71.96C105.88 64.06 113.57 56.76 121.7 50.08C121.77 50.02 121.83 49.97 121.9 49.91C123.02 49 124.14 48.09 125.28 47.2C125.68 46.88 126.08 46.56 126.49 46.25C127.35 45.58 128.21 44.92 129.07 44.27C129.85 43.68 130.64 43.1 131.43 42.52C131.96 42.13 132.49 41.74 133.03 41.36C134.31 40.44 135.6 39.53 136.9 38.63C136.97 38.58 137.05 38.53 137.12 38.48C170.32 15.73 210.15 1.99 253.04 0.87C253.06 0.87 253.07 0.86 253.09 0.86C254.98 0.81 256.88 0.79 258.78 0.79C258.81 0.79 258.84 0.79 258.87 0.79C258.94 0.79 259.02 0.79 259.09 0.79C260.81 0.79 262.52 0.81 264.23 0.86C264.59 0.87 264.94 0.87 265.3 0.88C303.35 1.98 340.36 13.07 372.68 33.16C381.83 38.83 390.48 45.19 398.62 52.1C398.72 52.19 398.82 52.27 398.92 52.35C402.95 55.79 406.86 59.37 410.63 63.09C410.88 63.34 411.13 63.58 411.38 63.83C412.38 64.83 413.37 65.84 414.35 66.86C414.87 67.39 415.38 67.93 415.89 68.47C416.82 69.45 417.74 70.44 418.65 71.44C418.81 71.61 418.98 71.79 419.14 71.96C419.21 72.04 419.26 72.12 419.33 72.19C431.63 85.83 442.23 101.01 450.76 117.44C454.87 125.34 458.49 133.51 461.58 141.86C470.36 165.58 474.85 190.51 474.93 215.97C475.42 226.15 476.04 260.49 465.77 302.23C470.8 306.02 474 311.82 474.52 318.12ZM436.4 124.9C429.71 112.02 421.76 100.09 412.76 89.22C409.32 85.06 405.64 81.08 401.87 77.22C368.13 42.7 322.99 21.55 275.2 17.64C274.83 17.61 274.45 17.57 274.08 17.55C273.11 17.47 272.14 17.42 271.17 17.36C269.95 17.29 268.73 17.22 267.5 17.17C266.76 17.14 266.01 17.1 265.27 17.08C263.24 17.02 261.21 16.98 259.17 16.97H259.17L259.11 16.98C258.99 16.98 258.86 16.98 258.73 16.97C215.17 16.97 172.94 31.41 138.51 57.4C138.51 57.41 138.49 57.42 138.48 57.43C137.29 58.33 136.1 59.25 134.92 60.19C134.49 60.53 134.06 60.88 133.63 61.22C132.88 61.83 132.14 62.43 131.4 63.05C130.67 63.65 129.95 64.26 129.24 64.87C128.8 65.25 128.37 65.62 127.94 65.99C127 66.8 126.08 67.62 125.17 68.44C124.96 68.63 124.75 68.82 124.54 69.01C123.47 69.98 122.41 70.97 121.36 71.97C121.31 72.01 121.25 72.06 121.2 72.11C119.44 73.79 117.72 75.5 116.03 77.24C112.25 81.11 108.62 85.12 105.17 89.28C76.52 123.76 59.23 168.01 59.13 216.19C59.13 216.32 59.12 216.45 59.12 216.57C58.67 225.61 58.02 256.67 67 295L78.12 292.02L85.33 290.09C76.71 252.91 77.65 223.26 77.95 217.37L77.97 216.99C77.98 216.91 77.98 216.77 77.98 216.62C77.98 173.46 93.2 133.78 118.55 102.65C121.96 98.46 125.56 94.41 129.33 90.54C129.62 90.24 129.93 89.94 130.23 89.64C130.72 89.14 131.21 88.65 131.7 88.16C132.24 87.63 132.78 87.11 133.32 86.58C133.88 86.04 134.44 85.51 135.01 84.98C135.49 84.52 135.97 84.07 136.46 83.62C137.12 83.01 137.79 82.41 138.46 81.81C138.86 81.46 139.25 81.1 139.65 80.76C140.47 80.04 141.29 79.33 142.12 78.62C142.38 78.41 142.63 78.19 142.88 77.98C143.92 77.11 144.96 76.26 146.02 75.42C146.07 75.37 146.12 75.33 146.18 75.29C175.95 51.52 213.36 36.93 254.08 35.88C255.6 35.85 257.12 35.82 258.65 35.82C258.67 35.8 258.71 35.81 258.75 35.82C258.77 35.82 258.78 35.82 258.8 35.82H259.08C259.11 35.82 259.19 35.82 259.21 35.82C260.74 35.83 262.26 35.85 263.78 35.88C306.07 36.97 344.8 52.66 375.1 78.08C375.24 78.19 375.37 78.31 375.5 78.42C376.46 79.23 377.41 80.04 378.35 80.87C378.63 81.12 378.91 81.37 379.19 81.62C379.98 82.32 380.77 83.03 381.55 83.75C381.92 84.1 382.3 84.45 382.68 84.8C383.36 85.44 384.03 86.08 384.7 86.72C385.13 87.15 385.57 87.57 386.01 88C386.61 88.6 387.2 89.19 387.8 89.79C388.04 90.05 388.3 90.29 388.54 90.54C392.3 94.43 395.91 98.46 399.32 102.65C424.67 133.78 439.89 173.46 439.89 216.62C439.89 216.77 439.89 216.91 439.9 217.06L439.92 217.39C440.23 223.38 441.19 253.69 432.2 291.57L450.52 296.48C459.86 257.48 459.21 225.79 458.75 216.58C458.75 216.45 458.74 216.32 458.74 216.19C458.7 192.58 454.54 169.46 446.4 147.48L446.4 147.48C443.55 139.76 440.2 132.2 436.4 124.9ZM140.54 437.04 105.83 307.48C104.98 304.33 101.73 302.45 98.57 303.3L97.19 303.67C97.19 303.67 97.18 303.67 97.18 303.67L85.18 306.88L57.97 314.18C56.44 314.59 55.16 315.57 54.37 316.94C53.58 318.31 53.37 319.9 53.78 321.43L53.92 321.98L53.92 321.98V321.98L98.96 490.08C98.96 490.08 98.97 490.09 98.97 490.09C98.97 490.09 98.97 490.1 98.97 490.1L99.11 490.64C99.96 493.79 103.21 495.67 106.37 494.83L146.97 483.94C150.13 483.1 152.01 479.84 151.16 476.69L147.38 462.55L147.37 462.54C145.1 454.04 142.82 445.54 140.54 437.04ZM422.84 453.48 458.08 321.98C458.08 321.96 458.09 321.95 458.09 321.94L458.23 321.43C459.06 318.32 457.24 315.11 454.16 314.22C454.14 314.21 454.12 314.21 454.1 314.2C454.03 314.18 453.93 314.15 453.84 314.12L452.05 313.64L420.31 305.14C420.3 305.13 420.29 305.13 420.28 305.13L413.43 303.29C412.92 303.16 412.41 303.09 411.89 303.09C409.22 303.09 406.87 304.9 406.17 307.48L360.84 476.69C360.43 478.22 360.64 479.81 361.43 481.18C362.22 482.55 363.5 483.53 365.03 483.94L405.64 494.82C406.14 494.96 406.66 495.03 407.18 495.03C409.85 495.03 412.2 493.22 412.89 490.64ZM81.17 486.19 40.45 334.26C22.56 341.41 12.39 361.03 17.5 380.1L38.37 457.96C41.04 467.93 47.43 476.26 56.36 481.41C63.96 485.8 72.62 487.43 81.17 486.19ZM494.49 380.1C499.61 361.03 489.45 341.4 471.55 334.24L430.83 486.2C432.67 486.46 434.51 486.6 436.36 486.6C453.79 486.6 469.11 474.82 473.63 457.96Z"];
  const NS = "http://www.w3.org/2000/svg";

  const style = document.createElement("style");
  style.textContent = `
    .rb-btn svg{display:block;width:100%;height:100%;pointer-events:none}
    .rb-btn[data-state="ready"]{background:var(--yt-spec-text-primary,#fff)!important;color:var(--yt-spec-base-background,#0f0f0f)!important}
    .rb-btn[data-state="loading"]{opacity:.6;cursor:progress}
    .rb-btn[data-state="error"]{color:#ff4e45!important}
  `;
  document.head.appendChild(style);

  const TIPS = {
    idle: "Start track radio",
    loading: "Loading radio…",
    ready: "Turn off radio",
    error: "Couldn't load radio",
  };

  const INFO_COOLDOWN = 10000;
  const PLAN_COOLDOWN = 15000;
  const FETCH_TIMEOUT = 10000;

  const read = (k, f) => {
    try {
      const v = JSON.parse(sessionStorage.getItem(k));
      return v == null ? f : v;
    } catch {
      return f;
    }
  };
  const write = (k, v) => {
    try {
      sessionStorage.setItem(k, JSON.stringify(v));
    } catch {}
  };

  function loadSession() {
    const v = read("rb-session", null);
    if (!v || typeof v !== "object" || Array.isArray(v)) return { active: false, list: "" };
    const list = typeof v.list === "string" && /^RD[\w-]{1,40}$/.test(v.list) ? v.list : "";
    return { active: v.active === true, list };
  }

  function loadPlayed() {
    const v = read("rb-played", []);
    if (!Array.isArray(v)) return [];
    return v.filter((x) => typeof x === "string" && /^[\w-]{11}$/.test(x)).slice(-400);
  }

  const infoCache = new Map();
  const listCache = new Map();
  const planCache = new Map();
  const readyPlans = new Map();
  const musicIds = new Set();
  let session = loadSession();
  let played = loadPlayed();
  let generation = 0;
  let btn = null;
  let wrap = null;
  let tipEl = null;
  let busy = false;
  let planning = null;
  let takingOver = null;
  let going = false;
  let errorUntil = 0;
  let errorId = null;

  const params = () => new URLSearchParams(location.search);
  const currentId = () => (location.pathname === "/watch" ? params().get("v") : null);

  function cap(collection, max) {
    while (collection.size > max) collection.delete(collection.keys().next().value);
  }

  function forgetLater(map, key, entry, ms) {
    setTimeout(() => {
      if (map.get(key) === entry) map.delete(key);
    }, ms);
  }

  function markPlayed(id) {
    if (played.includes(id)) return;
    played.push(id);
    if (played.length > 400) played = played.slice(-400);
    write("rb-played", played);
  }

  function saveSession() {
    write("rb-session", session);
  }

  function fetchPage(url) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), FETCH_TIMEOUT);
    return fetch(url, { credentials: "same-origin", signal: AbortSignal.any([signal, ctl.signal]) })
      .then((r) => {
        if (!r.ok) throw new Error("http " + r.status);
        return r.text();
      })
      .finally(() => clearTimeout(timer));
  }

  function objectAfter(html, key) {
    const k = html.indexOf(key);
    if (k < 0) return "";
    const start = html.indexOf("{", k);
    if (start < 0) return "";
    let depth = 0;
    let inStr = false;
    let esc = false;
    const end = Math.min(html.length, start + 60000);
    for (let j = start; j < end; j++) {
      const ch = html[j];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === "\\") esc = true;
        else if (ch === '"') inStr = false;
      } else if (ch === '"') {
        inStr = true;
      } else if (ch === "{") {
        depth++;
      } else if (ch === "}") {
        depth--;
        if (depth === 0) return html.slice(start, j + 1);
      }
    }
    return html.slice(start, Math.min(end, start + 30000));
  }

  function isMusic(html) {
    const micro = objectAfter(html, '"playerMicroformatRenderer"');
    const c = micro.match(/"category"\s*:\s*"([^"]*)"/);
    const category = c ? c[1] : "";
    if (category === "Music") return true;
    if (/<meta itemprop="genre" content="Music">/.test(html)) return true;
    if (!micro && /"category"\s*:\s*"Music"/.test(html)) return true;
    if (/"ownerChannelName"\s*:\s*"[^"]*- Topic"/.test(micro)) return true;
    const details = objectAfter(html, '"videoDetails"');
    if (details.includes('"shortDescription":"Provided to YouTube by')) return true;
    if (category) return false;
    return objectAfter(html, '"videoOwnerRenderer"').includes("OFFICIAL_ARTIST_BADGE");
  }

  function collect(node, out) {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      node.forEach((n) => collect(n, out));
      return;
    }
    const r = node.playlistPanelVideoRenderer;
    if (r && typeof r.videoId === "string") out.push(r.videoId);
    Object.keys(node).forEach((k) => collect(node[k], out));
  }

  function panelIds(data) {
    const results = data && data.contents && data.contents.twoColumnWatchNextResults;
    const panel = results && results.playlist && results.playlist.playlist;
    if (!panel || !Array.isArray(panel.contents)) return [];
    const out = [];
    panel.contents.forEach((item) => {
      const wrapper = item && item.playlistPanelVideoWrapperRenderer;
      const r =
        (item && item.playlistPanelVideoRenderer) ||
        (wrapper && wrapper.primaryRenderer && wrapper.primaryRenderer.playlistPanelVideoRenderer);
      if (r && typeof r.videoId === "string") out.push(r.videoId);
    });
    return out;
  }

  function playlistIds(html) {
    let out = [];
    const m = html.match(/var ytInitialData = (\{[\s\S]*?\});<\/script>/);
    if (m) {
      try {
        const data = JSON.parse(m[1]);
        out = panelIds(data);
        if (!out.length) collect(data, out);
      } catch {}
    }
    if (!out.length) {
      const re = /"playlistPanelVideoRenderer":\{[\s\S]{0,4000}?"videoId":"([\w-]{11})"/g;
      let x;
      while ((x = re.exec(html))) out.push(x[1]);
    }
    return [...new Set(out)];
  }

  function getInfo(id) {
    if (!infoCache.has(id)) {
      const p = fetchPage("/watch?v=" + id + "&hl=en").then(isMusic);
      p.catch(() => forgetLater(infoCache, id, p, INFO_COOLDOWN));
      infoCache.set(id, p);
      cap(infoCache, 120);
    }
    return infoCache.get(id);
  }

  function getList(id, list) {
    const key = id + "|" + list;
    if (!listCache.has(key)) {
      const p = fetchPage("/watch?v=" + id + "&list=" + list + "&hl=en").then((html) => {
        const ids = playlistIds(html);
        if (!ids.length) forgetLater(listCache, key, p, PLAN_COOLDOWN);
        return ids;
      });
      p.catch(() => forgetLater(listCache, key, p, PLAN_COOLDOWN));
      listCache.set(key, p);
      cap(listCache, 60);
    }
    return listCache.get(key);
  }

  function firstUnplayed(ids, from, skip) {
    for (let i = Math.max(from, 0); i < ids.length; i++) {
      if (ids[i] !== skip && !played.includes(ids[i])) return i;
    }
    return -1;
  }

  async function makePlan(id) {
    let list = session.list || "RD" + id;
    let ids = await getList(id, list);
    let at = ids.indexOf(id);
    let pick = at >= 0 ? firstUnplayed(ids, at + 1, id) : -1;
    if (pick < 0) {
      list = "RD" + id;
      ids = await getList(id, list);
      at = ids.indexOf(id);
      pick = firstUnplayed(ids, at >= 0 ? at + 1 : 0, id);
    }
    if (pick < 0) return null;
    return { id: ids[pick], index: pick + 1, list };
  }

  function planFor(id) {
    const key = id + "|" + session.list;
    if (!planCache.has(key)) {
      const gen = generation;
      const p = makePlan(id).then((plan) => {
        if (gen !== generation) return null;
        if (plan) {
          readyPlans.set(id, plan);
          cap(readyPlans, 60);
        } else {
          forgetLater(planCache, key, p, PLAN_COOLDOWN);
        }
        return plan;
      });
      p.catch(() => forgetLater(planCache, key, p, PLAN_COOLDOWN));
      planCache.set(key, p);
      cap(planCache, 60);
    }
    return planCache.get(key);
  }

  function resetPlans() {
    generation++;
    planCache.clear();
    readyPlans.clear();
    planning = null;
  }

  function trackEnded() {
    const v = document.querySelector("video.html5-main-video") || document.querySelector("video");
    return !!v && (v.ended || (v.duration > 0 && v.currentTime >= v.duration - 0.3));
  }

  function go(plan) {
    if (going) return;
    going = true;
    session.list = plan.list;
    saveSession();
    location.assign("/watch?v=" + plan.id + "&list=" + plan.list + "&index=" + plan.index);
  }

  function showTip() {
    if (!btn) return;
    if (!tipEl) {
      tipEl = document.createElement("div");
      tipEl.style.cssText =
        "position:fixed;z-index:2147483647;pointer-events:none;display:none;" +
        "background:rgba(97,97,97,.9);color:#fff;border-radius:4px;padding:8px;" +
        "font:400 12px/16px Roboto,Arial,sans-serif;white-space:nowrap;";
      document.body.appendChild(tipEl);
    }
    tipEl.textContent = TIPS[btn.dataset.state] || TIPS.idle;
    tipEl.style.display = "block";
    const r = btn.getBoundingClientRect();
    const w = tipEl.offsetWidth;
    tipEl.style.left = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, innerWidth - w - 8)) + "px";
    tipEl.style.top = r.bottom + 8 + "px";
  }

  function hideTip() {
    if (tipEl) tipEl.style.display = "none";
  }

  function setState(s) {
    if (!btn || btn.dataset.state === s) return;
    btn.dataset.state = s;
    btn.setAttribute("aria-pressed", s === "ready" ? "true" : "false");
    if (tipEl && tipEl.style.display === "block") showTip();
  }

  function syncState() {
    const id = currentId();
    if (id && id === errorId && Date.now() < errorUntil) setState("error");
    else if (planning && planning === id) setState("loading");
    else setState(session.active ? "ready" : "idle");
  }

  function failRadio(id) {
    session = { active: false, list: "" };
    saveSession();
    resetPlans();
    errorId = id;
    errorUntil = Date.now() + 3000;
    syncState();
  }

  function resumeNative() {
    const v = document.querySelector("video.html5-main-video") || document.querySelector("video");
    if (v && trackEnded()) v.dispatchEvent(new Event("ended"));
  }

  async function onClick() {
    const id = currentId();
    if (!id) return;
    errorUntil = 0;
    if (session.active) {
      session = { active: false, list: "" };
      saveSession();
      resetPlans();
      syncState();
      if (takingOver === id) {
        takingOver = null;
        resumeNative();
      }
      return;
    }
    session = { active: true, list: "RD" + id };
    saveSession();
    resetPlans();
    const gen = generation;
    planning = id;
    syncState();
    const plan = await planFor(id).catch(() => null);
    if (gen !== generation) return;
    planning = null;
    if (currentId() !== id) return;
    if (!plan) {
      failRadio(id);
      return;
    }
    syncState();
    if (trackEnded()) go(plan);
  }

  function el(tag, cls, attrs) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (attrs) Object.keys(attrs).forEach((k) => e.setAttribute(k, attrs[k]));
    return e;
  }

  function buildButton() {
    const holder = el("div");
    holder.style.cssText = "width:100%;height:100%;display:block;fill:currentcolor";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 512.002 512.002");
    svg.setAttribute("fill", "currentColor");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    PATHS.forEach((d) => {
      const p = document.createElementNS(NS, "path");
      p.setAttribute("d", d);
      svg.appendChild(p);
    });
    holder.appendChild(svg);

    const glyph = el("span", "yt-icon-shape ytSpecIconShapeHost");
    glyph.appendChild(holder);
    const iconWrap = el("span", "ytIconWrapperHost");
    iconWrap.style.width = "24px";
    iconWrap.style.height = "24px";
    iconWrap.appendChild(glyph);
    const iconBox = el("div", "ytSpecButtonShapeNextIcon ytSpecButtonShapeNextElevatedContent", {
      "aria-hidden": "true",
    });
    iconBox.appendChild(iconWrap);

    const text = el("div", "ytSpecButtonShapeNextButtonTextContent ytSpecButtonShapeNextElevatedContent");
    text.textContent = "Radio";

    const light = el(
      "yt-light-shape",
      "contribYtLightShapeHost contribYtLightShapeStaticRimLightTonal contribYtLightShapeStaticRimLight",
      { "aria-hidden": "true" }
    );
    light.style.cssText =
      "--yt-light-wash-opacity: 0; --yt-light-wash-x: 0px; --yt-light-wash-y: 0px; --yt-light-wash-size: 0px;";
    const touch = el("yt-light-touch-feedback-shape", "ytLightTouchFeedbackShapeHost ytLightTouchFeedbackShapeHoverOverlayInverse", {
      "aria-hidden": "true",
    });
    [
      "ytLightTouchFeedbackShapeHoverOverlay",
      "contribYtLightShapeStaticWashLight contribYtLightShapeStaticWashLightTonal",
      "ytLightTouchFeedbackShapeHoverLight",
      "ytLightTouchFeedbackShapeTouchLight",
      "ytLightTouchFeedbackShapeTouchLight",
    ].forEach((c) => touch.appendChild(el("div", c)));
    light.appendChild(touch);

    const b = el(
      "button",
      "ytSpecButtonShapeNextHost ytSpecButtonShapeNextTonal ytSpecButtonShapeNextMono ytSpecButtonShapeNextSizeM " +
        "ytSpecButtonShapeNextIconLeading ytSpecButtonShapeNextEnableBackdropFilterExperiment " +
        "ytSpecButtonShapeNextEnableLightTouchResponse ytSpecButtonShapeNextMainstageIconSize " +
        "ytSpecButtonShapeNextMainstagePadding rb-btn",
      { title: "", "aria-label": "Radio", "aria-disabled": "false", "aria-pressed": "false" }
    );
    b.dataset.state = "idle";
    b.append(iconBox, text, light);
    b.addEventListener("click", onClick);
    b.addEventListener("mouseenter", showTip);
    b.addEventListener("mouseleave", hideTip);

    const vm = el("button-view-model", "ytSpecButtonViewModelHost style-scope ytd-menu-renderer");
    vm.appendChild(b);
    const outer = el("yt-button-view-model", "ytd-menu-renderer");
    outer.appendChild(vm);
    btn = b;
    return outer;
  }

  function removeButton() {
    if (wrap && wrap.parentElement) wrap.remove();
    hideTip();
  }

  const LIKE_SEL =
    "segmented-like-dislike-button-view-model, ytd-segmented-like-dislike-button-renderer, like-button-view-model";

  function findLike() {
    const root = document.querySelector("ytd-watch-metadata") || document;
    const row = root.querySelector("#top-level-buttons-computed");
    return root.querySelector(LIKE_SEL) || (row && row.firstElementChild) || null;
  }

  function fixGap(like) {
    const lr = like.getBoundingClientRect();
    let ref = 8;
    const next = like.nextElementSibling;
    if (next) {
      const nr = next.getBoundingClientRect();
      const g = nr.left - lr.right;
      if (nr.width && g >= 0 && g < 40) ref = g;
    }
    const br = wrap.getBoundingClientRect();
    if (!br.width || !lr.width) return;
    const delta = ref - (lr.left - br.right);
    if (Math.abs(delta) > 0.5) {
      const cur = parseFloat(wrap.style.marginRight) || 0;
      wrap.style.marginRight = Math.max(-16, Math.min(40, cur + delta)) + "px";
    }
  }

  async function ensure() {
    if (busy) return;
    busy = true;
    try {
      const id = currentId();
      if (!id) {
        removeButton();
        return;
      }
      const music = await getInfo(id).catch(() => false);
      if (signal.aborted || id !== currentId()) return;
      if (!music) {
        removeButton();
        return;
      }
      musicIds.add(id);
      cap(musicIds, 300);
      markPlayed(id);
      const like = findLike();
      if (!like) return;
      if (!wrap) wrap = buildButton();
      if (wrap.nextElementSibling !== like) like.parentElement.insertBefore(wrap, like);
      syncState();
      fixGap(like);
      if (session.active && !going) {
        planFor(id).catch(() => null);
        if (readyPlans.has(id) && trackEnded()) go(readyPlans.get(id));
      }
    } finally {
      busy = false;
    }
  }

  async function takeOver(id) {
    const gen = generation;
    takingOver = id;
    planning = id;
    syncState();
    const plan = await planFor(id).catch(() => null);
    const mine = takingOver === id && gen === generation;
    if (takingOver === id) takingOver = null;
    if (!mine) return;
    planning = null;
    if (currentId() !== id) return;
    if (!plan) {
      failRadio(id);
      resumeNative();
      return;
    }
    go(plan);
  }

  document.addEventListener(
    "ended",
    (e) => {
      if (!session.active || going || !(e.target instanceof HTMLVideoElement)) return;
      const main = document.querySelector("video.html5-main-video");
      if (main && e.target !== main) return;
      if (document.querySelector(".ad-showing")) return;
      const id = currentId();
      if (!id || !musicIds.has(id)) return;
      e.stopImmediatePropagation();
      if (takingOver === id) return;
      const ready = readyPlans.get(id);
      if (ready) {
        go(ready);
        return;
      }
      takeOver(id);
    },
    { capture: true, signal }
  );

  const interval = setInterval(ensure, 500);
  window.addEventListener("yt-navigate-finish", ensure, { signal });
  signal.addEventListener("abort", () => {
    clearInterval(interval);
    resetPlans();
    removeButton();
    tipEl?.remove();
    style.remove();
    session = { active: false, list: "" };
    saveSession();
    if (takingOver) resumeNative();
  });
  ensure();
}
