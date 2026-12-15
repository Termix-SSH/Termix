import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ShortFormLayout } from "@/components/layouts/layouts";
import { Pane } from "@/components/pane";
import { Select2 } from "@/components/select2";
import { ReportLink } from "@/diagnostics/ReportLink";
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
    <Select2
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
    </Select2>
  );
}

/**
 * The one centered column every login screen uses: the brand and a title
 * on top, the form, and the language and a report link at the bottom.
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
  const { t } = useTranslation();
  const branding = useBranding();
  return (
    <Pane as="main" className="fixed inset-0 flex">
      <ShortFormLayout
        header={
          <header className="flex flex-col gap-3">
            <div className="flex items-center gap-2">
              {branding.logo && (
                <img
                  src={branding.logo}
                  alt=""
                  className="size-control object-contain"
                />
              )}
              <span className="text-normal font-strong">
                {branding.appName}
              </span>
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
          <Pane
            edge="top"
            className="flex w-full flex-wrap items-center justify-between gap-2 pt-3"
          >
            <LanguagePicker />
            <ReportLink
              label={t("diagnostics.troubleSigningIn")}
              className="text-small text-fg-dim hover:text-fg hover:underline"
            />
          </Pane>
        }
      >
        {children}
      </ShortFormLayout>
    </Pane>
  );
}
