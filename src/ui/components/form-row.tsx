import * as React from "react";
import { useTranslation } from "react-i18next";
import { AlertIcon, TrashIcon } from "@/components/icons";
import { Button } from "@/components/button";
import { Pane } from "@/components/pane";
import { RowLabelContext } from "@/components/row-label";
import { cn } from "@/lib/utils";
import { FormStackContext } from "@/components/form-stack-context";

/** A short line in the error color, under the thing it is about. */
export function ErrorLine({
  children,
  className,
  id,
}: {
  children: React.ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <p
      role="alert"
      id={id}
      data-slot="error-line"
      className={cn("flex items-start gap-1 text-small text-error", className)}
    >
      <AlertIcon className="size-icon shrink-0" />
      <span className="min-w-0">{children}</span>
    </p>
  );
}

type FieldProps = {
  id?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
};

/**
 * One setting in a form: the label in a left column, the
 * control at the right. On a phone the label sits above the control.
 */
export function FormRow({
  label,
  htmlFor,
  hint,
  error,
  className,
  children,
}: {
  label: React.ReactNode;
  htmlFor?: string;
  /** One line under the control. */
  hint?: React.ReactNode;
  error?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  const autoId = React.useId();
  const stacked = React.useContext(FormStackContext);
  const labelId = `${autoId}-label`;
  const noteId = `${autoId}-note`;
  const noted = !!(error || hint);
  // With one control and no htmlFor, the label names that control.
  const single =
    !htmlFor &&
    React.isValidElement<{ id?: string }>(children) &&
    children.type !== React.Fragment &&
    !children.props.id;
  // The hint or the error is read out with the control it is about.
  const control =
    React.isValidElement<FieldProps>(children) &&
    children.type !== React.Fragment
      ? React.cloneElement(children, {
          ...(single && { id: autoId }),
          ...(noted &&
            !children.props["aria-describedby"] && {
              "aria-describedby": noteId,
            }),
          ...(error &&
            typeof children.type !== "string" && { "aria-invalid": true }),
        })
      : children;
  // Rows stack when the form is narrow, like in a side list, not only on
  // small screens.
  return (
    <div data-slot="form-row" className={cn("@container", className)}>
      <div
        className={cn(
          "flex flex-col gap-1",
          !stacked && "@md:flex-row @md:gap-3",
        )}
      >
        <label
          id={labelId}
          htmlFor={single ? autoId : htmlFor}
          className={cn(
            "text-normal text-fg",
            !stacked &&
              "@md:flex @md:min-h-control @md:w-form-label @md:shrink-0 @md:items-center @md:self-start @md:text-fg-dim",
          )}
        >
          {label}
        </label>
        <div
          className={cn(
            "flex min-w-0 flex-1 flex-col gap-1 [&>[data-slot=button]]:self-start",
            !stacked && "@md:max-w-form-width",
          )}
        >
          {single ? (
            <RowLabelContext.Provider value={labelId}>
              {control}
            </RowLabelContext.Provider>
          ) : (
            control
          )}
          {hint && !error && (
            <span id={noteId} className="text-small text-fg-dim">
              {hint}
            </span>
          )}
          {error && <ErrorLine id={noteId}>{error}</ErrorLine>}
        </div>
      </div>
    </div>
  );
}

/** Buttons under form rows, lined up with the controls. */
export function FormActions({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  const stacked = React.useContext(FormStackContext);
  return (
    <div data-slot="form-actions" className={cn("@container", className)}>
      <div
        className={cn("flex flex-col", !stacked && "@md:flex-row @md:gap-3")}
      >
        {!stacked && (
          <span
            aria-hidden
            className="hidden @md:block @md:w-form-label @md:shrink-0"
          />
        )}
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 @md:max-w-form-width">
          {children}
        </div>
      </div>
    </div>
  );
}

/**
 * The heading of a group of rows in a form or page. Sentence case, no
 * capitals, normal size and strong weight. Actions sit at the right.
 */
export function SectionHeading({
  title,
  description,
  actions,
  className,
  id,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <div
      data-slot="section-heading"
      className={cn("flex items-start gap-2", className)}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <h2 id={id} className="text-normal font-strong text-fg">
          {title}
        </h2>
        {description && (
          <p className="text-normal text-fg-dim">{description}</p>
        )}
      </div>
      {actions && (
        <div className="flex shrink-0 items-center gap-2">{actions}</div>
      )}
    </div>
  );
}

/** The one Save bar, for a PanelShell or InlineView footer. */
export function FormFooter({
  onCancel,
  onSave,
  saveLabel,
  cancelLabel,
  saving,
  dirty,
  status,
  disabled,
  onDelete,
  deleteLabel,
  extra,
  saveType = "button",
  form,
}: {
  onCancel?: () => void;
  onSave?: () => void;
  saveLabel?: string;
  cancelLabel?: string;
  saving?: boolean;
  /** Shows the unsaved changes note. */
  dirty?: boolean;
  /** Replaces the unsaved note, like an error count. */
  status?: React.ReactNode;
  disabled?: boolean;
  onDelete?: () => void;
  deleteLabel?: string;
  /** More buttons, placed before Save. */
  extra?: React.ReactNode;
  saveType?: "button" | "submit";
  /** Id of the form a submit Save belongs to. */
  form?: string;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex w-full min-w-0 items-center gap-2">
      {onDelete && (
        <Button variant="danger" onClick={onDelete} disabled={saving}>
          <TrashIcon />
          {deleteLabel ?? t("common.delete")}
        </Button>
      )}
      <div className="min-w-0 flex-1 truncate text-small">
        {status ??
          (dirty && (
            <span className="text-warn">{t("common.unsavedChanges")}</span>
          ))}
      </div>
      {onCancel && (
        <Button variant="ghost" onClick={onCancel} disabled={saving}>
          {cancelLabel ?? t("common.cancel")}
        </Button>
      )}
      {extra}
      {(onSave || saveType === "submit") && (
        <Button
          type={saveType}
          form={form}
          variant="primary"
          onClick={onSave}
          disabled={disabled || saving}
        >
          {saving ? t("common.saving") : (saveLabel ?? t("common.save"))}
        </Button>
      )}
    </div>
  );
}

/**
 * Save and Cancel pinned to the bottom of a long form while it scrolls.
 * Put it last in the scrolling box.
 */
export function StickyFooter({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <Pane
      as="footer"
      edge="top"
      data-slot="sticky-footer"
      className={cn(
        "sticky bottom-0 z-10 flex shrink-0 items-center gap-2 px-3 py-2",
        className,
      )}
    >
      {children}
    </Pane>
  );
}
