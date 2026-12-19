import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ShortFormLayout } from "@/components/layouts/layouts";
import { Pane } from "@/components/pane";
import { Select } from "@/components/select";
import { BrandLogo } from "@/components/brand-logo";
import { useBranding } from "@/contexts/BrandingContext";
import {
  changeAppLanguage,
  normalizeLanguageCode,
  rememberLoginLanguage,
} from "@/i18n/i18n";
import { LANGUAGES } from "@/i18n/languages";

function LanguagePicker() {
  const { t } = useTranslation();
  const [language, setLanguage] = useState(() =>
    normalizeLanguageCode(localStorage.getItem("i18nextLng")),
  );
  const change = (code: string) => {
    void changeAppLanguage(rememberLoginLanguage(code))
      .then(setLanguage)
      .catch(() => {});
  };
  return (
    <Select
      value={language}
      onChange={(e) => change(e.target.value)}
      aria-label={t("common.language")}
      align="start"
      contentClassName="min-w-menu"
      className="w-form-label"
    >
      {LANGUAGES.map((lang) => (
        <option key={lang.code} value={lang.code}>
          {lang.label}
        </option>
      ))}
    </Select>
  );
}

/**
 * The one centered column every login screen uses: the brand and a title
 * on top, the form, and the language at the bottom. Diagnostics stay one
 * shortcut away (Ctrl+Alt+Shift+D) or at /?diagnostics.
 */
export function LoginFrame({
  title,
  description,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
}) {
  const branding = useBranding();
  return (
    <Pane as="main" className="fixed inset-0 flex">
      <ShortFormLayout
        header={
          <header className="flex flex-col gap-3">
            <div className="flex items-center gap-3">
              <BrandLogo className="size-touch" />
              <span className="text-large font-strong">{branding.appName}</span>
            </div>
            <div className="flex flex-col gap-1">
              <h1 className="text-title font-strong">{title}</h1>
              {description && (
                <p className="text-normal text-fg-dim">{description}</p>
              )}
            </div>
          </header>
        }
        footer={
          <Pane edge="top" className="flex w-full items-center pt-3">
            <LanguagePicker />
          </Pane>
        }
      >
        {children}
      </ShortFormLayout>
    </Pane>
  );
}
