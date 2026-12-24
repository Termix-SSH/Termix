/**
 * The parts of scripts/check-borders.mjs that don't need a browser.
 * extractBoxes runs in the page (Playwright serializes it, so it may use
 * nothing from outside its own body) and returns plain data. analyzeBoxes
 * reads that data in node and returns the faults.
 *
 * The rules are in PLAN design rules.md and src/ui/components/README.md:
 * one line color and width, drawn once where two areas meet, two
 * backgrounds (frame and content) plus floats, no line-like shadows, round
 * corners on every boxed part, float and filled control, fields that stand
 * out from what is under them, and menu labels that line up.
 */

/** Runs in the page. Reads every drawn line, background and area. */
export function extractBoxes() {
  const canvas = document.createElement("canvas").getContext("2d");
  /** Any CSS color as [r, g, b, a] with a from 0 to 1. */
  function rgba(value) {
    if (!value || value === "transparent") return [0, 0, 0, 0];
    canvas.fillStyle = "#010203";
    canvas.fillStyle = value;
    const out = String(canvas.fillStyle);
    if (out.startsWith("#")) {
      const n = parseInt(out.slice(1), 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1];
    }
    const m = out.match(/rgba?\(([^)]+)\)/);
    if (!m) return [0, 0, 0, 0];
    const p = m[1].split(",").map((x) => parseFloat(x));
    return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1];
  }

  const probe = document.createElement("div");
  probe.style.cssText =
    "position:absolute;left:-9999px;top:0;border-top-style:solid;border-top-width:var(--tmx-line-width)";
  document.body.appendChild(probe);
  const tokenColor = (name) => {
    probe.style.color = "";
    probe.style.color = `var(--tmx-${name})`;
    return rgba(getComputedStyle(probe).color);
  };
  const COLOR_TOKENS = [
    "content",
    "frame",
    "fg",
    "fg-dim",
    "selected",
    "selected-fg",
    "hover",
    "primary",
    "primary-fg",
    "accent",
    "accent-fg",
    "link",
    "ok",
    "warn",
    "error",
    "focus",
    "overlay",
    "scrollbar",
    "line",
    "field",
    "group",
  ];
  const tokens = {
    lineWidth: parseFloat(getComputedStyle(probe).borderTopWidth),
  };
  for (const name of COLOR_TOKENS) tokens[name] = tokenColor(name);
  probe.remove();

  const viewport = {
    left: 0,
    top: 0,
    right: document.documentElement.clientWidth,
    bottom: document.documentElement.clientHeight,
  };
  const clips = new Map();
  /** The visible part of an element's parent chain, so lines scrolled out
   *  of a scroll box are not counted. */
  function clipOf(el) {
    const parent = el.parentElement;
    if (!parent || parent === document.documentElement) return viewport;
    if (clips.has(parent)) return clips.get(parent);
    let clip = clipOf(parent);
    const style = getComputedStyle(parent);
    if (style.position === "fixed") clip = viewport;
    if (style.overflowX !== "visible" || style.overflowY !== "visible") {
      const r = parent.getBoundingClientRect();
      clip = {
        left: Math.max(clip.left, r.left),
        top: Math.max(clip.top, r.top),
        right: Math.min(clip.right, r.right),
        bottom: Math.min(clip.bottom, r.bottom),
      };
    }
    clips.set(parent, clip);
    return clip;
  }

  function describe(el) {
    const slot = el.getAttribute("data-slot");
    const area = el.getAttribute("data-area");
    const cls = (el.getAttribute("class") || "").split(/\s+/).slice(0, 6);
    return [
      el.tagName.toLowerCase(),
      slot && `[data-slot=${slot}]`,
      area && `[data-area=${area}]`,
      cls.length && cls[0] ? `.${cls.join(".")}` : "",
    ]
      .filter(Boolean)
      .join("");
  }

  const scrolls = new Map();
  /** The nearest box that scrolls, with where it is scrolled to. Lines that
   *  scroll past a fixed line only meet it by chance. */
  function scrollOf(el) {
    const parent = el.parentElement;
    if (!parent || parent === document.documentElement) return null;
    if (scrolls.has(parent)) return scrolls.get(parent);
    let found = scrollOf(parent);
    const style = getComputedStyle(parent);
    const can = (overflow) => overflow === "auto" || overflow === "scroll";
    const y =
      can(style.overflowY) && parent.scrollHeight > parent.clientHeight + 1;
    const x =
      can(style.overflowX) && parent.scrollWidth > parent.clientWidth + 1;
    if (x || y) {
      const r = parent.getBoundingClientRect();
      // Right to left counts scrollLeft down from 0 at the right edge.
      const fromLeft =
        style.direction === "rtl"
          ? parent.scrollWidth - parent.clientWidth + parent.scrollLeft
          : parent.scrollLeft;
      found = {
        id: scrolls.size,
        x,
        y,
        rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom },
        atStartX: fromLeft <= 0,
        atEndX: fromLeft + parent.clientWidth >= parent.scrollWidth - 1,
        atStartY: parent.scrollTop <= 0,
        atEndY:
          parent.scrollTop + parent.clientHeight >= parent.scrollHeight - 1,
      };
    }
    scrolls.set(parent, found);
    return found;
  }

  // An open inline view covers its surface, so lines under it are hidden.
  const covers = [...document.querySelectorAll("[data-overlay]")]
    .filter((el) => !el.closest(".hidden") && el.getClientRects().length)
    .map((el) => ({ el, rect: el.getBoundingClientRect() }));
  const covered = (el, rect) => {
    // Only the part a scroll box shows can poke out from under a view.
    const clip = scrollOf(el)?.rect;
    const left = clip ? Math.max(rect.left, clip.left) : rect.left;
    const right = clip ? Math.min(rect.right, clip.right) : rect.right;
    const top = clip ? Math.max(rect.top, clip.top) : rect.top;
    const bottom = clip ? Math.min(rect.bottom, clip.bottom) : rect.bottom;
    return covers.some(
      (c) =>
        !c.el.contains(el) &&
        !el.contains(c.el) &&
        c.el.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING &&
        left >= c.rect.left - 1 &&
        right <= c.rect.right + 1 &&
        top >= c.rect.top - 1 &&
        bottom <= c.rect.bottom + 1,
    );
  };

  const boxes = [];
  const all = document.body.querySelectorAll("*");
  for (const el of all) {
    if (el.closest("[data-check-borders=skip], .xterm, svg, canvas")) continue;
    if (
      el.checkVisibility &&
      !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
    )
      continue;
    const rect = el.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) continue;
    if (covered(el, rect)) continue;
    const style = getComputedStyle(el);
    // Sonner draws its own toast element, so it can't carry data-area.
    const area =
      el.getAttribute("data-area") ??
      (el.hasAttribute("data-sonner-toast") ? "float" : null);
    const borders = [];
    for (const side of ["top", "right", "bottom", "left"]) {
      const kind = style.getPropertyValue(`border-${side}-style`);
      const width = parseFloat(style.getPropertyValue(`border-${side}-width`));
      if (kind === "none" || kind === "hidden" || !(width > 0)) continue;
      const color = rgba(style.getPropertyValue(`border-${side}-color`));
      if (color[3] === 0) continue;
      borders.push({ side, width, color });
    }
    const bg = rgba(style.backgroundColor);
    const shadow =
      style.boxShadow && style.boxShadow !== "none" ? style.boxShadow : "";
    if (!borders.length && !area && bg[3] === 0 && !shadow) continue;
    const clip = clipOf(el);
    if (
      rect.right <= clip.left ||
      rect.left >= clip.right ||
      rect.bottom <= clip.top ||
      rect.top >= clip.bottom
    )
      continue;
    let areaBg = null;
    if (area) {
      for (let at = el; at; at = at.parentElement) {
        const c = rgba(getComputedStyle(at).backgroundColor);
        if (c[3] > 0) {
          areaBg = c;
          break;
        }
      }
    }
    const shadows = [];
    if (shadow) {
      // Chrome writes each as "rgb(...) x y blur spread [inset]".
      for (const part of shadow.split(/,(?![^(]*\))/)) {
        const color = part.match(/(rgba?\([^)]*\)|#[0-9a-f]+|[a-z]+(?=\s))/i);
        const nums =
          part.replace(/(rgba?\([^)]*\))/, "").match(/-?[\d.]+px/g) || [];
        const [x, y, blur, spread] = nums.map((n) => parseFloat(n));
        shadows.push({
          color: rgba(color ? color[1] : "black"),
          x: x || 0,
          y: y || 0,
          blur: blur || 0,
          spread: spread || 0,
          inset: /\binset\b/.test(part),
        });
      }
    }
    const radius = ["top-left", "top-right", "bottom-right", "bottom-left"].map(
      (corner) =>
        parseFloat(style.getPropertyValue(`border-${corner}-radius`)) || 0,
    );
    const parentRect = el.parentElement?.getBoundingClientRect();
    // A row or band as wide as its parent is part of an edge to edge pane.
    const fillsWidth =
      !!parentRect &&
      rect.left <= parentRect.left + 1 &&
      rect.right >= parentRect.right - 1;
    const fillsParent =
      fillsWidth &&
      rect.top <= parentRect.top + 1 &&
      rect.bottom >= parentRect.bottom - 1;
    boxes.push({
      id: boxes.length,
      desc: describe(el),
      radius,
      control: el.matches(
        "button, input:not([type=checkbox]):not([type=radio]), select, textarea, [role=button], [role=combobox], [role=switch], [role=slider]",
      ),
      fillsWidth,
      fillsParent,
      // Items of a joined button group: the group has the round ends.
      inGroup: !!el.parentElement?.matches("[data-slot=button-group]"),
      rect: {
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
      },
      clip,
      layer: el.closest("[data-area=float], [data-sonner-toast]")
        ? "float"
        : "base",
      area,
      areaBg,
      bg,
      borders,
      shadows,
      scroll: scrollOf(el),
      stickyHead: !!el.closest("thead.sticky, [role=row].sticky"),
      skipBg: !!el.closest(
        "[data-check-bg=skip], img, video, input[type=color]",
      ),
    });
  }

  const bgUnder = (el) => {
    for (let at = el.parentElement; at; at = at.parentElement) {
      const c = rgba(getComputedStyle(at).backgroundColor);
      if (c[3] > 0) return c;
    }
    return null;
  };
  const shown = (el) =>
    el.getClientRects().length > 0 &&
    (!el.checkVisibility ||
      el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) &&
    !el.closest("[data-check-borders=skip], .xterm");

  // A field's box is the input, or the bordered wrapper of a see-through one.
  const fields = [];
  for (const el of document.querySelectorAll(
    "input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=color]):not([type=hidden]):not([type=file]), textarea, select, [role=combobox]",
  )) {
    if (!shown(el)) continue;
    let target = el;
    for (let i = 0; i < 3 && target; i++) {
      const style = getComputedStyle(target);
      const boxed =
        parseFloat(style.borderTopWidth) > 0 &&
        parseFloat(style.borderLeftWidth) > 0;
      if (rgba(style.backgroundColor)[3] > 0 || boxed) break;
      target = target.parentElement;
    }
    if (!target) continue;
    const bg = rgba(getComputedStyle(target).backgroundColor);
    fields.push({
      desc: describe(target),
      bg: bg[3] > 0 ? bg : bgUnder(target),
      under: bgUnder(target),
    });
  }

  // Where each menu item's label starts, to see that labels line up.
  const menus = [];
  for (const menu of document.querySelectorAll("[role=menu]")) {
    if (!shown(menu)) continue;
    const starts = [];
    const rtl = getComputedStyle(menu).direction === "rtl";
    for (const item of menu.querySelectorAll(
      "[role=menuitem], [role=menuitemcheckbox], [role=menuitemradio]",
    )) {
      if (item.closest("[role=menu]") !== menu) continue;
      const walker = document.createTreeWalker(item, NodeFilter.SHOW_TEXT);
      let node = walker.nextNode();
      while (node && !node.textContent.trim()) node = walker.nextNode();
      if (!node) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const r = range.getBoundingClientRect();
      if (r.width > 0) starts.push(Math.round(rtl ? r.right : r.left));
    }
    menus.push({ desc: describe(menu), starts });
  }
  return { tokens, boxes, viewport, fields, menus };
}

const near = (a, b, tolerance) => Math.abs(a - b) <= tolerance;
const sameColor = (a, b) =>
  a &&
  b &&
  near(a[0], b[0], 2) &&
  near(a[1], b[1], 2) &&
  near(a[2], b[2], 2) &&
  near(a[3], b[3], 0.02);
const show = (c) =>
  c[3] === 1 ? `rgb(${c.slice(0, 3).join(", ")})` : `rgba(${c.join(", ")})`;

/** Each border as a straight segment, cut to what can be seen. */
export function segments(boxes) {
  const out = [];
  for (const box of boxes) {
    const { rect: r, clip } = box;
    // A box with under a pixel left in view cannot be seen.
    if (
      Math.min(r.bottom, clip.bottom) - Math.max(r.top, clip.top) < 1 ||
      Math.min(r.right, clip.right) - Math.max(r.left, clip.left) < 1
    )
      continue;
    for (const b of box.borders) {
      let seg;
      if (b.side === "top")
        seg = { o: "h", pos: r.top, from: r.left, to: r.right };
      if (b.side === "bottom")
        seg = { o: "h", pos: r.bottom - b.width, from: r.left, to: r.right };
      if (b.side === "left")
        seg = { o: "v", pos: r.left, from: r.top, to: r.bottom };
      if (b.side === "right")
        seg = { o: "v", pos: r.right - b.width, from: r.top, to: r.bottom };
      const [lo, hi, plo, phi] =
        seg.o === "h"
          ? [clip.left, clip.right, clip.top, clip.bottom]
          : [clip.top, clip.bottom, clip.left, clip.right];
      if (seg.pos + b.width <= plo || seg.pos >= phi) continue;
      seg.from = Math.max(seg.from, lo);
      seg.to = Math.min(seg.to, hi);
      if (seg.to - seg.from < 1) continue;
      out.push({ ...seg, width: b.width, color: b.color, side: b.side, box });
    }
  }
  return out;
}

/**
 * True when one of the two lines scrolls and the other doesn't, so where
 * they meet depends on the scroll. Kept only at the scroll box's start or
 * end edge while it is scrolled all the way there, since that is how the
 * screen first opens or ends.
 */
function byChance(a, b) {
  for (const [inner, outer] of [
    [a, b],
    [b, a],
  ]) {
    const s = inner.box.scroll;
    if (
      inner.o === "h" &&
      s?.y &&
      !s.atStartY &&
      s.id === outer.box.scroll?.id &&
      outer.box.stickyHead &&
      !inner.box.stickyHead
    )
      return true;
    if (!s || s.id === outer.box.scroll?.id) continue;
    const h = inner.o === "h";
    if (!(h ? s.y : s.x)) continue;
    const start = h ? s.rect.top : s.rect.left;
    const end = h ? s.rect.bottom : s.rect.right;
    if (Math.abs(inner.pos - start) < 4 && (h ? s.atStartY : s.atStartX))
      continue;
    if (
      Math.abs(inner.pos + inner.width - end) < 4 &&
      (h ? s.atEndY : s.atEndX)
    )
      continue;
    return true;
  }
  return false;
}

function overlap(a1, a2, b1, b2) {
  return Math.min(a2, b2) - Math.max(a1, b1);
}

/** Length of [from, to] covered by the given spans. */
function covered(from, to, spans) {
  const parts = spans
    .map(([a, b]) => [Math.max(a, from), Math.min(b, to)])
    .filter(([a, b]) => b > a)
    .sort((x, y) => x[0] - y[0]);
  let total = 0;
  let end = from;
  for (const [a, b] of parts) {
    if (b <= end) continue;
    total += b - Math.max(a, end);
    end = b;
  }
  return total;
}

/**
 * The faults in what extractBoxes read. Each fault is { kind, message }.
 * Kinds: line-color, line-width, line-shadow, shadow, double-line,
 * corner-gap, background, area-background, missing-line, float-line.
 */
export function analyzeBoxes({ tokens, boxes, fields = [], menus = [] }) {
  const faults = [];
  const add = (kind, message) => faults.push({ kind, message });
  const lineColors = [tokens.line, tokens.focus, tokens.error, tokens.accent];
  const palette = [
    "content",
    "frame",
    "hover",
    "selected",
    "primary",
    "accent",
    "error",
    "ok",
    "warn",
    "fg",
    "fg-dim",
    "selected-fg",
    "primary-fg",
    "accent-fg",
    "link",
    "scrollbar",
    "overlay",
    "field",
    "group",
  ]
    .map((name) => tokens[name])
    .filter((c) => c && c[3] > 0);
  const width = tokens.lineWidth;

  for (const box of boxes) {
    for (const b of box.borders) {
      if (b.color[3] < 1) {
        add(
          "line-color",
          `${box.desc}: see-through ${b.side} line ${show(b.color)}`,
        );
      } else if (!lineColors.some((c) => sameColor(c, b.color))) {
        add(
          "line-color",
          `${box.desc}: ${b.side} line is ${show(b.color)}, not the line token ${show(tokens.line)} or a state`,
        );
      }
      if (!near(b.width, width, 0.5)) {
        add(
          "line-width",
          `${box.desc}: ${b.side} line is ${b.width}px, the line width is ${width}px`,
        );
      }
    }
    for (const s of box.shadows) {
      if (s.color[3] === 0) continue;
      if (s.blur === 0) {
        if (!sameColor(s.color, tokens.accent)) {
          add(
            "line-shadow",
            `${box.desc}: a line drawn with a shadow (${show(s.color)})`,
          );
        }
      } else if (box.layer !== "float") {
        add("shadow", `${box.desc}: a shadow outside a menu or dialog`);
      }
    }
    if (!box.skipBg && box.bg[3] > 0) {
      if (!palette.some((c) => sameColor(c, box.bg))) {
        add(
          "background",
          `${box.desc}: background ${show(box.bg)} is not a theme color`,
        );
      }
    }
    const square = box.radius && box.radius.some((r) => r < 0.5);
    if (square && !box.fillsParent && !box.inGroup) {
      const sides = new Set(box.borders.map((b) => b.side));
      const closed = sides.size === 4;
      const float = box.layer === "float" && box.area === "float";
      const filled =
        box.control && box.bg[3] > 0 && !box.fillsWidth && !box.skipBg;
      if (closed || float || filled) {
        add(
          "square-corner",
          `${box.desc}: ${float ? "a float" : closed ? "a boxed part" : "a control"} with square corners, use the corner tokens`,
        );
      }
    }
    if (box.area && box.areaBg) {
      const want = box.area === "content" ? tokens.content : tokens.frame;
      if (!sameColor(want, box.areaBg)) {
        add(
          "area-background",
          `${box.desc}: a ${box.area} area drawn on ${show(box.areaBg)}, should be ${show(want)}`,
        );
      }
    }
  }

  const segs = segments(boxes);
  for (const o of ["h", "v"]) {
    const list = segs.filter((s) => s.o === o).sort((a, b) => a.pos - b.pos);
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        if (b.pos - a.pos >= 3) break;
        if (a.box.layer !== b.box.layer) continue;
        if (a.box === b.box && a.side === b.side) continue;
        if (overlap(a.from, a.to, b.from, b.to) <= 1) continue;
        if (byChance(a, b)) continue;
        add(
          "double-line",
          `two lines ${(b.pos - a.pos).toFixed(1)}px apart: ${a.box.desc} ${a.side} and ${b.box.desc} ${b.side}`,
        );
      }
    }
  }

  const hs = segs.filter((s) => s.o === "h");
  const vs = segs.filter((s) => s.o === "v");
  for (const v of vs) {
    for (const h of hs) {
      if (v.box === h.box || v.box.layer !== h.box.layer) continue;
      // Lines in different scroll boxes only meet by chance.
      if ((v.box.scroll?.id ?? -1) !== (h.box.scroll?.id ?? -1)) continue;
      // So do a sticky header and what scrolls under it.
      const s = v.box.scroll;
      if (s?.y && !s.atStartY && !!v.box.stickyHead !== !!h.box.stickyHead)
        continue;
      // A vertical line that stops just short of a horizontal one.
      if (v.pos >= h.from - 0.5 && v.pos + v.width <= h.to + 0.5) {
        const above = v.from - (h.pos + h.width);
        const below = h.pos - v.to;
        for (const gap of [above, below]) {
          if (gap > 0.5 && gap < 3) {
            add(
              "corner-gap",
              `${v.box.desc} ${v.side} stops ${gap.toFixed(1)}px short of ${h.box.desc} ${h.side}`,
            );
          }
        }
      }
      // A horizontal line that stops just short of a vertical one.
      if (h.pos >= v.from - 0.5 && h.pos + h.width <= v.to + 0.5) {
        const right = h.from - (v.pos + v.width);
        const left = v.pos - h.to;
        for (const gap of [right, left]) {
          if (gap > 0.5 && gap < 3) {
            add(
              "corner-gap",
              `${h.box.desc} ${h.side} stops ${gap.toFixed(1)}px short of ${v.box.desc} ${v.side}`,
            );
          }
        }
      }
    }
  }

  const areas = boxes.filter((b) => b.area);
  const inside = (a, b) =>
    a.rect.left >= b.rect.left - 0.5 &&
    a.rect.right <= b.rect.right + 0.5 &&
    a.rect.top >= b.rect.top - 0.5 &&
    a.rect.bottom <= b.rect.bottom + 0.5;
  const visible = (box) => ({
    left: Math.max(box.rect.left, box.clip.left),
    top: Math.max(box.rect.top, box.clip.top),
    right: Math.min(box.rect.right, box.clip.right),
    bottom: Math.min(box.rect.bottom, box.clip.bottom),
  });
  /** Is the shared edge at `pos` covered by lines along [from, to]? */
  const lined = (o, pos, from, to) => {
    const spans = segs
      .filter(
        (s) => s.o === o && s.pos <= pos + 1.5 && s.pos + s.width >= pos - 1.5,
      )
      .map((s) => [s.from, s.to]);
    return covered(from, to, spans) >= to - from - 2;
  };
  for (let i = 0; i < areas.length; i++) {
    for (let j = 0; j < areas.length; j++) {
      if (i === j) continue;
      const a = areas[i];
      const b = areas[j];
      if (a.layer !== b.layer || inside(a, b) || inside(b, a)) continue;
      const ra = visible(a);
      const rb = visible(b);
      const ov =
        Math.max(0, overlap(ra.left, ra.right, rb.left, rb.right)) *
        Math.max(0, overlap(ra.top, ra.bottom, rb.top, rb.bottom));
      if (ov > 1) continue;
      // b directly below a, or directly right of a.
      if (near(ra.bottom, rb.top, 1)) {
        const from = Math.max(ra.left, rb.left);
        const to = Math.min(ra.right, rb.right);
        if (to - from > 4 && !lined("h", rb.top, from, to)) {
          add(
            "missing-line",
            `no line between ${a.desc} and ${b.desc} below it`,
          );
        }
      }
      if (near(ra.right, rb.left, 1)) {
        const from = Math.max(ra.top, rb.top);
        const to = Math.min(ra.bottom, rb.bottom);
        if (to - from > 4 && !lined("v", rb.left, from, to)) {
          add(
            "missing-line",
            `no line between ${a.desc} and ${b.desc} right of it`,
          );
        }
      }
    }
  }

  for (const field of fields) {
    if (field.bg && field.under && sameColor(field.bg, field.under)) {
      add(
        "field-background",
        `${field.desc}: a field on the same color as the area under it, use the field token`,
      );
    }
  }

  for (const menu of menus) {
    if (menu.starts.length < 2) continue;
    if (Math.max(...menu.starts) - Math.min(...menu.starts) > 2) {
      add(
        "menu-align",
        `${menu.desc}: item labels start at ${[...new Set(menu.starts)].join(", ")}px, keep an icon column for every item`,
      );
    }
  }

  for (const box of boxes) {
    if (box.area !== "float") continue;
    const sides = new Set(box.borders.map((b) => b.side));
    for (const side of ["top", "right", "bottom", "left"]) {
      if (!sides.has(side))
        add("float-line", `${box.desc}: a float with no ${side} line`);
    }
  }

  const seen = new Set();
  return faults.filter((f) => {
    const key = `${f.kind}|${f.message}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
