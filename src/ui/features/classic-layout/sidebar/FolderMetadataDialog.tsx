import { Select2 } from "@/components/select2";
import { InlineView } from "@/components/surface/surface-scope";
import { Button } from "@/components/button";
import { Input } from "@/components/input";
import {
  DEFAULT_FOLDER_COLOR,
  DEFAULT_FOLDER_ICON,
  FolderIconEl,
  HexColorPicker,
  IconPicker,
} from "@/components/folder-style";
import { getCredentials } from "@/api/credentials-api";
import { useDesktopLinked } from "@/lib/linked-server";
import { FakeSwitch, SettingRow } from "@/components/section-card";
import { useTranslation } from "@/app-api";
import { useEffect, useRef, useState } from "react";
import { ArrowDownRightIcon, ChevronRightIcon } from "@/components/icons";
import { normalizePath, splitPath } from "./FolderPathPicker";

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
  const [color, setColor] = useState(DEFAULT_FOLDER_COLOR);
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
      setColor(initial?.color ?? DEFAULT_FOLDER_COLOR);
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

  return (
    <InlineView
      open={open}
      onOpenChange={onOpenChange}
      title={
        <>
          {mode === "create"
            ? t("hosts.createFolderTitle")
            : t("hosts.editFolderTitle")}
        </>
      }
    >
      <p className="text-small text-fg-dim">
        {t("hosts.folderDialogDescription")}
      </p>
      <div className="flex flex-col gap-4 mt-1">
        <div className="flex flex-col gap-1">
          <label className="text-small font-strong">
            {t("hosts.folderNameLabel")} <span className="text-accent">*</span>
          </label>
          <Input
            ref={nameRef}
            placeholder={t(
              mode === "create"
                ? "hostTools.folderNestingHint"
                : "hosts.folderNamePlaceholder",
            )}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !isDuplicate) handleSubmit();
            }}
            aria-invalid={isDuplicate}
            className={isDuplicate ? kit.errorColor : undefined}
          />
          {suggestions.length > 0 && (
            <div className={`flex flex-col py-1 ${kit.content} ${kit.lineBox}`}>
              {suggestions.map((path) => (
                <button
                  key={path}
                  type="button"
                  onClick={() => {
                    setName(`${path} / `);
                    nameRef.current?.focus();
                  }}
                  className={`flex items-center gap-2 px-2 py-1 text-left text-small text-fg hover:text-fg ${kit.hover}`}
                >
                  <ArrowDownRightIcon className="size-3 shrink-0 text-fg-dim" />
                  <span className="truncate">{path}</span>
                </button>
              ))}
            </div>
          )}
          {isDuplicate ? (
            <p className="text-small text-error">
              {t("hosts.folderNameDuplicate")}
            </p>
          ) : (
            <p className="text-small text-fg-dim">
              {t("hosts.folderNestingHint")}
            </p>
          )}
        </div>
        <div className="flex flex-col gap-2">
          <label className="text-small font-strong">
            {t("hosts.folderColor")}
          </label>
          <HexColorPicker value={color} onChange={setColor} />
        </div>
        <div className="flex flex-col gap-2">
          <label className="text-small font-strong">
            {t("hosts.folderIcon")}
          </label>
          <IconPicker value={icon} color={color} onChange={setIcon} />
        </div>
        <div className="flex flex-col gap-1">
          <label className="text-small font-strong">
            {t("hosts.folderCredential")}
          </label>
          <Select2
            value={credentialId}
            onChange={(e) => setCredentialId(e.target.value)}
            className={`flex h-control w-full px-3 py-1 text-small outline-none ${kit.content} ${kit.lineBox} ${kit.focusRing}`}
          >
            <option value="">{t("hosts.folderCredentialNone")}</option>
            {credentials.map((c) => (
              <option key={c.id} value={c.id}>
                {c.username ? `${c.name} (${c.username})` : c.name}
              </option>
            ))}
          </Select2>
          <p className="text-small text-fg-dim">
            {t("hosts.folderCredentialHint")}
          </p>
        </div>
        {syncLinked && (
          <SettingRow
            label={t("hosts.folderLocalOnly")}
            description={t("hosts.folderLocalOnlyDesc")}
          >
            <FakeSwitch checked={localOnly} onChange={setLocalOnly} />
          </SettingRow>
        )}
        <div className="flex flex-col gap-1">
          <label className="text-small font-strong">
            {t("hosts.folderPreview")}
          </label>
          <div
            className={`flex items-center gap-2 px-3 py-3 ${kit.hoverFill} ${kit.lineBox}`}
          >
            <FolderIconEl
              icon={icon}
              className="size-4 shrink-0"
              style={{ color }}
            />
            <span className="flex items-center gap-1 text-normal font-strong flex-wrap">
              {name
                ? splitPath(name).map((seg, i) => (
                    <span key={i} className="flex items-center gap-1">
                      {i > 0 && (
                        <ChevronRightIcon className="size-icon shrink-0 text-fg-dim" />
                      )}
                      {seg}
                    </span>
                  ))
                : t("hosts.folderNameFallback")}
            </span>
          </div>
        </div>
      </div>
      <div className="flex items-center justify-end gap-2 mt-2">
        <Button variant="ghost" onClick={() => onOpenChange(false)}>
          {t("hosts.cancel")}
        </Button>
        <Button
          variant="outline"
          className={`text-accent hover:text-accent ${kit.pickedColor} ${kit.hoverSelected}`}
          onClick={handleSubmit}
          disabled={!name.trim() || isDuplicate}
        >
          {mode === "create"
            ? t("hosts.createFolderButton")
            : t("hosts.saveFolderButton")}
        </Button>
      </div>
    </InlineView>
  );
}
