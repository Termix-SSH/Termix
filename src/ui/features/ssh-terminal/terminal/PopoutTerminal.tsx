import { useEffect, useMemo } from "react";
import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { ScreenNormalIcon } from "@/components/icons";
import { ToolRow } from "@/components/pane";
import { endPopout, hasMainWindow } from "@/shell/popout";
import type { SSHHost } from "@/types";
import { Terminal } from "./Terminal";

/** A terminal moved out of the main window: the same session, attached here. */
export function PopoutTerminal({
  host,
  sessionId,
  instanceId,
}: {
  host: SSHHost;
  sessionId: string;
  instanceId: string;
}) {
  const { t } = useTranslation();
  const name = host.name || `${host.username}@${host.ip}`;
  const hostConfig = useMemo(
    () => ({ ...host, instanceId, restoredSessionId: sessionId }),
    [host, instanceId, sessionId],
  );
  useEffect(() => {
    document.title = `${name} | Termix`;
  }, [name]);
  return (
    <div className="flex h-full w-full flex-col">
      <ToolRow>
        <span className="min-w-0 flex-1 truncate text-normal">{name}</span>
        {hasMainWindow() && (
          <Button variant="ghost" onClick={() => window.close()}>
            <ScreenNormalIcon />
            {t("nav.moveBack")}
          </Button>
        )}
      </ToolRow>
      <div className="min-h-0 flex-1">
        <Terminal
          hostConfig={hostConfig}
          isVisible={true}
          title={name}
          showTitle={false}
          splitScreen={false}
          onClose={endPopout}
        />
      </div>
    </div>
  );
}
