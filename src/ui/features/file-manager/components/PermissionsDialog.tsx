import React, { useState, useEffect } from "react";
import { Input } from "@/components/input";
import { InlineView } from "@/components/surface/surface-scope";
import { Checkbox } from "@/components/checkbox";
import { FormFooter } from "@/components/form-row";
import { useTranslation } from "@/app-api";
import { LockIcon } from "@/components/icons";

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
}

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
}: PermissionsDialogProps) {
  const { t } = useTranslation();
  const [loading, setLoading] = useState(false);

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

  const handleSave = async () => {
    if (!file) return;

    setLoading(true);
    try {
      const permissions = calculateOctal();
      await onSave(file, permissions);
      onOpenChange(false);
    } catch (error) {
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
        <div className={`overflow-hidden ${kit.lineBox}`}>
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
                className={`py-2 text-small font-strong text-fg-dim text-center ${kit.lineLeft}`}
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
                { val: row.read, set: row.setRead },
                { val: row.write, set: row.setWrite },
                { val: row.execute, set: row.setExecute },
              ].map((perm, j) => (
                <div
                  key={j}
                  className={`flex items-center justify-center py-3 ${kit.lineLeft}`}
                >
                  <Checkbox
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
            value={octal}
            readOnly
            className={`w-short-field rounded-control text-small font-mono text-center h-control ${kit.hoverFill} ${kit.lineColor}`}
          />
          <span className="text-small text-fg-dim font-mono">
            {t("fileManager.currentPermissions")}: {file.permissions || "-"}
          </span>
        </div>
      </div>
    </InlineView>
  );
}
