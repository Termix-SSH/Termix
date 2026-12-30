import { useEffect, useState } from "react";
import { getRoles } from "@/api/rbac-api";
import { useTranslation } from "@/app-api";
import { readRoleMap } from "../../../types/role-map";

/**
 * What is wrong with the group roles: a line that is no pair can't be saved,
 * a role that does not exist is only pointed out. Without leave to list the
 * roles, those are not checked.
 */
export function useRoleMapError(
  value: string,
): { text: string; blocks: boolean } | null {
  const { t } = useTranslation();
  const [known, setKnown] = useState<Set<string> | null>(null);
  const used = value.trim() !== "";
  useEffect(() => {
    if (!used) return;
    getRoles()
      .then(({ roles }) => setKnown(new Set(roles.map((role) => role.name))))
      .catch(() => {});
  }, [used]);
  const { pairs, bad } = readRoleMap(value);
  if (bad.length > 0) {
    return { text: t("fields.roleMapBad", { line: bad[0] }), blocks: true };
  }
  const missing = pairs.find(({ role }) => known && !known.has(role));
  return missing
    ? {
        text: t("fields.roleMapUnknown", { role: missing.role }),
        blocks: false,
      }
    : null;
}
