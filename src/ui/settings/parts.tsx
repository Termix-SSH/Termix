import type { TFunction } from "i18next";
/* eslint-disable react-refresh/only-export-components */
import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { FormRow, SectionHeading } from "@/components/form-row";
import { Switch } from "@/components/switch";
import { RowLabelContext } from "@/components/row-label";
import { ChevronDownIcon, ChevronRightIcon } from "@/components/icons";
import { LoadingState } from "@/components/loading-state";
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
  wide = false,
}: {
  id: string;
  label: React.ReactNode;
  hint?: React.ReactNode;
  error?: React.ReactNode;
  children: React.ReactNode;
  /** Puts the control under the label, for lists and editors. */
  wide?: boolean;
}) {
  const labelId = React.useId();
  return (
    <div id={anchorOf(id)} data-setting={id} className="scroll-mt-3">
      <RowLabelContext.Provider value={labelId}>
        {wide ? (
          <div className="flex flex-col gap-2">
            <SectionHeading
              id={labelId}
              title={label}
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
    <section className="flex flex-col gap-3">
      {title && (
        <SectionHeading
          title={title}
          description={description}
          actions={actions}
        />
      )}
      {children}
    </section>
  );
}

/** The docs page of the open place, shown as a help icon in its header. */
export const PlaceDocsContext = React.createContext<{
  core?: DocsPage;
  href?: string | null;
} | null>(null);

/**
 * The detail side of a place: blocks stacked with room between them. The
 * place's docs link goes in the first block's header, or at the top right
 * when the place starts with something else.
 */
export function PlaceBody({ children }: { children: React.ReactNode }) {
  const docs = React.useContext(PlaceDocsContext);
  let body = children;
  if (docs && (docs.core || docs.href)) {
    const link = <DocsLink core={docs.core} href={docs.href} />;
    const items = React.Children.toArray(children);
    const index = items.findIndex(React.isValidElement);
    const first = items[index] as
      React.ReactElement<React.ComponentProps<typeof Block>> | undefined;
    if (first && first.type === Block && first.props.title) {
      items[index] = React.cloneElement(first, {
        actions: (
          <>
            {first.props.actions}
            {link}
          </>
        ),
      });
      body = items;
    } else {
      body = (
        <>
          <div className="-mb-4 flex justify-end">{link}</div>
          {children}
        </>
      );
    }
  }
  return <div className="flex flex-col gap-6 p-4">{body}</div>;
}

/**
 * Settings few people change. It stays in the page while closed, so search
 * can find a row inside and open it.
 */
export function Advanced({ children }: { children: React.ReactNode }) {
  const { t } = useTranslation();
  const [open, setOpen] = React.useState(false);
  return (
    <details
      data-advanced=""
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      className="flex flex-col gap-3"
    >
      <summary className="flex h-control w-fit cursor-pointer list-none items-center gap-1 rounded-control px-2 text-normal text-fg-dim hover:text-fg [&::-webkit-details-marker]:hidden [&_svg]:size-icon">
        {open ? <ChevronDownIcon /> : <ChevronRightIcon />}
        {t("settings.advanced")}
      </summary>
      <div className="flex flex-col gap-3 pt-3">{children}</div>
    </details>
  );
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
  return <LoadingState label={t("common.loading")} />;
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
