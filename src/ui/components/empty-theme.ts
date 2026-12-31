import { type ThemeFile, THEME_FORMAT } from "@/theme/theme-file";

export const EMPTY_THEME: ThemeFile = {
  format: THEME_FORMAT,
  name: "",
  base: "dark",
  tokens: {},
};
