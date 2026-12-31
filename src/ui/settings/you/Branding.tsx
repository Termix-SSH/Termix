import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/button";
import { Input } from "@/components/input";
import { FormActions } from "@/components/form-row";
import { UploadIcon } from "@/components/icons";
import { useBranding } from "@/contexts/branding";
import { createPluginApi } from "@/api/plugin-transport";
import { getBranding, type BrandingSettings } from "@/api/settings-api";
import {
  BRANDING_LOGO_ACCEPT,
  brandingLogoDataUrl,
  isAcceptedBrandingLogoFile,
} from "./branding-logo-file";
import { SettingRow } from "../parts";

const api = createPluginApi("classic-layout");

/** Admins: the name, tagline and logo on the login page and in the app. */
export function Branding() {
  const { t } = useTranslation();
  const { applyBranding } = useBranding();
  const [value, setValue] = React.useState<BrandingSettings | null>(null);
  const [saving, setSaving] = React.useState(false);
  const fileRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    getBranding()
      .then(setValue)
      .catch(() => {});
  }, []);

  const save = async (patch: Partial<BrandingSettings>) => {
    setSaving(true);
    try {
      const saved = (await api.patch<BrandingSettings>("/branding", patch))
        .data;
      // Keeps what is typed in the boxes this save didn't send.
      setValue((current) => {
        const next = { ...saved };
        for (const key of ["appName", "tagline", "logo"] as const)
          if (current && !(key in patch))
            Object.assign(next, { [key]: current[key] });
        return next;
      });
      applyBranding(saved);
      toast.success(t("settings.look.brandingSaved"));
    } catch {
      toast.error(t("settings.saveFailed"));
    } finally {
      setSaving(false);
    }
  };

  if (!value) return null;
  return (
    <>
      <SettingRow
        id="look.appName"
        label={t("settings.look.appName")}
        hint={t("settings.look.appNameHint")}
      >
        <Input
          value={value.appName}
          maxLength={60}
          onChange={(event) =>
            setValue({ ...value, appName: event.target.value })
          }
        />
      </SettingRow>
      <SettingRow
        id="look.tagline"
        label={t("settings.look.tagline")}
        hint={t("settings.look.taglineHint")}
      >
        <Input
          value={value.tagline}
          maxLength={160}
          onChange={(event) =>
            setValue({ ...value, tagline: event.target.value })
          }
        />
      </SettingRow>
      <SettingRow
        id="look.logo"
        label={t("settings.look.logo")}
        hint={t("settings.look.logoHint")}
      >
        <div className="flex flex-wrap items-center gap-2">
          {value.logo && (
            <img
              src={value.logo}
              alt=""
              className="size-control rounded-control object-contain"
            />
          )}
          <Button onClick={() => fileRef.current?.click()}>
            <UploadIcon />
            {t("settings.look.logoUpload")}
          </Button>
          {value.logo && (
            <Button variant="ghost" onClick={() => void save({ logo: null })}>
              {t("settings.look.logoReset")}
            </Button>
          )}
          <input
            ref={fileRef}
            type="file"
            accept={BRANDING_LOGO_ACCEPT}
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (!file) return;
              if (!isAcceptedBrandingLogoFile(file)) {
                toast.error(t("settings.look.logoInvalid"));
                return;
              }
              void brandingLogoDataUrl(file).then((logo) => {
                if (logo) setValue((now) => now && { ...now, logo });
                else toast.error(t("settings.look.logoInvalid"));
              });
            }}
          />
        </div>
      </SettingRow>
      <FormActions>
        <Button
          disabled={saving}
          onClick={() =>
            void save({
              appName: value.appName,
              tagline: value.tagline,
              logo: value.logo,
            })
          }
        >
          {t("common.save")}
        </Button>
      </FormActions>
    </>
  );
}
