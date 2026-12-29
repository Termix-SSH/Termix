import { useEffect } from "react";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { MuteIcon } from "@/components/icons";
import { StatusDot } from "@/components/status";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/tooltip";
import { useIsMobile } from "@/hooks/use-mobile";
import { SessionMark } from "@/shell/frame/SessionMark";
import type { GuacamoleConfig } from "./host-remote";
import { canUseMicrophone } from "./microphone-capture.ts";
import {
  useMicrophoneState,
  type MicrophoneState,
  type SessionMicrophone,
} from "./session-microphone.ts";

type Shown = MicrophoneState | "insecure";

/** The state on the bar, and what the button does or why it can't. */
const TEXTS: Record<Shown, { name: string; hint: string } | null> = {
  idle: null,
  asking: { name: "asking", hint: "asking" },
  live: { name: "live", hint: "mute" },
  muted: { name: "muted", hint: "unmute" },
  off: { name: "off", hint: "turnOn" },
  blocked: { name: "off", hint: "blocked" },
  missing: { name: "off", hint: "missing" },
  failed: { name: "off", hint: "failed" },
  shared: { name: "off", hint: "shared" },
  insecure: { name: "off", hint: "insecure" },
};
/** These need the person to do something, so they are also said once. */
const PROBLEMS: Shown[] = ["blocked", "missing", "failed"];

interface MicrophoneProps {
  microphone: SessionMicrophone;
  protocol: string;
  config: GuacamoleConfig;
}

function useMicrophoneButton({
  microphone,
  protocol,
  config,
}: MicrophoneProps) {
  const { t } = useTranslation();
  const state = useMicrophoneState(microphone);
  const insecure =
    protocol === "rdp" && config.microphone === true && !canUseMicrophone();
  const shown: Shown = insecure ? "insecure" : state;
  const texts = TEXTS[shown];
  if (!texts) return null;
  const hint = t(`remoteDesktop.microphone.${texts.hint}`);
  const explains = shown === "insecure" || shown === "shared";
  return {
    name: t(`remoteDesktop.microphone.${texts.name}`),
    hint,
    mark:
      shown === "live" ? (
        <StatusDot tone="bad" />
      ) : shown === "asking" ? (
        <StatusDot tone="warn" />
      ) : (
        <MuteIcon />
      ),
    onClick: () => (explains ? toast.info(hint) : microphone.press()),
  };
}

/** On the session's toolbar: whether the microphone is on, and its switch. */
export function MicrophoneButton({
  position,
  ...props
}: MicrophoneProps & { position: "top" | "bottom" }) {
  const button = useMicrophoneButton(props);
  const isMobile = useIsMobile();
  if (!button) return null;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button type="button" size="sm" onClick={button.onClick}>
          {button.mark}
          <span className={isMobile ? "sr-only" : undefined}>
            {button.name}
          </span>
        </Button>
      </TooltipTrigger>
      <TooltipContent side={position === "bottom" ? "top" : "bottom"}>
        {button.hint}
      </TooltipContent>
    </Tooltip>
  );
}

/** The same where no toolbar shows, and what went wrong as a message. */
export function MicrophoneMark({
  hasToolbar,
  floating,
  tabId,
  barHidden,
  below,
  ...props
}: MicrophoneProps & {
  hasToolbar: boolean;
  /** The toolbar is mostly out of sight, in full screen. */
  floating: boolean;
  tabId?: string;
  barHidden: boolean;
  below: boolean;
}) {
  const { t } = useTranslation();
  const state = useMicrophoneState(props.microphone);
  useEffect(() => {
    if (PROBLEMS.includes(state)) {
      toast.error(t(`remoteDesktop.microphone.${state}`));
    }
  }, [state, t]);
  const button = useMicrophoneButton(props);
  if (!button || (hasToolbar && !floating)) return null;
  return (
    <SessionMark
      tabId={tabId}
      barHidden={barHidden}
      below={below}
      mark={button.mark}
      text={button.name}
      onClick={button.onClick}
    />
  );
}
