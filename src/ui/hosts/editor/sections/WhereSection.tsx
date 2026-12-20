import { ServerIcon } from "@/components/icons";
import { useEffect, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, ButtonGroup } from "@/components/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import { FormRow } from "@/components/form-row";
import { Input } from "@/components/input";
import { SectionCard } from "@/components/section-card";
import { HostOnly } from "@/lib/host-defaults-context";
import { getSSHFolders } from "@/main-axios";
import { useHostProtocols } from "@/sidebar/host-protocols";
import { FolderPathPicker } from "@/features/classic-layout/sidebar/FolderPathPicker";
import { HostParentPicker } from "@/features/classic-layout/sidebar/HostParentPicker";
import type { Host } from "@/types/ui-types";
import { parsePastedAddress } from "../parse-address";
import type { HostFormState } from "../use-host-form";
import { Field, NumberInput } from "../fields";

// Shown as the joined buttons; the other types sit in a menu.
const MAIN_TYPES = ["enableSsh", "enableRdp", "enableVnc", "enableTelnet"];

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
  const on = (key: string) => !!state.protocols[key];
  const shown = types.filter(
    (type) => MAIN_TYPES.includes(type.key) || on(type.key),
  );
  const more = types.filter((type) => !MAIN_TYPES.includes(type.key));
  return (
    <FormRow
      label={t("hostEditor.connectWith")}
      error={
        !Object.values(state.protocols).some(Boolean)
          ? t("hosts.enableAtLeastOneProtocol")
          : undefined
      }
    >
      <div className="flex flex-wrap items-center gap-2">
        <ButtonGroup label={t("hostEditor.connectWith")}>
          {shown.map((type) => (
            <Button
              key={type.key}
              aria-pressed={on(type.key)}
              onClick={() => state.setProtocol(type.key, !on(type.key))}
            >
              {type.label}
            </Button>
          ))}
        </ButtonGroup>
        {more.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost">{t("hostEditor.moreTypes")}</Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              {more.map((type) => (
                <DropdownMenuCheckboxItem
                  key={type.key}
                  checked={on(type.key)}
                  onCheckedChange={(checked) =>
                    state.setProtocol(type.key, checked === true)
                  }
                >
                  {type.label}
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </FormRow>
  );
}

function useFolderMeta() {
  const [meta, setMeta] = useState<
    Map<string, { color?: string; icon?: string }>
  >(new Map());
  useEffect(() => {
    let cancelled = false;
    const load = () => {
      getSSHFolders()
        .then((folders) => {
          if (cancelled) return;
          setMeta(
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
  return meta;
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
  const folderMeta = useFolderMeta();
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

/**
 * Fills the form from a pasted ssh command or user@host:port. Gives back
 * whether the text was one.
 */
function applyPasted(state: HostFormState, value: string): boolean {
  const parsed = parsePastedAddress(value);
  if (!parsed) return false;
  state.updateForm(() => ({
    ip: parsed.ip,
    ...(parsed.port ? { sshPort: parsed.port } : {}),
    ...(parsed.username ? { username: parsed.username } : {}),
  }));
  if (!state.protocols.enableSsh) state.setProtocol("enableSsh", true);
  return true;
}

/**
 * Where it is: an ssh command to paste, the address, the name, where the
 * host sits, how to connect and the SSH port.
 */
export function WhereSection({
  state,
  hosts,
  host,
  showErrors,
  onChange,
  autoFocus = false,
}: {
  state: HostFormState;
  hosts: Host[];
  host: Host | null;
  /** Shows the required field errors, after a save was tried. */
  showErrors: boolean;
  /** Something that a test result depends on changed. */
  onChange?: () => void;
  autoFocus?: boolean;
}) {
  const { t } = useTranslation();
  const { form, setField, errors, protocols } = state;
  const ids = useId();
  const [command, setCommand] = useState("");
  const [commandBad, setCommandBad] = useState(false);
  const ipError =
    errors.ip && (showErrors || form.ip) ? t(errors.ip) : undefined;

  return (
    <SectionCard title={t("hostEditor.whereItIs")} icon={<ServerIcon />}>
      <HostOnly>
        {!host && (
          <FormRow
            label={t("hostEditor.sshCommand")}
            htmlFor={`${ids}-cmd`}
            hint={t("hostEditor.addressHint")}
            error={commandBad ? t("hostEditor.sshCommandBad") : undefined}
          >
            <Input
              id={`${ids}-cmd`}
              autoComplete="off"
              spellCheck={false}
              placeholder={t("hostEditor.sshCommandPlaceholder")}
              value={command}
              onChange={(event) => {
                const value = event.target.value;
                setCommand(value);
                onChange?.();
                setCommandBad(!!value.trim() && !applyPasted(state, value));
              }}
            />
          </FormRow>
        )}
        <FormRow
          label={t("hostEditor.address")}
          htmlFor={`${ids}-ip`}
          error={ipError}
        >
          <Input
            id={`${ids}-ip`}
            autoFocus={autoFocus}
            autoComplete="off"
            spellCheck={false}
            placeholder={t("placeholders.hostAddress")}
            value={form.ip}
            aria-invalid={!!ipError}
            onChange={(event) => {
              onChange?.();
              if (!applyPasted(state, event.target.value))
                setField("ip", event.target.value);
            }}
          />
        </FormRow>
        <FormRow label={t("hostEditor.name")} htmlFor={`${ids}-name`}>
          <Input
            id={`${ids}-name`}
            placeholder={form.ip || t("hostEditor.namePlaceholder")}
            value={form.name}
            onChange={(event) => setField("name", event.target.value)}
          />
        </FormRow>
        <PlacementField state={state} hosts={hosts} host={host} />
        <TypeToggles state={state} />
      </HostOnly>
      {protocols.enableSsh && (
        <Field
          label={t("hostEditor.port")}
          settingKey="core.sshPort"
          htmlFor={`${ids}-port`}
          error={errors.sshPort ? t(errors.sshPort) : undefined}
        >
          <NumberInput
            id={`${ids}-port`}
            className="w-short-field"
            placeholder="22"
            value={form.sshPort}
            aria-invalid={!!errors.sshPort}
            onChange={(value) => {
              onChange?.();
              setField("sshPort", value);
            }}
          />
        </Field>
      )}
    </SectionCard>
  );
}
