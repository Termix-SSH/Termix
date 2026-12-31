import { useState } from "react";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import { bulkEditSSHHosts } from "@/api/ssh-host-management-api";
import { AddButton, Button, IconButton } from "@/components/button";
import { FormPage } from "@/components/form-page";
import { ErrorLine, FormRow } from "@/components/form-row";
import {
  GearIcon,
  KeyIcon,
  PulseIcon,
  TerminalIcon,
  XIcon,
} from "@/components/icons";
import { Input } from "@/components/input";
import { SectionCard } from "@/components/section-card";
import { Select } from "@/components/select";
import { TERMINAL_THEMES } from "@/features/ssh-terminal/look/terminal-themes";
import { useCredentialOptions } from "@/hosts/editor/use-credential-options";
import { asLocalJob } from "@/jobs";
import { hostsChanged } from "@/lib/change-events";
import { usePluginHostSections } from "@/settings/use-plugin-host-sections";
import type { BulkEditFailure, BulkEditResponse } from "@/types/bulk-edit";
import type { Host } from "@/types/ui-types";
import {
  EMPTY_BULK_FORM,
  formChanges,
  NUMBER_RANGES,
  splitHosts,
  type BulkForm,
  type NumberField,
  type Toggle,
} from "./bulk-edit-form";

/** Names listed under the skipped count before "and more". */
const NAMED = 8;

const nameOf = (host: Host) => host.name || host.ip;

/** One form that changes the same settings on many hosts. */
export function BulkEditView({
  hostIds,
  hosts,
  onClose,
}: {
  hostIds: string[];
  /** Every host, for the picked ones and the jump host choices. */
  hosts: Host[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const credentials = useCredentialOptions();
  const terminal = usePluginHostSections().some(
    (plugin) => plugin.id === "ssh-terminal",
  );
  const [form, setForm] = useState<BulkForm>(EMPTY_BULK_FORM);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<BulkEditResponse | null>(null);
  const set = <K extends keyof BulkForm>(key: K, value: BulkForm[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  const wanted = new Set(hostIds);
  const picked = hosts.filter((host) => wanted.has(host.id));
  const { changes, invalid } = formChanges(form);
  const { changing, skipped } = splitHosts(picked, changes);
  const hasChanges = Object.keys(changes).length > 0;
  const ready =
    hasChanges && invalid.size === 0 && changing.length > 0 && !busy;

  const reason = (code: BulkEditFailure) => t(`bulkEditForm.reason.${code}`);

  async function save() {
    if (!ready) return;
    setBusy(true);
    try {
      const response = await asLocalJob("bulkEditForm.job", () =>
        bulkEditSSHHosts(
          changing.map((host) => Number(host.id)),
          changes,
        ),
      );
      hostsChanged.notify();
      setDone(response);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t("bulkEditForm.failed"),
      );
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    const failed = done.results.filter((result) => !result.ok);
    return (
      <FormPage
        subPage
        title={t("bulkEditForm.doneTitle", { count: done.updated })}
        actions={
          <Button variant="primary" onClick={onClose}>
            {t("bulkEditForm.done")}
          </Button>
        }
        onCancel={onClose}
      >
        {failed.length === 0 ? (
          <p className="text-fg-dim">{t("bulkEditForm.allSaved")}</p>
        ) : (
          <SectionCard
            title={t("bulkEditForm.notSaved", { count: failed.length })}
          >
            <ul className="flex flex-col gap-1">
              {failed.map((result) => (
                <li key={result.hostId} className="flex flex-wrap gap-2">
                  <span className="text-fg">
                    {result.name ?? `#${result.hostId}`}
                  </span>
                  <span className="text-error">
                    {result.code && result.code !== "failed"
                      ? reason(result.code)
                      : (result.error ?? reason("failed"))}
                  </span>
                </li>
              ))}
            </ul>
          </SectionCard>
        )}
      </FormPage>
    );
  }

  const keep = t("bulkEditForm.keep");
  const number = (field: NumberField, label: string) => (
    <FormRow
      label={label}
      error={
        invalid.has(field)
          ? t("bulkEditForm.range", {
              min: NUMBER_RANGES[field][0],
              max: NUMBER_RANGES[field][1],
            })
          : undefined
      }
    >
      <Input
        type="number"
        inputMode="numeric"
        placeholder={keep}
        value={form[field]}
        aria-invalid={invalid.has(field)}
        onChange={(event) => set(field, event.target.value)}
      />
    </FormRow>
  );
  const toggle = (
    field: "legacy" | "forwarding" | "keyboard" | "careful" | "statusCheck",
    label: string,
  ) => (
    <FormRow label={label}>
      <Select
        value={form[field]}
        onChange={(event) => set(field, event.target.value as Toggle)}
      >
        <option value="keep">{keep}</option>
        <option value="on">{t("bulkEditForm.on")}</option>
        <option value="off">{t("bulkEditForm.off")}</option>
      </Select>
    </FormRow>
  );
  const others = hosts.filter((host) => !wanted.has(host.id));

  return (
    <FormPage
      subPage
      title={t("bulkEditForm.title", { count: picked.length })}
      onCancel={onClose}
      actions={
        <>
          <Button
            variant="primary"
            disabled={!ready}
            onClick={() => void save()}
          >
            {t("common.save")}
          </Button>
          <Button onClick={onClose}>{t("common.cancel")}</Button>
        </>
      }
      status={
        hasChanges
          ? t("bulkEditForm.willChange", { count: changing.length })
          : t("bulkEditForm.nothingYet")
      }
    >
      {skipped.length > 0 && (
        <ErrorLine>
          {t("bulkEditForm.skipped", { count: skipped.length })}{" "}
          {skipped
            .slice(0, NAMED)
            .map(({ host, code }) => `${nameOf(host)} (${reason(code)})`)
            .join(", ")}
          {skipped.length > NAMED &&
            ` ${t("bulkEditForm.andMore", { count: skipped.length - NAMED })}`}
        </ErrorLine>
      )}
      <SectionCard title={t("bulkEditForm.signIn")} icon={<KeyIcon />}>
        <FormRow
          label={t("bulkEditForm.credential")}
          hint={form.credential ? t("bulkEditForm.credentialHint") : undefined}
        >
          <Select
            value={form.credential}
            onChange={(event) => set("credential", event.target.value)}
          >
            <option value="">{keep}</option>
            {credentials.map((credential) => (
              <option key={credential.id} value={credential.id}>
                {credential.username
                  ? `${credential.name} (${credential.username})`
                  : credential.name}
              </option>
            ))}
          </Select>
        </FormRow>
        <FormRow label={t("bulkEditForm.username")}>
          <Input
            placeholder={keep}
            autoComplete="off"
            value={form.username}
            onChange={(event) => set("username", event.target.value)}
          />
        </FormRow>
        {number("port", t("bulkEditForm.port"))}
        <FormRow label={t("hostEditor.goThrough")}>
          <Select
            value={form.jump}
            onChange={(event) =>
              set("jump", event.target.value as BulkForm["jump"])
            }
          >
            <option value="keep">{keep}</option>
            <option value="none">{t("bulkEditForm.direct")}</option>
            <option value="via">{t("bulkEditForm.via")}</option>
          </Select>
        </FormRow>
        {form.jump === "via" && (
          <FormRow
            label={t("bulkEditForm.through")}
            hint={
              form.hops.length > 1 ? t("hostEditor.goThroughOrder") : undefined
            }
          >
            <div className="flex flex-col gap-1">
              {form.hops.map((hop, index) => (
                <div key={index} className="flex items-center gap-1">
                  <Select
                    className="min-w-0 flex-1"
                    aria-label={t("bulkEditForm.through")}
                    value={hop}
                    onChange={(event) =>
                      set(
                        "hops",
                        form.hops.map((value, at) =>
                          at === index ? event.target.value : value,
                        ),
                      )
                    }
                  >
                    <option value="">{t("bulkEditForm.pickHost")}</option>
                    {others.map((host) => (
                      <option key={host.id} value={host.id}>
                        {nameOf(host)}
                      </option>
                    ))}
                  </Select>
                  {form.hops.length > 1 && (
                    <IconButton
                      label={t("common.remove")}
                      onClick={() =>
                        set(
                          "hops",
                          form.hops.filter((_, at) => at !== index),
                        )
                      }
                    >
                      <XIcon />
                    </IconButton>
                  )}
                </div>
              ))}
              {form.hops.length < 10 && (
                <AddButton
                  className="self-start"
                  label={t("bulkEditForm.addHop")}
                  onClick={() => set("hops", [...form.hops, ""])}
                />
              )}
            </div>
          </FormRow>
        )}
      </SectionCard>
      {terminal && (
        <SectionCard title={t("bulkEditForm.terminal")} icon={<TerminalIcon />}>
          <FormRow label={t("bulkEditForm.theme")}>
            <Select
              value={form.theme}
              onChange={(event) => set("theme", event.target.value)}
            >
              <option value="">{keep}</option>
              {Object.entries(TERMINAL_THEMES).map(([id, theme]) => (
                <option key={id} value={id}>
                  {theme.name}
                </option>
              ))}
            </Select>
          </FormRow>
          {number("fontSize", t("bulkEditForm.fontSize"))}
        </SectionCard>
      )}
      <SectionCard title={t("bulkEditForm.connection")} icon={<GearIcon />}>
        {number("keepaliveInterval", t("bulkEditForm.keepaliveInterval"))}
        {number("keepaliveCountMax", t("bulkEditForm.keepaliveCountMax"))}
        {toggle("legacy", t("bulkEditForm.legacy"))}
        {toggle("forwarding", t("bulkEditForm.forwarding"))}
        {toggle("keyboard", t("bulkEditForm.keyboard"))}
        {toggle("careful", t("careful.setting"))}
      </SectionCard>
      <SectionCard title={t("bulkEditForm.statusChecks")} icon={<PulseIcon />}>
        {toggle("statusCheck", t("bulkEditForm.statusCheck"))}
        <FormRow label={t("bulkEditForm.interval")}>
          <Select
            value={form.interval}
            onChange={(event) =>
              set("interval", event.target.value as BulkForm["interval"])
            }
          >
            <option value="keep">{keep}</option>
            <option value="default">{t("bulkEditForm.serverInterval")}</option>
            <option value="custom">{t("bulkEditForm.customInterval")}</option>
          </Select>
        </FormRow>
        {form.interval === "custom" &&
          number("intervalSeconds", t("bulkEditForm.seconds"))}
      </SectionCard>
    </FormPage>
  );
}
