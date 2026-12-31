import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  getPluginAdminSettings,
  getPluginUserSettings,
  updatePluginAdminSettings,
  updatePluginUserSettings,
  PluginSettingsValidationError,
  type PluginSettingsErrors,
  type PluginSettingsField,
  type PluginSummary,
} from "@/api/plugins-api";
import type { DocsPage } from "@/lib/docs";
import { DocsLink } from "@/components/docs-link";
import { pluginKey } from "@/lib/plugin-i18n";
import { FieldControl } from "./SettingsFields";
import {
  getSettingsComponent,
  useSettingsComponents,
} from "@/registry/settings-components";
import { isFieldShown } from "./settings-fields-util";
import { Advanced, Block, Muted, PlaceLoading, SettingRow } from "./parts";
import { anchorOf } from "./places";

/** Saves a text change once typing stops for this long. */
const TYPING_PAUSE_MS = 700;

const AT_ONCE = new Set(["boolean", "select", "multiselect"]);

export interface ExtraRows {
  plain?: React.ReactNode;
  advanced?: React.ReactNode;
}

type Values = Record<string, unknown>;

/**
 * One feature's values, saved on their own as they change. Only what changed
 * is sent, so a value the server refuses does not stop the next save.
 */
function usePluginValues(pluginId: string, scope: "user" | "admin") {
  const { t } = useTranslation();
  const [values, setValues] = React.useState<Values | null>(null);
  const [loadFailed, setLoadFailed] = React.useState(false);
  const [errors, setErrors] = React.useState<PluginSettingsErrors>({});
  const timer = React.useRef<number>(0);
  const queue = React.useRef(Promise.resolve());
  const latest = React.useRef<Values>({});
  const saved = React.useRef<Values>({});
  /** Changed and not sent yet, and whether a refusal puts the old value back. */
  const pending = React.useRef(new Map<string, boolean>());
  React.useEffect(() => {
    let alive = true;
    setLoadFailed(false);
    (scope === "admin"
      ? getPluginAdminSettings(pluginId)
      : getPluginUserSettings(pluginId)
    )
      .then((loaded) => {
        if (!alive) return;
        latest.current = loaded;
        saved.current = loaded;
        setValues(loaded);
      })
      .catch(() => {
        if (alive) setLoadFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [pluginId, scope, t]);

  const save = React.useCallback(() => {
    timer.current = 0;
    const changed = [...pending.current];
    if (!changed.length) return;
    pending.current.clear();
    const keys = changed.map(([key]) => key);
    const sent = Object.fromEntries(
      keys.map((key) => [key, latest.current[key]]),
    );
    /** A key changed again since keeps the newer value. */
    const show = (from: Values, only: string[]) => {
      const next = { ...latest.current };
      for (const key of only)
        if (!pending.current.has(key)) next[key] = from[key];
      latest.current = next;
      setValues(next);
    };
    queue.current = queue.current.then(async () => {
      try {
        const update =
          scope === "admin"
            ? updatePluginAdminSettings
            : updatePluginUserSettings;
        const answer = await update(pluginId, sent);
        saved.current = { ...saved.current, ...sent, ...answer };
        show(saved.current, Object.keys(answer));
        setErrors((before) =>
          Object.fromEntries(
            Object.entries(before).filter(([key]) => !keys.includes(key)),
          ),
        );
      } catch (error) {
        const refused = error instanceof PluginSettingsValidationError;
        show(
          saved.current,
          changed.filter(([, atOnce]) => atOnce).map(([key]) => key),
        );
        if (refused) {
          setErrors((before) => ({ ...before, ...error.errors }));
          return;
        }
        // The next save tries the typed ones again.
        for (const [key, atOnce] of changed)
          if (!atOnce && !pending.current.has(key))
            pending.current.set(key, false);
        toast.error(t("settings.saveFailed"));
      }
    });
  }, [pluginId, scope, t]);

  React.useEffect(
    () => () => {
      if (timer.current) {
        window.clearTimeout(timer.current);
        save();
      }
    },
    [save],
  );

  const setValue =
    (field: PluginSettingsField | undefined, key: string) =>
    (value: unknown) => {
      const now = field ? AT_ONCE.has(field.type) : false;
      latest.current = { ...latest.current, [key]: value };
      setValues(latest.current);
      pending.current.set(key, now);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(
        () => void save(),
        now ? 0 : TYPING_PAUSE_MS,
      );
    };

  return { values, loadFailed, errors, setValue };
}

/** The advanced rows, folded away only when something is left above them. */
function MoreRows({
  folded,
  extra,
  rows,
}: {
  folded: boolean;
  extra: React.ReactNode;
  rows: React.ReactNode[];
}) {
  if (!rows.length && !extra) return null;
  const all = (
    <>
      {extra}
      {rows}
    </>
  );
  return folded ? <Advanced>{all}</Advanced> : all;
}

/**
 * A feature's manifest settings as setting rows. Each change saves on its
 * own: switches and choices at once, typed values when typing stops.
 */
export function FeatureFields({
  plugin,
  scope,
  help,
  advanced = [],
  only,
  extra,
  title,
}: {
  plugin: PluginSummary;
  scope: "user" | "admin";
  help?: DocsPage;
  advanced?: string[];
  /** Shows only these keys, for a feature split over two blocks. */
  only?: string[];
  /** Core's own rows that belong in this block. */
  extra?: ExtraRows;
  title?: React.ReactNode;
}) {
  const { t } = useTranslation();
  useSettingsComponents();
  const [locked, setLocked] = React.useState<Record<string, unknown>>({});
  const lockValue = React.useCallback(
    (key: string, value: unknown) =>
      setLocked((current) => ({ ...current, [key]: value })),
    [],
  );
  const running = plugin.enabled && plugin.state !== "failed";
  const { values, loadFailed, errors, setValue } = usePluginValues(
    plugin.id,
    scope,
  );

  const fields = (
    (plugin.contributes?.settings?.[scope] ?? []) as PluginSettingsField[]
  ).filter((field) => !only || only.includes(field.key));
  const heading = {
    title: title ?? plugin.name,
    actions: help && <DocsLink core={help} />,
  };
  if (loadFailed || !values)
    return (
      <Block {...heading}>
        {loadFailed ? (
          <Muted>{t("settings.pluginSettingsLoadFailed")}</Muted>
        ) : (
          <PlaceLoading />
        )}
        {extra?.plain}
        {extra?.advanced && <Advanced>{extra.advanced}</Advanced>}
      </Block>
    );

  const label = (key?: string) => (key ? t(pluginKey(plugin.id, key)) : "");
  const fieldId = (key: string) =>
    plugin.builtIn ? `${plugin.id}:${key}` : `${plugin.id}:${scope}:${key}`;
  const row = (field: PluginSettingsField) => {
    const id = fieldId(field.key);
    if (field.type === "custom") {
      const Component = getSettingsComponent(plugin.id, field.component);
      if (!Component) return null;
      return (
        <div key={field.key} id={anchorOf(id)} data-setting={id}>
          <Component
            pluginId={plugin.id}
            values={values}
            setValue={(key, value) =>
              setValue(
                fields.find((entry) => entry.key === key),
                key,
              )(value)
            }
            lockValue={lockValue}
            running={running}
          />
        </div>
      );
    }
    return (
      <SettingRow
        key={field.key}
        id={id}
        label={label(field.labelKey)}
        hint={field.descriptionKey ? label(field.descriptionKey) : undefined}
        error={errors[field.key]}
        wide={field.type === "textarea" || field.type === "json"}
      >
        <FieldControl
          pluginId={plugin.id}
          field={field}
          value={field.key in locked ? locked[field.key] : values[field.key]}
          setValue={(key, value) => setValue(field, key)(value)}
          readOnly={!running || field.key in locked}
        />
      </SettingRow>
    );
  };

  const shown = fields.filter((field) => isFieldShown(field, values));
  const plain = shown.filter((field) => !advanced.includes(field.key));
  const more = shown.filter((field) => advanced.includes(field.key));
  if (!shown.length && !extra) return null;

  return (
    <Block {...heading}>
      {!running && (
        <Muted>{t("settings.featureUnavailable", { name: plugin.name })}</Muted>
      )}
      {fields
        .filter(
          (field) =>
            !field.hidden && field.requires && !isFieldShown(field, values),
        )
        .map((field) => (
          <span
            hidden
            key={field.key}
            data-setting={fieldId(field.key)}
            data-requires={fieldId(field.requires!)}
          />
        ))}
      {plain.map(row)}
      {extra?.plain}
      <MoreRows
        folded={plain.length > 0 || !!extra?.plain}
        extra={extra?.advanced}
        rows={more.map(row)}
      />
    </Block>
  );
}
