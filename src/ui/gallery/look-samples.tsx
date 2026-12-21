import { BrandLogo } from "@/components/brand-logo";
import * as React from "react";
import {
  AccentPicker,
  ColorField,
  ThemeSwatch,
} from "@/components/look-controls";
import { BUILTIN_THEMES } from "@/look/theme-registry";
import { brandIconHref } from "@/contexts/BrandingContext";
import { ACCENT_SWATCHES } from "@/theme/accent";
import { THEME_PRESETS } from "@/theme/presets";
import { TOKENS_BY_NAME } from "@/theme/tokens";

const THEME_ACCENT = String(TOKENS_BY_NAME.get("accent")!.dark);
// A color that is not one of the swatches, to show the custom state.
const CUSTOM = String(
  THEME_PRESETS.find((preset) => preset.id === "dracula")!.theme.tokens.accent,
);

function Labeled({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-small text-fg-dim">{label}</span>
      {children}
    </div>
  );
}

/** Theme swatches, the accent picker in each state and the colored mark. */
export function LookSamples() {
  const [accent, setAccent] = React.useState<string | null>(null);
  const [color, setColor] = React.useState(THEME_ACCENT);
  return (
    <div className="flex flex-col gap-3">
      <Labeled label="Built in themes">
        <div className="flex flex-wrap items-center gap-2">
          {BUILTIN_THEMES.map((theme) => (
            <span key={theme.id} className="flex items-center gap-1 text-small">
              <ThemeSwatch swatch={theme.swatch} />
              {theme.id}
            </span>
          ))}
        </div>
      </Labeled>
      <Labeled label="Accent: theme default">
        <AccentPicker
          value={accent}
          onChange={setAccent}
          themeAccent={THEME_ACCENT}
        />
      </Labeled>
      <Labeled label="Accent: a swatch">
        <AccentPicker
          value={ACCENT_SWATCHES[4]}
          onChange={() => {}}
          themeAccent={THEME_ACCENT}
        />
      </Labeled>
      <Labeled label="Accent: a custom color">
        <AccentPicker
          value={CUSTOM}
          onChange={() => {}}
          themeAccent={THEME_ACCENT}
        />
      </Labeled>
      <Labeled label="Color field">
        <div className="flex max-w-form-width">
          <ColorField label="Color" value={color} onChange={setColor} />
        </div>
      </Labeled>
      <Labeled label="Logo in an accent">
        <div className="flex items-center gap-2">
          <BrandLogo />
          {ACCENT_SWATCHES.slice(1, 5).map((swatch) => (
            <img
              key={swatch ?? "default"}
              alt=""
              src={brandIconHref(swatch) ?? "/icon.svg"}
              className="size-control"
            />
          ))}
        </div>
      </Labeled>
    </div>
  );
}
