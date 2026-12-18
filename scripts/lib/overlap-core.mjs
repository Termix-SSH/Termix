/**
 * Text that sits on top of other text. extractTextBoxes runs in the page and
 * reads one box per text node, cut to what its scroll parents show.
 * findOverlaps compares boxes on the same layer (the page, or one float).
 */

export function extractTextBoxes() {
  const layers = [];
  const out = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const text = node.textContent.trim();
    const el = node.parentElement;
    if (!text || !el || el.closest(".xterm, [aria-hidden=true], script, style"))
      continue;
    const style = getComputedStyle(el);
    if (style.visibility !== "visible" || Number(style.opacity) === 0) continue;
    range.selectNodeContents(node);
    const r = range.getBoundingClientRect();
    let box = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    for (let p = el; p && p !== document.body; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (s.overflowX === "visible" && s.overflowY === "visible") continue;
      const c = p.getBoundingClientRect();
      box = {
        left: Math.max(box.left, c.left),
        top: Math.max(box.top, c.top),
        right: Math.min(box.right, c.right),
        bottom: Math.min(box.bottom, c.bottom),
      };
    }
    box.right = Math.min(box.right, innerWidth);
    box.bottom = Math.min(box.bottom, innerHeight);
    if (box.right - box.left < 2 || box.bottom - box.top < 2) continue;
    const float = el.closest(
      "[data-area=float], [role=dialog], [role=menu], [role=listbox], [role=tooltip], [data-sonner-toast]",
    );
    let layer = 0;
    if (float) {
      if (!layers.includes(float)) layers.push(float);
      layer = layers.indexOf(float) + 1;
    }
    out.push({ text: text.slice(0, 40), layer, ...box });
  }
  return out;
}

/** Pairs of text boxes on one layer that cover a real part of each other. */
export function findOverlaps(boxes, { share = 0.3, minArea = 40 } = {}) {
  const faults = [];
  const area = (b) => (b.right - b.left) * (b.bottom - b.top);
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i];
      const b = boxes[j];
      if (a.layer !== b.layer) continue;
      const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (w <= 0 || h <= 0) continue;
      const both = w * h;
      if (both < minArea || both < share * Math.min(area(a), area(b))) continue;
      faults.push({
        kind: "overlap",
        message: `"${a.text}" and "${b.text}" overlap`,
      });
      if (faults.length >= 20) return faults;
    }
  }
  return faults;
}
