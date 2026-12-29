import { formatNumber } from "@/lib/format";
import { useState, useEffect } from "react";
import { toast } from "sonner";
import { Input } from "@/components/input";
import { InlineView } from "@/components/surface/surface-scope";
import { Checkbox } from "@/components/checkbox";
import { FormFooter } from "@/components/form-row";
import { useTranslation } from "@/app-api";
import { LockIcon } from "@/components/icons";
import { Label } from "@/components/label";
import { ToolbarSelect } from "@/components/panel-layout";
import { wait } from "@/lib/wait";
import {
  changeTree,
  countTree,
  refusalOf,
  type TreeChangeRequest,
  type TreeCounts,
} from "../api/tools-api";

import { kit } from "@/components/kit-looks";
interface FileItem {
  name: string;
  type: "file" | "directory" | "link";
  path: string;
  permissions?: string;
  owner?: string;
  group?: string;
}

interface PermissionsDialogProps {
  file: FileItem | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: (file: FileItem, permissions: string) => Promise<void>;
  /** Set when the host runs commands: owner, and folders with their contents. */
  sessionId?: string;
  onChanged?: () => void;
}

type Items = TreeChangeRequest["items"];

const parsePermissions = (
  perms: string,
): { owner: number; group: number; other: number } => {
  if (!perms) {
    return { owner: 0, group: 0, other: 0 };
  }

  if (/^\d{3,4}$/.test(perms)) {
    const numStr = perms.slice(-3);
    return {
      owner: parseInt(numStr[0] || "0", 10),
      group: parseInt(numStr[1] || "0", 10),
      other: parseInt(numStr[2] || "0", 10),
    };
  }
  // "drwxr-xr-x" and "-rw-r--r--" both start with the type of the item.
  const cleanPerms = perms.length > 9 ? perms.substring(1, 10) : perms;

  const calcBits = (str: string): number => {
    let value = 0;
    if (str[0] === "r") value += 4;
    if (str[1] === "w") value += 2;
    // s and t are execute plus setuid, setgid or sticky.
    if (/[xst]/.test(str[2] ?? "")) value += 1;
    return value;
  };

  return {
    owner: calcBits(cleanPerms.substring(0, 3)),
    group: calcBits(cleanPerms.substring(3, 6)),
    other: calcBits(cleanPerms.substring(6, 9)),
  };
};

const toNumeric = (owner: number, group: number, other: number): string => {
  return `${owner}${group}${other}`;
};

export function PermissionsDialog({
  file,
  open,
  onOpenChange,
  onSave,
  sessionId,
  onChanged,
}: PermissionsDialogProps) {
  const { t } = useTranslation();
  const [loading, setLoading] = useState(false);
  const [recursive, setRecursive] = useState(false);
  const [items, setItems] = useState<Items>("both");
  const [smartExecute, setSmartExecute] = useState(true);
  const [changeMode, setChangeMode] = useState(true);
  const [newOwner, setNewOwner] = useState("");
  const [newGroup, setNewGroup] = useState("");
  const [counts, setCounts] = useState<TreeCounts | null>(null);
  /** The folder the server wants named again. */
  const [systemPath, setSystemPath] = useState<string | null>(null);
  const [confirmName, setConfirmName] = useState("");

  const initialPerms = parsePermissions(file?.permissions || "644");
  const [ownerRead, setOwnerRead] = useState((initialPerms.owner & 4) !== 0);
  const [ownerWrite, setOwnerWrite] = useState((initialPerms.owner & 2) !== 0);
  const [ownerExecute, setOwnerExecute] = useState(
    (initialPerms.owner & 1) !== 0,
  );

  const [groupRead, setGroupRead] = useState((initialPerms.group & 4) !== 0);
  const [groupWrite, setGroupWrite] = useState((initialPerms.group & 2) !== 0);
  const [groupExecute, setGroupExecute] = useState(
    (initialPerms.group & 1) !== 0,
  );

  const [otherRead, setOtherRead] = useState((initialPerms.other & 4) !== 0);
  const [otherWrite, setOtherWrite] = useState((initialPerms.other & 2) !== 0);
  const [otherExecute, setOtherExecute] = useState(
    (initialPerms.other & 1) !== 0,
  );

  useEffect(() => {
    setRecursive(false);
    setItems("both");
    setSmartExecute(true);
    setChangeMode(true);
    setNewOwner("");
    setNewGroup("");
    setSystemPath(null);
    setConfirmName("");
    if (file) {
      const perms = parsePermissions(file.permissions || "644");
      setOwnerRead((perms.owner & 4) !== 0);
      setOwnerWrite((perms.owner & 2) !== 0);
      setOwnerExecute((perms.owner & 1) !== 0);
      setGroupRead((perms.group & 4) !== 0);
      setGroupWrite((perms.group & 2) !== 0);
      setGroupExecute((perms.group & 1) !== 0);
      setOtherRead((perms.other & 4) !== 0);
      setOtherWrite((perms.other & 2) !== 0);
      setOtherExecute((perms.other & 1) !== 0);
    }
  }, [file]);

  const calculateOctal = (): string => {
    const owner =
      (ownerRead ? 4 : 0) + (ownerWrite ? 2 : 0) + (ownerExecute ? 1 : 0);
    const group =
      (groupRead ? 4 : 0) + (groupWrite ? 2 : 0) + (groupExecute ? 1 : 0);
    const other =
      (otherRead ? 4 : 0) + (otherWrite ? 2 : 0) + (otherExecute ? 1 : 0);
    return toNumeric(owner, group, other);
  };

  useEffect(() => {
    setCounts(null);
    if (!recursive || !sessionId || !file) return;
    let cancelled = false;
    countTree(sessionId, file.path).then(
      (found) => !cancelled && setCounts(found),
      () => {},
    );
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- counts again only when the path changes
  }, [recursive, sessionId, file?.path]);

  /** Runs the change as a job. Gives false to keep the view open. */
  const runChange = async (session: string, change: TreeChangeRequest) => {
    let handedOff = false;
    const request = changeTree(session, change).then(
      (result) => {
        if (result.failed > 0) {
          toast.error(
            `${t("fileManager.tree.someFailed", { count: result.failed })} ${result.errors[0] ?? ""}`,
          );
        } else if (!result.cancelled) {
          toast.success(t("fileManager.permissionsChangedSuccessfully"));
        }
        onChanged?.();
        return true;
      },
      (error: unknown) => {
        const { code, reason } = refusalOf(error);
        // Once the view has closed it can't ask for the name any more.
        if (code === "system" && !handedOff) {
          const path = (error as { response?: { data?: { path?: string } } })
            .response?.data?.path;
          setSystemPath(path ?? change.path);
          return false;
        }
        toast.error(reason ?? t("fileManager.failedToChangePermissions"));
        return false;
      },
    );
    // A long change carries on in the bottom bar.
    const later = wait(1500).then(() => (handedOff = true));
    return Promise.race([request, later]);
  };

  const handleSave = async () => {
    if (!file) return;

    setLoading(true);
    try {
      const permissions = calculateOctal();
      const owner = newOwner.trim() || undefined;
      const group = newGroup.trim() || undefined;
      const before = parsePermissions(file.permissions || "644");
      const changed =
        permissions !== toNumeric(before.owner, before.group, before.other);
      if (sessionId && (recursive || owner || group)) {
        const mode = (recursive ? changeMode : changed)
          ? permissions
          : undefined;
        if (!mode && !owner && !group) return onOpenChange(false);
        const done = await runChange(sessionId, {
          path: file.path,
          recursive,
          items,
          mode,
          smartExecute: recursive && !!mode && smartExecute,
          owner,
          group,
          total: counts
            ? (items === "folders" ? 0 : counts.files) +
              (items === "files" ? 0 : counts.folders)
            : undefined,
          confirmName: confirmName || undefined,
        });
        if (done) onOpenChange(false);
        return;
      }
      // Saving what is already there would still reset the special bits.
      if (changed || !file.permissions) await onSave(file, permissions);
      onOpenChange(false);
    } catch {
      // The save already showed why it failed.
    } finally {
      setLoading(false);
    }
  };

  if (!file) return null;

  const octal = calculateOctal();

  const rows = [
    {
      label: `${t("fileManager.owner")}${file.owner ? ` (${file.owner})` : ""}`,
      read: ownerRead,
      setRead: setOwnerRead,
      write: ownerWrite,
      setWrite: setOwnerWrite,
      execute: ownerExecute,
      setExecute: setOwnerExecute,
    },
    {
      label: `${t("fileManager.group")}${file.group ? ` (${file.group})` : ""}`,
      read: groupRead,
      setRead: setGroupRead,
      write: groupWrite,
      setWrite: setGroupWrite,
      execute: groupExecute,
      setExecute: setGroupExecute,
    },
    {
      label: t("fileManager.others"),
      read: otherRead,
      setRead: setOtherRead,
      write: otherWrite,
      setWrite: setOtherWrite,
      execute: otherExecute,
      setExecute: setOtherExecute,
    },
  ];

  return (
    <InlineView
      open={open}
      onOpenChange={onOpenChange}
      icon={<LockIcon className="size-4" />}
      title={t("fileManager.changePermissions")}
      footer={
        <FormFooter
          onCancel={() => onOpenChange(false)}
          onSave={() => void handleSave()}
          saving={loading}
        />
      }
    >
      <p className="text-small text-fg-dim">{file.path}</p>
      <div className="py-3 flex flex-col gap-4">
        {sessionId && file.type === "directory" && (
          <div className="flex flex-col gap-3">
            <label className="flex items-center gap-2 text-normal">
              <Checkbox
                checked={recursive}
                onCheckedChange={(checked) => setRecursive(checked === true)}
              />
              {t("fileManager.tree.recursive")}
            </label>
            {recursive && (
              <>
                <div className="flex flex-wrap items-center gap-3">
                  <ToolbarSelect<Items>
                    value={items}
                    onChange={setItems}
                    label={t("fileManager.tree.items")}
                    options={[
                      { value: "both", label: t("fileManager.tree.both") },
                      { value: "files", label: t("fileManager.tree.files") },
                      {
                        value: "folders",
                        label: t("fileManager.tree.folders"),
                      },
                    ]}
                  />
                  <span className="text-small text-fg-dim" role="status">
                    {counts
                      ? t("fileManager.tree.count", {
                          files: formatNumber(counts.files),
                          folders: formatNumber(counts.folders),
                        })
                      : t("fileManager.tree.counting")}
                  </span>
                </div>
                <label className="flex items-center gap-2 text-normal">
                  <Checkbox
                    checked={changeMode}
                    onCheckedChange={(checked) =>
                      setChangeMode(checked === true)
                    }
                  />
                  {t("fileManager.changePermissions")}
                </label>
                {changeMode && (
                  <label className="flex items-center gap-2 text-normal">
                    <Checkbox
                      checked={smartExecute}
                      onCheckedChange={(checked) =>
                        setSmartExecute(checked === true)
                      }
                    />
                    {t("fileManager.tree.smartExecute")}
                  </label>
                )}
              </>
            )}
          </div>
        )}
        <div className={`overflow-hidden rounded-card ${kit.lineBox}`}>
          <div
            className={`grid grid-cols-[1fr_64px_64px_64px] ${kit.hoverFill} ${kit.lineBottom}`}
          >
            <div className="px-3 py-2 text-small font-strong text-fg-dim" />
            {[
              t("fileManager.read"),
              t("fileManager.write"),
              t("fileManager.execute"),
            ].map((h) => (
              <div
                key={h}
                className={`py-2 text-small font-strong text-fg-dim text-center ${kit.lineStart}`}
              >
                {h}
              </div>
            ))}
          </div>
          {rows.map((row, i) => (
            <div
              key={i}
              className={`grid grid-cols-[1fr_64px_64px_64px] ${i < rows.length - 1 ? kit.lineBottom : ""}`}
            >
              <div className="px-3 py-3 text-small font-strong">
                {row.label}
              </div>
              {[
                { val: row.read, set: row.setRead, name: "read" },
                { val: row.write, set: row.setWrite, name: "write" },
                { val: row.execute, set: row.setExecute, name: "execute" },
              ].map((perm, j) => (
                <div
                  key={j}
                  className={`flex items-center justify-center py-3 ${kit.lineStart}`}
                >
                  <Checkbox
                    aria-label={`${row.label} | ${t(`fileManager.${perm.name}`)}`}
                    checked={perm.val}
                    onCheckedChange={(checked) => perm.set(checked === true)}
                  />
                </div>
              ))}
            </div>
          ))}
        </div>

        <div className="flex items-center gap-3">
          <span className="text-small font-strong text-fg-dim shrink-0">
            {t("fileManager.octal")}
          </span>
          <Input
            aria-label={t("fileManager.octal")}
            value={octal}
            readOnly
            className={`w-short-field rounded-control text-small font-mono text-center h-control ${kit.hoverFill} ${kit.lineColor}`}
          />
          <span className="text-small text-fg-dim font-mono">
            {t("fileManager.currentPermissions")}: {file.permissions || "-"}
          </span>
        </div>

        {sessionId && (
          <div className="flex flex-wrap gap-3">
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <Label htmlFor="file-owner">{t("fileManager.owner")}</Label>
              <Input
                id="file-owner"
                value={newOwner}
                placeholder={file.owner || t("fileManager.tree.unchanged")}
                onChange={(event) => setNewOwner(event.target.value)}
              />
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <Label htmlFor="file-group">{t("fileManager.group")}</Label>
              <Input
                id="file-group"
                value={newGroup}
                placeholder={file.group || t("fileManager.tree.unchanged")}
                onChange={(event) => setNewGroup(event.target.value)}
              />
            </div>
          </div>
        )}

        {systemPath && (
          <div className="flex flex-col gap-1">
            <Label htmlFor="file-confirm">
              {t("fileManager.tree.typeName", {
                path: systemPath,
                name: systemPath.split("/").pop() || "/",
              })}
            </Label>
            <Input
              id="file-confirm"
              autoFocus
              value={confirmName}
              onChange={(event) => setConfirmName(event.target.value)}
            />
          </div>
        )}
      </div>
    </InlineView>
  );
}
