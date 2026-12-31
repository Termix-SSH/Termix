import { PanePrompt } from "@/components/surface/surface-scope";
import { Button } from "@/components/button";
import { AlertIcon, ShieldCheckIcon } from "@/components/icons";
import { useTranslation } from "@/app-api";
import type { GatewayQuestion } from "./gateway-question";

/** "CN=gw.example.com\nO=Example" on one line. */
const oneLine = (name: string) =>
  name.split("\n").filter(Boolean).join(", ") || "-";

/** Pairs of hex digits, the way Windows and browsers show them. */
const hexPairs = (value: string) =>
  (value.match(/.{1,2}/g) ?? []).join(":").toUpperCase();

function Detail({
  label,
  value,
  mono,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div className="flex flex-col gap-1">
      <p className="text-small text-fg-dim">{label}</p>
      <p className={mono ? "font-mono text-small break-all" : "break-words"}>
        {value}
      </p>
    </div>
  );
}

/** Asks about a certificate, or shows the RD Gateway's message. */
export function GatewayPrompt({
  question,
  onAccept,
  onCancel,
}: {
  question: GatewayQuestion;
  onAccept: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const certificate = question.kind === "certificate";
  const changed = certificate && question.changed;
  const title = !certificate ? "consent" : changed ? "changed" : "untrusted";
  const texts =
    certificate && question.ofHost
      ? "remoteDesktop.certificate"
      : "remoteDesktop.gateway";
  return (
    <PanePrompt
      open
      layer="connection"
      tone={changed ? "destructive" : "default"}
      icon={
        changed ? (
          <AlertIcon className="size-icon" />
        ) : (
          <ShieldCheckIcon className="size-icon" />
        )
      }
      title={t(`${texts}.${title}Title`)}
      description={<span className="font-mono">{question.gateway}</span>}
      onCancel={onCancel}
      actions={
        <>
          <Button variant="ghost" onClick={onCancel}>
            {t("common.cancel")}
          </Button>
          <Button variant={changed ? "danger" : "primary"} onClick={onAccept}>
            {t(`remoteDesktop.gateway.${certificate ? "trust" : "accept"}`)}
          </Button>
        </>
      }
    >
      {certificate ? (
        <div className="flex flex-col gap-3">
          <p className={changed ? "text-error" : "text-fg-dim"}>
            {t(`${texts}.${title}Description`)}
          </p>
          <Detail
            label={t("remoteDesktop.gateway.fingerprint")}
            value={hexPairs(question.fingerprint)}
            mono
          />
          <Detail
            label={t("remoteDesktop.gateway.subject")}
            value={oneLine(question.subject)}
          />
          <Detail
            label={t("remoteDesktop.gateway.issuer")}
            value={oneLine(question.issuer)}
          />
          <Detail
            label={t("remoteDesktop.gateway.validTo")}
            value={question.validTo || "-"}
          />
          <Detail
            label={t("remoteDesktop.gateway.reason")}
            value={question.reason}
            mono
          />
        </div>
      ) : (
        <p className="break-words whitespace-pre-wrap">{question.text}</p>
      )}
    </PanePrompt>
  );
}
