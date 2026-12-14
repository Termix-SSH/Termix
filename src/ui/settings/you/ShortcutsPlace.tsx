import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/button";
import { Badge } from "@/components/badge";
import { Input } from "@/components/input";
import { KeyHint } from "@/components/kbd";
import { ListRow } from "@/components/list-row";
import { FormActions, FormRow } from "@/components/form-row";
import { ToolbarSelect } from "@/components/panel-layout";
import { useConfirm } from "@/components/surface/surface-scope";
import { KeyIcon, PencilIcon, PlusIcon, TrashIcon } from "@/components/icons";
import {
  getUserPreferences,
  parseCustomKeybindings,
  saveUserPreferences,
} from "@/api/open-tabs-api";
import {
  useKeybindingActions,
  useKeybindingDefaults,
} from "@/shell/keybinding-registry";
import type {
  CustomKeybinding,
  KeybindingAction,
  KeyCombo,
} from "@/types/keybindings";
import { fixedShortcuts } from "./fixed-shortcuts";
import { Block, Muted, PlaceBody, PlaceLoading, SettingRow } from "../parts";

export function formatCombo(combo: KeyCombo): string {
  const parts: string[] = [];
  if (combo.ctrl) parts.push("Ctrl");
  if (combo.alt) parts.push("Alt");
  if (combo.shift) parts.push("Shift");
  if (combo.meta) parts.push("Cmd");
  parts.push(combo.key.length === 1 ? combo.key.toUpperCase() : combo.key);
  return parts.join(" + ");
}

function newId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `kb-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** An action without the keys an editor cleared, so it saves clean. */
function withoutEmpty(action: KeybindingAction): KeybindingAction {
  const out: KeybindingAction = { type: action.type };
  for (const [key, value] of Object.entries(action)) {
    if (key !== "type" && value !== undefined && value !== null)
      out[key] = value;
  }
  return out;
}

function sameCombo(a: KeyCombo, b: KeyCombo): boolean {
  return (
    a.ctrl === b.ctrl &&
    a.alt === b.alt &&
    a.shift === b.shift &&
    a.meta === b.meta &&
    a.key === b.key
  );
}

interface Draft {
  id: string | null;
  overridesDefaultId?: string;
  combo: KeyCombo | null;
  action: KeybindingAction;
}

/** Records one key press with its modifiers. */
function ComboField({
  combo,
  onChange,
  error,
}: {
  combo: KeyCombo | null;
  onChange: (combo: KeyCombo) => void;
  error?: string | null;
}) {
  const { t } = useTranslation();
  const [recording, setRecording] = React.useState(false);
  return (
    <FormRow
      label={t("settings.shortcuts.keys")}
      htmlFor="shortcut-keys"
      error={error}
    >
      <Input
        id="shortcut-keys"
        data-keybinding-recorder
        readOnly
        className="font-mono"
        value={
          recording
            ? t("settings.shortcuts.recording")
            : combo
              ? formatCombo(combo)
              : ""
        }
        placeholder={t("settings.shortcuts.pressKeys")}
        onFocus={() => setRecording(true)}
        onBlur={() => setRecording(false)}
        onKeyDown={(event) => {
          if (!recording) return;
          event.preventDefault();
          event.stopPropagation();
          if (["Control", "Alt", "Shift", "Meta"].includes(event.key)) return;
          const alnum = /^[a-zA-Z0-9]$/.test(event.key);
          onChange({
            key: alnum ? event.key.toLowerCase() : event.code,
            isCode: !alnum,
            ctrl: event.ctrlKey,
            alt: event.altKey,
            shift: event.shiftKey,
            meta: event.metaKey,
          });
          setRecording(false);
          event.currentTarget.blur();
        }}
      />
    </FormRow>
  );
}

/** Settings > Shortcuts: change the default keys and add your own. */
export default function ShortcutsPlace() {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const actions = useKeybindingActions();
  const defaults = useKeybindingDefaults();
  const [bindings, setBindings] = React.useState<CustomKeybinding[] | null>(
    null,
  );
  const [draft, setDraft] = React.useState<Draft | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const byId = React.useMemo(
    () => new Map(actions.map((action) => [action.id, action])),
    [actions],
  );

  React.useEffect(() => {
    getUserPreferences()
      .then((prefs) =>
        setBindings(parseCustomKeybindings(prefs.customKeybindings)),
      )
      .catch(() => setBindings([]));
  }, []);

  if (!bindings) return <PlaceLoading />;

  const label = (type: string) => {
    const def = byId.get(type);
    return def
      ? t(def.labelKey)
      : t("settings.shortcuts.unavailableAction", { type });
  };

  const persist = async (next: CustomKeybinding[]) => {
    try {
      await saveUserPreferences({ customKeybindings: JSON.stringify(next) });
      setBindings(next);
      window.dispatchEvent(new Event("customKeybindingsChanged"));
      return true;
    } catch {
      toast.error(t("settings.saveFailed"));
      return false;
    }
  };

  const remove = async (id: string, title: string) => {
    if (await confirm({ title }))
      void persist(bindings.filter((b) => b.id !== id));
  };

  const save = async () => {
    if (!draft) return;
    const def = byId.get(draft.action.type);
    if (!draft.combo) return setError(t("settings.shortcuts.keysNeeded"));
    if (!def) return setError(t("settings.shortcuts.actionNeeded"));
    const action = withoutEmpty(draft.action);
    const problem = def.validate?.(action);
    if (problem) return setError(t(problem));
    const now = new Date().toISOString();
    const existing = bindings.find((b) => b.id === draft.id);
    const binding: CustomKeybinding = {
      id: draft.id ?? newId(),
      combo: draft.combo,
      action,
      enabled: true,
      overridesDefaultId: draft.overridesDefaultId,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    const next = existing
      ? bindings.map((b) => (b.id === existing.id ? binding : b))
      : [...bindings, binding];
    if (await persist(next)) {
      setDraft(null);
      setError(null);
    }
  };

  if (draft) {
    const Editor = byId.get(draft.action.type)?.editor;
    const conflict =
      draft.combo &&
      bindings.find(
        (b) =>
          b.id !== draft.id && b.enabled && sameCombo(b.combo, draft.combo!),
      );
    return (
      <PlaceBody>
        <Block
          title={
            draft.id || draft.overridesDefaultId
              ? t("settings.shortcuts.editTitle")
              : t("settings.shortcuts.addTitle")
          }
        >
          <ComboField
            combo={draft.combo}
            onChange={(combo) => setDraft({ ...draft, combo })}
            error={
              error ??
              (conflict
                ? t("settings.shortcuts.conflict", {
                    combo: formatCombo(conflict.combo),
                  })
                : null)
            }
          />
          {!draft.overridesDefaultId && (
            <FormRow label={t("settings.shortcuts.action")}>
              <ToolbarSelect
                value={draft.action.type}
                label={t("settings.shortcuts.action")}
                onChange={(type) => setDraft({ ...draft, action: { type } })}
                options={[
                  ...(draft.action.type && !byId.has(draft.action.type)
                    ? [
                        {
                          value: draft.action.type,
                          label: label(draft.action.type),
                        },
                      ]
                    : []),
                  ...actions.map((action) => ({
                    value: action.id,
                    label: t(action.labelKey),
                  })),
                ]}
              />
            </FormRow>
          )}
          {Editor && (
            <Editor
              action={draft.action}
              onChange={(action) => setDraft({ ...draft, action })}
            />
          )}
          <FormActions>
            <Button variant="primary" onClick={() => void save()}>
              {t("common.save")}
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                setDraft(null);
                setError(null);
              }}
            >
              {t("common.cancel")}
            </Button>
          </FormActions>
        </Block>
      </PlaceBody>
    );
  }

  const custom = bindings.filter((b) => !b.overridesDefaultId);
  return (
    <PlaceBody>
      <Block
        title={t("settings.shortcuts.defaults")}
        description={t("settings.shortcuts.intro")}
      >
        <SettingRow
          id="shortcuts.defaults"
          label={t("settings.shortcuts.defaults")}
          wide
        >
          <div role="listbox" aria-label={t("settings.shortcuts.defaults")}>
            {defaults.map((def) => {
              const override = bindings.find(
                (b) => b.overridesDefaultId === def.id,
              );
              return (
                <ListRow
                  key={def.id}
                  icon={<KeyIcon />}
                  title={t(def.descriptionKey)}
                  detail={formatCombo(override?.combo ?? def.combo)}
                  end={
                    override && (
                      <Badge variant="accent">
                        {t("settings.shortcuts.changed")}
                      </Badge>
                    )
                  }
                  onOpen={() =>
                    setDraft({
                      id: override?.id ?? null,
                      overridesDefaultId: def.id,
                      combo: override?.combo ?? def.combo,
                      action: override?.action ?? { type: def.id },
                    })
                  }
                  actions={[
                    {
                      id: "edit",
                      label: t("settings.shortcuts.change"),
                      icon: <PencilIcon />,
                      onSelect: () =>
                        setDraft({
                          id: override?.id ?? null,
                          overridesDefaultId: def.id,
                          combo: override?.combo ?? def.combo,
                          action: override?.action ?? { type: def.id },
                        }),
                    },
                    ...(override
                      ? [
                          {
                            id: "reset",
                            label: t("settings.shortcuts.reset"),
                            icon: <TrashIcon />,
                            onSelect: () =>
                              void remove(
                                override.id,
                                t("settings.shortcuts.resetConfirm"),
                              ),
                          },
                        ]
                      : []),
                  ]}
                />
              );
            })}
          </div>
        </SettingRow>
      </Block>
      <Block
        title={t("settings.shortcuts.custom")}
        actions={
          <Button
            onClick={() =>
              setDraft({
                id: null,
                combo: null,
                action: { type: actions[0]?.id ?? "" },
              })
            }
          >
            <PlusIcon />
            {t("settings.shortcuts.add")}
          </Button>
        }
      >
        <SettingRow
          id="shortcuts.custom"
          label={t("settings.shortcuts.custom")}
          wide
        >
          {custom.length ? (
            <div role="listbox" aria-label={t("settings.shortcuts.custom")}>
              {custom.map((binding) => {
                const Summary = byId.get(binding.action.type)?.summary;
                return (
                  <ListRow
                    key={binding.id}
                    icon={<KeyIcon />}
                    title={
                      <>
                        {label(binding.action.type)}
                        {Summary && (
                          <>
                            {" "}
                            <Summary
                              action={binding.action}
                              onChange={() => {}}
                            />
                          </>
                        )}
                      </>
                    }
                    detail={formatCombo(binding.combo)}
                    onOpen={() =>
                      setDraft({
                        id: binding.id,
                        combo: binding.combo,
                        action: { ...binding.action },
                      })
                    }
                    actions={[
                      {
                        id: "edit",
                        label: t("settings.shortcuts.change"),
                        icon: <PencilIcon />,
                        onSelect: () =>
                          setDraft({
                            id: binding.id,
                            combo: binding.combo,
                            action: { ...binding.action },
                          }),
                      },
                      {
                        id: "delete",
                        label: t("common.delete"),
                        icon: <TrashIcon />,
                        danger: true,
                        onSelect: () =>
                          void remove(
                            binding.id,
                            t("settings.shortcuts.deleteConfirm"),
                          ),
                      },
                    ]}
                  />
                );
              })}
            </div>
          ) : (
            <Muted>{t("settings.shortcuts.noCustom")}</Muted>
          )}
          {bindings.length > 0 && (
            <div>
              <Button
                variant="ghost"
                onClick={async () => {
                  const ok = await confirm({
                    title: t("settings.shortcuts.resetAllConfirm"),
                    confirmLabel: t("settings.shortcuts.resetAll"),
                  });
                  if (ok) void persist([]);
                }}
              >
                {t("settings.shortcuts.resetAll")}
              </Button>
            </div>
          )}
        </SettingRow>
      </Block>
      <Block title={t("settings.shortcuts.fixed")}>
        <SettingRow
          id="shortcuts.fixed"
          label={t("settings.shortcuts.fixed")}
          wide
        >
          {fixedShortcuts().map(({ keys, labelKey }) => (
            <div
              key={labelKey}
              className="flex h-row items-center justify-between gap-2 text-normal text-fg"
            >
              <span className="min-w-0 truncate">
                {t(`settings.shortcuts.fixedList.${labelKey}`)}
              </span>
              <KeyHint keys={keys} />
            </div>
          ))}
        </SettingRow>
      </Block>
    </PlaceBody>
  );
}
