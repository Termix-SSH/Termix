import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  getRestoringLogins,
  type RestoringLogin,
} from "@/api/auth-methods-api";

const POLL_MS = 20_000;

/**
 * Says so on the login screen while a login plugin is still coming back
 * after an update, so its sign in is not just missing. Calls onBack once
 * none are left waiting, so the screen can load the login methods again.
 */
export function RestoringSignIn({ onBack }: { onBack: () => void }) {
  const { t } = useTranslation();
  const [items, setItems] = useState<RestoringLogin[]>([]);
  const waited = useRef(false);
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const check = async () => {
      const next = await getRestoringLogins();
      if (stopped) return;
      setItems(next);
      const waiting = next.some((item) => !item.failed);
      if (waiting) {
        waited.current = true;
        timer = setTimeout(() => void check(), POLL_MS);
      } else if (waited.current) {
        waited.current = false;
        onBackRef.current();
      }
    };
    void check();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, []);

  if (items.length === 0) return null;
  return (
    <div
      role="status"
      className="flex flex-col gap-1 border border-warning/30 bg-warning/5 px-3 py-2 text-xs text-muted-foreground"
    >
      {items.map((item) => (
        <p key={item.name}>
          {t(item.failed ? "auth.restoringFailed" : "auth.restoring", {
            name: item.name,
          })}
        </p>
      ))}
    </div>
  );
}
