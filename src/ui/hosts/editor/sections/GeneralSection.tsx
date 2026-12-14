import { useEffect, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { getHostTags } from "@/api/host-tags-api";
import { Button } from "@/components/button";
import { FormRow } from "@/components/form-row";
import { Input } from "@/components/input";
import { Textarea } from "@/components/textarea";
import { HostOnly } from "@/lib/host-defaults-context";
import { useDesktopLinked } from "@/lib/linked-server";
import { getSSHFolders } from "@/main-axios";
import { useHostProtocols } from "@/sidebar/host-protocols";
import { FolderPathPicker } from "@/features/classic-layout/sidebar/FolderPathPicker";
import { HostParentPicker } from "@/features/classic-layout/sidebar/HostParentPicker";
import type { Host } from "@/types/ui-types";
import type { HostFormState } from "../use-host-form";
import { Field, NumberInput, SwitchField, TagEditor } from "../fields";

/** The connection types a host has. More than one can be on. */
export function TypeToggles({ state }: { state: HostFormState }) {
  const { t } = useTranslation();
  const pluginProtocols = useHostProtocols();
  const types = [
    { key: "enableSsh", label: t("hosts.tabSsh") },
    ...pluginProtocols.map((protocol) => ({
      key: protocol.settingKey,
      label: t(protocol.titleKey),
    })),
  ];
  return (
    <FormRow
      label={t("hostEditor.types")}
      error={
        !Object.values(state.protocols).some(Boolean)
          ? t("hosts.enableAtLeastOneProtocol")
          : undefined
      }
    >
      <div
        role="group"
        aria-label={t("hostEditor.types")}
        className="flex flex-wrap gap-2"
      >
        {types.map((type) => (
          <Button
            key={type.key}
            aria-pressed={!!state.protocols[type.key]}
            onClick={() =>
              state.setProtocol(type.key, !state.protocols[type.key])
            }
          >
            {type.label}
          </Button>
        ))}
      </div>
    </FormRow>
  );
}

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

function PlacementField({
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
  const [mode, setMode] = useState<"folder" | "parentHost">(
    form.parentHostId ? "parentHost" : "folder",
  );
  const [folderMeta, setFolderMeta] = useState<
    Map<string, { color?: string; icon?: string }>
  >(new Map());
  useEffect(() => {
    let cancelled = false;
    const load = () => {
      getSSHFolders()
        .then((folders) => {
          if (cancelled) return;
          setFolderMeta(
            new Map(
              folders.map((folder) => [
                folder.name,
                {
                  color: folder.color ?? undefined,
                  icon: folder.icon ?? undefined,
                },
              ]),
            ),
          );
        })
        .catch(() => {});
    };
    load();
    window.addEventListener("termix:hosts-changed", load);
    return () => {
      cancelled = true;
      window.removeEventListener("termix:hosts-changed", load);
    };
  }, []);
  // Folders come from hosts and from folder records, with every parent path.
  const folderPaths = useMemo(() => {
    const set = new Set<string>();
    const add = (path: string) => {
      let built = "";
      for (const part of path.split(" / ")) {
        built = built ? `${built} / ${part}` : part;
        set.add(built);
      }
    };
    for (const item of hosts) if (item.folder) add(item.folder);
    for (const path of folderMeta.keys()) add(path);
    return [...set];
  }, [hosts, folderMeta]);

  return (
    <FormRow
      label={mode === "parentHost" ? t("hosts.parentHost") : t("hosts.folder")}
    >
      {mode === "parentHost" ? (
        <HostParentPicker
          value={String(form.parentHostId)}
          onChange={(hostId) => setField("parentHostId", hostId)}
          hosts={hosts}
          excludeHostId={host?.id}
        />
      ) : (
        <FolderPathPicker
          value={form.folder}
          onChange={(path) => setField("folder", path)}
          folderPaths={folderPaths}
          folderMeta={folderMeta}
        />
      )}
      <div>
        <Button
          variant="link"
          onClick={() => {
            if (mode === "parentHost") {
              setMode("folder");
              setField("parentHostId", "");
            } else {
              setMode("parentHost");
              setField("folder", "");
            }
          }}
        >
          {mode === "parentHost"
            ? t("hosts.useFolderInstead")
            : t("hosts.useParentHostInstead")}
        </Button>
      </div>
    </FormRow>
  );
}

/** Name, address, types, where the host sits and how it is labeled. */
export function GeneralSection({
  state,
  hosts,
  host,
}: {
  state: HostFormState;
  hosts: Host[];
  host: Host | null;
}) {
  const { t } = useTranslation();
  const { form, setField, errors, protocols } = state;
  const ids = useId();
  const linked = useDesktopLinked();
  return (
    <>
      <HostOnly>
        <TypeToggles state={state} />
        <FormRow
          label={t("hosts.addressIp")}
          htmlFor={`${ids}-ip`}
          error={errors.ip ? t(errors.ip) : undefined}
        >
          <Input
            id={`${ids}-ip`}
            placeholder={t("placeholders.hostAddress")}
            value={form.ip}
            aria-invalid={!!errors.ip}
            onChange={(event) => setField("ip", event.target.value)}
          />
        </FormRow>
      </HostOnly>
      {protocols.enableSsh && (
        <Field
          label={t("hosts.sshPort")}
          settingKey="core.sshPort"
          htmlFor={`${ids}-port`}
          error={errors.sshPort ? t(errors.sshPort) : undefined}
        >
          <NumberInput
            id={`${ids}-port`}
            placeholder="22"
            value={form.sshPort}
            aria-invalid={!!errors.sshPort}
            onChange={(value) => setField("sshPort", value)}
          />
        </Field>
      )}
      <HostOnly>
        <FormRow label={t("hosts.friendlyName")} htmlFor={`${ids}-name`}>
          <Input
            id={`${ids}-name`}
            placeholder={form.ip || t("placeholders.hostName")}
            value={form.name}
            onChange={(event) => setField("name", event.target.value)}
          />
        </FormRow>
        <PlacementField state={state} hosts={hosts} host={host} />
        <TagsField state={state} hosts={hosts} />
        <FormRow label={t("hosts.privateNotes")} htmlFor={`${ids}-notes`}>
          <Textarea
            id={`${ids}-notes`}
            rows={3}
            placeholder={t("hosts.privateNotesPlaceholder")}
            value={form.notes}
            onChange={(event) => setField("notes", event.target.value)}
          />
        </FormRow>
        <SwitchField
          label={t("hosts.pinToTop")}
          hint={t("hosts.pinToTopDesc")}
          checked={form.pin}
          onChange={(on) => setField("pin", on)}
        />
        {linked && (
          <SwitchField
            label={t("hosts.localOnly")}
            hint={t("hosts.localOnlyDesc")}
            checked={form.localOnly}
            onChange={(on) => setField("localOnly", on)}
          />
        )}
      </HostOnly>
    </>
  );
}
