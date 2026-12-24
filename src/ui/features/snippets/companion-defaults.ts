import { mirrored } from "@/i18n/direction";
import { useSettings, type CompanionDefaults } from "@/app-api";

/** Starting state of the panel, from the user's settings. */
export function useSnippetsCompanionDefaults(): CompanionDefaults {
  const { values } = useSettings("user");
  const side = values.companionSide;
  return {
    open: values.companionAutoOpen === true,
    // The setting names a side of the screen.
    side: mirrored(side === "left" || side === "bottom" ? side : "right"),
    size: typeof values.companionSize === "number" ? values.companionSize : 320,
    edgeButton: values.companionEdgeButton !== false,
  };
}
