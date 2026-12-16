import { useMemo, useState } from "react";
import { useTranslation, type PluginHostRecord } from "@/app-api";
import { Button } from "@/components/button";
import { ErrorLine, FormRow } from "@/components/form-row";
import { Input } from "@/components/input";
import { FormFooter } from "@/components/list-kit";
import { ToolbarSelect } from "@/components/panel-layout";
import { InlineView, useConfirm } from "@/components/surface/surface-scope";
import { Switch } from "@/components/switch";
import type {
  TunnelConnection,
  TunnelMode,
} from "../../../types/tunnels/types";
import { apiErrorMessage } from "./api";
import {
  draftFrom,
  draftProblem,
  newDraft,
  NO_HOST,
  tunnelFrom,
  type TunnelDraft,
} from "./tunnel-draft";
import {
  tunnelEnds,
  tunnelSentence,
  tunnelTitle,
  type TunnelPlace,
  type TunnelRow,
} from "./tunnel-model";

const KINDS: { mode: TunnelMode; label: string; hint: string }[] = [
  { mode: "local", label: "screen.kindLocal", hint: "screen.kindLocalHint" },
  { mode: "remote", label: "screen.kindRemote", hint: "screen.kindRemoteHint" },
  { mode: "dynamic", label: "screen.kindSocks", hint: "screen.kindSocksHint" },
];

/**
 * Adds or edits one tunnel as a short form. A sentence at the top says in
 * plain words what the tunnel will do.
 */
export function TunnelEditor({
  row,
  start,
  clientAvailable,
  serverHosts,
  clientHosts,
  allHosts,
  onSave,
  onDelete,
  onTest,
  onClose,
}: {
  /** The tunnel to edit, or null to add one. */
  row: TunnelRow | null;
  /** The new tunnel's place and host. */
  start: { place: TunnelPlace; hostId: string };
  clientAvailable: boolean;
  serverHosts: PluginHostRecord[];
  clientHosts: PluginHostRecord[];
  allHosts: PluginHostRecord[];
  onSave: (
    draft: TunnelDraft,
    tunnel: TunnelConnection,
    host: PluginHostRecord,
  ) => Promise<void>;
  onDelete: (row: TunnelRow) => Promise<void>;
  onTest?: (row: TunnelRow) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const initial = useMemo(
    () => (row ? draftFrom(row) : newDraft(start.place, start.hostId)),
    [row, start.place, start.hostId],
  );
  const [draft, setDraft] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const set = <K extends keyof TunnelDraft>(key: K, value: TunnelDraft[K]) => {
    setDraft((current) => ({ ...current, [key]: value }));
    setError(null);
  };

  const hosts = draft.place === "server" ? serverHosts : clientHosts;
  const host =
    allHosts.find((candidate) => String(candidate.id) === draft.hostId) ?? null;
  const tunnel = tunnelFrom(draft, row?.tunnel ?? null, host);
  const ends = tunnelEnds(
    {
      place: draft.place,
      tunnel,
      host,
      hostId: host ? Number(host.id) : null,
    },
    allHosts,
  );
  const sentence = host ? tunnelSentence(ends, t) : t("screen.pickHostFirst");
  const problem = draftProblem(draft, allHosts);
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
  const remote = draft.mode === "remote";
  const dynamic = draft.mode === "dynamic";

  const save = async () => {
    if (problem || !host) {
      setError(t(problem ?? "screen.hostRequired"));
      return;
    }
    setSaving(true);
    try {
      await onSave(draft, tunnel, host);
      onClose();
    } catch (failure) {
      setError(apiErrorMessage(failure, t("tunnels.saveFailed")));
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!row) return;
    const ok = await confirm({
      title: t("tunnels.deleteTitle"),
      description: t("tunnels.deleteHint"),
      confirmLabel: t("common.delete"),
      destructive: true,
    });
    if (!ok) return;
    setSaving(true);
    try {
      await onDelete(row);
      onClose();
    } catch (failure) {
      setError(apiErrorMessage(failure, t("tunnels.saveFailed")));
    } finally {
      setSaving(false);
    }
  };

  const hostOptions = [
    { value: NO_HOST, label: t("screen.pickHost") },
    ...hosts.map((candidate) => ({
      value: String(candidate.id),
      label: candidate.name || candidate.ip,
    })),
  ];
  if (host && !hosts.some((candidate) => candidate.id === host.id))
    hostOptions.push({ value: String(host.id), label: host.name || host.ip });

  return (
    <InlineView
      open
      onOpenChange={(open) => !open && onClose()}
      title={row ? t("screen.editTitle") : t("screen.addTitle")}
      footer={
        <FormFooter
          onCancel={onClose}
          onSave={() => void save()}
          saving={saving}
          dirty={!row || dirty}
          saveLabel={t("common.save")}
          cancelLabel={t("common.cancel")}
          onDelete={row ? () => void remove() : undefined}
          deleteLabel={t("common.delete")}
          extra={
            row && onTest ? (
              <Button onClick={() => onTest(row)} disabled={dirty}>
                {t("tunnels.test")}
              </Button>
            ) : undefined
          }
        />
      }
    >
      <div className="flex flex-col gap-3 p-4">
        <p className="text-medium" data-testid="tunnel-sentence">
          {sentence}
        </p>
        {error && <ErrorLine>{error}</ErrorLine>}
        {clientAvailable && (
          <FormRow label={t("screen.fieldPlace")}>
            <ToolbarSelect<TunnelPlace>
              label={t("screen.fieldPlace")}
              value={draft.place}
              disabled={row !== null}
              onChange={(next) =>
                setDraft({ ...newDraft(next, NO_HOST), mode: draft.mode })
              }
              options={[
                { value: "server", label: t("screen.placeServer") },
                { value: "client", label: t("screen.placeClient") },
              ]}
            />
          </FormRow>
        )}
        <FormRow
          label={t("screen.fieldKind")}
          hint={t(KINDS.find((kind) => kind.mode === draft.mode)!.hint)}
        >
          <div
            role="group"
            aria-label={t("screen.fieldKind")}
            className="flex flex-wrap gap-1"
          >
            {KINDS.map((kind) => (
              <Button
                key={kind.mode}
                aria-pressed={draft.mode === kind.mode}
                onClick={() => set("mode", kind.mode)}
              >
                {t(kind.label)}
              </Button>
            ))}
          </div>
        </FormRow>
        <FormRow label={t("screen.fieldHost")}>
          <ToolbarSelect
            label={t("screen.fieldHost")}
            value={draft.hostId}
            onChange={(next) => set("hostId", next)}
            options={hostOptions}
          />
        </FormRow>
        <FormRow
          label={t("screen.fieldListen")}
          hint={
            remote && draft.place === "server"
              ? t("screen.remoteListenHint")
              : undefined
          }
        >
          <div className="flex gap-2">
            <Input
              id="tunnel-listen-address"
              aria-label={t("screen.listenAddress")}
              value={draft.listenAddress}
              placeholder={
                remote && draft.place === "server" ? "localhost" : "127.0.0.1"
              }
              list={
                remote && draft.place === "server"
                  ? "tunnel-host-names"
                  : undefined
              }
              onChange={(e) => set("listenAddress", e.target.value)}
            />
            <Input
              id="tunnel-listen-port"
              aria-label={t("screen.listenPort")}
              className="w-1/3 shrink-0"
              inputMode="numeric"
              value={draft.listenPort}
              onChange={(e) => set("listenPort", e.target.value)}
            />
          </div>
        </FormRow>
        {!dynamic && (
          <FormRow
            label={t("screen.fieldSendTo")}
            hint={
              !remote && draft.place === "server"
                ? t("screen.sendHostHint")
                : undefined
            }
          >
            <div className="flex gap-2">
              <Input
                id="tunnel-send-host"
                aria-label={t("screen.sendHost")}
                value={draft.sendHost}
                placeholder="127.0.0.1"
                list={
                  !remote && draft.place === "server"
                    ? "tunnel-host-names"
                    : undefined
                }
                onChange={(e) => set("sendHost", e.target.value)}
              />
              <Input
                id="tunnel-send-port"
                aria-label={t("screen.sendPort")}
                className="w-1/3 shrink-0"
                inputMode="numeric"
                value={draft.sendPort}
                onChange={(e) => set("sendPort", e.target.value)}
              />
            </div>
          </FormRow>
        )}
        <datalist id="tunnel-host-names">
          {allHosts.map((candidate) => (
            <option key={candidate.id} value={candidate.name || candidate.ip} />
          ))}
        </datalist>
        <FormRow label={t("screen.fieldName")} htmlFor="tunnel-name">
          <Input
            id="tunnel-name"
            value={draft.name}
            placeholder={tunnelTitle({ ...tunnel, displayName: "" }, ends)}
            onChange={(e) => set("name", e.target.value)}
          />
        </FormRow>
        <FormRow
          label={t("screen.fieldBoot")}
          hint={t(
            draft.place === "server"
              ? "screen.bootServer"
              : "screen.bootClient",
          )}
        >
          <Switch
            aria-label={t("screen.fieldBoot")}
            checked={draft.autoStart}
            onCheckedChange={(value) => set("autoStart", value)}
          />
        </FormRow>
        <FormRow label={t("screen.fieldRetries")} htmlFor="tunnel-retries">
          <Input
            id="tunnel-retries"
            className="w-1/3"
            inputMode="numeric"
            value={draft.maxRetries}
            onChange={(e) => set("maxRetries", e.target.value)}
          />
        </FormRow>
        <FormRow
          label={t("screen.fieldRetryInterval")}
          htmlFor="tunnel-retry-interval"
        >
          <Input
            id="tunnel-retry-interval"
            className="w-1/3"
            inputMode="numeric"
            value={draft.retryInterval}
            onChange={(e) => set("retryInterval", e.target.value)}
          />
        </FormRow>
        <p className="text-small text-fg-dim">
          {draft.place === "client" && remote
            ? t("tunnels.clientRemoteServerNote")
            : t("hosts.tunnelRequirementsText")}
        </p>
      </div>
    </InlineView>
  );
}
