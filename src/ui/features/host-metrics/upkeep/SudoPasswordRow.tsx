import { useId, useState } from "react";
import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { ErrorLine } from "@/components/form-row";
import { PasswordInput } from "@/components/password-input";

/** Asks for the sudo password of hosts that have none saved. */
export function SudoPasswordRow({
  names,
  wrong,
  onSubmit,
  onTyping,
}: {
  names: string[];
  /** The last one typed was refused. */
  wrong: boolean;
  onSubmit: (password: string) => void;
  /** For a dialog whose own button takes what is typed here. */
  onTyping?: (password: string) => void;
}) {
  const { t } = useTranslation();
  const [value, setValue] = useState("");
  const hint = useId();
  return (
    <form
      className="flex max-w-form-width flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (!value) return;
        onSubmit(value);
        setValue("");
        onTyping?.("");
      }}
    >
      <p>{t("upkeep.sudo.needed", { names: names.join(", ") })}</p>
      {wrong && <ErrorLine>{t("upkeep.sudo.wrong")}</ErrorLine>}
      <div className="flex items-center gap-2">
        <PasswordInput
          aria-label={t("upkeep.sudo.label")}
          aria-describedby={hint}
          value={value}
          onChange={(event) => {
            setValue(event.target.value);
            onTyping?.(event.target.value);
          }}
        />
        <Button type="submit" disabled={!value}>
          {t("upkeep.sudo.use")}
        </Button>
      </div>
      <p id={hint} className="text-small text-fg-dim">
        {t("upkeep.sudo.hint")}
      </p>
    </form>
  );
}
