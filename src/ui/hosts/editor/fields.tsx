import * as React from "react";
import { useTranslation } from "react-i18next";
import { Button, IconButton } from "@/components/button";
import { Badge } from "@/components/badge";
import { FormRow } from "@/components/form-row";
import { PlusIcon, XIcon } from "@/components/icons";
import { Input } from "@/components/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/select";
import { Switch } from "@/components/switch";
import { DefaultsOnly, HostDefaultBadge } from "@/lib/host-defaults-context";

/** Radix selects can't hold an empty value, so "" travels as this. */
const EMPTY = "__empty__";

export interface ChoiceOption {
  value: string;
  label: string;
}

/** A select over plain string values, where "" is a real choice. */
export function Choice({
  value,
  onChange,
  options,
  label,
  id,
  disabled,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  options: ChoiceOption[];
  label: string;
  id?: string;
  disabled?: boolean;
  placeholder?: string;
}) {
  return (
    <Select
      value={value === "" ? EMPTY : value}
      onValueChange={(next) => onChange(next === EMPTY ? "" : next)}
      disabled={disabled}
    >
      <SelectTrigger id={id} aria-label={label} className="w-full">
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem
            key={option.value || EMPTY}
            value={option.value === "" ? EMPTY : option.value}
          >
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** A label with the host default marker after it. */
export function DefaultLabel({
  label,
  settingKey,
}: {
  label: React.ReactNode;
  settingKey?: string;
}) {
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      {label}
      {settingKey && <HostDefaultBadge settingKey={settingKey} />}
    </span>
  );
}

/** A form row whose value can follow host defaults. */
export function Field({
  label,
  settingKey,
  htmlFor,
  hint,
  error,
  children,
}: {
  label: React.ReactNode;
  settingKey?: string;
  htmlFor?: string;
  hint?: React.ReactNode;
  error?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <DefaultsOnly settingKey={settingKey ?? ""}>
      <FormRow
        label={<DefaultLabel label={label} settingKey={settingKey} />}
        htmlFor={htmlFor}
        hint={hint}
        error={error}
      >
        {children}
      </FormRow>
    </DefaultsOnly>
  );
}

/** An on and off setting: the switch sits where the control goes. */
export function SwitchField({
  label,
  settingKey,
  hint,
  checked,
  onChange,
  disabled,
  warning,
}: {
  label: string;
  settingKey?: string;
  hint?: React.ReactNode;
  checked: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
  /** Short text in the warning color next to the switch, like "Insecure". */
  warning?: string;
}) {
  const id = React.useId();
  return (
    <Field label={label} settingKey={settingKey} htmlFor={id} hint={hint}>
      <span className="flex min-h-control items-center gap-2">
        <Switch
          id={id}
          aria-label={label}
          checked={checked}
          onCheckedChange={onChange}
          disabled={disabled}
        />
        {warning && <span className="text-small text-warning">{warning}</span>}
      </span>
    </Field>
  );
}

/** A number box that hands back a number. */
export function NumberInput({
  value,
  onChange,
  ...props
}: Omit<React.ComponentProps<typeof Input>, "value" | "onChange"> & {
  value: number | string;
  onChange: (value: number) => void;
}) {
  return (
    <Input
      type="number"
      inputMode="numeric"
      value={value}
      onChange={(event) => onChange(Number(event.target.value))}
      {...props}
    />
  );
}

/**
 * A list of small rows the user adds to and removes from: environment
 * variables, port knocks, jump hosts, proxy nodes.
 */
export function RowList<T>({
  items,
  onChange,
  make,
  addLabel,
  empty,
  children,
}: {
  items: T[];
  onChange: (items: T[]) => void;
  make: () => T;
  addLabel: string;
  empty?: string;
  children: (
    item: T,
    update: (patch: Partial<T>) => void,
    index: number,
  ) => React.ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-2">
      {items.length === 0 && empty && (
        <span className="text-small text-fg-dim">{empty}</span>
      )}
      {items.map((item, index) => (
        <div key={index} className="flex min-w-0 items-start gap-2">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            {children(
              item,
              (patch) =>
                onChange(
                  items.map((entry, at) =>
                    at === index ? { ...entry, ...patch } : entry,
                  ),
                ),
              index,
            )}
          </div>
          <IconButton
            label={t("common.remove")}
            onClick={() => onChange(items.filter((_, at) => at !== index))}
          >
            <XIcon />
          </IconButton>
        </div>
      ))}
      <div>
        <Button onClick={() => onChange([...items, make()])}>
          <PlusIcon />
          {addLabel}
        </Button>
      </div>
    </div>
  );
}

/** The column every section of the editor draws its rows in. */
export function SectionBody({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-col gap-4 p-4">{children}</div>;
}

/** Tags as chips, an input that adds on space or Enter, and suggestions. */
export function TagEditor({
  tags,
  onChange,
  input,
  onInput,
  suggestions = [],
  id,
}: {
  tags: string[];
  onChange: (tags: string[]) => void;
  input: string;
  onInput: (value: string) => void;
  suggestions?: string[];
  id?: string;
}) {
  const { t } = useTranslation();
  const ownId = React.useId();
  const inputId = id ?? ownId;
  const typed = input.trim().toLocaleLowerCase();
  const suggested = suggestions.filter(
    (tag) => !tags.includes(tag) && tag.toLocaleLowerCase().includes(typed),
  );
  const addTag = (tag: string) => {
    if (!tags.includes(tag)) onChange([...tags, tag]);
    onInput("");
  };
  return (
    <FormRow label={t("hosts.tags")} htmlFor={inputId}>
      {tags.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {tags.map((tag) => (
            <Badge key={tag} variant="default" className="pr-0">
              {tag}
              <button
                type="button"
                aria-label={t("hostEditor.removeTag", { tag })}
                title={t("common.remove")}
                className="flex size-icon items-center justify-center rounded-pill text-fg-dim hover:text-fg"
                onClick={() => onChange(tags.filter((other) => other !== tag))}
              >
                <XIcon />
              </button>
            </Badge>
          ))}
        </div>
      )}
      <Input
        id={inputId}
        placeholder={t("hosts.addTag")}
        value={input}
        onChange={(event) => onInput(event.target.value)}
        onKeyDown={(event) => {
          if (
            (event.key === " " || event.key === "Enter") &&
            !event.nativeEvent.isComposing &&
            input.trim()
          ) {
            event.preventDefault();
            addTag(input.trim());
          } else if (event.key === "Backspace" && !input && tags.length > 0) {
            onChange(tags.slice(0, -1));
          }
        }}
      />
      {suggested.length > 0 && (
        <div className="flex flex-wrap gap-1" aria-label={t("admin.hostTags")}>
          {suggested.slice(0, 12).map((tag) => (
            <Button
              key={tag}
              variant="ghost"
              size="sm"
              onClick={() => addTag(tag)}
            >
              <PlusIcon />
              {tag}
            </Button>
          ))}
        </div>
      )}
    </FormRow>
  );
}
