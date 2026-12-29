import { useState, useRef, useEffect } from "react";
import { PlayIcon, TerminalIcon } from "@/components/icons";
import {
  useTranslation,
  useHost,
  type TabHandle as TerminalHandle,
} from "@/app-api";

import { PluginComponent } from "@/plugin-host/component-registry";
import { WidgetTitle } from "@/components/widget-title";
import { registerWidget } from "./WidgetRegistry";
import type { SshTerminalConfig, WidgetComponentProps } from "../types.js";
import { GRID_SIZE } from "../types.js";

import { kit } from "@/components/kit-looks";
function SshTerminalWidget({
  widget,
  config,
}: WidgetComponentProps<SshTerminalConfig>) {
  const { t } = useTranslation();
  const host = useHost(config.hostId || undefined);
  const [started, setStarted] = useState(false);
  const terminalRef = useRef<TerminalHandle>(null);
  const terminalWrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = terminalWrapRef.current;
    if (!el || !started) return;
    const stopWheel = (e: WheelEvent) => e.stopPropagation();
    el.addEventListener("wheel", stopWheel, { capture: true, passive: true });
    return () => el.removeEventListener("wheel", stopWheel, { capture: true });
  }, [started]);

  useEffect(() => {
    if (!started) return;
    const blurOnOutsideClick = (e: MouseEvent) => {
      if (!terminalWrapRef.current?.contains(e.target as Node)) {
        const textarea = terminalWrapRef.current?.querySelector("textarea");
        textarea?.blur();
      }
    };
    document.addEventListener("mousedown", blurOnOutsideClick, {
      capture: true,
    });
    return () =>
      document.removeEventListener("mousedown", blurOnOutsideClick, {
        capture: true,
      });
  }, [started]);

  // auto-connect after the host loads if configured
  useEffect(() => {
    if (host && config.autoConnect) setStarted(true);
  }, [host, config.autoConnect]);

  if (!config.hostId) {
    return (
      <div className="flex flex-col items-center justify-center w-full h-full gap-2 text-fg-dim">
        <TerminalIcon size={16} />
        <span className="text-small">{t("homepage.sshTerminalNoHost")}</span>
      </div>
    );
  }

  if (!host) {
    return (
      <div className="flex items-center justify-center w-full h-full text-small text-fg-dim">
        {t("homepage.sshTerminalNoHost")}
      </div>
    );
  }

  const hostConfig = {
    id: Number(host.id),
    ip: host.ip,
    port: (host.sshPort as number | undefined) ?? host.port ?? 22,
    username: host.username,
    authType: host.authType,
  };

  if (!started) {
    return (
      <div
        className="flex flex-col items-center justify-center w-full h-full gap-3"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex flex-col items-center gap-1">
          <TerminalIcon size={16} className="text-fg-dim" />
          <span className="text-small font-strong text-fg">
            {host.name || host.ip}
          </span>
          <span className="text-small text-fg-dim">
            {host.username}@{host.ip}
          </span>
        </div>
        <button
          className={`flex h-control items-center gap-1 px-3 text-small font-strong text-link ${kit.pickedBox} ${kit.hoverSelected}`}
          onClick={() => setStarted(true)}
        >
          <PlayIcon size={12} />
          {t("homepage.sshTerminalConnect")}
        </button>
      </div>
    );
  }

  return (
    <div
      ref={terminalWrapRef}
      className="flex flex-col w-full h-full overflow-hidden"
      onMouseDown={(e) => e.stopPropagation()}
    >
      <WidgetTitle title={widget.title} icon={<TerminalIcon size={12} />} />
      <div className="flex-1 overflow-hidden">
        <PluginComponent
          id="terminal.view"
          handleRef={terminalRef}
          hostConfig={hostConfig}
          isVisible={true}
          showTitle={false}
          splitScreen={false}
          disableAutoFocus={true}
          onClose={() => setStarted(false)}
        />
      </div>
    </div>
  );
}

registerWidget<SshTerminalConfig>({
  id: "ssh_terminal",
  name: "SSH Terminal",
  description: "An inline SSH terminal connected to a configured host",
  category: "system",
  icon: <TerminalIcon size={16} />,
  defaultConfig: {
    hostId: 0,
    autoConnect: false,
  },
  defaultSize: { w: GRID_SIZE * 16, h: GRID_SIZE * 12 },
  minSize: { w: GRID_SIZE * 8, h: GRID_SIZE * 6 },
  component: SshTerminalWidget,
});
