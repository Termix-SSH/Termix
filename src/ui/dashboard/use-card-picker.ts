import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { CardPickerEntry } from "@/components/card-grid";
import type { useHomepageWidgets } from "@/features/homepage/dashboard-widgets";
import {
  HOMEPAGE_CARD,
  homepageCardKey,
} from "@/features/homepage/dashboard-merge";
import { pluginKey } from "@/lib/plugin-i18n";
import {
  getRegisteredDashboardCard,
  useRegisteredDashboardCards,
} from "@/registry/dashboard-cards-registry";
import { CORE_CARDS } from "@/dashboard/core-card-ids";
import { FLEET_HEIGHT, MERGED_CARDS, type GridCard } from "./dashboard-layout";
import { placeNew } from "./dashboard-data";

const CARD_SIZE: Record<string, { w: number; h: number }> = {
  fleet: { w: 12, h: FLEET_HEIGHT },
  hosts: { w: 4, h: 360 },
  recent_activity: { w: 4, h: 360 },
  quick_actions: { w: 4, h: 160 },
};

/** Picker entry ids for cards placed from an entry: card id, then the entry key. */
const ENTRY_SEP = "::";

/** What "Add card" offers, and placing the one picked. */
export function useCardPicker({
  shown,
  labels,
  homepage,
  editMode,
  change,
}: {
  shown: GridCard[];
  labels: Record<string, string>;
  homepage: ReturnType<typeof useHomepageWidgets>;
  editMode: boolean;
  change: (next: (current: GridCard[]) => GridCard[]) => void;
}) {
  const { t, i18n } = useTranslation();
  const language = i18n.language;
  const registeredCards = useRegisteredDashboardCards();
  const registeredIds = registeredCards.map((card) => card.id).join(",");

  // Entries of cards that can be placed many times, read while editing.
  const [entries, setEntries] = useState<
    Record<
      string,
      Awaited<
        ReturnType<NonNullable<(typeof registeredCards)[number]["entries"]>>
      >
    >
  >({});
  useEffect(() => {
    if (!editMode) return;
    let stop = false;
    void Promise.all(
      registeredCards
        .filter((card) => card.entries)
        .map(
          async (card) =>
            [card.id, await card.entries!(language).catch(() => [])] as const,
        ),
    ).then((list) => {
      if (!stop) setEntries(Object.fromEntries(list));
    });
    return () => {
      stop = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- registeredIds stands in for the list
  }, [editMode, registeredIds, language]);

  const pickerEntries = useMemo((): CardPickerEntry[] => {
    const placedIds = new Set(shown.map((card) => card.id));
    const fromPlugins = t("dashboardTab.fromPlugins");
    const out: CardPickerEntry[] = CORE_CARDS.map((id) => ({
      id,
      title: labels[id] ?? id,
      group: t("dashboard.title"),
      kind: "card",
      placed: placedIds.has(id),
    }));
    for (const card of registeredCards) {
      if (MERGED_CARDS[card.id]) continue;
      if (card.entries) {
        for (const entry of entries[card.id] ?? []) {
          const config = JSON.stringify(entry.config);
          out.push({
            id: `${card.id}${ENTRY_SEP}${entry.key}`,
            title: entry.title,
            description: entry.description,
            group: entry.group ?? t(card.titleKey),
            kind: entry.kind ?? "card",
            placed: shown.some(
              (placed) =>
                placed.id === card.id &&
                JSON.stringify(placed.config ?? {}) === config,
            ),
          });
        }
        continue;
      }
      out.push({
        id: card.id,
        title: labels[card.id] ?? t(card.titleKey),
        // One group per app, so the list reads as a list of apps.
        group: card.pluginId
          ? t(pluginKey(card.pluginId, "plugin.name"), {
              defaultValue: fromPlugins,
            })
          : fromPlugins,
        kind: "card",
        placed: placedIds.has(card.id),
      });
    }
    out.push(
      ...homepage.pickerEntries(
        (typeId) => `${HOMEPAGE_CARD}${ENTRY_SEP}${typeId}`,
      ),
    );
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- labels is rebuilt each render from the same inputs
  }, [shown, entries, registeredCards, t, homepage.pickerEntries]);

  const addWidget = async (typeId: string) => {
    const added = await homepage.add(typeId).catch(() => null);
    if (!added) return;
    const key = homepageCardKey(added.itemId);
    change((prev) => [
      ...prev,
      placeNew(prev, { key, id: HOMEPAGE_CARD, w: added.w, h: added.h }),
    ]);
  };

  const handleAdd = (picked: CardPickerEntry) => {
    const [cardId, entryKey] = picked.id.split(ENTRY_SEP);
    if (cardId === HOMEPAGE_CARD) {
      void addWidget(entryKey);
      return;
    }
    const registered = getRegisteredDashboardCard(cardId);
    const entry = entryKey
      ? entries[cardId]?.find((item) => item.key === entryKey)
      : undefined;
    const size = entry?.defaultSize ??
      registered?.defaultSize ??
      CARD_SIZE[cardId] ?? {
        w: registered?.defaultPanel === "side" ? 4 : 8,
        h: registered?.defaultHeight ?? 200,
      };
    change((prev) => [
      ...prev,
      {
        ...placeNew(prev, {
          key: `${cardId}_${Date.now()}`,
          id: cardId,
          w: size.w,
          h: size.h ?? registered?.defaultHeight ?? 200,
        }),
        ...(entry ? { title: entry.title, config: entry.config } : {}),
      },
    ]);
  };

  return { pickerEntries, handleAdd };
}
