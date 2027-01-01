import { useCallback, useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import { AddButton } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import { ZapIcon } from "@/components/icons";
import { ListDetailLayout } from "@/components/layouts/layouts";
import { FormFooter } from "@/components/form-row";
import { List, ListRow } from "@/components/list";
import { LoadingState } from "@/components/loading-state";
import { ActionRow, Pane } from "@/components/pane";
import { useConfirm } from "@/components/surface/surface-hooks.js";
import { useIsMobile } from "@/hooks/use-mobile";
import type { AlertRule, ChannelSummary } from "../../../types/alerts/types.js";
import type { AlertsApi, RuleInput } from "./api";
import { RuleForm } from "./RuleForm";
import { LoadFailed } from "./LoadFailed";
import { getErrorMessage } from "@/lib/error-message";

const EMPTY: RuleInput = {
  name: "",
  match: "*",
  minSeverity: "warning",
  channelIds: [],
  enabled: true,
  repeatMinutes: 0,
  repeatCount: 0,
  escalateChannelId: null,
};

function inputOf(rule: AlertRule): RuleInput {
  return {
    name: rule.name,
    match: rule.match,
    minSeverity: rule.minSeverity,
    channelIds: rule.channelIds,
    enabled: rule.enabled,
    repeatMinutes: rule.repeatMinutes,
    repeatCount: rule.repeatCount,
    escalateChannelId: rule.escalateChannelId,
  };
}

/** Delivery rules: a list at the left, the chosen rule as a sentence. */
export function RulesView({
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
  const [rules, setRules] = useState<AlertRule[]>([]);
  const [channels, setChannels] = useState<ChannelSummary[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<number | "new" | null>(null);
  const [draft, setDraft] = useState<RuleInput>(EMPTY);
  const [customMatch, setCustomMatch] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  // Resizing the window must not drop an unsaved rule.
  const [startedNarrow] = useState(isMobile);

  const load = useCallback(async () => {
    try {
      const [ruleList, channelList, categoryList] = await Promise.all([
        api.rules(),
        api.channels(),
        api.categories(),
      ]);
      setRules(ruleList);
      setChannels(channelList);
      setCategories([...new Set(categoryList.map((entry) => entry.category))]);
      setLoadError(null);
      return ruleList;
    } catch (failure) {
      setLoadError(getErrorMessage(failure));
      return [];
    } finally {
      setLoading(false);
    }
  }, [api]);

  const pick = useCallback((rule: AlertRule | "new" | null) => {
    setSelected(rule === null ? null : rule === "new" ? "new" : rule.id);
    setDraft(rule && rule !== "new" ? inputOf(rule) : EMPTY);
    setCustomMatch(false);
    setError(null);
  }, []);

  // Loads the list and shows the first one, also after "Try again".
  const start = useCallback(async () => {
    const list = await load();
    if (!startedNarrow && list[0]) pick(list[0]);
  }, [startedNarrow, load, pick]);

  useEffect(() => {
    void start();
  }, [start]);

  const current =
    typeof selected === "number"
      ? (rules.find((rule) => rule.id === selected) ?? null)
      : null;
  const dirty =
    selected === "new" ||
    (current !== null &&
      JSON.stringify(inputOf(current)) !== JSON.stringify(draft));

  const save = async () => {
    if (draft.channelIds.length === 0) {
      setError(t("rules.channelRequired"));
      return;
    }
    if (!draft.name.trim()) {
      setError(t("rules.nameRequired"));
      return;
    }
    setSaving(true);
    try {
      const saved = current
        ? await api.updateRule(current.id, draft)
        : await api.createRule(draft);
      const list = await load();
      pick(list.find((rule) => rule.id === saved.id) ?? null);
    } catch (failure) {
      setError(getErrorMessage(failure));
    } finally {
      setSaving(false);
    }
  };

  const toggle = async (rule: AlertRule) => {
    const enabled = !rule.enabled;
    setRules((list) =>
      list.map((entry) =>
        entry.id === rule.id ? { ...entry, enabled } : entry,
      ),
    );
    if (rule.id === selected) setDraft((value) => ({ ...value, enabled }));
    try {
      await api.updateRule(rule.id, { ...inputOf(rule), enabled });
    } catch (failure) {
      toast.error(getErrorMessage(failure));
      void load();
    }
  };

  const remove = async (rule: AlertRule) => {
    const ok = await confirm({
      title: t("rules.deleteConfirm", { name: rule.name }),
      confirmLabel: t("actions.delete"),
      destructive: true,
    });
    if (!ok) return;
    try {
      await api.deleteRule(rule.id);
      const list = await load();
      pick(isMobile ? null : (list[0] ?? null));
    } catch (failure) {
      toast.error(getErrorMessage(failure));
    }
  };

  const list = loading ? (
    <LoadingState />
  ) : loadError ? (
    <LoadFailed icon={ZapIcon} error={loadError} onRetry={() => void start()} />
  ) : rules.length === 0 ? (
    <EmptyState
      icon={ZapIcon}
      title={channels.length === 0 ? t("rules.needChannel") : t("rules.empty")}
    />
  ) : (
    <List className="m-2" label={t("sections.rules")}>
      {rules.map((rule) => (
        <ListRow
          key={rule.id}
          title={rule.name}
          detail={rule.enabled ? undefined : t("rules.off")}
          selected={rule.id === selected}
          onSelect={() => pick(rule)}
          menu={[
            {
              id: "toggle",
              label: rule.enabled ? t("rules.turnOff") : t("rules.turnOn"),
              onSelect: () => void toggle(rule),
            },
            {
              id: "delete",
              label: t("actions.delete"),
              danger: true,
              separator: true,
              onSelect: () => void remove(rule),
            },
          ]}
        />
      ))}
    </List>
  );

  const detail =
    selected === null ? (
      <EmptyState
        title={rules.length > 0 ? t("rules.pick") : t("rules.intro")}
      />
    ) : (
      <>
        <p className="px-4 pt-4 text-fg-dim">{t("rules.intro")}</p>
        <RuleForm
          draft={draft}
          onChange={(next) => {
            setDraft(next);
            setError(null);
          }}
          channels={channels}
          categories={categories}
          customMatch={customMatch}
          onCustomMatch={setCustomMatch}
          error={error}
        />
      </>
    );

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <ActionRow end={end}>
        {tabs}
        <AddButton
          variant="primary"
          disabled={channels.length === 0}
          title={channels.length === 0 ? t("rules.needChannel") : undefined}
          onClick={() => pick("new")}
          label={t("rules.add")}
          compact={isMobile}
        />
      </ActionRow>
      <Pane edge="top" className="flex min-h-0 flex-1">
        <ListDetailLayout
          list={list}
          detail={detail}
          showDetail={selected !== null}
          onBack={() => pick(null)}
          footer={
            selected === null ? undefined : (
              <FormFooter
                onCancel={() => pick(isMobile ? null : current)}
                cancelLabel={t("actions.cancel")}
                onSave={() => void save()}
                saveLabel={t("actions.save")}
                saving={saving}
                dirty={selected !== "new" && dirty}
                onDelete={current ? () => void remove(current) : undefined}
                deleteLabel={t("actions.delete")}
              />
            )
          }
        />
      </Pane>
    </div>
  );
}
