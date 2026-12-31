import type { TermixApp } from "@/app-api";
import { PeopleIcon } from "@/components/icons";
import { lazyPart } from "@/lib/lazy-part";
import { allowSharing } from "./sharing-store";

const SharedPage = lazyPart(() =>
  import("./SharedSession").then((m) => m.SharedPage),
);
const SharedTab = lazyPart(() =>
  import("./SharedSession").then((m) => m.SharedTab),
);

export const SHARED_TAB = "shared";

// Each session shows its own Share item and mark, see SessionSharing.
export function activate(app: TermixApp): void {
  app.registerTab(SHARED_TAB, SharedTab, {
    icon: PeopleIcon,
    titleKey: "guest.title",
    hostless: true,
    multiInstance: true,
    session: true,
    // It ends with the other person's session.
    persistent: false,
    inLayouts: false,
    standalone: SharedPage,
    standaloneViews: ["shared"],
  });
  if (app.guest) return;
  void app
    .hasPermission("use")
    .then(allowSharing)
    .catch(() => {});
  app.onDispose(() => allowSharing(false));
}
