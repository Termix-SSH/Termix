import { useState } from "react";
import { Button } from "@/components/button";
import { useTranslation, type SettingsComponentProps } from "@/app-api";
import { getGuacdStatus } from "./guacamole-api";

type Result =
  | { kind: "builtin" }
  | { kind: "connected" | "missing"; address: string }
  | { kind: "failed" };

/** Asks the server whether the saved guacd address answers. */
export function GuacdCheck(_props: SettingsComponentProps) {
  const { t } = useTranslation();
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<Result | null>(null);

  const check = async () => {
    setChecking(true);
    setResult(null);
    try {
      const status = await getGuacdStatus("local");
      if (status.engine === "builtin") {
        setResult({ kind: "builtin" });
      } else {
        const address = `${status.guacd.host ?? ""}:${status.guacd.port ?? ""}`;
        setResult({
          kind: status.guacd.status === "connected" ? "connected" : "missing",
          address,
        });
      }
    } catch {
      setResult({ kind: "failed" });
    } finally {
      setChecking(false);
    }
  };

  const line =
    result?.kind === "builtin"
      ? t("onboarding.guacdBuiltin")
      : result?.kind === "connected"
        ? t("onboarding.guacdConnected", { address: result.address })
        : result?.kind === "missing"
          ? t("onboarding.guacdMissing", { address: result.address })
          : result?.kind === "failed"
            ? t("onboarding.guacdCheckFailed")
            : null;

  return (
    <div className="flex flex-wrap items-center gap-3 py-3">
      <Button
        size="sm"
        variant="outline"
        disabled={checking}
        onClick={() => void check()}
      >
        {checking
          ? t("onboarding.guacdChecking")
          : t("settings.admin.guacdCheck.button")}
      </Button>
      {line && (
        <span
          role="status"
          className={
            result?.kind === "missing" || result?.kind === "failed"
              ? "text-xs text-destructive"
              : "text-xs text-muted-foreground"
          }
        >
          {line}
        </span>
      )}
    </div>
  );
}
