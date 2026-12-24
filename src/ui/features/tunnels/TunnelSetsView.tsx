import { useState } from "react";
import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { FormRow, SectionHeading } from "@/components/form-row";
import { Input } from "@/components/input";
import { ListRow } from "@/components/list";
import { InlineView } from "@/components/surface/surface-scope";
import { useConfirm } from "@/components/surface/surface-hooks";
import type { C2STunnelPreset } from "../../../types/tunnels/types";
import type { ClientTunnels } from "./use-client-tunnels";

/** Saved copies of this computer's tunnel list: save, load, rename, delete. */
export function TunnelSetsView({
  client,
  onClose,
}: {
  client: ClientTunnels;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const [name, setName] = useState(client.defaultSetName);
  const [renaming, setRenaming] = useState<{
    preset: C2STunnelPreset;
    name: string;
  } | null>(null);

  const load = async (preset: C2STunnelPreset) => {
    const ok = await confirm({
      title: t("screen.loadSetConfirm", { name: preset.name }),
      confirmLabel: t("screen.loadSet"),
    });
    if (ok) await client.loadSet(preset);
  };

  const remove = async (preset: C2STunnelPreset) => {
    const ok = await confirm({
      title: t("profile.c2sPresetDeleteConfirm", { name: preset.name }),
      confirmLabel: t("common.delete"),
      destructive: true,
    });
    if (ok) await client.deleteSet(preset);
  };

  return (
    <InlineView
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("screen.savedSets")}
    >
      <div className="flex flex-col gap-3 p-4">
        <p className="text-small text-fg-dim">{t("screen.setsHint")}</p>
        <FormRow label={t("screen.setName")} htmlFor="tunnel-set-name">
          <div className="flex gap-2">
            <Input
              id="tunnel-set-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <Button
              variant="primary"
              disabled={!name.trim()}
              onClick={() => void client.saveSet(name)}
            >
              {t("screen.saveSet")}
            </Button>
          </div>
        </FormRow>
        <SectionHeading title={t("screen.savedSets")} />
        {client.presets.length === 0 ? (
          <p className="text-small text-fg-dim">{t("screen.noSets")}</p>
        ) : (
          <div role="group" aria-label={t("screen.savedSets")}>
            {client.presets.map((preset) =>
              renaming?.preset.id === preset.id ? (
                <div key={preset.id} className="flex items-center gap-2 py-1">
                  <Input
                    autoFocus
                    aria-label={t("screen.setName")}
                    value={renaming.name}
                    onChange={(e) =>
                      setRenaming({ preset, name: e.target.value })
                    }
                  />
                  <Button
                    variant="primary"
                    disabled={!renaming.name.trim()}
                    onClick={() =>
                      void client
                        .renameSet(preset, renaming.name)
                        .then(() => setRenaming(null))
                    }
                  >
                    {t("common.save")}
                  </Button>
                  <Button variant="ghost" onClick={() => setRenaming(null)}>
                    {t("common.cancel")}
                  </Button>
                </div>
              ) : (
                <ListRow
                  key={preset.id}
                  title={preset.name}
                  detail={t("screen.setCount", {
                    count: preset.config.length,
                  })}
                  onOpen={() => void load(preset)}
                  end={
                    <Button
                      onClick={(e) => {
                        e.stopPropagation();
                        void load(preset);
                      }}
                    >
                      {t("screen.loadSet")}
                    </Button>
                  }
                  menu={[
                    {
                      id: "load",
                      label: t("screen.loadSet"),
                      onSelect: () => void load(preset),
                    },
                    {
                      id: "rename",
                      label: t("screen.renameSet"),
                      onSelect: () =>
                        setRenaming({ preset, name: preset.name }),
                    },
                    {
                      id: "delete",
                      label: t("common.delete"),
                      danger: true,
                      separator: true,
                      onSelect: () => void remove(preset),
                    },
                  ]}
                />
              ),
            )}
          </div>
        )}
      </div>
    </InlineView>
  );
}
