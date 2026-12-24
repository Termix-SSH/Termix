import { useTranslation } from "@/app-api";
import type { CardNote } from "../../../../types/host-metrics/metrics.js";
import "@/i18n/parts/host-stats-notes";

const KEYS: Record<CardNote, string> = {
  no_sensor: "hostStatsNotes.noTemperature",
  mac_temperature: "hostStatsNotes.macTemperature",
  needs_admin: "hostStatsNotes.needsAdmin",
};

/** Why a card has nothing to show on this host. */
export function CardNoteLine({ note }: { note: CardNote }) {
  const { t } = useTranslation();
  return <p className="text-small text-fg-dim">{t(KEYS[note])}</p>;
}
