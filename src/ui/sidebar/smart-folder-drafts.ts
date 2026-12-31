import type { SmartRule, SmartRuleField } from "@/types/smart-folders";

/** A rule while it is edited; typed lists stay as typed until saved. */
export interface RuleDraft {
  field: SmartRuleField;
  values: string[];
  text: string;
  name: string;
  days: string;
  older: boolean;
}

export const blankDraft = (field: SmartRuleField): RuleDraft => ({
  field,
  values: [],
  text: "",
  name: "",
  days: "7",
  older: false,
});

export function toDraft(rule: SmartRule): RuleDraft {
  const draft = blankDraft(rule.field);
  if (rule.field === "lastUsed") {
    return { ...draft, days: String(rule.days), older: rule.older };
  }
  if (rule.field === "customField") {
    return { ...draft, name: rule.name, text: rule.values.join(", ") };
  }
  if (rule.field === "text") {
    return { ...draft, text: rule.values.join(", ") };
  }
  return { ...draft, values: rule.values };
}

const list = (text: string) =>
  text
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);

export function fromDraft(draft: RuleDraft): unknown {
  if (draft.field === "lastUsed") {
    return { field: "lastUsed", days: Number(draft.days), older: draft.older };
  }
  if (draft.field === "customField") {
    return { field: "customField", name: draft.name, values: list(draft.text) };
  }
  const values = draft.field === "text" ? list(draft.text) : draft.values;
  return { field: draft.field, values };
}
