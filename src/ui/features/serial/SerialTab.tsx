import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useTranslation, type TabProps } from "@/app-api";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import { BarButton } from "@/components/frame-kit";
import { ZapIcon } from "@/components/icons";
import { PluginComponent } from "@/plugin-host/component-registry";
import { ToolStatus } from "@/shell/frame/ToolStatus";
import { describeLine } from "@/types/serial/settings";
import { createSerialLink } from "./serial-link";
import type { SerialTabData } from "./SerialForm";
import {
  LINE_ENDINGS,
  readRemembered,
  remember,
  type TypingSettings,
} from "./settings";

/** A serial session: the built-in terminal over the port, and its line menu. */
export function SerialTab({
  tab,
  label,
  isVisible,
  isFocusedPane,
  inSplit,
  handleRef,
  shell,
}: TabProps) {
  const { t } = useTranslation();
  const { device, line } = tab.data as unknown as SerialTabData;
  const [typing, setTyping] = useState<TypingSettings>(() => {
    const { lineEnding, localEcho } = readRemembered();
    return { lineEnding, localEcho };
  });
  const live = useRef({ typing, t });
  useEffect(() => {
    live.current = { typing, t };
  }, [typing, t]);
  const [link] = useState(() =>
    createSerialLink({
      device,
      line,
      typing: () => live.current.typing,
      t: (key) => live.current.t(key),
      // One message, not one per key typed.
      onWarning: (message) => toast.error(message, { id: `serial-${tab.id}` }),
    }),
  );

  const change = (changes: Partial<TypingSettings>) => {
    setTyping((current) => ({ ...current, ...changes }));
    remember(changes);
  };

  return (
    <>
      <PluginComponent
        id="terminal.link"
        link={link}
        name={device.name || t("tab")}
        tabId={tab.id}
        label={label}
        isVisible={isVisible}
        isFocusedPane={isFocusedPane}
        inSplit={inSplit}
        handleRef={handleRef}
        onClose={() => shell.closeTab(tab.id)}
      />
      <ToolStatus tabId={tab.id}>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <BarButton title={t("lineMenu")}>{describeLine(line)}</BarButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" side="top">
            <DropdownMenuItem onSelect={link.sendBreak}>
              <ZapIcon />
              {t("sendBreak")}
            </DropdownMenuItem>
            <DropdownMenuCheckboxItem
              checked={typing.localEcho}
              onCheckedChange={(on) => change({ localEcho: on === true })}
            >
              {t("localEcho")}
            </DropdownMenuCheckboxItem>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>{t("lineEnding.label")}</DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={typing.lineEnding}
              onValueChange={(value) => {
                const lineEnding = LINE_ENDINGS.find((kind) => kind === value);
                if (lineEnding) change({ lineEnding });
              }}
            >
              {LINE_ENDINGS.map((kind) => (
                <DropdownMenuRadioItem key={kind} value={kind}>
                  {t(`lineEnding.${kind}`)}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </ToolStatus>
    </>
  );
}
