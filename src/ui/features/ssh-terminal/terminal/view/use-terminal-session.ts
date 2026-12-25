import { useLookState } from "@/look/theme-choice";
import { drawnThemeId } from "@/look/theme-registry";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { TerminalSession } from "../session/terminal-session";
import { effectiveConfig } from "../session/terminal-options";
import type { SessionEnv, SessionProps } from "../session/session-types";
import { useTerminalSettings } from "../../terminal-settings";
import { TERMINAL_SIDE_PANEL_SLOT } from "../terminal-slots";
import { useConfirm } from "@/components/surface/surface-hooks";
import { useTheme } from "@/components/use-theme";
import { useConnectionLog } from "@/ssh/connection-log/use-connection-log";
import {
  useHost,
  useHosts,
  usePluginApi,
  usePluginApiFor,
  useSlotContributions,
  useTranslation,
  type SlotContribution,
} from "@/app-api";

/**
 * Creates one TerminalSession for the life of the view and hands it the
 * latest props and app values on every render.
 */
export function useTerminalSession(props: SessionProps): {
  session: TerminalSession;
  env: SessionEnv;
  dock: SlotContribution[];
} {
  const { t } = useTranslation();
  const api = usePluginApi();
  const remoteApi = usePluginApiFor("remote");
  const confirm = useConfirm();
  const appTheme = drawnThemeId(useTheme());
  const look = useLookState().response;
  const { addLog } = useConnectionLog();
  const { hostConfig, host } = props;
  // An embedded terminal (a widget, another plugin's window) gets only a
  // connect config; the shell's record for the host carries its settings.
  const shellHost = useHost(host ? undefined : hostConfig.id);
  const settingsHost: object = host ?? shellHost ?? hostConfig;
  const { config, user } = useTerminalSettings(settingsHost);
  const { hosts: savedHosts } = useHosts();
  const toolButtons = useSlotContributions("terminal.toolbar", { host });
  const dock = useSlotContributions(TERMINAL_SIDE_PANEL_SLOT, { host });

  const hostId = hostConfig.id;
  const merged = useMemo(
    () => effectiveConfig(config, hostId),
    [config, hostId],
  );
  const env: SessionEnv = {
    t,
    api,
    remoteApi,
    confirm,
    addLog,
    config: merged,
    user,
    settingsHost,
    savedHosts: savedHosts as unknown as SessionEnv["savedHosts"],
    appTheme,
    look,
    toolButtons,
    dockIds: dock.map((item) => item.actionId),
  };

  const [session] = useState(() => new TerminalSession(props, env));
  // After commit, so a render React throws away never reaches the session.
  useLayoutEffect(() => session.update(props, env));
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      // React may immediately reattach the same pane.
      queueMicrotask(() => {
        if (!mounted.current) session.dispose();
      });
    };
  }, [session]);
  return { session, env, dock };
}
