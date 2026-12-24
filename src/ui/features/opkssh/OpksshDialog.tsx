import { useTranslation } from "@/app-api";
import {
  IdpSignInDialog,
  type SignInProvider,
  type SignInStage,
} from "@/ssh/dialogs/IdpSignInDialog";

export type { SignInProvider, SignInStage };

interface OpksshDialogProps {
  authUrl: string;
  stage: SignInStage;
  error?: string;
  providers?: SignInProvider[];
  onCancel: () => void;
  onOpenUrl: () => void;
  onSelectProvider: (alias: string) => void;
  backgroundColor?: string;
}

/** The browser sign-in the terminal shows while OPKSSH waits. */
export function OpksshDialog(props: OpksshDialogProps) {
  const { t } = useTranslation();

  return (
    <IdpSignInDialog
      {...props}
      title={t("dialog.title")}
      description={t("dialog.description")}
      openLabel={t("dialog.openBrowser")}
      signInWithLabel={(provider) => t("dialog.signInWith", { provider })}
      waitingLabel={t("dialog.waiting")}
      authenticatingLabel={t("dialog.authenticating")}
    />
  );
}
