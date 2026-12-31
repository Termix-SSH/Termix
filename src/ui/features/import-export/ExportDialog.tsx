import { asLocalJob } from "@/jobs";
import { InlineView } from "@/components/surface/surface-scope";
import { SearchBox } from "@/components/search-box";
import { FormFooter, FormRow } from "@/components/form-row";
import { apiErrorMessage } from "@/lib/error-message";
import { usePluginStore } from "@/registry/plugin-store";
import { ButtonGroup } from "@/components/button";
import { SectionCard, SectionColumns } from "@/components/section-card";
import {
  ChecklistIcon,
  CodeIcon,
  DownloadIcon,
  ServerIcon,
} from "@/components/icons";
import { Checkbox } from "@/components/checkbox";
import type { SSHHostWithStatus } from "@/api/types";
import { useTranslation, type PluginApiClient } from "@/app-api";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  buildExportPayload,
  pluginSecretKeys,
  hostKey,
  maskSecrets,
  type ExportPayload,
  type FieldGroup,
} from "./export-payload";
import {
  downloadSshConfig,
  SSH_CONFIG_NAME,
  type SshConfigExport,
} from "./ssh-config-download";
import { saveFile } from "@/lib/save-file";

const GROUPS: { key: FieldGroup; label: string }[] = [
  { key: "connection", label: "groupConnection" },
  { key: "notes", label: "groupNotes" },
  { key: "tags", label: "groupTags" },
  { key: "proxy", label: "groupProxy" },
  { key: "jumpHosts", label: "groupJumpHosts" },
  { key: "featureFlags", label: "groupFeatureFlags" },
  { key: "advanced", label: "groupAdvanced" },
];

const DEFAULT_GROUPS: FieldGroup[] = [
  "connection",
  "notes",
  "tags",
  "proxy",
  "jumpHosts",
  "featureFlags",
  "advanced",
];

const PREVIEW_HOST_LIMIT = 20;

export function ExportDialog({
  open,
  onClose,
  hosts,
  preselectedHostIds,
  api,
}: {
  open: boolean;
  onClose: () => void;
  hosts: SSHHostWithStatus[];
  preselectedHostIds?: Set<string>;
  api: PluginApiClient;
}) {
  const { t } = useTranslation();
  const [scope, setScope] = useState<"all" | "selected">("all");
  const [withCredentials, setWithCredentials] = useState(false);
  const [groups, setGroups] = useState<Set<FieldGroup>>(
    () => new Set(DEFAULT_GROUPS),
  );
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");
  const [raw, setRaw] = useState<ExportPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [format, setFormat] = useState<"json" | "ssh">("json");
  const [includeKeys, setIncludeKeys] = useState(false);
  const [ssh, setSsh] = useState<SshConfigExport | null>(null);
  const [exporting, setExporting] = useState(false);
  const cache = useRef<Partial<Record<"share" | "full", ExportPayload>>>({});
  const prevOpen = useRef(false);

  const exportableHosts = useMemo(
    () => hosts.filter((h) => !h.isShared),
    [hosts],
  );

  // Hosts to tick once the list is here; it can arrive after the dialog.
  const pending = useRef<Set<string> | null>(null);

  useEffect(() => {
    const justOpened = open && !prevOpen.current;
    prevOpen.current = open;
    if (justOpened) {
      cache.current = {};
      setRaw(null);
      setSearch("");
      setWithCredentials(false);
      setGroups(new Set(DEFAULT_GROUPS));
      setFormat("json");
      setIncludeKeys(false);
      setSsh(null);
      const preselected = preselectedHostIds ?? new Set<string>();
      pending.current = preselected.size > 0 ? preselected : null;
      setScope(pending.current ? "selected" : "all");
      setSelectedKeys(new Set());
    }
    const wanted = pending.current;
    if (!wanted || exportableHosts.length === 0) return;
    pending.current = null;
    setSelectedKeys(
      new Set(
        exportableHosts
          .filter((h) => wanted.has(String(h.id)))
          .map((h) => hostKey(h as unknown as Record<string, unknown>)),
      ),
    );
  }, [open, preselectedHostIds, exportableHosts]);

  useEffect(() => {
    if (!open || format !== "json") return;
    const mode = withCredentials ? "full" : "share";
    const cached = cache.current[mode];
    if (cached) {
      setRaw(cached);
      return;
    }
    let cancelled = false;
    setLoading(true);
    asLocalJob("jobs.title.exportHosts", () =>
      api.get<ExportPayload>(
        "/export",
        withCredentials ? {} : { params: { share: "1" } },
      ),
    )
      .then(({ data }) => {
        if (cancelled) return;
        cache.current[mode] = data;
        setRaw(data);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setRaw(null);
        const message = apiErrorMessage(err, "");
        toast.error(message || t("hosts.export.fetchFailed"));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, format, withCredentials, t, api]);

  // The hosts an SSH config is asked for, none meaning all of them.
  const sshHostIds = useMemo(
    () =>
      scope === "all"
        ? undefined
        : exportableHosts
            .filter((h) =>
              selectedKeys.has(
                hostKey(h as unknown as Record<string, unknown>),
              ),
            )
            .map((h) => Number(h.id)),
    [scope, exportableHosts, selectedKeys],
  );

  useEffect(() => {
    if (!open || format !== "ssh") return;
    setSsh(null);
    if (sshHostIds?.length === 0) return;
    let cancelled = false;
    setLoading(true);
    api
      .post<SshConfigExport>("/ssh-config-export", { hostIds: sshHostIds })
      .then(({ data }) => {
        if (!cancelled) setSsh(data);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const message = apiErrorMessage(err, "");
        toast.error(message || t("hosts.export.fetchFailed"));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
      setLoading(false);
    };
  }, [open, format, sshHostIds, t, api]);

  const { records: pluginRecords } = usePluginStore();
  const pluginSecrets = useMemo(
    () =>
      pluginSecretKeys(
        [...pluginRecords.values()].map((record) => record.summary),
      ),
    [pluginRecords],
  );

  const payload = useMemo(() => {
    if (!raw) return null;
    return buildExportPayload(
      raw,
      scope === "all" ? null : selectedKeys,
      groups,
      withCredentials,
      pluginSecrets,
    );
  }, [raw, scope, selectedKeys, groups, withCredentials, pluginSecrets]);

  const preview = useMemo(() => {
    if (!payload) return "";
    const masked = maskSecrets(payload, pluginSecrets);
    if (masked.hosts.length <= PREVIEW_HOST_LIMIT) {
      return JSON.stringify(masked, null, 2);
    }
    const text = JSON.stringify(
      { ...masked, hosts: masked.hosts.slice(0, PREVIEW_HOST_LIMIT) },
      null,
      2,
    );
    return (
      text +
      "\n" +
      t("hosts.export.moreHosts", {
        count: payload.hosts.length - PREVIEW_HOST_LIMIT,
      })
    );
  }, [payload, pluginSecrets, t]);

  function toggleGroup(group: FieldGroup) {
    setGroups((prev) => {
      const next = new Set(prev);
      if (next.has(group)) next.delete(group);
      else next.add(group);
      return next;
    });
  }

  function toggleHost(key: string) {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  async function exportSshConfig() {
    if (!ssh) return;
    let data = ssh;
    if (includeKeys) {
      // Keys are only fetched now, so they are only audited when saved.
      setExporting(true);
      try {
        ({ data } = await asLocalJob("jobs.title.exportHosts", () =>
          api.post<SshConfigExport>("/ssh-config-export", {
            hostIds: sshHostIds,
            includeKeys: true,
          }),
        ));
      } catch (error) {
        toast.error(apiErrorMessage(error, t("hosts.export.fetchFailed")));
        return;
      } finally {
        setExporting(false);
      }
      if (!data.keys.length) toast.warning(t("hosts.export.noKeys"));
    }
    await downloadSshConfig(data);
    toast.success(t("hosts.hostsExported"));
    onClose();
  }

  function handleExport() {
    if (format === "ssh") {
      void exportSshConfig();
      return;
    }
    if (!payload) return;
    saveFile(
      withCredentials ? "termix-hosts.json" : "termix-hosts-share.json",
      new Blob([JSON.stringify(payload, null, 2)], {
        type: "application/json",
      }),
    );
    toast.success(t("hosts.hostsExported"));
    onClose();
  }

  const visibleHosts = exportableHosts.filter((h) =>
    (h.name ?? "").toLowerCase().includes(search.trim().toLowerCase()),
  );
  const isSsh = format === "ssh";
  const count = (isSsh ? ssh?.count : payload?.hosts.length) ?? 0;
  const canExport = !loading && count > 0;
  const status = isSsh
    ? t("hosts.export.sshStatus", { count })
    : `${t("hosts.export.summary", {
        selected: count,
        total: exportableHosts.length,
      })} | ${
        withCredentials
          ? t("hosts.export.credentialsIncluded")
          : t("hosts.export.credentialsExcluded")
      }`;

  return (
    <InlineView
      open={open}
      onOpenChange={(next) => !next && onClose()}
      title={t("hosts.export.title")}
      icon={<DownloadIcon className="size-icon" />}
      footer={
        <FormFooter
          onCancel={onClose}
          cancelLabel={t("hosts.export.cancel")}
          onSave={() => void handleExport()}
          saveLabel={t("hosts.export.confirm")}
          saving={exporting}
          disabled={!canExport}
          status={
            <span className="text-fg-dim">
              {count === 0 ? t("hosts.export.noneSelected") : status}
            </span>
          }
        />
      }
    >
      <SectionColumns
        side={
          <SectionCard
            title={isSsh ? SSH_CONFIG_NAME : t("hosts.export.preview")}
            icon={<CodeIcon />}
            bodyClassName="gap-0 p-0"
          >
            <pre
              tabIndex={0}
              translate="no"
              className="max-h-side-list min-w-0 overflow-auto whitespace-pre p-3 font-mono text-small text-fg-dim"
            >
              {isSsh ? (ssh?.config ?? "") : preview}
            </pre>
          </SectionCard>
        }
      >
        <SectionCard
          title={t("hosts.export.scope")}
          icon={<ServerIcon />}
          help={{ core: "importExport" }}
        >
          <FormRow label={t("hosts.export.format")}>
            <ButtonGroup
              label={t("hosts.export.format")}
              value={format}
              onChange={(next) => setFormat(next as "json" | "ssh")}
              items={[
                { value: "json", label: t("hosts.export.formatJson") },
                { value: "ssh", label: t("hosts.export.formatSshConfig") },
              ]}
            />
          </FormRow>
          <div className="flex flex-wrap items-center gap-2">
            <ButtonGroup
              label={t("hosts.export.scope")}
              value={scope}
              onChange={(next) => setScope(next as "all" | "selected")}
              items={[
                { value: "all", label: t("hosts.export.scopeAll") },
                { value: "selected", label: t("hosts.export.scopeSelected") },
              ]}
            />
            {scope === "selected" && (
              <SearchBox
                placeholder={t("hosts.export.searchHosts")}
                value={search}
                onChange={setSearch}
              />
            )}
          </div>
          {scope === "selected" && (
            <div className="flex max-h-side-list flex-col gap-2 overflow-y-auto">
              {visibleHosts.map((host) => {
                const key = hostKey(host as unknown as Record<string, unknown>);
                return (
                  <label
                    key={String(host.id)}
                    className="flex cursor-pointer items-center gap-2 text-normal text-fg"
                  >
                    <Checkbox
                      checked={selectedKeys.has(key)}
                      onCheckedChange={() => toggleHost(key)}
                    />
                    <span className="truncate">{host.name}</span>
                  </label>
                );
              })}
            </div>
          )}
        </SectionCard>

        {isSsh ? (
          <SectionCard
            title={t("hosts.export.include")}
            icon={<ChecklistIcon />}
          >
            <p className="text-normal text-fg-dim">
              {t("hosts.export.sshHint")}
            </p>
            <label className="flex cursor-pointer items-center gap-2 text-normal text-fg">
              <Checkbox
                checked={includeKeys}
                onCheckedChange={(v) => setIncludeKeys(v === true)}
              />
              <span>{t("hosts.export.includeKeys")}</span>
            </label>
            {includeKeys && (
              <p className="text-small text-fg-dim">
                {t("hosts.export.includeKeysHint")}
              </p>
            )}
          </SectionCard>
        ) : (
          <SectionCard
            title={t("hosts.export.include")}
            icon={<ChecklistIcon />}
          >
            <div className="grid grid-cols-1 gap-2 @md:grid-cols-2">
              <label className="flex items-center gap-2 text-normal text-fg-dim">
                <Checkbox checked disabled />
                <span>{t("hosts.export.groupConnection")}</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-normal text-fg">
                <Checkbox
                  checked={withCredentials}
                  onCheckedChange={(v) => setWithCredentials(v === true)}
                />
                <span>{t("hosts.export.groupCredentials")}</span>
              </label>
              {GROUPS.filter((g) => g.key !== "connection").map((group) => (
                <label
                  key={group.key}
                  className="flex cursor-pointer items-center gap-2 text-normal text-fg"
                >
                  <Checkbox
                    checked={groups.has(group.key)}
                    onCheckedChange={() => toggleGroup(group.key)}
                  />
                  <span>{t(`hosts.export.${group.label}`)}</span>
                </label>
              ))}
            </div>
          </SectionCard>
        )}
      </SectionColumns>
    </InlineView>
  );
}
