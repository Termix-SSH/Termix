import React from "react";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import { IconButton } from "@/components/button";
import { FormFooter, FormRow, SectionHeading } from "@/components/form-row";
import { TrashIcon } from "@/components/icons";
import { Input } from "@/components/input";
import { Select } from "@/components/select";
import { InlineView } from "@/components/surface/surface-scope";
import { useConfirm } from "@/components/surface/surface-hooks";
import { getErrorMessage } from "@/lib/error-message";
import { useDockerApi } from "../docker-api";
import type { SavedLogin } from "../types";
import { emptyLogin, toLoginChoice, useLoginCredentials } from "./login";
import { LoginFields } from "./LoginFields";

const PRESETS = ["docker.io", "ghcr.io", "registry.gitlab.com"];
const NAMES: Record<string, string> = {
  "docker.io": "Docker Hub",
  "ghcr.io": "GHCR",
  "registry.gitlab.com": "GitLab",
};

/** The registry logins of a host: which are saved, and logging in to one. */
export function RegistryLogins({
  sessionId,
  open,
  onOpenChange,
}: {
  sessionId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const docker = useDockerApi();
  const confirm = useConfirm();
  const [saved, setSaved] = React.useState<SavedLogin[]>([]);
  const [preset, setPreset] = React.useState(PRESETS[0]);
  const [custom, setCustom] = React.useState("");
  const [login, setLogin] = React.useState(() => emptyLogin("credential"));
  const [saving, setSaving] = React.useState(false);
  const credentials = useLoginCredentials(open && saved.length > 0);

  const load = React.useCallback(async () => {
    try {
      setSaved((await docker.savedLogins(sessionId)).logins);
    } catch (error) {
      toast.error(getErrorMessage(error, t("docker.registry.listFailed")));
    }
  }, [docker, sessionId, t]);

  React.useEffect(() => {
    if (open) void load();
  }, [open, load]);

  const registry = preset === "other" ? custom.trim() : preset;
  const choice = toLoginChoice(login);

  const logIn = async () => {
    if (!registry || !choice) return;
    setSaving(true);
    try {
      await docker.logIn(sessionId, { registry, ...choice });
      toast.success(t("docker.registry.loggedIn", { registry }));
      setLogin(emptyLogin("credential"));
      await load();
    } catch (error) {
      toast.error(getErrorMessage(error, t("docker.registry.loginFailed")));
    } finally {
      setSaving(false);
    }
  };

  const forget = async (name: string) => {
    const ok = await confirm({
      title: t("docker.registry.confirmForget", { registry: name }),
      confirmLabel: t("common.remove"),
      cancelLabel: t("common.cancel"),
    });
    if (!ok) return;
    try {
      await docker.logOut(sessionId, name);
      await load();
    } catch (error) {
      toast.error(getErrorMessage(error, t("docker.registry.loginFailed")));
    }
  };

  return (
    <InlineView
      open={open}
      onOpenChange={onOpenChange}
      title={t("docker.registry.title")}
      footer={
        <FormFooter
          onCancel={() => onOpenChange(false)}
          cancelLabel={t("common.close")}
          onSave={() => void logIn()}
          saveLabel={t("docker.registry.logIn")}
          saving={saving}
          disabled={!registry || !choice}
        />
      }
    >
      <div className="flex flex-col gap-3 p-4">
        <p className="text-normal text-fg-dim">{t("docker.registry.about")}</p>
        {saved.length > 0 && (
          <div className="flex flex-col gap-1">
            <SectionHeading title={t("docker.registry.saved")} />
            {saved.map((item) => {
              const credential = credentials.find(
                (entry) => entry.id === String(item.credentialId),
              );
              return (
                <div
                  key={item.registry}
                  className="flex min-h-row items-center gap-2"
                >
                  <span className="min-w-0 flex-1 truncate text-normal text-fg">
                    {NAMES[item.registry] ?? item.registry}
                    <span className="ms-2 text-fg-dim">
                      {credential?.name || credential?.username}
                    </span>
                  </span>
                  <IconButton
                    label={t("docker.registry.forget", {
                      registry: item.registry,
                    })}
                    onClick={() => void forget(item.registry)}
                  >
                    <TrashIcon />
                  </IconButton>
                </div>
              );
            })}
          </div>
        )}
        <SectionHeading title={t("docker.registry.add")} />
        <FormRow label={t("docker.registry.registry")}>
          <Select
            value={preset}
            onValueChange={setPreset}
            options={[
              ...PRESETS.map((value) => ({ value, label: NAMES[value] })),
              { value: "other", label: t("docker.registry.other") },
            ]}
          />
        </FormRow>
        {preset === "other" && (
          <FormRow
            label={t("docker.registry.address")}
            htmlFor="docker-registry-address"
          >
            <Input
              id="docker-registry-address"
              value={custom}
              placeholder="registry.example.com:5000"
              spellCheck={false}
              className="font-mono"
              onChange={(event) => setCustom(event.target.value)}
            />
          </FormRow>
        )}
        <LoginFields value={login} onChange={setLogin} allowDefault={false} />
      </div>
    </InlineView>
  );
}
