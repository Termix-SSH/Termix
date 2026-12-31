import { useMemo, useState } from "react";
import { useTranslation, type PluginHostRecord } from "@/app-api";
import { Button, ButtonGroup } from "@/components/button";
import { ErrorLine, FormRow } from "@/components/form-row";
import { FormActionRow } from "@/components/form-page";
import { Input } from "@/components/input";
import { SectionCard, SectionColumns } from "@/components/section-card";
import { ToolbarSelect } from "@/components/panel-layout";
import { InlineView } from "@/components/surface/surface-scope";
import { useConfirm } from "@/components/surface/surface-hooks";
import type {
  TunnelConnection,
  TunnelMode,
} from "../../../types/tunnels/types";
import { apiErrorMessage } from "@/lib/error-message";
import {
  draftFrom,
  draftProblem,
  fieldProblem,
  newDraft,
  NO_HOST,
  tunnelFrom,
  type TunnelDraft,
} from "./tunnel-draft";
import { TunnelEndFields, RetrySection } from "./TunnelFields";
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
  const [tried, setTried] = useState(false);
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

  /** Runs a save or delete, showing why it did not work. */
  const submit = async (work: () => Promise<void>) => {
    setSaving(true);
    try {
      await work();
      onClose();
    } catch (failure) {
      setError(apiErrorMessage(failure, t("tunnels.saveFailed")));
    } finally {
      setSaving(false);
    }
  };

  const save = async () => {
    setTried(true);
    if (problem || !host) return;
    await submit(() => onSave(draft, tunnel, host));
  };

  const remove = async () => {
    if (!row) return;
    const ok = await confirm({
      title: t("tunnels.deleteTitle"),
      description: t("tunnels.deleteHint"),
      confirmLabel: t("common.delete"),
      destructive: true,
    });
    if (ok) await submit(() => onDelete(row));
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

  // Problems show under their field after the first try to save.
  const fieldError = (field: "host" | "listen" | "send") => {
    const key = tried ? fieldProblem(draft, allHosts, field) : undefined;
    return key && t(key);
  };

  return (
    <InlineView
      open
      onOpenChange={(open) => !open && onClose()}
      title={row ? t("screen.editTitle") : t("screen.addTitle")}
      header={
        <FormActionRow
          title={row ? t("screen.editTitle") : t("screen.addTitle")}
          actions={
            <>
              <Button
                variant="primary"
                busy={saving}
                disabled={!!row && !dirty}
                onClick={() => void save()}
              >
                {t("common.save")}
              </Button>
              {row && onTest && (
                <Button onClick={() => onTest(row)} disabled={dirty}>
                  {t("tunnels.test")}
                </Button>
              )}
            </>
          }
          status={error && <ErrorLine>{error}</ErrorLine>}
          end={
            <>
              {row && (
                <Button
                  variant="danger"
                  disabled={saving}
                  onClick={() => void remove()}
                >
                  {t("common.delete")}
                </Button>
              )}
              <Button variant="ghost" disabled={saving} onClick={onClose}>
                {t("common.cancel")}
              </Button>
            </>
          }
        />
      }
    >
      <SectionColumns side={<RetrySection draft={draft} set={set} />}>
        <SectionCard title={t("screen.sectionTunnel")}>
          <p className="text-normal text-fg" data-testid="tunnel-sentence">
            {sentence}
          </p>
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
            <ButtonGroup
              label={t("screen.fieldKind")}
              value={draft.mode}
              onChange={(mode) => set("mode", mode)}
              items={KINDS.map((kind) => ({
                value: kind.mode,
                label: t(kind.label),
              }))}
            />
          </FormRow>
          <FormRow label={t("screen.fieldHost")} error={fieldError("host")}>
            <ToolbarSelect
              label={t("screen.fieldHost")}
              value={draft.hostId}
              onChange={(next) => set("hostId", next)}
              options={hostOptions}
            />
          </FormRow>
          <TunnelEndFields
            draft={draft}
            set={set}
            hosts={allHosts}
            error={fieldError}
          />
          <datalist id="tunnel-host-names">
            {allHosts.map((candidate) => (
              <option
                key={candidate.id}
                value={candidate.name || candidate.ip}
              />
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
        </SectionCard>
      </SectionColumns>
    </InlineView>
  );
}
