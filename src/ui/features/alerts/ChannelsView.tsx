import { useCallback, useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import { AlertIcon, BroadcastIcon, PlusIcon } from "@/components/icons";
import { ListDetailLayout } from "@/components/layouts/layouts";
import { FormFooter } from "@/components/list-kit";
import { ListRow } from "@/components/list-row";
import { LoadingState } from "@/components/loading-state";
import { ActionRow, Pane } from "@/components/pane";
import { useConfirm } from "@/components/surface/surface-scope";
import { useIsMobile } from "@/hooks/use-mobile";
import type { ChannelSummary } from "../../../types/alerts/types.js";
import type { AlertsApi } from "./api";
import { ChannelForm } from "./ChannelForm";
import { useChannelDraft } from "./use-channel-draft";

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function ChannelDetail({
  api,
  channelId,
  emailAvailable,
  onSaved,
  onCancel,
  onDelete,
  onTest,
  testing,
}: {
  api: AlertsApi;
  channelId: number | "new";
  emailAvailable: boolean;
  onSaved: (id: number) => void;
  onCancel: () => void;
  onDelete?: () => void;
  onTest?: () => void;
  testing: boolean;
}) {
  const { t } = useTranslation();
  const state = useChannelDraft(api, channelId);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <ChannelForm state={state} emailAvailable={emailAvailable} />
      </div>
      <Pane
        as="footer"
        edge="top"
        className="flex h-action-row shrink-0 items-center px-3 pointer-coarse:h-auto pointer-coarse:min-h-action-row pointer-coarse:py-1"
      >
        <FormFooter
          onCancel={onCancel}
          cancelLabel={t("actions.cancel")}
          onSave={() =>
            void state.save().then((id) => {
              if (id !== null) onSaved(id);
            })
          }
          saveLabel={t("actions.save")}
          saving={state.saving}
          dirty={state.dirty}
          onDelete={onDelete}
          deleteLabel={t("actions.delete")}
          extra={
            onTest ? (
              <Button disabled={testing || state.dirty} onClick={onTest}>
                {t("channels.test")}
              </Button>
            ) : undefined
          }
        />
      </Pane>
    </div>
  );
}

/** Where alerts can go outside Termix: a list, and the chosen channel. */
export function ChannelsView({
  api,
  tabs,
  end,
}: {
  api: AlertsApi;
  tabs: ReactNode;
  end?: ReactNode;
}) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const isMobile = useIsMobile();
  const [channels, setChannels] = useState<ChannelSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [emailAvailable, setEmailAvailable] = useState(false);
  const [selected, setSelected] = useState<number | "new" | null>(null);
  const [testing, setTesting] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      const [list, meta] = await Promise.all([api.channels(), api.meta()]);
      setChannels(list);
      setEmailAvailable(meta.emailAvailable);
      return list;
    } catch (error) {
      toast.error(errorText(error));
      return [];
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void load().then((list) => {
      if (!isMobile && list[0]) setSelected(list[0].id);
    });
  }, [isMobile, load]);

  const test = async (channel: ChannelSummary) => {
    setTesting(channel.id);
    try {
      await api.testChannel(channel.id);
      toast.success(t("channels.testSent"));
    } catch (error) {
      toast.error(t("channels.testFailed", { error: errorText(error) }));
    } finally {
      setTesting(null);
    }
  };

  const toggle = async (channel: ChannelSummary) => {
    try {
      await api.updateChannel(channel.id, { enabled: !channel.enabled });
      await load();
    } catch (error) {
      toast.error(errorText(error));
    }
  };

  const remove = async (channel: ChannelSummary) => {
    const ok = await confirm({
      title: t("channels.deleteConfirm", { name: channel.name }),
      confirmLabel: t("actions.delete"),
      destructive: true,
    });
    if (!ok) return;
    try {
      await api.deleteChannel(channel.id);
      const list = await load();
      setSelected(isMobile ? null : (list[0]?.id ?? null));
    } catch (error) {
      toast.error(errorText(error));
    }
  };

  const current =
    typeof selected === "number"
      ? (channels.find((channel) => channel.id === selected) ?? null)
      : null;

  const list = loading ? (
    <LoadingState />
  ) : channels.length === 0 ? (
    <EmptyState icon={BroadcastIcon} title={t("channels.empty")} />
  ) : (
    <div role="listbox" aria-label={t("sections.channels")}>
      {channels.map((channel) => (
        <ListRow
          key={channel.id}
          icon={
            channel.usable ? undefined : (
              <AlertIcon
                className="text-error"
                aria-label={t("channels.needsSave")}
              />
            )
          }
          title={channel.name}
          detail={
            channel.enabled
              ? t(`channels.types.${channel.type}`)
              : t("channels.off")
          }
          selected={channel.id === selected}
          onSelect={() => setSelected(channel.id)}
          actions={[
            {
              id: "test",
              label: t("channels.test"),
              disabled: testing === channel.id,
              onSelect: () => void test(channel),
            },
            {
              id: "toggle",
              label: channel.enabled
                ? t("channels.turnOff")
                : t("channels.turnOn"),
              onSelect: () => void toggle(channel),
            },
            {
              id: "delete",
              label: t("actions.delete"),
              danger: true,
              separator: true,
              onSelect: () => void remove(channel),
            },
          ]}
        />
      ))}
    </div>
  );

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <ActionRow end={end}>
        {tabs}
        <Button
          variant="primary"
          aria-label={isMobile ? t("channels.add") : undefined}
          onClick={() => setSelected("new")}
        >
          <PlusIcon />
          {!isMobile && t("channels.add")}
        </Button>
      </ActionRow>
      <Pane edge="top" className="flex min-h-0 flex-1">
        <ListDetailLayout
          list={list}
          showDetail={selected !== null}
          onBack={() => setSelected(null)}
          detail={
            selected === null ? (
              <EmptyState title={t("channels.intro")} />
            ) : (
              <div className="flex h-full min-h-0 flex-col">
                {current && !current.usable && (
                  <p className="px-4 pt-4 text-error">
                    {t("channels.needsSave")}
                  </p>
                )}
                <ChannelDetail
                  key={String(selected)}
                  api={api}
                  channelId={selected}
                  emailAvailable={emailAvailable}
                  testing={testing === selected}
                  onSaved={(id) => void load().then(() => setSelected(id))}
                  onCancel={() =>
                    setSelected(isMobile || !current ? null : current.id)
                  }
                  onDelete={current ? () => void remove(current) : undefined}
                  onTest={current ? () => void test(current) : undefined}
                />
              </div>
            )
          }
        />
      </Pane>
    </div>
  );
}
