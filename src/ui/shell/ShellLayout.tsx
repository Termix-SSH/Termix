import { lazy, Suspense } from "react";
import { usePluginStore } from "@/plugin-host/plugin-store";
import { withPluginContext } from "@/plugin-host/scope";
import { useLookState } from "@/look/theme-choice";
import { useLookTheme } from "@/look/use-look-theme";

/** The shell's own strings and settings still live under this feature id. */
const SHELL_FEATURE_ID = "classic-layout";

const ClassicLayout = withPluginContext(
  SHELL_FEATURE_ID,
  lazy(() =>
    import("@/features/classic-layout/layout/ClassicLayout").then((module) => ({
      default: module.ClassicLayout,
    })),
  ),
);

/** Draws the one shell once the theme choice and the plugin list are in. */
export function ShellLayout() {
  const look = useLookState();
  const store = usePluginStore();
  useLookTheme();
  const blank = <div className="h-dvh w-screen bg-background" />;
  if (!look.loaded || !store.settled) return blank;
  return (
    <Suspense fallback={blank}>
      <ClassicLayout />
    </Suspense>
  );
}
