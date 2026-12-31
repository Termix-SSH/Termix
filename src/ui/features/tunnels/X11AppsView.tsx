import { runVisibleInterval } from "@/lib/visible-interval";
import { useCallback, useEffect, useState } from "react";
import { useHosts, useToast, useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import { AppsIcon, PlayIcon, SquareIcon } from "@/components/icons";
import { Input } from "@/components/input";
import { Card } from "@/components/card";
import { List, ListRow } from "@/components/list";
import { LoadingState } from "@/components/loading-state";
import { FormRow } from "@/components/form-row";
import { SectionCard } from "@/components/section-card";
import { Select } from "@/components/select";
import { StatusBadge } from "@/components/status";
import { InlineView } from "@/components/surface/surface-scope";
import { listX11Apps, startX11App, stopX11App, type X11App } from "./api";
import { apiErrorMessage } from "@/lib/error-message";
import { shareAllows } from "@/hosts/editor/host-permissions";

const POLL_MS = 5000;
const NO_HOST = "none";

/** Run graphical programs on a host and show their windows on an X server. */
export function X11AppsView({
  hostId: initialHostId,
  onClose,
}: {
  hostId?: string | number | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const { hosts } = useHosts();
  const sshHosts = hosts.filter(
    (host) => host.enableSsh !== false && shareAllows(host, "edit"),
  );
  const [hostId, setHostId] = useState(
    sshHosts.some((host) => String(host.id) === String(initialHostId))
      ? String(initialHostId)
      : NO_HOST,
  );
  const [command, setCommand] = useState("");
  const [data, setData] = useState<{
    configured: boolean;
    apps: X11App[];
  } | null>(null);
  const [starting, setStarting] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await listX11Apps());
    } catch (error) {
      setData({ configured: true, apps: [] });
      toast.error(apiErrorMessage(error, t("x11.loadFailed")));
    }
  }, [t, toast]);

  useEffect(() => {
    void load();
    return runVisibleInterval(() => void load(), POLL_MS);
  }, [load]);

  const start = async () => {
    if (hostId === NO_HOST || !command.trim()) return;
    setStarting(true);
    try {
      await startX11App(Number(hostId), command.trim());
      setCommand("");
      void load();
    } catch (error) {
      toast.error(apiErrorMessage(error, t("x11.startFailed")));
    } finally {
      setStarting(false);
    }
  };

  const stop = async (app: X11App) => {
    try {
      await stopX11App(app.id);
      void load();
    } catch (error) {
      toast.error(apiErrorMessage(error, t("x11.stopFailed")));
    }
  };

  const ready = !!data?.configured;
  const canStart = !starting && hostId !== NO_HOST && !!command.trim();

  let body: React.ReactNode;
  if (!data) body = <LoadingState label={t("x11.loading")} />;
  else if (!data.configured)
    body = (
      <EmptyState
        icon={AppsIcon}
        title={t("x11.notConfigured")}
        hint={t("x11.notConfiguredHint")}
      />
    );
  else
    body = (
      <div className="flex flex-col gap-3 p-3">
        <SectionCard title={t("x11.startTitle")}>
          <FormRow label={t("x11.host")}>
            <Select
              value={hostId}
              onValueChange={setHostId}
              options={[
                { value: NO_HOST, label: t("x11.pickHost") },
                ...sshHosts.map((host) => ({
                  value: String(host.id),
                  label: host.name || host.ip,
                })),
              ]}
            />
          </FormRow>
          <FormRow label={t("x11.command")} hint={t("x11.hint")}>
            <Input
              value={command}
              onChange={(e) => setCommand(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void start();
              }}
              placeholder={t("x11.commandPlaceholder")}
              className="font-mono"
              spellCheck={false}
            />
          </FormRow>
        </SectionCard>
        <Card
          flush
          scroll={false}
          title={t("x11.programs")}
          actions={
            data.apps.length > 0 ? (
              <span className="tabular-nums text-fg-dim">
                {data.apps.length}
              </span>
            ) : undefined
          }
        >
          <List
            label={t("x11.programs")}
            empty={
              <div className="flex h-row items-center px-3 text-small text-fg-dim">
                {t("x11.empty")}
              </div>
            }
          >
            {data.apps.map((app) => {
              const last = app.output.trim().split("\n").pop();
              return (
                <ListRow
                  key={app.id}
                  icon={<AppsIcon />}
                  title={<span className="font-mono">{app.command}</span>}
                  detail={
                    !app.running && last
                      ? `${app.hostName} | ${last}`
                      : app.hostName
                  }
                  end={
                    <StatusBadge
                      tone={
                        app.running ? "ok" : app.exitCode === 0 ? "idle" : "bad"
                      }
                    >
                      {app.running
                        ? t("x11.running")
                        : t("x11.exited", { code: app.exitCode ?? "?" })}
                    </StatusBadge>
                  }
                  actions={
                    <Button variant="ghost" onClick={() => void stop(app)}>
                      <SquareIcon />
                      {app.running ? t("x11.stop") : t("x11.remove")}
                    </Button>
                  }
                />
              );
            })}
          </List>
        </Card>
      </div>
    );

  return (
    <InlineView
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("x11.title")}
      actions={
        ready ? (
          <Button
            variant="primary"
            onClick={() => void start()}
            disabled={!canStart}
          >
            <PlayIcon />
            {t("x11.start")}
          </Button>
        ) : undefined
      }
    >
      {body}
    </InlineView>
  );
}
