import { Toaster } from "@/components/sonner";
import { UiPreferencesProvider } from "@/contexts/UiPreferencesContext";
import type { UiPreferences } from "@/types/ui-preferences";
import { ConnectionCheck } from "@/hosts/check/ConnectionCheck";
import { AppShell } from "@/AppShell";

/** The signed-in app, loaded only after a login. */
export default function SignedInApp({
  username,
  preferences,
  onLogout,
}: {
  username: string;
  preferences?: UiPreferences | null;
  onLogout: (options?: { manual?: boolean }) => void;
}) {
  return (
    <UiPreferencesProvider initial={preferences}>
      <AppShell username={username} onLogout={onLogout} />
      <ConnectionCheck />
      <Toaster />
    </UiPreferencesProvider>
  );
}
