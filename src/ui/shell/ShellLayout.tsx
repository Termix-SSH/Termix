import { lazy, Suspense } from "react";
import { usePluginStore } from "@/plugin-host/plugin-store";
import { withPluginContext } from "@/plugin-host/scope";
import { useLookState } from "@/look/theme-choice";
import { useLookTheme } from "@/look/use-look-theme";

import { kit } from "@/components/kit-looks";
/** The shell's own strings and settings still live under this feature id. */
const SHELL_FEATURE_ID = "classic-layout";

const AppFrame = withPluginContext(
  SHELL_FEATURE_ID,
  lazy(() =>
    import("@/shell/frame/AppFrame").then((module) => ({
      default: module.AppFrame,
    })),
  ),
);

/** Draws the one shell once the theme choice and the plugin list are in. */
export function ShellLayout() {
  const look = useLookState();
  const store = usePluginStore();
  useLookTheme();
  const blank = <div className={`h-dvh w-screen ${kit.content}`} />;
  if (!look.loaded || !store.settled) return blank;
  return (
    <Suspense fallback={blank}>
      <AppFrame />
    </Suspense>
  );
}
