import "@/i18n/parts/connect-request";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/button";
import { FormRow } from "@/components/form-row";
import { SectionCard } from "@/components/section-card";
import { Switch } from "@/components/switch";
import type { DesktopConnectRequest } from "@/types/desktop-bridge";
import type { Host } from "@/types/ui-types";
import type { RequestChoices } from "./connect-request";

function Said({ children }: { children: ReactNode }) {
  return (
    <span className="flex min-h-control min-w-0 items-center break-all text-normal text-fg">
      {children}
    </span>
  );
}

/** Where a request came from, what it asks for, and saved hosts like it. */
export function ConnectRequestCards({
  request,
  choices,
  onChoices,
  gateway,
  saved,
  ready,
  onConnectSaved,
}: {
  request: DesktopConnectRequest;
  choices: RequestChoices;
  onChoices: (choices: RequestChoices) => void;
  gateway: string;
  saved: { host: Host; tabType: string }[];
  ready: boolean;
  onConnectSaved: (host: Host, tabType: string) => void;
}) {
  const { t } = useTranslation();
  const asks = (wanted: boolean | undefined) =>
    wanted ? t("connectRequest.fileAsks") : undefined;
  const command = request.program
    ? [request.program, request.programArgs].filter(Boolean).join(" ")
    : request.shell;
  const share = (
    key: "clipboard" | "drives" | "printers",
    label: string,
    hint: string | undefined,
  ) => (
    <FormRow label={label} hint={hint}>
      <Switch
        checked={choices[key]}
        onCheckedChange={(on) => onChoices({ ...choices, [key]: on })}
      />
    </FormRow>
  );
  return (
    <>
      <SectionCard title={t("connectRequest.title")} icon={null}>
        <p className="text-normal text-fg">{t("connectRequest.intro")}</p>
        <FormRow label={t("connectRequest.from")}>
          <Said>
            {request.from === "file"
              ? t("connectRequest.fromFile", { name: request.fileName })
              : t("connectRequest.fromLink")}
          </Said>
        </FormRow>
        {request.hadPassword && (
          <FormRow label={t("newUi.sidebar.quickConnect.passwordLabel")}>
            <Said>{t("connectRequest.passwordIgnored")}</Said>
          </FormRow>
        )}
        {gateway && (
          <FormRow label={t("connectRequest.gateway")}>
            <Said>{gateway}</Said>
          </FormRow>
        )}
        {request.loadBalance && (
          <FormRow label={t("connectRequest.loadBalance")}>
            <Said>{request.loadBalance}</Said>
          </FormRow>
        )}
        {command && (
          <FormRow
            label={t("connectRequest.program")}
            hint={t("connectRequest.programHint")}
          >
            <div className="flex min-w-0 items-center gap-2">
              <Switch
                checked={choices.program}
                onCheckedChange={(program) =>
                  onChoices({ ...choices, program })
                }
                aria-label={t("connectRequest.program")}
              />
              <span className="min-w-0 break-all font-mono text-normal text-fg">
                {command}
              </span>
            </div>
          </FormRow>
        )}
        {request.protocol === "rdp" && (
          <>
            {share(
              "clipboard",
              t("connectRequest.clipboard"),
              asks(request.wants?.clipboard),
            )}
            {share(
              "drives",
              t("connectRequest.drives"),
              asks(request.wants?.drives) ?? t("connectRequest.drivesHint"),
            )}
            {share(
              "printers",
              t("connectRequest.printers"),
              asks(request.wants?.printers),
            )}
          </>
        )}
      </SectionCard>
      {saved.length > 0 && (
        <SectionCard title={t("connectRequest.saved")} icon={null}>
          <p className="text-small text-fg-dim">
            {t("connectRequest.savedHint")}
          </p>
          {saved.map(({ host, tabType }) => (
            <FormRow key={host.id} label={host.name || host.ip}>
              <Button
                disabled={!ready}
                onClick={() => onConnectSaved(host, tabType)}
              >
                {t("connectRequest.connectSaved", {
                  name: host.name || host.ip,
                })}
              </Button>
            </FormRow>
          ))}
        </SectionCard>
      )}
    </>
  );
}
