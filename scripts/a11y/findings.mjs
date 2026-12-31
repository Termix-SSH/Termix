/** An exception covers a rule on one screen (or "*") for targets holding a text. */
function excused(exceptions, screen, rule, node) {
  return exceptions.some(
    (e) =>
      e.rule === rule &&
      (e.screen === "*" || e.screen === screen) &&
      `${node.target} ${node.html}`.includes(e.match),
  );
}

/**
 * Turns the results into lines to print, grouped by rule and element, and
 * counts what fails: a serious or critical finding, or a view that did not open.
 */
export function explain(results, exceptions) {
  const groups = new Map();
  const lines = [];
  let bad = 0;
  for (const r of results) {
    const view = `${r.screen} ${r.look} ${r.size}`.trim();
    if (r.failed) {
      bad += 1;
      lines.push(`FAIL  ${view}: did not open: ${r.failed}`);
    }
    for (const f of r.findings) {
      const fails = f.impact === "serious" || f.impact === "critical";
      for (const node of f.nodes ?? [{ target: "", html: "" }]) {
        if (excused(exceptions, r.screen, f.id, node)) continue;
        const key = `${f.id}|${node.html.replace(/_?r_\w+_|radix-\S+?(?=")/g, "")}`;
        const group = groups.get(key) ?? { ...f, fails, node, views: [] };
        group.views.push(view);
        groups.set(key, group);
      }
    }
  }
  for (const g of [...groups.values()].sort((a, b) => b.fails - a.fails)) {
    if (g.fails) bad += 1;
    lines.push(
      `${g.fails ? "FAIL" : "note"}  ${g.impact} ${g.id}: ${g.help}`,
      `      ${g.node.html}`,
      `      ${(g.node.why ?? "").replace(/\s+/g, " ")}`,
      `      in ${g.views.length}: ${g.views.slice(0, 4).join(", ")}`,
    );
  }
  return { lines, bad };
}
