import {
  DEFAULT_APPEARANCE,
  DEFAULT_BEHAVIOR,
  DEFAULT_MOSH_COMMAND,
} from "../../../../types/ssh-terminal/terminal-settings";

export { TERMINAL_THEMES, type TerminalTheme } from "./theme-palettes";
export const TERMINAL_FONTS = [
  {
    value: "Caskaydia Cove Nerd Font Mono",
    label: "Caskaydia Cove Nerd Font Mono",
    fallback:
      '"Caskaydia Cove Nerd Font Mono", "SF Mono", Consolas, "Liberation Mono", monospace',
  },
  {
    value: "JetBrains Mono",
    label: "JetBrains Mono",
    fallback:
      '"JetBrains Mono", "SF Mono", Consolas, "Liberation Mono", monospace',
  },
  {
    value: "Fira Code",
    label: "Fira Code",
    fallback: '"Fira Code", "SF Mono", Consolas, "Liberation Mono", monospace',
  },
  {
    value: "Cascadia Code",
    label: "Cascadia Code",
    fallback:
      '"Cascadia Code", "SF Mono", Consolas, "Liberation Mono", monospace',
  },
  {
    value: "Source Code Pro",
    label: "Source Code Pro",
    fallback:
      '"Source Code Pro", "SF Mono", Consolas, "Liberation Mono", monospace',
  },
  {
    value: "SF Mono",
    label: "SF Mono",
    fallback: '"SF Mono", Consolas, "Liberation Mono", monospace',
  },
  {
    value: "Consolas",
    label: "Consolas",
    fallback: 'Consolas, "Liberation Mono", monospace',
  },
  {
    value: "Monaco",
    label: "Monaco",
    fallback: 'Monaco, "Liberation Mono", monospace',
  },
];

// Unknown values are treated as a custom font installed on the user's system.
export function resolveTerminalFontFamily(fontFamily?: string): string {
  const known = TERMINAL_FONTS.find((f) => f.value === fontFamily);
  if (known) return known.fallback;
  if (fontFamily && fontFamily.trim()) {
    return `"${fontFamily.trim()}", "SF Mono", Consolas, "Liberation Mono", monospace`;
  }
  return TERMINAL_FONTS[0].fallback;
}

export const CURSOR_STYLES = [
  { value: "block", label: "Block", labelKey: "hosts.cursorStyleBlock" },
  {
    value: "underline",
    label: "Underline",
    labelKey: "hosts.cursorStyleUnderline",
  },
  { value: "bar", label: "Bar", labelKey: "hosts.cursorStyleBar" },
] as const;

export const BELL_STYLES = [
  { value: "none", label: "None", labelKey: "hosts.bellStyleNone" },
  { value: "sound", label: "Sound", labelKey: "hosts.bellStyleSound" },
  { value: "visual", label: "Visual", labelKey: "hosts.bellStyleVisual" },
  { value: "both", label: "Both", labelKey: "hosts.bellStyleBoth" },
] as const;

export const FAST_SCROLL_MODIFIERS = [
  { value: "alt", label: "Alt", labelKey: "hosts.fastScrollModifierAlt" },
  { value: "ctrl", label: "Ctrl", labelKey: "hosts.fastScrollModifierCtrl" },
  { value: "shift", label: "Shift", labelKey: "hosts.fastScrollModifierShift" },
] as const;

/** A terminal's full configuration before anything is overridden. */
export const DEFAULT_TERMINAL_CONFIG = {
  ...DEFAULT_APPEARANCE,
  ...DEFAULT_BEHAVIOR,
  moshCommand: DEFAULT_MOSH_COMMAND,
};
