import { useEffect, useState } from "react";
import { usePluginApi, useTranslation } from "@/app-api";
import { apiErrorMessage } from "@/lib/error-message";
import { errorData, type PickField, type PickItem } from "./types";

/** What one request of the picker came to. */
export type Loaded<T> =
  | { state: "loading" }
  | { state: "locked" }
  | { state: "failed"; message: string }
  | { state: "ready"; data: T };

export interface Items {
  items: PickItem[];
  truncated: boolean;
}

const SEARCH_DELAY_MS = 250;

/**
 * Reads one address of a source. A newer address, or a new `attempt`, drops
 * the answer still on its way. `deniedKey` is the text for a refused token.
 */
function useLoaded<T>(
  url: string | null,
  deniedKey: string,
  delay: number,
  attempt: number,
): Loaded<T> {
  const { t } = useTranslation();
  const api = usePluginApi();
  const [loaded, setLoaded] = useState<Loaded<T>>({ state: "loading" });

  useEffect(() => {
    if (!url) return;
    let live = true;
    setLoaded({ state: "loading" });
    const timer = window.setTimeout(() => {
      api
        .get<T>(url)
        .then(({ data }) => {
          if (live) setLoaded({ state: "ready", data });
        })
        .catch((error) => {
          if (!live) return;
          const data = errorData(error);
          if (data.locked) setLoaded({ state: "locked" });
          else {
            setLoaded({
              state: "failed",
              message: data.denied
                ? t(deniedKey)
                : apiErrorMessage(error, t("picker.failed")),
            });
          }
        });
    }, delay);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new t would restart the request
  }, [api, url, deniedKey, delay, attempt]);

  return loaded;
}

export function useItems(
  id: string,
  options: {
    path: string;
    search: string;
    typed: boolean;
    paused: boolean;
    attempt: number;
  },
): Loaded<Items> {
  const { path, search, typed, paused, attempt } = options;
  const query = new URLSearchParams({ path, search });
  return useLoaded<Items>(
    id && !paused ? `/${id}/items?${query}` : null,
    typed ? "picker.denied" : "picker.deniedAll",
    SEARCH_DELAY_MS,
    attempt,
  );
}

export function useItemFields(
  id: string,
  item: PickItem,
  attempt: number,
): Loaded<{ fields: PickField[] }> {
  const query = new URLSearchParams({ item: item.path });
  return useLoaded(`/${id}/fields?${query}`, "picker.deniedAll", 0, attempt);
}
