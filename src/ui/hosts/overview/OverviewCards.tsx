import type { StatusTone } from "@/components/status-tone";
import { formatDateTime } from "@/lib/format";
import { updateText } from "../update-text";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Card } from "@/components/card";
import { ForeignSlot } from "@/components/foreign/ForeignSlot";
import { useActionSlot } from "@/hooks/use-action-slot";
import { LoadingState } from "@/components/loading-state";
import { Button } from "@/components/button";
import { Textarea } from "@/components/textarea";
import { Facts, StatStrip, type Fact } from "@/components/facts";
import { StatusBadge, StatusDot } from "@/components/status";
import { List, ListRow } from "@/components/list";
import { ServerIcon, PencilIcon } from "@/components/icons";
import { WakeButton } from "@/features/wake-on-lan/WakeButton";
import { HostLeadingIcon } from "@/sidebar/HostLeadingIcon";
import {
  runHostAction,
  type HostActionDef,
} from "@/registry/host-contributions";
import { flatShape } from "@/edit-conflict/merge";
import { saveMerged } from "@/edit-conflict/save";
import { useConflict } from "@/edit-conflict/use-conflict";
import { canEditHost } from "@/hosts/editor/host-permissions";
import { CustomFieldValue } from "@/hosts/CustomFieldValue";
import { createPluginApi } from "@/api/plugin-transport";
import { invalidateHostsAndStatusCaches } from "@/api/hosts-request-cache";
import { sshHostApi } from "@/api/client";
import type { TabHandle } from "@/app-api";
import type { TabShellCallbacks } from "@/registry/tab-registry";
import type { ServerMetrics } from "../../../types/host-metrics/metrics";
import type { HostSourceLink } from "@/types/host-sources";
import type { Host } from "@/types/ui-types";
import type { OverviewEvent } from "./use-overview-data";

const ConnectionDetailsCard = lazy(() =>
  import("@/hosts/connection/ConnectionDetailsCard").then((module) => ({
    default: module.ConnectionDetailsCard,
  })),
);

const STATUS_TONES: Record<string, StatusTone> = {
  online: "ok",
  offline: "bad",
};

/** Name, system and the readings that say how the host is doing. */
export function StatusCard({
  host,
  sample,
  status,
  keyChanged,
}: {
  host: Host;
  sample: ServerMetrics | null;
  status: string | null | undefined;
  keyChanged: boolean;
}) {
  const { t } = useTranslation();
  const tone: StatusTone = keyChanged
    ? "warn"
    : (STATUS_TONES[status ?? ""] ?? "idle");
  const updates = updateText(t, sample?.updates);
  // Lines a feature has about this host, like alerts being muted.
  const notices = useActionSlot("host-page.notice", {
    hostId: Number(host.id),
  });
  const stats = [
    {
      key: "status",
      label: t("hostsPage.statusLabel"),
      value: (
        <span className="flex items-center gap-2">
          <StatusDot tone={tone} />
          {keyChanged
            ? t("hostKey.keyChangedWarning")
            : t("hostsPage." + (status || "unknown"))}
        </span>
      ),
    },
    sample?.uptime?.formatted && {
      key: "uptime",
      label: t("hostsPage.upFor"),
      value: sample.uptime.formatted,
    },
    sample?.cpu?.load && {
      key: "load",
      label: t("hostsPage.loadLabel"),
      value: sample.cpu.load.map((n) => n.toFixed(2)).join(" "),
    },
    sample?.system?.kernel && {
      key: "kernel",
      label: t("hostsPage.kernel"),
      value: sample.system.kernel,
    },
    updates && {
      key: "updates",
      label: t("hostsPage.updates"),
      value: updates,
    },
  ].filter(
    (stat): stat is Exclude<typeof stat, false | null | undefined | ""> =>
      Boolean(stat),
  );
  return (
    <Card className="h-full" bodyClassName="flex flex-col gap-3">
      <div className="flex min-w-0 items-center gap-3">
        <HostLeadingIcon
          host={host}
          size="large"
          fallback={<ServerIcon className="size-icon shrink-0" />}
        />
        <div className="flex min-w-0 flex-col">
          <strong className="truncate text-heading">
            {host.name || host.ip}
          </strong>
          {sample?.system?.os && (
            <span className="truncate text-fg-dim">{sample.system.os}</span>
          )}
        </div>
      </div>
      <StatStrip stats={stats} />
      {notices.map(
        (notice) =>
          notice.kind === "component" &&
          notice.component && (
            <ForeignSlot
              key={notice.actionId}
              of={notice.component}
              props={{ hostId: Number(host.id) }}
            />
          ),
      )}
      {status === "offline" && !keyChanged && (
        <div>
          <WakeButton hostId={host.id} />
        </div>
      )}
      {host.lock && (
        <p className="text-small text-fg-dim">
          {[host.lock.pluginName, host.lock.note].filter(Boolean).join(" | ")}
        </p>
      )}
    </Card>
  );
}

/** How Termix reaches the host and who else has it. */
export function DetailsCard({
  host,
  credential,
  access,
  jumpNames,
  source,
  onEdit,
  onSource,
}: {
  host: Host;
  credential: string;
  access: string[];
  jumpNames: string;
  /** Where the host is kept in sync from. */
  source: HostSourceLink | null;
  onEdit?: () => void;
  onSource: (id: number) => void;
}) {
  const { t } = useTranslation();
  const facts: Fact[] = [
    {
      label: t("hostsPage.address"),
      value: host.ip,
      mono: true,
    },
    { label: t("hosts.port"), value: host.port, mono: true },
    { label: t("hosts.username"), value: host.username, mono: true },
    { label: t("hostsPage.credential"), value: credential },
    { label: t("hostsPage.jump"), value: jumpNames },
    { label: t("hostsPage.tags"), value: host.tags?.join(", ") },
    { label: t("hostsPage.shared"), value: access.join(", ") },
    { label: t("hostsPage.owner"), value: host.ownerUsername },
    {
      label: t("hostsPage.access"),
      value:
        host.permissionLevel &&
        t("hosts.sharing.levels." + host.permissionLevel + ".label"),
    },
    {
      label: t("hostSources.source"),
      value: source && (
        <span className="flex min-w-0 items-center gap-2">
          <Button
            variant="link"
            className="min-w-0"
            onClick={() => onSource(source.sourceId)}
          >
            <span className="truncate">{source.name}</span>
          </Button>
          {source.gone && (
            <span className="shrink-0 text-fg-dim">
              {t("hostSources.goneHost")}
            </span>
          )}
        </span>
      ),
    },
    ...(host.customFields ?? []).map((field) => ({
      key: `field:${field.name}`,
      label: field.name,
      value: field.value && <CustomFieldValue value={field.value} />,
    })),
  ].filter((fact) => fact.value);
  return (
    <Card
      className="h-full"
      flush
      title={t("hosts.connectionDetails")}
      actions={
        onEdit && (
          <Button variant="ghost" onClick={onEdit}>
            <PencilIcon />
            {t("common.edit")}
          </Button>
        )
      }
    >
      <Facts facts={facts} endLine />
    </Card>
  );
}

/** Every tool the host has, one click away. */
export function ToolsCard({
  host,
  actions,
  shell,
}: {
  host: Host;
  actions: HostActionDef[];
  shell: TabShellCallbacks;
}) {
  const { t } = useTranslation();
  return (
    <Card
      className="h-full"
      title={t("hostsPage.tools")}
      empty={actions.length ? undefined : t("hostsPage.noTools")}
    >
      <div className="flex flex-wrap gap-2">
        {actions.map((action) => {
          const Icon = action.icon;
          return (
            <Button
              key={action.id}
              onClick={() => runHostAction(action, host, shell)}
            >
              <Icon />
              {t(action.titleKey)}
            </Button>
          );
        })}
      </div>
    </Card>
  );
}

export function ActivityCard({ events }: { events: OverviewEvent[] | null }) {
  const { t } = useTranslation();
  return (
    <Card
      className="h-full"
      flush
      title={t("hostsPage.activity")}
      loading={events === null}
      empty={events?.length === 0 ? t("dashboard.noRecentActivity") : undefined}
    >
      <Facts
        facts={(events ?? []).map((event, index) => ({
          key: String(index),
          label: <time dateTime={event.at}>{formatDateTime(event.at)}</time>,
          value: event.title,
        }))}
      />
    </Card>
  );
}

const EditConflictView = lazy(() =>
  import("@/edit-conflict/EditConflictView").then((module) => ({
    default: module.EditConflictView<{ notes: string }>,
  })),
);
const NOTES_SHAPE = flatShape<{ notes: string }>(["notes"]);

export function NotesCard({
  host,
  reload,
  editing = false,
}: {
  host: Host;
  reload: () => Promise<unknown>;
  /** The layout is being edited, so the header keeps no buttons. */
  editing?: boolean;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<string | null>(null);
  const base = useRef("");
  const { ask, question } = useConflict<{ notes: string }>();
  const [saving, setSaving] = useState(false);
  const edit = () => {
    base.current = host.notes || "";
    setDraft(base.current);
  };
  const save = async () => {
    if (saving || draft === null) return;
    setSaving(true);
    try {
      const saved = await saveMerged({
        shape: NOTES_SHAPE,
        base: { notes: base.current },
        mine: { notes: draft },
        // The notes the edit started from are their own version.
        version: base.current,
        send: ({ notes }, version) =>
          sshHostApi.patch(`/db/host/${host.id}/notes`, {
            notes,
            base: version,
          }),
        read: (current) => {
          const notes = String(current.notes ?? "");
          return { value: { notes }, version: notes };
        },
        ask,
      });
      if (!saved) return;
      invalidateHostsAndStatusCaches();
      await reload();
      setDraft(null);
    } catch {
      toast.error(t("hostsPage.saveFailed"));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Card
      className="h-full"
      title={t("hostsPage.notes")}
      actions={
        !editing && draft === null && !host.sharedCopy && canEditHost(host) ? (
          <Button variant="ghost" onClick={edit}>
            <PencilIcon />
            {t("common.edit")}
          </Button>
        ) : undefined
      }
      footer={
        draft === null ? undefined : (
          <>
            <Button disabled={saving} onClick={() => setDraft(null)}>
              {t("common.cancel")}
            </Button>
            <Button variant="primary" busy={saving} onClick={() => void save()}>
              {t("common.save")}
            </Button>
          </>
        )
      }
      empty={draft === null && !host.notes ? t("hostsPage.noNotes") : undefined}
    >
      {draft === null ? (
        <p className="whitespace-pre-wrap">{host.notes}</p>
      ) : (
        <Textarea
          className="min-h-0 flex-1"
          aria-label={t("hostsPage.notes")}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
        />
      )}
      {question && (
        <Suspense fallback={null}>
          <EditConflictView
            question={question}
            label={() => t("hostsPage.notes")}
            text={({ notes }) => notes}
          />
        </Suspense>
      )}
    </Card>
  );
}

type Container = { name: string; state: string };

/** The host's containers, from Docker's saved copy, read live when there is none. */
export function ContainersCard({
  hostId,
  open,
  editing = false,
}: {
  hostId: number;
  open: () => void;
  editing?: boolean;
}) {
  const { t } = useTranslation();
  const [items, setItems] = useState<Container[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const api = createPluginApi("docker");
    const read = (cached: boolean) =>
      api.get<{ items: Container[] | null }>("/tree", {
        params: { hostId, ...(cached && { cached: 1 }) },
        signal: controller.signal,
      });
    void read(true)
      .then(({ data }) => (data.items ? data : read(false).then((r) => r.data)))
      .then((data) => setItems(data.items ?? []))
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [hostId]);
  return (
    <Card
      className="h-full"
      flush
      title={t("hostsPage.containers")}
      actions={
        editing ? undefined : (
          <Button variant="ghost" onClick={open}>
            {t("hostsPage.openDocker")}
          </Button>
        )
      }
      loading={!items && !failed}
      error={failed ? t("hostsPage.containersFailed") : undefined}
      empty={items?.length === 0 ? t("hostsPage.noContainers") : undefined}
    >
      <List label={t("hostsPage.containers")}>
        {(items ?? []).slice(0, 8).map((c) => (
          <ListRow
            key={c.name}
            title={c.name}
            end={<StatusBadge state={c.state} />}
            onSelect={open}
          />
        ))}
      </List>
    </Card>
  );
}

/** What the open SSH connections to the host agreed on. */
export function OpenConnectionsCard({
  hostId,
  handles,
  isVisible,
}: {
  hostId: number;
  handles: Array<TabHandle | null>;
  isVisible: boolean;
}) {
  const { t } = useTranslation();
  return (
    <Card className="h-full" flush title={t("hostsPage.openConnections")}>
      {/* Read again each time the page is shown. */}
      {isVisible && (
        <Suspense fallback={<LoadingState compact />}>
          <ConnectionDetailsCard hostId={hostId} handles={handles} />
        </Suspense>
      )}
    </Card>
  );
}
