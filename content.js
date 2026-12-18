(() => {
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
        const r = await fetch("/watch?v=" + id, { credentials: "same-origin" });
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
  document.head.appendChild(style);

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
      const hit = timeLeaf(e.target);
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
    true
  );
  window.addEventListener("scroll", hideTip, true);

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
        if (el.dataset.yutTip !== text) el.dataset.yutTip = text;
      }
    });
  }

  let busy = false;
  async function updateVideo() {
    const id = videoId();
    if (!id || busy) return;
    busy = true;
    try {
      const iso = await getDate(id).catch(() => null);
      if (!iso || id !== videoId()) return;
      const d = new Date(iso);
      if (isNaN(d)) return;
      const time = d.toLocaleTimeString(undefined, { timeStyle: "medium" });
      const suffix = ", " + time;

      let patched = false;
      document.querySelectorAll(TIP_SEL).forEach((tip) => {
        const host = tip.querySelector("#tooltip") || tip;
        const node = lastTextNode(host);
        if (!node || !/\d/.test(node.nodeValue)) return;
        patched = true;
        if (!node.nodeValue.trimEnd().endsWith(suffix)) {
          node.nodeValue = node.nodeValue.trimEnd() + suffix;
        }
      });

      document.querySelectorAll(INFO_SEL).forEach((info) => {
        const el = dateSpan(info);
        el.removeAttribute("title");
        if (patched) delete el.dataset.yutTip;
        else el.dataset.yutTip = "Uploaded: " + fmt(d);
      });

      tagDetailDates(d, iso, time);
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
        if (v) v.loop = mode === "repeat";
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
    if (v.loop !== wantLoop) v.loop = wantLoop;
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
      if (mode === "scroll" && isShorts() && e.target instanceof HTMLVideoElement) {
        advance();
      }
    },
    true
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
      if (!isShorts() || !e.target.closest) return;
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
    true
  );

  const INFO_BOX = ".ytReelPlayerOverlayViewModelMetadataContainer";

  let infoPos = null;
  let infoSnap = null;
  let ghost = null;
  let ghostText = "";
  let hiddenReal = null;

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
      hiddenReal.style.removeProperty("visibility");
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
    if (!isShorts()) {
      removeGhost();
      return;
    }
    injectButtons();
    checkAdvance();
    keepShortsInfo();
  }

  const tick = () => {
    updateVideo();
  };
  setInterval(tick, 1000);
  setInterval(shortsTick, 200);
  window.addEventListener("yt-navigate-finish", tick);
  tick();
})();

(() => {
  const style = document.createElement("style");
  style.textContent = `
    ytd-shorts [class*="progress-bar" i],
    ytd-shorts [class*="progressbar" i],
    ytd-shorts yt-progress-bar,
    ytd-shorts yt-progress-bar-line{visibility:hidden!important}
    .sb-hit{position:fixed;z-index:2147483000;display:none;overflow:hidden;cursor:pointer;touch-action:none}
    .sb-band{position:absolute;left:0;right:0;bottom:0;box-sizing:border-box;border-bottom:3px solid rgba(255,255,255,.3);transition:border-bottom-width .1s}
    .sb-fill{border-bottom-color:#ff0033}
    .sb-dot{position:absolute;border-radius:50%;background:#ff0033;transition:width .1s,height .1s}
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
    true
  );
  document.documentElement.addEventListener("mouseleave", () => {
    mx = -1;
    my = -1;
  });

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

  window.addEventListener("yt-navigate-finish", ensureRunning);
  setInterval(ensureRunning, 1000);
  ensureRunning();
})();
