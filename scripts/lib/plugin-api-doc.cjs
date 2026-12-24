/**
 * packages/plugin-sdk/PLUGIN-API.md, the readable form of stable-api.json:
 * every ctx and app call with its type and the first sentence of its comment.
 * scripts/stable-api.cjs --write makes it and its test keeps it current.
 */

const HEADER = `# Everything a plugin can call

Made from the code by \`scripts/stable-api.cjs\`. Don't edit it by hand. How to use the calls is in
\`PLUGIN-GUIDE.md\`, full signatures of the \`/ui\` exports are in the SDK types, and the rules for removing
something are under "What stays stable" there.
`;

const PROMISED_TEXT = {
  services: ["Services", "Ids for `ctx.services.get`."],
  slots: ["Slots", "Places on Termix's own screens a plugin can fill."],
  uses: ["Uses", "Ids a manifest can list under `uses`."],
  actions: ["Actions", "Ids for `app.invokeAction`."],
  extensions: ["Extensions", "Lists a plugin can add entries to."],
};

function firstSentence(comment) {
  const text = comment.replace(/\s+/g, " ").trim();
  return /^.*?[.!?](?= |$)/.exec(text)?.[0] ?? text;
}

/** Calls grouped by their first word, so ctx.hosts.* sits together. */
function members(root, types, comments) {
  const groups = new Map();
  for (const [id, type] of Object.entries(types)) {
    const group = id.split(".")[0];
    if (!groups.has(group)) groups.set(group, []);
    if (type === "object" || type === "?object") continue;
    const doc = firstSentence(comments[id] ?? "");
    groups
      .get(group)
      .push(`- \`${root}.${id}\`: \`${type}\`${doc ? `. ${doc}` : ""}`);
  }
  return [...groups]
    .filter(([, lines]) => lines.length > 0)
    .map(([group, lines]) => `### ${root}.${group}\n\n${lines.join("\n")}`)
    .join("\n\n");
}

function names(ids) {
  return ids.map((id) => `- \`${id}\``).join("\n");
}

/** @param comments {ctx, app}: id to doc comment */
function renderApiDoc(api, comments) {
  const ui = Object.entries(api.ui);
  const kind = (wanted) =>
    ui.filter(([, text]) => text.startsWith(wanted)).map(([id]) => id);
  const parts = [
    HEADER.trim(),
    "## Backend: ctx",
    members("ctx", api.ctx, comments.ctx),
    "## Frontend: app",
    members("app", api.app, comments.app),
    "## UI kit: @termix-ssh/plugin-sdk/ui",
    "### Components, hooks and functions",
    names(kind("value")),
    "### Types",
    names(kind("type")),
    "## Theme tokens",
    "CSS variables every plugin screen gets.",
    Object.entries(api.themeTokens)
      .map(([id, type]) => `- \`${id}\`: ${type}`)
      .join("\n"),
  ];
  for (const [section, [title, text]] of Object.entries(PROMISED_TEXT)) {
    parts.push(`## ${title}`, text, names(Object.keys(api[section])));
  }
  parts.push(
    "## Frame messages",
    "The messages between a plugin screen and Termix are in `bridge-contract.json`. The SDK sends them for you.",
  );
  return `${parts.join("\n\n")}\n`;
}

module.exports = { renderApiDoc, firstSentence };
