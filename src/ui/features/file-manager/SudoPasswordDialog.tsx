import React, { useState, useEffect } from "react";
import { Button } from "@/components/button";
import { PanePrompt } from "@/components/surface/surface-scope";
import { PasswordInput } from "@/components/password-input";
import { ShieldIcon } from "@/components/icons";
import { useTranslation } from "@/app-api";

import { kit } from "@/components/kit-looks";
interface SudoPasswordDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (password: string) => void | Promise<void>;
}

export function SudoPasswordDialog({
  open,
  onOpenChange,
  onSubmit,
}: SudoPasswordDialogProps) {
  const { t } = useTranslation();
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) {
      setPassword("");
      setLoading(false);
    }
  }, [open]);

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) {
      e.preventDefault();
    }

    if (!password.trim()) {
      return;
    }

    setLoading(true);
    try {
      await onSubmit(password);
    } finally {
      // The prompt can stay open after a wrong password, so let it be retried.
      setLoading(false);
    }
  };

  return (
    <PanePrompt
      open={open}
      icon={<ShieldIcon className="size-4" />}
      title={t("fileManager.sudoPasswordRequired")}
      description={t("fileManager.enterSudoPassword")}
      onCancel={() => onOpenChange(false)}
      actions={
        <>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => onOpenChange(false)}
            disabled={loading}
          >
            {t("common.cancel")}
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={!password.trim() || loading}
            variant="outline"
            className={`text-link ${kit.pickedColor} ${kit.hoverSelected}`}
            onClick={() => void handleSubmit()}
          >
            {loading ? t("common.loading") : t("common.confirm")}
          </Button>
        </>
      }
    >
      <form onSubmit={handleSubmit}>
        <PasswordInput
          aria-label={t("fileManager.sudoPassword")}
          className="h-control pe-6 text-small"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder={t("fileManager.sudoPassword")}
          autoFocus
          disabled={loading}
        />
      </form>
    </PanePrompt>
  );
}
