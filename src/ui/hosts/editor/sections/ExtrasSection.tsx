import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { getHostTags } from "@/api/host-tags-api";
import { AddButton, Button, IconButton } from "@/components/button";
import { FormRow } from "@/components/form-row";
import { SlidersIcon, XIcon } from "@/components/icons";
import { HostIconEl, HostIconPicker } from "@/components/host-icon";
import { isHostIcon } from "@/components/host-icon-ids";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/popover";
import { SectionCard } from "@/components/section-card";
import { Textarea } from "@/components/textarea";
import { DefaultsOnly, HostOnly } from "@/components/host-default-badge";
import { useDesktopLinked } from "@/api/linked-server";
import type { Host } from "@/types/ui-types";
import { MAIN_TYPES } from "@/hosts/editor/sections/main-types";
import type { HostFormState } from "../use-host-form";
import { ConnectFactorSwitch } from "../connect-factor";
import { CustomFieldsRow } from "./CustomFieldsRow";
import { Choice, DefaultLabel, SwitchField, TagEditor } from "../fields";

function TagsField({ state, hosts }: { state: HostFormState; hosts: Host[] }) {
  const { form, setField } = state;
  const id = useId();
  const [known, setKnown] = useState<string[]>([]);
  useEffect(() => {
    let cancelled = false;
    const load = () => {
      void getHostTags()
        .then((tags) => {
          if (!cancelled) setKnown(tags);
        })
        .catch(() => {});
    };
    load();
    window.addEventListener("termix:host-tags-changed", load);
    return () => {
      cancelled = true;
      window.removeEventListener("termix:host-tags-changed", load);
    };
  }, []);
  return (
    <TagEditor
      tags={form.tags}
      onChange={(tags) => setField("tags", tags)}
      input={form.tagInput}
      onInput={(value) => setField("tagInput", value)}
      suggestions={[
        ...new Set([...known, ...hosts.flatMap((item) => item.tags ?? [])]),
      ]}
      id={id}
    />
  );
}

/**
 * The hosts a connection goes through, first hop first. One select for
 * the usual single jump host; more hops add a row each.
 */
export function JumpHostsField({
  state,
  hosts,
  host,
}: {
  state: HostFormState;
  hosts: Host[];
  host: Host | null;
}) {
  const { t } = useTranslation();
  const { form, setField } = state;
  const others = hosts.filter((item) => !host || item.id !== host.id);
  const hops = form.jumpHosts.length > 0 ? form.jumpHosts : [{ hostId: "" }];
  const setHop = (index: number, hostId: string) => {
    if (!hostId && hops.length === 1) {
      setField("jumpHosts", []);
      return;
    }
    setField(
      "jumpHosts",
      hops.map((hop, at) => (at === index ? { hostId } : hop)),
    );
  };
  return (
    <DefaultsOnly settingKey="core.jumpHosts">
      <FormRow
        label={
          <DefaultLabel
            label={t("hostEditor.goThrough")}
            settingKey="core.jumpHosts"
          />
        }
        hint={hops.length > 1 ? t("hostEditor.goThroughOrder") : undefined}
      >
        {hops.map((hop, index) => (
          <div key={index} className="flex min-w-0 items-center gap-2">
            <div className="min-w-0 flex-1">
              <Choice
                label={t("hostEditor.jumpNumber", { number: index + 1 })}
                value={String(hop.hostId ?? "")}
                onChange={(hostId) => setHop(index, hostId)}
                options={[
                  { value: "", label: t("hostEditor.goThroughNothing") },
                  ...others.map((item) => ({
                    value: String(item.id),
                    label: item.name || item.ip,
                  })),
                ]}
              />
            </div>
            {hops.length > 1 && (
              <IconButton
                label={t("common.remove")}
                onClick={() =>
                  setField(
                    "jumpHosts",
                    hops.filter((_, at) => at !== index),
                  )
                }
              >
                <XIcon />
              </IconButton>
            )}
          </div>
        ))}
        {form.jumpHosts.length > 0 && (
          <div>
            <AddButton
              variant="ghost"
              label={t("hostEditor.addHop")}
              onClick={() =>
                setField("jumpHosts", [...form.jumpHosts, { hostId: "" }])
              }
            />
          </div>
        )}
      </FormRow>
    </DefaultsOnly>
  );
}

/** The icon shown before the host's name; empty means the OS logo. */
function IconField({ state }: { state: HostFormState }) {
  const { t } = useTranslation();
  const { form, setField } = state;
  const [open, setOpen] = useState(false);
  const picked = isHostIcon(form.icon) ? form.icon : "";
  return (
    <FormRow
      label={t("hostEditor.icon")}
      hint={picked ? undefined : t("hostEditor.iconAutomaticHint")}
    >
      <div>
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button>
              <span className="sr-only">{t("hostEditor.chooseIcon")}</span>
              {picked && <HostIconEl icon={picked} />}
              {picked || t("hostEditor.iconAutomatic")}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-side-list p-2">
            <HostIconPicker
              value={picked}
              automatic={t("hostEditor.iconAutomatic")}
              onChange={(icon) => {
                setField("icon", icon);
                setOpen(false);
              }}
            />
          </PopoverContent>
        </Popover>
      </div>
    </FormRow>
  );
}

/** Extras: jump hosts, sharing, notes, tags and where the host shows. */
export function ExtrasSection({
  state,
  hosts,
  host,
  onShare,
}: {
  state: HostFormState;
  hosts: Host[];
  host: Host | null;
  /** Opens the share form; left out when this user can't share it. */
  onShare?: () => void;
}) {
  const { t } = useTranslation();
  const { form, setField, protocols } = state;
  const ids = useId();
  const linked = useDesktopLinked();
  const connects = MAIN_TYPES.some((type) => protocols[type]);
  return (
    <SectionCard title={t("hostEditor.extras")} icon={<SlidersIcon />}>
      {(connects || state.defaultsMode) && (
        <JumpHostsField state={state} hosts={hosts} host={host} />
      )}
      <SwitchField
        label={t("careful.setting")}
        settingKey="core.careful"
        hint={t("careful.settingHint")}
        checked={form.careful}
        onChange={(on) => setField("careful", on)}
      />
      <HostOnly>
        {onShare && (
          <FormRow label={t("hostEditor.shareWith")}>
            <div>
              <Button onClick={onShare}>{t("hostEditor.shareHost")}</Button>
            </div>
          </FormRow>
        )}
        <FormRow label={t("hostEditor.notes")} htmlFor={`${ids}-notes`}>
          <Textarea
            id={`${ids}-notes`}
            rows={3}
            placeholder={t("hosts.privateNotesPlaceholder")}
            value={form.notes}
            onChange={(event) => setField("notes", event.target.value)}
          />
        </FormRow>
        <TagsField state={state} hosts={hosts} />
        <CustomFieldsRow state={state} />
        <IconField state={state} />
        <SwitchField
          label={t("hostEditor.pinToTop")}
          hint={t("hosts.pinToTopDesc")}
          checked={form.pin}
          onChange={(on) => setField("pin", on)}
        />
        {/* With SSH on it sits with the other sign in options. */}
        {!protocols.enableSsh && <ConnectFactorSwitch state={state} />}
        {linked && (
          <SwitchField
            label={t("hosts.localOnly")}
            hint={t("hosts.localOnlyDesc")}
            checked={form.localOnly}
            onChange={(on) => setField("localOnly", on)}
          />
        )}
      </HostOnly>
    </SectionCard>
  );
}
