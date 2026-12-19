import { DocsLink } from "@/components/docs-link";
import type { RemoteDesktopForm, RemoteFormSetField } from "./remote-form";

export type HostEditorForm = RemoteDesktopForm;
export type HostEditorSetField = RemoteFormSetField;

export type GuacFieldSetter = (key: string, value: unknown) => void;

/** The docs link at the right of a section heading. */
export function DocsLinkAction({
  href,
  label,
}: {
  href: string;
  label: string;
}) {
  return <DocsLink href={href} label={label} />;
}
