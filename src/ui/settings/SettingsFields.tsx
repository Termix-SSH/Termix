/* eslint-disable a11y/control-name -- the SettingRow around FieldControl names the control */
/**
 * One control per declared settings field type.
 *
 * A plugin supplies data; core draws the form. That is what keeps every
 * plugin's settings page looking like the rest of the app, and what makes a
 * page disappear cleanly when its plugin does.
 */

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { PlusIcon, TrashIcon } from "@/components/icons";
import { Input } from "@/components/input";
import { Textarea } from "@/components/textarea";
import { Checkbox } from "@/components/checkbox";
import { PasswordInput } from "@/components/password-input";
import { Button } from "@/components/button";
import { FakeSwitch, SettingRow } from "@/components/section-card";
import { Select } from "@/components/select";
import { pluginKey } from "@/lib/plugin-i18n";
import { isRedactedSecret, type PluginSettingsField } from "@/api/plugins-api";
import {
  getSettingsComponent,
  useSettingsComponents,
} from "@/registry/settings-components";
import { listEntries } from "./settings-fields-util";

interface SettingsFieldProps {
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
      {error && <span className="block text-error mt-0">{error}</span>}
    </>
  ) : error ? (
    <span className="text-error">{error}</span>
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

  // The shared row puts the label in a column and drops it on top when the
  // container is narrow, like a sidebar.
  return (
    <SettingRow
      label={label(field.labelKey)}
      description={description}
      badge={error ? t("common.error") : undefined}
      defaultKey={defaultKey}
    >
      {field.type === "boolean" ? (
        control
      ) : (
        <div className="min-w-0 flex-1">{control}</div>
      )}
    </SettingRow>
  );
}

export function FieldControl({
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
          className="h-control w-full max-w-form-label text-normal"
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
          placeholder={placeholder}
          options={(field.options ?? []).map((option) => ({
            value: option.value,
            label: label(option.labelKey),
          }))}
        />
      );

    case "multiselect": {
      const selected = Array.isArray(value) ? (value as string[]) : [];
      return (
        <div className="flex flex-col gap-1">
          {(field.options ?? []).map((option) => (
            <label
              key={option.value}
              className="flex items-center gap-2 text-small text-fg-dim"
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
          className="w-full text-normal font-mono min-h-compact-list"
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
          className="h-control w-full text-normal"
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
    <div className="flex flex-col gap-2">
      {entries.map((entry, index) => (
        <div key={index} className="flex items-center gap-2 min-w-0">
          <Input
            ref={(element) => {
              inputs.current[index] = element;
            }}
            className="min-w-0 flex-1"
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
            <TrashIcon />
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
        <PlusIcon />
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
        <span className="text-small text-fg-dim">
          {stored ? t("settings.secretSet") : t("settings.secretNotSet")}
        </span>
        <Button
          variant="outline"
          className="text-small"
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
          className="h-control w-full text-normal"
          disabled={readOnly}
          placeholder={placeholder}
          value={typeof value === "string" ? value : ""}
          onChange={(event) => setValue(field.key, event.target.value)}
        />
      </div>
      <Button
        variant="ghost"
        className="text-small"
        disabled={readOnly}
        onClick={() => setValue(field.key, { set: stored })}
      >
        {t("common.cancel")}
      </Button>
    </div>
  );
}
