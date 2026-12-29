import type { RdpSound } from "@/types/rdp-sound";

export const SOUND_OPTIONS: { value: RdpSound; labelKey: string }[] = [
  { value: "here", labelKey: "hosts.guac.options.soundHere" },
  { value: "server", labelKey: "hosts.guac.options.soundServer" },
  { value: "off", labelKey: "hosts.guac.options.soundOff" },
];
