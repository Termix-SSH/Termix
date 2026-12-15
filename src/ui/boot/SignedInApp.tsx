import { Suspense, lazy } from "react";
import { Toaster } from "@/components/sonner";
import { UiPreferencesProvider } from "@/contexts/UiPreferencesContext";
import type { UiPreferences } from "@/types/ui-preferences";

const AppShell = lazy(() =>
  import("@/AppShell").then((m) => ({ default: m.AppShell })),
);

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
      <Suspense fallback={null}>
        <AppShell username={username} onLogout={onLogout} />
      </Suspense>
      <Toaster />
    </UiPreferencesProvider>
  );
}
