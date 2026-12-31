import { useState } from "react";
import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/dialog";
import { FormRow } from "@/components/form-row";
import { Input } from "@/components/input";
import { PasswordInput } from "@/components/password-input";

/** For a page that asks for a name and password before it loads. */
export function SignInDialog({
  page,
  last,
  onSubmit,
  onCancel,
}: {
  page: string;
  /** The name the page just refused. */
  last: string | null;
  onSubmit: (username: string, password: string) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const [username, setUsername] = useState(last ?? "");
  const [password, setPassword] = useState("");
  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("signIn.title", { page })}</DialogTitle>
          <DialogDescription>{t("signIn.description")}</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          autoComplete="off"
          onSubmit={(event) => {
            event.preventDefault();
            // The dialog is drawn in a portal, but React still bubbles this.
            event.stopPropagation();
            onSubmit(username, password);
          }}
        >
          <FormRow label={t("signIn.username")}>
            <Input
              autoFocus={last === null}
              autoComplete="off"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
            />
          </FormRow>
          <FormRow
            label={t("signIn.password")}
            error={last !== null ? t("signIn.refused") : undefined}
          >
            <PasswordInput
              autoFocus={last !== null}
              autoComplete="off"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </FormRow>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onCancel}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" variant="primary" disabled={!username}>
              {t("signIn.submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
