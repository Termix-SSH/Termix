import { useCallback, useEffect, useState } from "react";
import { useHosts, useToast, useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import { AppsIcon, PlayIcon, SquareIcon } from "@/components/icons";
import { Input } from "@/components/input";
import { ListRow } from "@/components/list-row";
import { LoadingState } from "@/components/loading-state";
import { ToolbarSelect } from "@/components/panel-layout";
import { SectionHeading } from "@/components/form-row";
import { StatusBadge } from "@/components/status";
import { InlineView } from "@/components/surface/surface-scope";
import {
  apiErrorMessage,
  listX11Apps,
  startX11App,
  stopX11App,
  type X11App,
} from "./api";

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
  const sshHosts = hosts.filter((host) => host.enableSsh !== false);
  const [hostId, setHostId] = useState(
    initialHostId ? String(initialHostId) : NO_HOST,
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
    const timer = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(timer);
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
      <div className="flex flex-col gap-3 p-4">
        <p className="text-small text-fg-dim">{t("x11.hint")}</p>
        <div
          className="flex flex-wrap items-center gap-2"
          onKeyDown={(e) => {
            if (e.key === "Enter") void start();
          }}
        >
          <ToolbarSelect
            label={t("x11.host")}
            value={hostId}
            onChange={setHostId}
            options={[
              { value: NO_HOST, label: t("x11.pickHost") },
              ...sshHosts.map((host) => ({
                value: String(host.id),
                label: host.name || host.ip,
              })),
            ]}
          />
          <Input
            aria-label={t("x11.commandPlaceholder")}
            value={command}
            onChange={(e) => setCommand(e.target.value)}
            placeholder={t("x11.commandPlaceholder")}
            className="min-w-0 flex-1 font-mono"
            spellCheck={false}
          />
          <Button
            variant="primary"
            onClick={() => void start()}
            disabled={starting || hostId === NO_HOST || !command.trim()}
          >
            <PlayIcon />
            {t("x11.start")}
          </Button>
        </div>
        <SectionHeading
          title={
            data.apps.length > 0
              ? `${t("x11.programs")} ${data.apps.length}`
              : t("x11.programs")
          }
        />
        {data.apps.length === 0 ? (
          <p className="text-small text-fg-dim">{t("x11.empty")}</p>
        ) : (
          <div role="listbox" aria-label={t("x11.programs")}>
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
                    <>
                      <StatusBadge
                        tone={
                          app.running
                            ? "ok"
                            : app.exitCode === 0
                              ? "idle"
                              : "bad"
                        }
                      >
                        {app.running
                          ? t("x11.running")
                          : t("x11.exited", { code: app.exitCode ?? "?" })}
                      </StatusBadge>
                      <Button
                        variant="ghost"
                        onClick={(e) => {
                          e.stopPropagation();
                          void stop(app);
                        }}
                      >
                        <SquareIcon />
                        {app.running ? t("x11.stop") : t("x11.remove")}
                      </Button>
                    </>
                  }
                />
              );
            })}
          </div>
        )}
      </div>
    );

  return (
    <InlineView
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("x11.title")}
    >
      {body}
    </InlineView>
  );
}
