import type { TFunction } from "i18next";
/* eslint-disable react-refresh/only-export-components */
import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { FormRow, SectionHeading } from "@/components/form-row";
import { Switch } from "@/components/switch";
import { RowLabelContext } from "@/components/row-label";
import { useInCard } from "@/components/card";
import { createPortal } from "react-dom";
import { AdvancedBlock, SectionCard } from "@/components/section-card";
import { Skeleton } from "@/components/skeleton";
import { cn } from "@/lib/utils";
import { isAdminHoldTicket } from "@/api/user-management-api";
import { anchorOf } from "./places";
import { DocsLink } from "@/components/docs-link";
import type { DocsPage } from "@/lib/docs";

/**
 * One setting: label at the left, control at the right. The anchor lets
 * search jump to it. `id` must be listed in places.ts.
 */
export function SettingRow({
  id,
  label,
  hint,
  error,
  children,
  help,
  wide = false,
}: {
  id: string;
  label: React.ReactNode;
  hint?: React.ReactNode;
  error?: React.ReactNode;
  children: React.ReactNode;
  /** Puts the control under the label, for lists and editors. */
  wide?: boolean;
  help?: DocsPage;
}) {
  const labelId = React.useId();
  const inCard = useInCard();
  if (wide && !inCard)
    return (
      <div id={anchorOf(id)} data-setting={id} className="scroll-mt-3">
        <SectionCard
          title={<span id={labelId}>{label}</span>}
          help={help ? { core: help } : undefined}
        >
          {hint && <Muted>{hint}</Muted>}
          <RowLabelContext.Provider value={labelId}>
            {children}
          </RowLabelContext.Provider>
        </SectionCard>
      </div>
    );
  return (
    <div id={anchorOf(id)} data-setting={id} className="scroll-mt-3">
      <RowLabelContext.Provider value={labelId}>
        {wide ? (
          <div className="flex flex-col gap-2">
            <SectionHeading
              id={labelId}
              title={label}
              actions={help && <DocsLink core={help} />}
              description={hint}
              className="pt-1"
            />
            {children}
          </div>
        ) : (
          <FormRow
            label={<span id={labelId}>{label}</span>}
            hint={hint}
            error={error}
          >
            {children}
          </FormRow>
        )}
      </RowLabelContext.Provider>
    </div>
  );
}

/** A group of rows with a heading. */
export function Block({
  title,
  description,
  actions,
  children,
}: {
  title?: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <SectionCard title={title} actions={actions}>
      {description && <Muted>{description}</Muted>}
      {children}
    </SectionCard>
  );
}

/** The docs page of the open place, shown as a help icon in its header. */
export const PlaceDocsContext = React.createContext<{
  core?: DocsPage;
  href?: string | null;
} | null>(null);

/** Keep the place help button in the first visible card header as sections load. */
export function PlaceBody({ children }: { children: React.ReactNode }) {
  const docs = React.useContext(PlaceDocsContext);
  const ref = React.useRef<HTMLDivElement>(null);
  const [slot, setSlot] = React.useState<HTMLElement | null>(null);
  React.useLayoutEffect(() => {
    const root = ref.current;
    if (!root || !(docs?.core || docs?.href)) return;
    const find = () => setSlot(root.querySelector("[data-slot=card-actions]"));
    find();
    const observer = new MutationObserver(find);
    observer.observe(root, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [docs]);
  return (
    <div ref={ref} className="flex flex-col gap-3 p-3">
      {children}
      {slot && docs && createPortal(<DocsLink {...docs} />, slot)}
    </div>
  );
}

/** Settings few people change, in their own block. */
export function Advanced({ children }: { children: React.ReactNode }) {
  return <AdvancedBlock>{children}</AdvancedBlock>;
}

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

/** A switch row bound to a server value. */
export function ServerSwitch({
  id,
  label,
  hint,
  load,
  save,
  fallback = false,
  disabled,
}: {
  id: string;
  label: React.ReactNode;
  hint?: React.ReactNode;
  load: () => Promise<boolean>;
  save: (value: boolean) => Promise<unknown>;
  fallback?: boolean;
  disabled?: boolean;
}) {
  const state = useServerValue(load, save, fallback);
  return (
    <SettingRow id={id} label={label} hint={hint}>
      <Switch
        checked={state.value}
        disabled={disabled || !state.loaded}
        onCheckedChange={state.set}
      />
    </SettingRow>
  );
}

/** Loading text for a place that waits on the server. */
export function PlaceLoading() {
  const { t } = useTranslation();
  return (
    <div
      role="status"
      aria-label={t("common.loading")}
      className="flex flex-col gap-2"
    >
      <Skeleton className="h-control w-form-label max-w-full rounded-control" />
      <Skeleton className="h-control w-form-width max-w-full rounded-control" />
    </div>
  );
}

export function Muted({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return <p className={cn("text-normal text-fg-dim", className)}>{children}</p>;
}
