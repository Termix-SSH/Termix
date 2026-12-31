import type { Draft } from "@/features/alerts/channel-fields";
import { useEffect, useState } from "react";
import { useTranslation } from "@/app-api";
import type {
  ChannelType,
  SummarySettings,
  WeeklyWindow,
} from "../../../types/alerts/types.js";
import type { AlertsApi } from "./api";
import { EMPTY, configFrom, draftFrom } from "./channel-config";

export interface ChannelDraftState extends Draft {
  enabled: boolean;
  quiet: WeeklyWindow | null;
  summary: SummarySettings | null;
}

const FRESH: ChannelDraftState = {
  ...EMPTY,
  enabled: true,
  quiet: null,
  summary: null,
};

/**
 * The form state of one channel. Saved secrets never come back from the
 * server, so their fields start empty and empty keeps them.
 */
export function useChannelDraft(api: AlertsApi, channelId: number | "new") {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<ChannelDraftState>(FRESH);
  const [initial, setInitial] = useState("");
  const [saved, setSaved] = useState<{ fields: string[]; urlHint: string }>({
    fields: [],
    urlHint: "",
  });
  const [savedType, setSavedType] = useState<ChannelType | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setError(null);
    if (channelId === "new") {
      setDraft(FRESH);
      setInitial(JSON.stringify(FRESH));
      setSaved({ fields: [], urlHint: "" });
      setSavedType(null);
      return;
    }
    let live = true;
    api
      .channel(channelId)
      .then((channel) => {
        if (!live) return;
        const loaded = {
          ...draftFrom(channel),
          enabled: channel.enabled,
          quiet: channel.quiet ?? null,
          summary: channel.summary ?? null,
        };
        setDraft(loaded);
        setInitial(JSON.stringify(loaded));
        setSaved({
          fields: channel.saved ?? [],
          urlHint: channel.hints?.url ?? "",
        });
        setSavedType(channel.type);
      })
      .catch((failure) => {
        if (live)
          setError(
            failure instanceof Error ? failure.message : String(failure),
          );
      });
    return () => {
      live = false;
    };
  }, [api, channelId]);

  const set = <K extends keyof ChannelDraftState>(
    key: K,
    value: ChannelDraftState[K],
  ) => {
    setDraft((current) => ({ ...current, [key]: value }));
    setError(null);
  };

  const pickType = (type: ChannelType) =>
    setDraft((current) => ({
      ...current,
      type,
      url:
        type === "ntfy" && !current.url
          ? "https://ntfy.sh"
          : type !== "ntfy" && current.url === "https://ntfy.sh"
            ? ""
            : current.url,
    }));

  /** The placeholder for a field that has a saved value. */
  const keep = (field: string, fallback: string) =>
    saved.fields.includes(field) && draft.type === savedType
      ? field === "url" && saved.urlHint
        ? t("channels.savedUrl", { origin: saved.urlHint })
        : t("channels.savedKeep")
      : fallback;

  /** Saves and returns the channel id, or null when it failed. */
  const save = async (): Promise<number | null> => {
    if (!draft.name.trim()) {
      setError(t("channels.nameRequired"));
      return null;
    }
    setSaving(true);
    try {
      const input = {
        name: draft.name.trim(),
        type: draft.type,
        config: configFrom(draft),
        enabled: draft.enabled,
        quiet: draft.quiet,
        summary: draft.summary,
      };
      const result =
        channelId === "new"
          ? await api.createChannel(input)
          : await api.updateChannel(channelId, input);
      setInitial(JSON.stringify(draft));
      return result.id;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
      return null;
    } finally {
      setSaving(false);
    }
  };

  return {
    draft,
    set,
    pickType,
    keep,
    save,
    saving,
    error,
    dirty: channelId === "new" || JSON.stringify(draft) !== initial,
  };
}
