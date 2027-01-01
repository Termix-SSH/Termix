import { createRequire } from "node:module";

const AXE_FILE = createRequire(import.meta.url).resolve("axe-core/axe.min.js");

/** Runs axe-core on a page and lists what it finds, one entry per rule. */
export async function runAxe(page, file = AXE_FILE) {
  await page.addScriptTag({ path: file });
  return page.evaluate(async () => {
    const { violations } = await window.axe.run(
      // Terminal surfaces draw the user's terminal theme, not ours.
      { exclude: [["[data-check-bg=skip]"]] },
      {
        resultTypes: ["violations"],
        rules: { "target-size": { enabled: true } },
      },
    );
    // An open menu covers what is under it and keeps the focus inside, so a
    // covered button or a page hidden by Radix is not a fault.
    const floating = document.querySelector(
      "[data-area=float], [role=menu], [role=dialog]",
    );
    const covered = (rule, node) =>
      (rule === "target-size" &&
        !!floating &&
        !document.querySelector(node.target[0])?.closest("[data-area=float]") &&
        node.failureSummary.includes("partially obscured")) ||
      (rule === "aria-hidden-focus" &&
        node.html.includes('data-aria-hidden="true"')) ||
      // Menus are drawn outside the page's landmarks and are gone on close.
      // axe shortens long HTML, so ask the element, not its markup.
      (rule === "region" &&
        !!document
          .querySelector(node.target[0])
          ?.closest("[data-radix-popper-content-wrapper]"));
    const found = violations
      .map((v) => ({
        ...v,
        nodes: v.nodes.filter((n) => !covered(v.id, n)),
      }))
      .filter((v) => v.nodes.length);
    return found.map((v) => ({
      id: v.id,
      impact: v.impact,
      help: v.help,
      nodes: v.nodes.map((n) => ({
        target: n.target.join(" "),
        html: n.html.slice(0, 300),
        why: n.failureSummary?.slice(0, 400),
      })),
    }));
  });
}
