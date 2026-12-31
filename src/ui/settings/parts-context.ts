import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { isAdminHoldTicket } from "@/api/user-management-api";
import type { DocsPage } from "@/lib/docs";
import * as React from "react";

/** Shows `Saved` style errors for a change the server refused or held. */
function reportChange(answer: unknown, t: TFunction) {
  if (isAdminHoldTicket(answer)) {
    toast.info(t("admin.changeHeld", { minutes: answer.minutes }));
    return false;
  }
  return true;
}

/**
 * A server value that changes at once: shows the new value right away and
 * goes back with a message when the server says no or holds the change.
 */
export function useServerValue<T>(
  load: () => Promise<T>,
  save: (value: T) => Promise<unknown>,
  fallback: T,
): { value: T; loaded: boolean; set: (next: T) => void } {
  const { t } = useTranslation();
  const [value, setValue] = React.useState<T>(fallback);
  const [loaded, setLoaded] = React.useState(false);
  const loadRef = React.useRef(load);
  loadRef.current = load;
  React.useEffect(() => {
    let alive = true;
    loadRef
      .current()
      .then((next) => alive && setValue(next))
      .catch(() => {})
      .finally(() => alive && setLoaded(true));
    return () => {
      alive = false;
    };
  }, []);
  const set = (next: T) => {
    const before = value;
    setValue(next);
    save(next)
      .then((answer) => {
        if (!reportChange(answer, t)) setValue(before);
      })
      .catch(() => {
        setValue(before);
        toast.error(t("settings.saveFailed"));
      });
  };
  return { value, loaded, set };
}

/** The docs page of the open place, shown as a help icon in its header. */
export const PlaceDocsContext = React.createContext<{
  core?: DocsPage;
  href?: string | null;
} | null>(null);
