/**
 * Text that sits on top of other text. extractTextBoxes runs in the page and
 * reads one box per line of each text node, cut to what its scroll parents
 * show.
 * findOverlaps compares boxes on the same layer (the page, or one float).
 */

/**
 * Chromium still lays out the body of a closed <details>, so its text gets a
 * box nobody sees. Only the summary of a closed one shows.
 */
export function hiddenInDetails(el) {
  for (
    let d = el.closest("details:not([open])");
    d;
    d = d.parentElement?.closest("details:not([open])")
  ) {
    const summary = [...d.children].find((c) => c.tagName === "SUMMARY");
    if (!summary || !summary.contains(el)) return true;
  }
  return false;
}

export function extractTextBoxes() {
  const layers = [];
  const out = [];
  let nodeCount = 0;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const text = node.textContent.trim();
    const el = node.parentElement;
    if (
      !text ||
      !el ||
      el.closest(".xterm, [aria-hidden=true], [inert], script, style")
    )
      continue;
    if (hiddenInDetails(el)) continue;
    const style = getComputedStyle(el);
    if (style.visibility !== "visible" || Number(style.opacity) === 0) continue;
    let clip = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
    for (let p = el; p && p !== document.body; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (s.overflowX === "visible" && s.overflowY === "visible") continue;
      const c = p.getBoundingClientRect();
      clip = {
        left: Math.max(clip.left, c.left),
        top: Math.max(clip.top, c.top),
        right: Math.min(clip.right, c.right),
        bottom: Math.min(clip.bottom, c.bottom),
      };
    }
    // One box per line, so wrapped text does not claim the whole block.
    range.selectNodeContents(node);
    const boxes = [];
    for (const r of range.getClientRects()) {
      const box = {
        left: Math.max(r.left, clip.left),
        top: Math.max(r.top, clip.top),
        right: Math.min(r.right, clip.right),
        bottom: Math.min(r.bottom, clip.bottom),
      };
      if (box.right - box.left >= 2 && box.bottom - box.top >= 2)
        boxes.push(box);
    }
    if (!boxes.length) continue;
    const float = el.closest(
      "[data-area=float], [role=dialog], [role=menu], [role=listbox], [role=tooltip], [data-sonner-toast]",
    );
    let layer = 0;
    if (float) {
      if (!layers.includes(float)) layers.push(float);
      layer = layers.indexOf(float) + 1;
    }
    nodeCount++;
    for (const box of boxes)
      out.push({ text: text.slice(0, 40), layer, node: nodeCount, ...box });
  }
  return out;
}

/** extractTextBoxes with its helper, for page.evaluate. */
export const textBoxesScript = `(() => {
  const hiddenInDetails = ${hiddenInDetails};
  return (${extractTextBoxes})();
})()`;

/** Pairs of text boxes on one layer that cover a real part of each other. */
export function findOverlaps(boxes, { share = 0.3, minArea = 40 } = {}) {
  const faults = [];
  const area = (b) => (b.right - b.left) * (b.bottom - b.top);
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i];
      const b = boxes[j];
      if (a.layer !== b.layer) continue;
      if (a.node !== undefined && a.node === b.node) continue;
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
