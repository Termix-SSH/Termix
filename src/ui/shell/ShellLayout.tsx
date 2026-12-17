import { usePluginStore } from "@/plugin-host/plugin-store";
import { withPluginContext } from "@/plugin-host/scope";
import { useLookState } from "@/look/theme-choice";
import { useLookTheme } from "@/look/use-look-theme";
import { AppFrame as Frame } from "@/shell/frame/AppFrame";

import { kit } from "@/components/kit-looks";
/** The shell's own strings and settings still live under this feature id. */
const SHELL_FEATURE_ID = "classic-layout";

// Loaded with the shell, never on its own: a second suspend here would hold
// the first screen back by React's reveal throttle.
const AppFrame = withPluginContext(SHELL_FEATURE_ID, Frame);

/** Draws the one shell once the theme choice and the plugin list are in. */
export function ShellLayout() {
  const look = useLookState();
  const store = usePluginStore();
  useLookTheme();
  const blank = <div className={`h-dvh w-screen ${kit.content}`} />;
  if (!look.loaded || !store.settled) return blank;
  return <AppFrame />;
}
