import { useEffect } from "react";
import { useSettings } from "@/app-api";
import {
  parseHostRows,
  setBarActions,
  setHostRowSaver,
  setHostRows,
} from "../tree/host-bar-actions";

/** Hands the row buttons and the per host click choices to the rows. */
export function useBarSettings(barActions: Record<string, boolean>) {
  useEffect(() => {
    setBarActions(barActions);
  }, [barActions]);
  // Per host click and row button choices, kept in a user setting.
  const settings = useSettings("user");
  const savedRows = settings.values.hostRows;
  useEffect(() => {
    setHostRows(parseHostRows(savedRows));
  }, [savedRows]);
  const { loaded, save } = settings;
  useEffect(() => {
    if (!loaded) return;
    setHostRowSaver((all) => {
      void save({ hostRows: all }).catch(() => {});
    });
    return () => setHostRowSaver(null);
  }, [loaded, save]);
}
