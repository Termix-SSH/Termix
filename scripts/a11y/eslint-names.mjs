// Form fields and icon buttons need a name a screen reader can say. axe takes a
// placeholder as a name and only sees what the walk opens, so the source is
// checked too.
const FIELDS = new Set([
  ...["input", "textarea", "select", "Input", "Textarea", "Select"],
  ...["PasswordInput", "Switch", "FakeSwitch", "Checkbox", "Slider"],
]);
/** These name the control inside them. */
const NAMING = new Set([
  ...["label", "Label", "Field", "FormRow", "SettingRow"],
  "RowLabelContext.Provider",
]);
const NAME_PROPS = new Set(["aria-label", "aria-labelledby", "id", "title"]);

const tagOf = (name) =>
  name.type === "JSXMemberExpression"
    ? `${tagOf(name.object)}.${name.property.name}`
    : name.name;

function named(open) {
  return open.attributes.some(
    (a) =>
      a.type === "JSXSpreadAttribute" ||
      NAME_PROPS.has(a.name.name) ||
      (a.name.name === "type" && /^(file|hidden)$/.test(a.value?.value)) ||
      (a.name.name === "aria-hidden" && a.value?.value !== "false"),
  );
}

/** True when nothing inside can be read out. */
function onlyIcons(children) {
  let icons = 0;
  for (const child of children) {
    if (child.type === "JSXText" && !child.value.trim()) continue;
    if (child.type !== "JSXElement") return false;
    if (!/Icon$/.test(tagOf(child.openingElement.name))) return false;
    icons += 1;
  }
  return icons > 0;
}

export default {
  rules: {
    "control-name": {
      meta: {
        type: "problem",
        messages: {
          field:
            "Give this field a name: aria-label, or put it in a FormRow or SettingRow. A placeholder is not a name.",
          button: "Use IconButton with a label, or add aria-label.",
        },
      },
      create: (context) => ({
        JSXElement(node) {
          const open = node.openingElement;
          const tag = tagOf(open.name);
          if (tag === "button" || tag === "Button") {
            if (!named(open) && onlyIcons(node.children))
              context.report({ node: open, messageId: "button" });
            return;
          }
          if (!FIELDS.has(tag) || named(open)) return;
          for (let up = node.parent; up; up = up.parent)
            if (
              up.type === "JSXElement" &&
              NAMING.has(tagOf(up.openingElement.name))
            )
              return;
          context.report({ node: open, messageId: "field" });
        },
      }),
    },
  },
};
