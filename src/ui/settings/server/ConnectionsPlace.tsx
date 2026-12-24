import "@/i18n/parts/admin";
import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Badge } from "@/components/badge";
import { Button } from "@/components/button";
import { XIcon } from "@/components/icons";
import { Input } from "@/components/input";
import { getHostTags, saveHostTags } from "@/api/host-tags-api";
import { PlaceFields } from "../PlaceFields";
import { Block, PlaceBody, SettingRow } from "../parts";

/** Tags offered to everyone when they tag a host. */
export function HostTags() {
  const { t } = useTranslation();
  const [tags, setTags] = React.useState<string[] | null>(null);
  const [input, setInput] = React.useState("");

  React.useEffect(() => {
    getHostTags()
      .then(setTags)
      .catch(() => {
        setTags([]);
        toast.error(t("admin.hostTagsError"));
      });
  }, [t]);

  const save = async (next: string[]) => {
    const before = tags ?? [];
    setTags(next);
    try {
      setTags(await saveHostTags(next));
      window.dispatchEvent(new Event("termix:host-tags-changed"));
    } catch {
      setTags(before);
      toast.error(t("admin.hostTagsError"));
    }
  };
  const add = (raw: string) => {
    const tag = raw.trim();
    setInput("");
    if (!tag || !tags || tags.includes(tag)) return;
    void save([...tags, tag]);
  };

  return (
    <SettingRow
      id="connections.hostTags"
      label={t("admin.hostTags")}
      hint={t("admin.hostTagsDesc")}
    >
      {!!tags?.length && (
        <div className="flex flex-wrap gap-1">
          {tags.map((tag) => (
            <Badge key={tag} variant="default">
              {tag}
              <button
                type="button"
                aria-label={t("common.remove")}
                title={t("common.remove")}
                className="text-fg-dim hover:text-fg"
                onClick={() => void save(tags.filter((other) => other !== tag))}
              >
                <XIcon />
              </button>
            </Badge>
          ))}
        </div>
      )}
      <Input
        aria-label={t("admin.hostTags")}
        placeholder={t("hosts.addTag")}
        disabled={!tags}
        value={input}
        onChange={(event) => setInput(event.target.value)}
        onBlur={() => add(input)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if ((event.key === " " || event.key === "Enter") && input.trim()) {
            event.preventDefault();
            add(input);
          } else if (event.key === "Backspace" && !input && tags?.length) {
            void save(tags.slice(0, -1));
          }
        }}
      />
    </SettingRow>
  );
}

/** Settings > Connections: host defaults, tags and how each tool connects. */
export default function ConnectionsPlace() {
  const { t } = useTranslation();
  return (
    <PlaceBody>
      <Block title={t("settings.place.connections")}>
        <SettingRow
          id="connections.hostDefaults"
          label={t("settings.connections.hostDefaults")}
          hint={t("settings.connections.hostDefaultsHint")}
        >
          <Button
            onClick={() =>
              window.dispatchEvent(
                new CustomEvent("termix:open-host-defaults", {
                  detail: { level: "admin" },
                }),
              )
            }
          >
            {t("hostDefaults.editServerDefaults")}
          </Button>
        </SettingRow>
        <HostTags />
      </Block>
      <PlaceFields place="connections" />
    </PlaceBody>
  );
}
