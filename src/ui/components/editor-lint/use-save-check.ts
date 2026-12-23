import { useCallback, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useConfirm } from "@/components/surface/surface-scope";
import { lintKind } from "./lint-kind";

/**
 * Saving a file with mistakes asks once. After a yes it saves without asking
 * until the file is fixed again. It never blocks a save for good.
 */
export function useSaveCheck() {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const accepted = useRef(new Set<string>());

  const firstProblem = useCallback(async (path: string, content: string) => {
    const kind = lintKind(path);
    if (!kind) return null;
    try {
      const { findProblems } = await import("./problems");
      return findProblems(kind, content)[0] ?? null;
    } catch {
      // A checker that fails to load or run must not stop a save.
      return null;
    }
  }, []);

  return useMemo(
    () => ({
      /** True to go on with a save the user asked for. */
      async ask(path: string, content: string): Promise<boolean> {
        const found = await firstProblem(path, content);
        if (!found) {
          accepted.current.delete(path);
          return true;
        }
        if (accepted.current.has(path)) return true;
        const ok = await confirm({
          title: t("editorLint.saveTitle"),
          description: t("editorLint.saveDescription", {
            name: path.split("/").pop(),
            line: found.line,
            message: found.key ? t(`editorLint.${found.key}`) : found.text,
          }),
          confirmLabel: t("editorLint.saveAnyway"),
        });
        if (ok) accepted.current.add(path);
        return ok;
      },
      /** Autosave waits while there is a mistake nobody said yes to. */
      async quiet(path: string, content: string): Promise<boolean> {
        if (accepted.current.has(path)) return true;
        return !(await firstProblem(path, content));
      },
    }),
    [confirm, t, firstProblem],
  );
}
