import { useEffect, useId, useRef, useState } from "react";
import { Button, IconButton } from "@/components/button";
import { Checkbox } from "@/components/checkbox";
import { EmptyState } from "@/components/empty-state";
import { List, ListRow } from "@/components/list";
import { FormFooter } from "@/components/form-row";
import { InlineView } from "@/components/surface/surface-scope";
import { useConfirm } from "@/components/surface/surface-hooks.js";
import { Select } from "@/components/select";
import { SearchBox } from "@/components/search-box";
import { SectionCard, SettingRow } from "@/components/section-card";
import { Input } from "@/components/input";
import { CopyIcon, TrashIcon } from "@/components/icons";
import { useTranslation } from "@/app-api";
import { useHostMetricsApi } from "./host-metrics-api";
import { extractError } from "./cards/managers/useManagerData";
import {
  MAX_TEMPLATE_HOSTS,
  type LayoutTemplate,
  type LayoutTemplateHost,
  type LayoutTemplateApplyResult,
} from "../../../types/host-metrics/layout-templates.js";

export function LayoutTemplates({
  layout,
  cardLabel,
  onClose,
  onApply,
}: {
  layout: import("../../../types/host-metrics/host-metrics.js").HostMetricsLayout;
  cardLabel: (id: string) => string;
  onClose: () => void;
  onApply: (
    template: LayoutTemplate,
    hostIds: number[],
  ) => Promise<LayoutTemplateApplyResult[]>;
}) {
  const api = useHostMetricsApi();
  const fieldId = useId();
  const { t } = useTranslation();
  const confirm = useConfirm();
  const alive = useRef(false);
  const pending = useRef(false);
  const [templates, setTemplates] = useState<LayoutTemplate[]>([]);
  const [hosts, setHosts] = useState<LayoutTemplateHost[]>([]);
  const [selected, setSelected] = useState<number[]>([]);
  const [templateId, setTemplateId] = useState("");
  const [name, setName] = useState("");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [results, setResults] = useState<LayoutTemplateApplyResult[] | null>(
    null,
  );
  const template = templates.find((item) => String(item.id) === templateId);
  const shown = hosts.filter((host) =>
    `${host.name} ${host.folder ?? ""}`
      .toLowerCase()
      .includes(query.toLowerCase()),
  );
  const text = (key: string, values?: Record<string, string | number>) =>
    t(`hostMetrics.layoutTemplates.${key}`, values);
  const explain = (code: string) =>
    [
      "invalid_id",
      "invalid_template",
      "invalid_hosts",
      "template_not_found",
      "access_denied",
      "save_failed",
    ].includes(code)
      ? text(`errors.${code}`)
      : code;

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const [saved, eligible] = await Promise.all([
        api.getLayoutTemplates(),
        api.getLayoutTemplateHosts(),
      ]);
      if (!alive.current) return;
      setTemplates(saved);
      setHosts(eligible);
      setSelected((previous) =>
        previous.filter((id) => eligible.some((host) => host.id === id)),
      );
    } catch (err) {
      if (alive.current) {
        setHosts([]);
        setSelected([]);
        setError(explain(extractError(err, t).message));
      }
    } finally {
      if (alive.current) setLoading(false);
    }
  };
  useEffect(() => {
    alive.current = true;
    void load();
    return () => {
      alive.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loads once when opened
  }, []);

  const run = async (action: () => Promise<void>) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (err) {
      if (alive.current) setError(explain(extractError(err, t).message));
    } finally {
      pending.current = false;
      if (alive.current) setBusy(false);
    }
  };
  const create = () =>
    run(async () => {
      const saved = await api.createLayoutTemplate({
        name: name.trim(),
        layout,
      });
      if (!alive.current) return;
      setTemplates((previous) => [...previous, saved]);
      setTemplateId(String(saved.id));
      setName("");
      setResults(null);
    });
  const remove = () =>
    run(async () => {
      if (
        !template ||
        !(await confirm({
          title: text("deleteTitle"),
          description: text("deleteDescription", { name: template.name }),
          confirmLabel: text("delete"),
        }))
      )
        return;
      if (!alive.current) return;
      await api.deleteLayoutTemplate(template.id);
      if (!alive.current) return;
      setTemplates((previous) =>
        previous.filter((item) => item.id !== template.id),
      );
      setTemplateId("");
      setResults(null);
    });
  const apply = () =>
    run(async () => {
      if (!template || !selected.length) return;
      if (
        !(await confirm({
          title: text("applyTitle", { count: selected.length }),
          description: (
            <div className="space-y-2">
              <p>
                {text("applyDescription", {
                  name: template.name,
                  count: template.layout.slots.length,
                })}
              </p>
              <ul className="max-h-form-label overflow-auto text-small">
                {hosts
                  .filter((host) => selected.includes(host.id))
                  .map((host) => (
                    <li key={host.id}>
                      {host.name}
                      {host.folder ? ` (${host.folder})` : ""}
                    </li>
                  ))}
              </ul>
            </div>
          ),
          confirmLabel: text("apply"),
          destructive: true,
        }))
      )
        return;
      if (!alive.current) return;
      const applied = await onApply(template, selected);
      if (!alive.current) return;
      setResults(applied);
      setSelected(
        applied.filter((result) => result.error).map((result) => result.hostId),
      );
    });
  const toggle = (id: number) => {
    setResults(null);
    setSelected((previous) =>
      previous.includes(id)
        ? previous.filter((value) => value !== id)
        : previous.length < MAX_TEMPLATE_HOSTS
          ? [...previous, id]
          : previous,
    );
  };

  return (
    <InlineView
      open
      onOpenChange={(open) => {
        if (!open && !pending.current) onClose();
      }}
      onBeforeClose={() => !pending.current}
      title={text("title")}
      icon={<CopyIcon className="size-4" />}
      footer={
        <FormFooter
          onCancel={busy ? undefined : onClose}
          cancelLabel={t("common.cancel")}
          onSave={apply}
          saveLabel={text("apply")}
          saving={busy}
          disabled={loading || !template || selected.length === 0}
          status={text("selected", {
            count: selected.length,
            max: MAX_TEMPLATE_HOSTS,
          })}
        />
      }
    >
      {error && (
        <div role="alert" className="text-small text-error">
          {error}
          {loading ? null : (
            <Button variant="ghost" size="xs" disabled={busy} onClick={load}>
              {text("retry")}
            </Button>
          )}
        </div>
      )}
      {loading ? (
        <p role="status" className="text-small text-fg-dim">
          {text("loading")}
        </p>
      ) : (
        <>
          <SectionCard
            title={text("saveSection")}
            actions={
              <Button
                variant="outline"
                size="sm"
                disabled={busy || !name.trim() || name.trim().length > 100}
                onClick={create}
              >
                {text("create")}
              </Button>
            }
          >
            <SettingRow
              label={text("name")}
              description={text("createHint", { count: layout.slots.length })}
            >
              <Input
                id={`${fieldId}-name`}
                aria-label={text("name")}
                value={name}
                onChange={(event) => setName(event.target.value)}
                disabled={busy}
                maxLength={100}
              />
            </SettingRow>
          </SectionCard>
          <SectionCard
            title={text("applySection")}
            actions={
              <IconButton
                disabled={busy || !template}
                label={text("deleteTitle")}
                onClick={remove}
              >
                <TrashIcon className="size-icon" />
              </IconButton>
            }
          >
            <SettingRow label={text("template")}>
              <Select
                id={`${fieldId}-template`}
                aria-label={text("template")}
                value={templateId}
                disabled={busy || !templates.length}
                onChange={(event) => {
                  setTemplateId(event.target.value);
                  setResults(null);
                }}
              >
                <option value="">{text("choose")}</option>
                {templates.map((item) => (
                  <option key={item.id} value={String(item.id)}>
                    {item.name}
                  </option>
                ))}
              </Select>
            </SettingRow>
            {!templates.length && (
              <EmptyState title={text("empty")} hint={text("emptyHint")} />
            )}
            {template && (
              <section
                aria-label={text("preview")}
                className="flex flex-col gap-2"
              >
                <p className="text-small text-fg-dim">
                  {text("previewHint", {
                    count: template.layout.slots.length,
                  })}
                </p>
                <List>
                  {[...template.layout.slots]
                    .sort((a, b) => a.order - b.order)
                    .map((slot) => (
                      <ListRow
                        key={slot.id}
                        title={cardLabel(slot.id)}
                        detail={[
                          text("dimensions", {
                            width:
                              slot.w != null
                                ? text("span", { count: slot.w })
                                : text("legacySpan", { count: slot.colSpan }),
                            height:
                              slot.height != null
                                ? String(slot.height)
                                : text("auto"),
                          }),
                          ...Object.entries(slot.settings ?? {}).map(
                            ([key, value]) =>
                              `${t(`hostMetrics.cardSettings.${key}`)}: ${
                                typeof value === "boolean"
                                  ? text(value ? "on" : "off")
                                  : t(`hostMetrics.cardSettings.${value}`)
                              }`,
                          ),
                        ].join(" | ")}
                      />
                    ))}
                </List>
              </section>
            )}
          </SectionCard>
          <SectionCard
            title={text("hostsSection")}
            actions={
              <>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={
                    busy ||
                    !shown.length ||
                    new Set([...selected, ...shown.map((host) => host.id)])
                      .size > MAX_TEMPLATE_HOSTS
                  }
                  onClick={() => {
                    setSelected((previous) => [
                      ...new Set([
                        ...previous,
                        ...shown.map((host) => host.id),
                      ]),
                    ]);
                    setResults(null);
                  }}
                >
                  {text("selectShown")}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy || !selected.length}
                  onClick={() => {
                    setSelected([]);
                    setResults(null);
                  }}
                >
                  {text("clear")}
                </Button>
              </>
            }
          >
            <SearchBox
              id={`${fieldId}-search`}
              value={query}
              onChange={setQuery}
              placeholder={text("search")}
              disabled={busy}
            />
            <List
              className="max-h-sidebar overflow-auto"
              empty={<EmptyState title={text("noHosts")} />}
            >
              {shown.map((host) => (
                <ListRow
                  key={host.id}
                  title={
                    <label htmlFor={`${fieldId}-host-${host.id}`}>
                      {host.name}
                    </label>
                  }
                  detail={host.folder}
                  leading={
                    <div className="flex shrink-0 items-center ps-2">
                      <Checkbox
                        id={`${fieldId}-host-${host.id}`}
                        aria-label={text("selectHost", { name: host.name })}
                        checked={selected.includes(host.id)}
                        disabled={
                          busy ||
                          (!selected.includes(host.id) &&
                            selected.length >= MAX_TEMPLATE_HOSTS)
                        }
                        onCheckedChange={() => toggle(host.id)}
                      />
                    </div>
                  }
                />
              ))}
            </List>
            <p className="text-small text-fg-dim">{text("behavior")}</p>
          </SectionCard>
          {results && (
            <SectionCard title={text("results")}>
              <section
                aria-label={text("results")}
                className="flex flex-col gap-2"
              >
                <p role="status" className="text-small">
                  {text("summary", {
                    success: results.filter((result) => !result.error).length,
                    failed: results.filter((result) => result.error).length,
                  })}
                </p>
                <List>
                  {results.map((result) => (
                    <ListRow
                      key={result.hostId}
                      title={
                        hosts.find((host) => host.id === result.hostId)?.name ??
                        String(result.hostId)
                      }
                      tone={result.error ? "destructive" : "muted"}
                      detail={
                        result.error
                          ? explain(result.error) === result.error
                            ? text("failed")
                            : explain(result.error)
                          : text("result")
                      }
                    />
                  ))}
                </List>
              </section>
            </SectionCard>
          )}
        </>
      )}
    </InlineView>
  );
}
