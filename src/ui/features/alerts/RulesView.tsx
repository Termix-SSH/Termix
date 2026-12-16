import { useCallback, useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import { PlusIcon, ZapIcon } from "@/components/icons";
import { ListDetailLayout } from "@/components/layouts/layouts";
import { FormFooter } from "@/components/list-kit";
import { ListRow } from "@/components/list-row";
import { LoadingState } from "@/components/loading-state";
import { ActionRow, Pane } from "@/components/pane";
import { useConfirm } from "@/components/surface/surface-scope";
import { useIsMobile } from "@/hooks/use-mobile";
import type { AlertRule, ChannelSummary } from "../../../types/alerts/types.js";
import type { AlertsApi, RuleInput } from "./api";
import { RuleForm } from "./RuleForm";

const EMPTY: RuleInput = {
  name: "",
  match: "*",
  minSeverity: "warning",
  channelIds: [],
  enabled: true,
};

function inputOf(rule: AlertRule): RuleInput {
  return {
    name: rule.name,
    match: rule.match,
    minSeverity: rule.minSeverity,
    channelIds: rule.channelIds,
    enabled: rule.enabled,
  };
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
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
      return ruleList;
    } catch (failure) {
      toast.error(errorText(failure));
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

  useEffect(() => {
    void load().then((list) => {
      if (!isMobile && list[0]) pick(list[0]);
    });
  }, [isMobile, load, pick]);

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
      setError(errorText(failure));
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
      toast.error(errorText(failure));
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
      toast.error(errorText(failure));
    }
  };

  const list = loading ? (
    <LoadingState />
  ) : rules.length === 0 ? (
    <EmptyState
      icon={ZapIcon}
      title={channels.length === 0 ? t("rules.needChannel") : t("rules.empty")}
    />
  ) : (
    <div role="listbox" aria-label={t("sections.rules")}>
      {rules.map((rule) => (
        <ListRow
          key={rule.id}
          title={rule.name}
          detail={rule.enabled ? undefined : t("rules.off")}
          selected={rule.id === selected}
          onSelect={() => pick(rule)}
          actions={[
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
    </div>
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
        <Button
          variant="primary"
          disabled={channels.length === 0}
          title={channels.length === 0 ? t("rules.needChannel") : undefined}
          aria-label={isMobile ? t("rules.add") : undefined}
          onClick={() => pick("new")}
        >
          <PlusIcon />
          {!isMobile && t("rules.add")}
        </Button>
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
                dirty={dirty}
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
