import type { ComponentType } from "react";
import type { TermixApp } from "@/app-api";
import { PlugIcon } from "@/components/icons";
import { lazyPart } from "@/lib/lazy-part";
import {
  QUICK_CONNECT_POINT,
  type QuickConnectForm,
} from "@/sidebar/quick-connect-forms";

const SerialForm = lazyPart(() =>
  import("./SerialForm").then((m) => m.SerialForm),
);
const SerialTab = lazyPart(() =>
  import("./SerialTab").then((m) => m.SerialTab),
);

/** A serial console: one more way to connect in Quick Connect. */
export function activate(app: TermixApp): void {
  app.registerTab("serial", SerialTab, {
    icon: PlugIcon,
    titleKey: "tab",
    hostless: true,
    session: true,
    ownBackground: true,
    multiInstance: true,
    commandTarget: true,
    // A port has to be picked again, so a saved tab could not reopen.
    persistent: false,
    inLayouts: false,
  });
  const form: QuickConnectForm = {
    id: "serial",
    title: () => app.t("tab"),
    icon: PlugIcon,
    // Phones have no port to plug a console cable into.
    hideOnPhone: true,
    components: { form: SerialForm as ComponentType<never> },
  };
  app.registerExtension(QUICK_CONNECT_POINT, form);
}
