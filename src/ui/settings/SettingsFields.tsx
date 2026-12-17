/**
 * One control per declared settings field type.
 *
 * A plugin supplies data; core draws the form. That is what keeps every
 * plugin's settings page looking like the rest of the app, and what makes a
 * page disappear cleanly when its plugin does.
 */

import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Plus, Trash2 } from "lucide-react";
import { Input } from "@/components/input";
import { Textarea } from "@/components/textarea";
import { Checkbox } from "@/components/checkbox";
import { PasswordInput } from "@/components/password-input";
import { Button } from "@/components/button";
import { RowLabelContext } from "@/components/row-label";
import { FakeSwitch, SettingRow } from "@/components/section-card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/select";
import { pluginKey } from "@/lib/plugin-i18n";
import { DefaultsOnly, HostDefaultBadge } from "@/lib/host-defaults-context";
import { isRedactedSecret, type PluginSettingsField } from "@/api/plugins-api";
import {
  getSettingsComponent,
  useSettingsComponents,
} from "./settings-components";
import { listEntries } from "./settings-fields-util";

export interface SettingsFieldProps {
  pluginId: string;
  field: PluginSettingsField;
  values: Record<string, unknown>;
  setValue: (key: string, value: unknown) => void;
  /** Whether the owning plugin is running. */
  running: boolean;
  /** Message from a rejected save, shown under the control. */
  error?: string;
  disabled?: boolean;
  /** In the host editor, the host default this field is ("pluginId.key"). */
  defaultKey?: string;
}

export function SettingsFieldRow({
  pluginId,
  field,
  values,
  setValue,
  running,
  error,
  disabled = false,
  defaultKey,
}: SettingsFieldProps) {
  const { t } = useTranslation();
  const labelId = useId();
  // A custom component appears once its plugin's frontend has registered it.
  useSettingsComponents();
  const label = (key?: string) => (key ? t(pluginKey(pluginId, key)) : "");

  // A custom field draws its own row: it has no single control to put in the
  // right-hand slot, and often no label of its own either.
  if (field.type === "custom") {
    const Component = getSettingsComponent(pluginId, field.component);
    if (!Component) return null;
    return (
      <Component
        pluginId={pluginId}
        values={values}
        setValue={setValue}
        running={running}
      />
    );
  }

  const value = values[field.key];
  const readOnly = disabled || !running;

  const description = field.descriptionKey ? (
    <>
      {label(field.descriptionKey)}
      {error && <span className="block text-destructive mt-0.5">{error}</span>}
    </>
  ) : error ? (
    <span className="text-destructive">{error}</span>
  ) : undefined;

  const control = (
    <FieldControl
      pluginId={pluginId}
      field={field}
      value={value}
      setValue={setValue}
      readOnly={readOnly}
    />
  );

  // A switch fits beside its label. Anything wider goes underneath, since
  // these rows also render in a narrow sidebar.
  if (field.type === "boolean") {
    return (
      <SettingRow
        label={label(field.labelKey)}
        description={description}
        badge={error ? t("common.error") : undefined}
        defaultKey={defaultKey}
      >
        {control}
      </SettingRow>
    );
  }

  return (
    <DefaultsOnly settingKey={defaultKey ?? ""}>
      <div className="flex flex-col gap-1.5 py-3 border-b border-border last:border-0 min-w-0">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span
            id={labelId}
            data-field-label={label(field.labelKey)}
            className="text-sm font-medium leading-snug"
          >
            {label(field.labelKey)}
          </span>
          {error && (
            <span className="text-[10px] font-bold text-warning border border-warning/40 px-1 shrink-0">
              {t("common.error")}
            </span>
          )}
          {defaultKey && <HostDefaultBadge settingKey={defaultKey} />}
        </div>
        {description && (
          <span className="text-xs text-muted-foreground leading-snug">
            {description}
          </span>
        )}
        <div className="min-w-0">
          <RowLabelContext.Provider value={labelId}>
            {control}
          </RowLabelContext.Provider>
        </div>
      </div>
    </DefaultsOnly>
  );
}

function FieldControl({
  pluginId,
  field,
  value,
  setValue,
  readOnly,
}: {
  pluginId: string;
  field: PluginSettingsField;
  value: unknown;
  setValue: (key: string, value: unknown) => void;
  readOnly: boolean;
}) {
  const { t } = useTranslation();
  const label = (key?: string) => (key ? t(pluginKey(pluginId, key)) : "");
  const placeholder = field.placeholderKey
    ? label(field.placeholderKey)
    : undefined;

  switch (field.type) {
    case "boolean":
      return (
        <FakeSwitch
          checked={value === true}
          disabled={readOnly}
          onChange={(next) => setValue(field.key, next)}
        />
      );

    case "number":
      return (
        <Input
          type="number"
          className="h-8 w-full max-w-40 text-sm"
          disabled={readOnly}
          min={field.min}
          max={field.max}
          placeholder={placeholder}
          value={value === undefined || value === null ? "" : String(value)}
          onChange={(event) =>
            setValue(
              field.key,
              event.target.value === "" ? null : Number(event.target.value),
            )
          }
        />
      );

    case "select":
      return (
        <Select
          disabled={readOnly}
          value={typeof value === "string" ? value : ""}
          onValueChange={(next) => setValue(field.key, next)}
        >
          <SelectTrigger className="h-8 w-full min-w-0 text-sm">
            <SelectValue placeholder={placeholder} />
          </SelectTrigger>
          <SelectContent>
            {(field.options ?? []).map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {label(option.labelKey)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      );

    case "multiselect": {
      const selected = Array.isArray(value) ? (value as string[]) : [];
      return (
        <div className="flex flex-col gap-1.5">
          {(field.options ?? []).map((option) => (
            <label
              key={option.value}
              className="flex items-center gap-2 text-xs text-muted-foreground"
            >
              <Checkbox
                disabled={readOnly}
                checked={selected.includes(option.value)}
                onCheckedChange={(checked) =>
                  setValue(
                    field.key,
                    checked
                      ? [...selected, option.value]
                      : selected.filter((entry) => entry !== option.value),
                  )
                }
              />
              <span>{label(option.labelKey)}</span>
            </label>
          ))}
        </div>
      );
    }

    case "secret":
      return (
        <SecretControl
          field={field}
          value={value}
          setValue={setValue}
          readOnly={readOnly}
          placeholder={placeholder}
        />
      );

    case "list":
      return (
        <ListControl
          pluginId={pluginId}
          field={field}
          value={value}
          setValue={setValue}
          readOnly={readOnly}
          placeholder={placeholder}
        />
      );

    case "textarea":
    case "json":
      return (
        <Textarea
          className="w-full text-sm font-mono min-h-16"
          disabled={readOnly}
          placeholder={placeholder}
          value={
            typeof value === "string"
              ? value
              : value === undefined || value === null
                ? ""
                : JSON.stringify(value, null, 2)
          }
          onChange={(event) => setValue(field.key, event.target.value)}
        />
      );

    default:
      return (
        <Input
          className="h-8 w-full text-sm"
          disabled={readOnly}
          placeholder={placeholder}
          value={typeof value === "string" ? value : ""}
          onChange={(event) => setValue(field.key, event.target.value)}
        />
      );
  }
}

/**
 * One input per entry, each with its own remove button, and an Add button.
 * Blank entries are kept while editing, so Add and Enter can open an empty
 * line; the server drops them on save.
 */
function ListControl({
  pluginId,
  field,
  value,
  setValue,
  readOnly,
  placeholder,
}: {
  pluginId: string;
  field: PluginSettingsField;
  value: unknown;
  setValue: (key: string, value: unknown) => void;
  readOnly: boolean;
  placeholder?: string;
}) {
  const { t } = useTranslation();
  const inputs = useRef<(HTMLInputElement | null)[]>([]);
  const [focusIndex, setFocusIndex] = useState<number | null>(null);
  const stored = listEntries(value);
  // An empty list still shows one line, so the first entry can be typed in.
  const entries = stored.length === 0 ? [""] : stored;
  const full = field.maxItems !== undefined && stored.length >= field.maxItems;
  const addLabel = field.addLabelKey
    ? t(pluginKey(pluginId, field.addLabelKey))
    : t("common.add");

  useEffect(() => {
    if (focusIndex === null) return;
    inputs.current[focusIndex]?.focus();
    setFocusIndex(null);
  }, [focusIndex]);

  const update = (next: string[]) => setValue(field.key, next);
  const add = () => {
    if (full) return;
    update([...entries, ""]);
    setFocusIndex(entries.length);
  };

  return (
    <div className="flex flex-col gap-1.5">
      {entries.map((entry, index) => (
        <div key={index} className="flex items-center gap-1.5 min-w-0">
          <Input
            ref={(element) => {
              inputs.current[index] = element;
            }}
            className="h-8 min-w-0 flex-1 text-sm"
            disabled={readOnly}
            placeholder={placeholder}
            value={entry}
            onChange={(event) =>
              update(
                entries.map((other, i) =>
                  i === index ? event.target.value : other,
                ),
              )
            }
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing) {
                return;
              }
              event.preventDefault();
              if (index < entries.length - 1) {
                inputs.current[index + 1]?.focus();
              } else {
                add();
              }
            }}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            title={t("common.remove")}
            aria-label={t("common.remove")}
            disabled={readOnly || (stored.length === 0 && entry === "")}
            onClick={() => update(entries.filter((_, i) => i !== index))}
            className="text-muted-foreground hover:text-destructive"
          >
            <Trash2 className="size-3.5" />
          </Button>
        </div>
      ))}
      <Button
        type="button"
        variant="outline"
        size="xs"
        className="self-start"
        disabled={readOnly || full}
        onClick={add}
      >
        <Plus className="mr-1 size-3" />
        {addLabel}
      </Button>
    </div>
  );
}

/**
 * A secret is never sent to the browser, so the control shows whether one is
 * stored and offers to replace or clear it. Leaving it untouched sends the
 * redacted marker straight back, which the server reads as "no change".
 */
function SecretControl({
  field,
  value,
  setValue,
  readOnly,
  placeholder,
}: {
  field: PluginSettingsField;
  value: unknown;
  setValue: (key: string, value: unknown) => void;
  readOnly: boolean;
  placeholder?: string;
}) {
  const { t } = useTranslation();
  const redacted = isRedactedSecret(value);
  const stored = redacted && value.set;

  if (redacted) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground">
          {stored ? t("settings.secretSet") : t("settings.secretNotSet")}
        </span>
        <Button
          variant="outline"
          className="text-xs"
          disabled={readOnly}
          onClick={() => setValue(field.key, "")}
        >
          {stored ? t("settings.secretReplace") : t("common.edit")}
        </Button>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2 min-w-0">
      <div className="min-w-0 flex-1">
        <PasswordInput
          className="h-8 w-full text-sm"
          disabled={readOnly}
          placeholder={placeholder}
          value={typeof value === "string" ? value : ""}
          onChange={(event) => setValue(field.key, event.target.value)}
        />
      </div>
      <Button
        variant="ghost"
        className="text-xs"
        disabled={readOnly}
        onClick={() => setValue(field.key, { set: stored })}
      >
        {t("common.cancel")}
      </Button>
    </div>
  );
}
