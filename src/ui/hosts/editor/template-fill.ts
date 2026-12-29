/**
 * Fills the Add host form from a template. What a template set is remembered,
 * so another choice takes back only that and leaves what the user typed.
 */

import type { SSHHostWithStatus } from "@/api/types";
import { hostProtocolFlags } from "@/registry/host-protocols";
import { sshHostToHost } from "@/sidebar/HostManagerData";
import {
  defaultValuesEqual,
  type ResolvedHostDefault,
} from "@/types/host-defaults";
import type { HostTemplate } from "@/types/host-templates";
import { applyDefaultToForm, isOwnDefault } from "./form-mapping";
import { defaultKeyOf, hostEditShape, type HostEdit } from "./host-edit-shape";
import { createHostEditorForm, type HostEditorForm } from "./host-form-data";

export interface TemplateFill {
  /** The form without the template. */
  before: HostEdit;
  /** The form right after it was filled. */
  after: HostEdit;
  /** What the template set. */
  parts: string[];
}

/** Typed for this host and never in a template, so no choice changes them. */
const TYPED: (keyof HostEditorForm)[] = [
  "password",
  "key",
  "keyPassword",
  "keyType",
  "socks5Password",
];
const NEVER_FILLED = new Set(["name", "ip", "sudoPassword"]);

type Resolved = Record<string, ResolvedHostDefault>;

/** A template as the form shows a host. */
export function templateEdit(setup: Record<string, unknown>): HostEdit {
  const host = sshHostToHost({
    id: 0,
    name: "",
    ip: "",
    port: 22,
    username: "root",
    authType: "password",
    ...setup,
  } as unknown as SSHHostWithStatus);
  return {
    form: createHostEditorForm(host),
    protocols: hostProtocolFlags(host),
  };
}

const blankEdit = (): HostEdit => ({
  form: createHostEditorForm(null),
  protocols: hostProtocolFlags(null),
});

/** The edit without what only the user types, to compare two of them. */
function withoutTyped(edit: HostEdit): HostEdit {
  const blank = createHostEditorForm(null);
  return {
    ...edit,
    form: {
      ...edit.form,
      ...Object.fromEntries(TYPED.map((field) => [field, blank[field]])),
      protocolAuth: Object.fromEntries(
        Object.entries(edit.form.protocolAuth).map(([id, login]) => [
          id,
          { ...login, password: "" },
        ]),
      ),
    },
  };
}

function take(into: HostEdit, from: HostEdit, part: string): HostEdit {
  const next = hostEditShape.take(into, from, part);
  const { form } = into;
  return {
    ...next,
    form: {
      ...next.form,
      ...Object.fromEntries(TYPED.map((field) => [field, form[field]])),
      protocolAuth: Object.fromEntries(
        Object.entries(next.form.protocolAuth).map(([id, login]) => [
          id,
          { ...login, password: form.protocolAuth[id]?.password ?? "" },
        ]),
      ),
    },
  };
}

function followDefaults(edit: HostEdit, resolved: Resolved): HostEdit {
  let { form } = edit;
  for (const [key, entry] of Object.entries(resolved)) {
    if (isOwnDefault(form.defaultOverrides, key)) continue;
    form = applyDefaultToForm(form, key, entry.value);
  }
  return { ...edit, form };
}

/** Lays a template over the form, or takes the last one back with null. */
export function fillFromTemplate(
  now: HostEdit,
  setup: HostTemplate["setup"] | null,
  last: TemplateFill | null,
  resolved: Resolved,
): { edit: HostEdit; fill: TemplateFill | null } {
  const differs = (a: HostEdit, b: HostEdit, part: string) =>
    !defaultValuesEqual(
      hostEditShape.read(withoutTyped(a), part),
      hostEditShape.read(withoutTyped(b), part),
    );
  const isOwn = (edit: HostEdit, part: string) => {
    const key = defaultKeyOf(part);
    return !!key && isOwnDefault(edit.form.defaultOverrides, key);
  };
  // A default that changed with the folder is not something the user typed.
  const followed = (part: string) => {
    const key = defaultKeyOf(part);
    return !!key && !!resolved[key] && !isOwn(now, part);
  };
  const typedSince = new Set(
    last
      ? hostEditShape
          .parts(now, last.after)
          .filter((part) => differs(now, last.after, part) && !followed(part))
      : [],
  );

  let before = now;
  if (last) {
    for (const part of last.parts) {
      if (!typedSince.has(part)) before = take(before, last.before, part);
    }
  }
  if (!setup) return { edit: followDefaults(before, resolved), fill: null };

  const template = templateEdit(setup);
  const blank = blankEdit();
  const placed = !!before.form.folder || !!before.form.parentHostId;
  const parts = hostEditShape.parts(template).filter((part) => {
    if (NEVER_FILLED.has(part) || typedSince.has(part)) return false;
    if (part === "placement" && placed) return false;
    return (
      part.startsWith("protocols.") ||
      isOwn(template, part) ||
      differs(template, blank, part)
    );
  });
  let after = before;
  for (const part of parts) after = take(after, template, part);
  after = followDefaults(after, resolved);
  return { edit: after, fill: { before, after, parts } };
}
