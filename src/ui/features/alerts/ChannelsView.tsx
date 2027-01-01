import { useCallback, useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import { Button, AddButton } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import { AlertIcon, BroadcastIcon } from "@/components/icons";
import { ListDetailLayout } from "@/components/layouts/layouts";
import { FormFooter } from "@/components/form-row";
import { List, ListRow } from "@/components/list";
import { LoadingState } from "@/components/loading-state";
import { ActionRow, Pane } from "@/components/pane";
import { useConfirm } from "@/components/surface/surface-hooks.js";
import { useIsMobile } from "@/hooks/use-mobile";
import type { ChannelSummary } from "../../../types/alerts/types.js";
import type { AlertsApi } from "./api";
import { ChannelForm } from "./ChannelForm";
import { LoadFailed } from "./LoadFailed";
import { useChannelDraft } from "./use-channel-draft";
import { getErrorMessage } from "@/lib/error-message";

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
          dirty={channelId !== "new" && state.dirty}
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
  const [loadError, setLoadError] = useState<string | null>(null);
  // Resizing the window must not drop an unsaved channel.
  const [startedNarrow] = useState(isMobile);

  const load = useCallback(async () => {
    try {
      const [list, meta] = await Promise.all([api.channels(), api.meta()]);
      setChannels(list);
      setEmailAvailable(meta.emailAvailable);
      setLoadError(null);
      return list;
    } catch (error) {
      setLoadError(getErrorMessage(error));
      return [];
    } finally {
      setLoading(false);
    }
  }, [api]);

  // Loads the list and shows the first one, also after "Try again".
  const start = useCallback(async () => {
    const list = await load();
    if (!startedNarrow && list[0]) setSelected(list[0].id);
  }, [startedNarrow, load]);

  useEffect(() => {
    void start();
  }, [start]);

  const test = async (channel: ChannelSummary) => {
    setTesting(channel.id);
    try {
      await api.testChannel(channel.id);
      toast.success(t("channels.testSent"));
    } catch (error) {
      toast.error(t("channels.testFailed", { error: getErrorMessage(error) }));
    } finally {
      setTesting(null);
    }
  };

  const toggle = async (channel: ChannelSummary) => {
    try {
      await api.updateChannel(channel.id, { enabled: !channel.enabled });
      await load();
    } catch (error) {
      toast.error(getErrorMessage(error));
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
      toast.error(getErrorMessage(error));
    }
  };

  const current =
    typeof selected === "number"
      ? (channels.find((channel) => channel.id === selected) ?? null)
      : null;

  const list = loading ? (
    <LoadingState />
  ) : loadError ? (
    <LoadFailed
      icon={BroadcastIcon}
      error={loadError}
      onRetry={() => void start()}
    />
  ) : channels.length === 0 ? (
    <EmptyState icon={BroadcastIcon} title={t("channels.empty")} />
  ) : (
    <List className="m-2" label={t("sections.channels")}>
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
          menu={[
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
    </List>
  );

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <ActionRow end={end}>
        {tabs}
        <AddButton
          variant="primary"
          onClick={() => setSelected("new")}
          label={t("channels.add")}
          compact={isMobile}
        />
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
