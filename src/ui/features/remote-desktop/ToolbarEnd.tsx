import type React from "react";
import {
  PlugIcon,
  ScreenFullIcon,
  ScreenNormalIcon,
  SlidersIcon,
} from "@/components/icons";
import { Button, IconButton } from "@/components/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/tooltip";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import { useTranslation } from "@/app-api";
import type { SessionChoices } from "./guacamole-api.ts";
import type { ToolbarProtocol } from "./toolbar-items.ts";

interface ChoicesMenuProps {
  protocol: ToolbarProtocol;
  choices?: SessionChoices;
  menuSide: "top" | "bottom";
  onChange: (choices: SessionChoices) => void;
}

/** Quality and sound. A change reconnects. */
function ChoicesMenu({
  protocol,
  choices,
  menuSide,
  onChange,
}: ChoicesMenuProps) {
  const { t } = useTranslation();
  const quality = choices?.quality ?? "auto";
  const sound = choices?.sound !== false;
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              size="icon"
              aria-label={t("remoteDesktop.toolbar.display")}
            >
              <SlidersIcon />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side={menuSide}>
          {t("remoteDesktop.toolbar.display")}
        </TooltipContent>
      </Tooltip>
      <DropdownMenuContent side={menuSide} align="end">
        <DropdownMenuLabel>
          {t("remoteDesktop.toolbar.quality")}
        </DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={quality}
          onValueChange={(value) =>
            onChange({
              quality: value as SessionChoices["quality"],
              sound,
            })
          }
        >
          <DropdownMenuRadioItem value="auto">
            {t("remoteDesktop.toolbar.qualityAuto")}
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="high">
            {t("remoteDesktop.toolbar.qualityHigh")}
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="low">
            {t("remoteDesktop.toolbar.qualityLow")}
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        {(protocol === "rdp" || protocol === "rustdesk") && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuCheckboxItem
              checked={sound}
              onCheckedChange={(on) =>
                onChange({ quality, sound: on === true })
              }
            >
              {t("remoteDesktop.toolbar.sound")}
            </DropdownMenuCheckboxItem>
          </>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="font-normal text-fg-dim">
          {t("remoteDesktop.toolbar.choicesReconnect")}
        </DropdownMenuLabel>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

interface ToolbarEndProps {
  protocol: ToolbarProtocol;
  menuSide: "top" | "bottom";
  microphone?: React.ReactNode;
  choices?: SessionChoices;
  onChoicesChange?: (choices: SessionChoices) => void;
  fullscreen: boolean;
  onToggleFullscreen?: () => void;
  onDisconnect?: () => void;
}

/** The buttons that always stay at the end of the bar. */
export function ToolbarEnd({
  protocol,
  menuSide,
  microphone,
  choices,
  onChoicesChange,
  fullscreen,
  onToggleFullscreen,
  onDisconnect,
}: ToolbarEndProps) {
  const { t } = useTranslation();
  return (
    <>
      {microphone}
      {onChoicesChange && protocol !== "telnet" && (
        <ChoicesMenu
          protocol={protocol}
          choices={choices}
          menuSide={menuSide}
          onChange={onChoicesChange}
        />
      )}
      {onToggleFullscreen && (
        <IconButton
          variant="normal"
          side={menuSide}
          aria-pressed={fullscreen}
          label={t(
            fullscreen
              ? "remoteDesktop.toolbar.exitFullScreen"
              : "remoteDesktop.toolbar.fullScreen",
          )}
          onClick={onToggleFullscreen}
        >
          {fullscreen ? <ScreenNormalIcon /> : <ScreenFullIcon />}
        </IconButton>
      )}
      {onDisconnect && (
        <IconButton
          variant="normal"
          side={menuSide}
          label={t("remoteDesktop.toolbar.disconnect")}
          onClick={onDisconnect}
        >
          <PlugIcon />
        </IconButton>
      )}
    </>
  );
}
