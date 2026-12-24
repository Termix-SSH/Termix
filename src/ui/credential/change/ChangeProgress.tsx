import "@/i18n/parts/credentials";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ApiError } from "@/api/client";
import {
  continueLoginChange,
  finishLoginChange,
  getLoginChange,
  stopLoginChange,
  type LoginChange,
  type LoginChangeHost,
} from "@/api/login-change-api";
import { Button } from "@/components/button";
import { LoadingState } from "@/components/loading-state";
import { SectionCard } from "@/components/section-card";
import { StatusBadge } from "@/components/status";
import { SubPage } from "@/components/sub-page";
import { useConfirm } from "@/components/surface/surface-scope";
import { Table, type TableColumn } from "@/components/table";
import { useIsMobile } from "@/hooks/use-mobile";
import { useAppJobs } from "@/jobs";
import { credentialsChanged } from "@/lib/change-events";
import { FreshCheckRow } from "./FreshCheckRow";
import { errorText, reasonText, STATE_TONE } from "./login-change-text";
import { useFreshCheck } from "./use-fresh-check";

const LOOK_EVERY_MS = 3000;
const STATES = [
  "unsure",
  "kept",
  "changing",
  "removing",
  "waiting",
  "done",
] as const;
const UNSETTLED = new Set<string>(["changing", "removing", "unsure"]);

/** What each host of a change has, while it runs and after it. */
export function ChangeProgress({
  id,
  onBack,
}: {
  id: string;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  const mobile = useIsMobile();
  const confirm = useConfirm();
  const check = useFreshCheck();
  const job = useAppJobs().find((item) => item.id === id);
  const [change, setChange] = useState<LoginChange | null>(null);
  const [busy, setBusy] = useState<"stop" | "rest" | "finish" | null>(null);
  const [stopping, setStopping] = useState(false);
  const running = change?.status === "running";
  // After a restart Termix asks the hosts it was cut off from by itself.
  const watched =
    running || !!change?.hosts.some((host) => UNSETTLED.has(host.state));

  const load = useCallback(async () => {
    try {
      setChange(await getLoginChange(id));
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 404) return;
      toast.info(t("loginChange.gone"));
      onBack();
    }
    // onBack is a new function on every render of the list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, t]);

  // The job says when something happened, the timer covers a lost event.
  const beat = `${job?.state}:${job?.progress?.done}`;
  useEffect(() => {
    void load();
  }, [load, beat]);
  useEffect(() => {
    if (!watched) return;
    const timer = window.setInterval(() => void load(), LOOK_EVERY_MS);
    return () => {
      window.clearInterval(timer);
      // It settled, so the saved credentials are other ones now.
      credentialsChanged.notify();
    };
  }, [watched, load]);

  const act = async (
    name: "stop" | "rest" | "finish",
    work: () => Promise<void>,
  ) => {
    setBusy(name);
    try {
      await work();
    } catch (error) {
      toast.error(errorText(t, error));
    } finally {
      setBusy(null);
    }
  };

  if (!change) {
    return (
      <SubPage onBack={onBack} title={t("credentials.changeOnHosts")}>
        <LoadingState />
      </SubPage>
    );
  }

  const { hosts, name } = change;
  const done = hosts.filter((host) => host.state === "done").length;
  const unsure = hosts.filter((host) => UNSETTLED.has(host.state));

  const finish = () =>
    act("finish", async () => {
      const ok = await confirm({
        title: t("loginChange.finishTitle"),
        description: unsure.length
          ? t("loginChange.finishUnsure", {
              names: unsure.map((host) => host.name).join(", "),
            })
          : t("loginChange.finishText"),
        confirmLabel: t("loginChange.finish"),
      });
      if (!ok) return;
      await finishLoginChange(id, unsure.length > 0);
      credentialsChanged.notify();
      toast.success(t("loginChange.finished"));
      onBack();
    });

  const goOn = () =>
    act("rest", async () => {
      const next = await check.send((proof) => continueLoginChange(id, proof));
      if (!next) return;
      setStopping(false);
      setChange(next);
    });

  const stateText = (host: LoginChangeHost) =>
    t(`loginChange.state.${host.state}`);
  const why = (host: LoginChangeHost) =>
    host.reason ? reasonText(t, host.reason) : "";

  const columns: TableColumn<LoginChangeHost>[] = [
    {
      id: "host",
      header: t("loginChange.host"),
      width: 240,
      sortValue: (host) => host.name.toLocaleLowerCase(),
      cell: (host) => host.name,
    },
    {
      id: "state",
      header: t("loginChange.status"),
      width: 200,
      sortValue: (host) => STATES.indexOf(host.state),
      cell: (host) => (
        <StatusBadge tone={STATE_TONE[host.state]}>
          {stateText(host)}
        </StatusBadge>
      ),
    },
    {
      id: "why",
      header: t("loginChange.whatHappened"),
      sortValue: why,
      title: why,
      cell: why,
    },
  ];

  const notes = running
    ? []
    : [
        unsure.length > 0 && t("loginChange.unsureNote"),
        change.oldCredentialId &&
          t("loginChange.oldName", { name: `${name} (Old)` }),
        change.phase === "apart" &&
          change.newCredentialId &&
          t("loginChange.apart", { name, newName: `${name} (new)` }),
      ].filter(Boolean);

  const noteLines = notes.length > 0 && (
    <div className="flex min-w-0 flex-col gap-1 text-small text-fg-dim">
      {notes.map((note) => (
        <span key={String(note)}>{note}</span>
      ))}
    </div>
  );
  const buttons = running ? (
    <Button
      busy={busy === "stop"}
      disabled={stopping}
      onClick={() =>
        void act("stop", async () => {
          await stopLoginChange(id);
          setStopping(true);
        })
      }
    >
      {t("loginChange.stop")}
    </Button>
  ) : (
    <>
      {done < hosts.length && (
        <Button
          variant="primary"
          busy={busy === "rest"}
          disabled={!!busy}
          onClick={() => void goOn()}
        >
          {t("loginChange.rest")}
        </Button>
      )}
      <Button
        busy={busy === "finish"}
        disabled={!!busy}
        onClick={() => void finish()}
      >
        {t("loginChange.finish")}
      </Button>
    </>
  );

  return (
    <SubPage
      onBack={onBack}
      title={t("loginChange.title", { name })}
      status={
        stopping && running
          ? t("loginChange.stopping")
          : change.status === "ended"
            ? t("loginChange.result", { done, total: hosts.length })
            : t(`loginChange.${change.status}`)
      }
      scroll={mobile}
      actions={mobile ? undefined : buttons}
      toolbar={
        check.asked && (
          <div className="min-w-0 flex-1 py-1">
            <FreshCheckRow check={check} />
          </div>
        )
      }
      footer={mobile ? buttons : noteLines}
    >
      {mobile ? (
        <div className="flex flex-col gap-3 p-3">
          {noteLines}
          {STATES.map((state) => {
            const group = hosts.filter((host) => host.state === state);
            if (group.length === 0) return null;
            return (
              <SectionCard
                key={state}
                title={`${t(`loginChange.state.${state}`)} (${group.length})`}
              >
                {group.map((host) => (
                  <div key={host.hostId} className="flex min-w-0 flex-col">
                    <span className="break-words">{host.name}</span>
                    {host.reason && (
                      <span className="text-small text-fg-dim">
                        {why(host)}
                      </span>
                    )}
                  </div>
                ))}
              </SectionCard>
            );
          })}
        </div>
      ) : (
        <Table
          columns={columns}
          rows={hosts}
          rowKey={(host) => String(host.hostId)}
          label={t("loginChange.hosts")}
        />
      )}
    </SubPage>
  );
}
