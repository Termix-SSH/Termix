import { Select } from "@/components/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/dialog";
import { Button } from "@/components/button";
import { Input } from "@/components/input";
import {
  DEFAULT_FOLDER_ICON,
  FolderIconEl,
  HexColorPicker,
  IconPicker,
} from "@/components/folder-style";
import { getCredentials } from "@/api/credentials-api";
import { useDesktopLinked } from "@/lib/linked-server";
import { FakeSwitch, SettingRow } from "@/components/section-card";
import { useTranslation } from "@/app-api";
import type * as React from "react";
import { useEffect, useRef, useState } from "react";
import { ArrowDownRightIcon, ChevronRightIcon } from "@/components/icons";
import { normalizePath, splitPath } from "../hosts/FolderPathPicker";

import { kit } from "@/components/kit-looks";
type FolderMetadataValue = {
  name: string;
  color: string;
  icon: string;
  credentialId: number | null;
  localOnly: boolean;
};

type CredentialOption = { id: string; name: string; username?: string };

const MAX_SUGGESTIONS = 6;

/**
 * Folders to nest a new one under, from what is typed so far: paths that
 * start with it, then paths that contain it. A path typed out in full is
 * left out, since picking it again changes nothing.
 */
export function folderSuggestions(
  typed: string,
  existingPaths: string[],
): string[] {
  const query = normalizePath(typed).toLowerCase();
  if (!query) return [];
  const unique = [...new Set(existingPaths.map(normalizePath))].filter(
    (path) => path && path.toLowerCase() !== query,
  );
  const starts = unique.filter((p) => p.toLowerCase().startsWith(query));
  const contains = unique.filter(
    (p) => !starts.includes(p) && p.toLowerCase().includes(query),
  );
  return [...starts.sort(), ...contains.sort()].slice(0, MAX_SUGGESTIONS);
}

export function FolderMetadataDialog({
  open,
  mode,
  initial,
  existingPaths = [],
  currentPath,
  onOpenChange,
  onSubmit,
}: {
  open: boolean;
  mode: "create" | "edit";
  initial?: {
    name: string;
    color?: string;
    icon?: string;
    credentialId?: number | null;
    localOnly?: boolean;
  };
  /** Every folder path that already exists, for duplicate-name validation. */
  existingPaths?: string[];
  /** The folder's own current full path, in edit mode -- excluded from the duplicate check. */
  currentPath?: string;
  onOpenChange: (v: boolean) => void;
  onSubmit: (value: FolderMetadataValue) => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  // Empty means the accent color.
  const [color, setColor] = useState("");
  const [icon, setIcon] = useState(DEFAULT_FOLDER_ICON);
  const [credentialId, setCredentialId] = useState<string>("");
  const [localOnly, setLocalOnly] = useState(false);
  const syncLinked = useDesktopLinked();
  const [credentials, setCredentials] = useState<CredentialOption[]>([]);

  const parentPath =
    mode === "edit" && currentPath?.includes(" / ")
      ? currentPath.slice(0, currentPath.lastIndexOf(" / "))
      : "";
  const resultingPath = name
    ? mode === "edit"
      ? parentPath
        ? `${parentPath} / ${normalizePath(name)}`
        : normalizePath(name)
      : normalizePath(name)
    : "";
  const nameRef = useRef<HTMLInputElement>(null);
  const suggestions =
    mode === "create" ? folderSuggestions(name, existingPaths) : [];
  const isDuplicate =
    !!resultingPath &&
    resultingPath !== currentPath &&
    existingPaths.some((p) => p.toLowerCase() === resultingPath.toLowerCase());

  useEffect(() => {
    if (open) {
      setName(initial?.name ?? "");
      setColor(initial?.color ?? "");
      setIcon(initial?.icon ?? DEFAULT_FOLDER_ICON);
      setCredentialId(
        initial?.credentialId ? String(initial.credentialId) : "",
      );
      setLocalOnly(!!initial?.localOnly);
    }
  }, [open, initial]);

  useEffect(() => {
    if (!open) return;
    getCredentials()
      .then((data) => {
        const list = Array.isArray(data) ? data : [];
        setCredentials(
          list.map((c) => ({
            id: String(c.id),
            name: String(c.name ?? ""),
            username: c.username ? String(c.username) : undefined,
          })),
        );
      })
      .catch(() => setCredentials([]));
  }, [open]);

  function handleSubmit() {
    const normalized = normalizePath(name);
    if (!normalized || isDuplicate) return;
    onSubmit({
      name: normalized,
      color,
      icon,
      credentialId: credentialId ? Number(credentialId) : null,
      localOnly,
    });
    onOpenChange(false);
  }

  const title =
    mode === "create"
      ? t("hosts.createFolderTitle")
      : t("hosts.editFolderTitle");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FolderIconEl
              icon={icon}
              className={`size-icon shrink-0 ${color ? "" : "text-accent"}`}
              style={color ? { color } : undefined}
            />
            {title}
          </DialogTitle>
          <DialogDescription>
            {t("hosts.folderDialogDescription")}
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            handleSubmit();
          }}
        >
          <Field
            label={t("hosts.folderNameLabel")}
            hint={
              isDuplicate ? (
                <span className="text-error">
                  {t("hosts.folderNameDuplicate")}
                </span>
              ) : (
                t("hosts.folderNestingHint")
              )
            }
          >
            <Input
              ref={nameRef}
              autoFocus
              placeholder={t(
                mode === "create"
                  ? "hostTools.folderNestingHint"
                  : "hosts.folderNamePlaceholder",
              )}
              value={name}
              onChange={(e) => setName(e.target.value)}
              aria-invalid={isDuplicate}
            />
            {suggestions.length > 0 && (
              <div
                className={`flex flex-col overflow-hidden py-1 ${kit.content} ${kit.lineBox}`}
              >
                {suggestions.map((path) => (
                  <button
                    key={path}
                    type="button"
                    onClick={() => {
                      setName(`${path} / `);
                      nameRef.current?.focus();
                    }}
                    className={`flex items-center gap-2 px-2 py-1 text-start text-small text-fg ${kit.hover}`}
                  >
                    <ArrowDownRightIcon className="size-icon shrink-0 text-fg-dim" />
                    <span className="truncate">{path}</span>
                  </button>
                ))}
              </div>
            )}
          </Field>
          <Field label={t("hosts.folderColor")}>
            <HexColorPicker value={color} onChange={setColor} />
          </Field>
          <Field label={t("hosts.folderIcon")}>
            <IconPicker
              value={icon}
              color={color || undefined}
              onChange={setIcon}
            />
          </Field>
          <Field
            label={t("hosts.folderCredential")}
            hint={t("hosts.folderCredentialHint")}
          >
            <Select
              value={credentialId}
              onChange={(e) => setCredentialId(e.target.value)}
              className="w-full"
            >
              <option value="">{t("hosts.folderCredentialNone")}</option>
              {credentials.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.username ? `${c.name} (${c.username})` : c.name}
                </option>
              ))}
            </Select>
          </Field>
          {syncLinked && (
            <SettingRow
              label={t("hosts.folderLocalOnly")}
              description={t("hosts.folderLocalOnlyDesc")}
            >
              <FakeSwitch checked={localOnly} onChange={setLocalOnly} />
            </SettingRow>
          )}
          {name && splitPath(name).length > 1 && (
            <p className="flex flex-wrap items-center gap-1 text-small text-fg-dim">
              {splitPath(name).map((seg, i) => (
                <span key={i} className="flex items-center gap-1">
                  {i > 0 && <ChevronRightIcon className="size-icon shrink-0" />}
                  {seg}
                </span>
              ))}
            </p>
          )}
          <DialogFooter>
            <Button type="button" onClick={() => onOpenChange(false)}>
              {t("hosts.cancel")}
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={!name.trim() || isDuplicate}
            >
              {mode === "create"
                ? t("hosts.createFolderButton")
                : t("hosts.saveFolderButton")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-small text-fg-dim">{label}</span>
      {children}
      {hint && <span className="text-small text-fg-dim">{hint}</span>}
    </div>
  );
}
