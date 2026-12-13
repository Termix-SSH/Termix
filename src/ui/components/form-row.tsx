import * as React from "react";
import { AlertIcon } from "@/components/icons";
import { cn } from "@/lib/utils";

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

/**
 * One setting in a form: the label right aligned in a left column, the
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
  return (
    <div
      data-slot="form-row"
      className={cn("flex flex-col gap-1 sm:flex-row sm:gap-3", className)}
    >
      <label
        htmlFor={htmlFor}
        className="text-normal text-fg sm:flex sm:min-h-control sm:w-form-label sm:shrink-0 sm:items-center sm:justify-end sm:text-right"
      >
        {label}
      </label>
      <div className="flex min-w-0 flex-1 flex-col gap-1 sm:max-w-form-width">
        {children}
        {hint && !error && (
          <span className="text-small text-fg-dim">{hint}</span>
        )}
        {error && <ErrorLine>{error}</ErrorLine>}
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
  return (
    <div
      data-slot="form-actions"
      className={cn("flex flex-col sm:flex-row sm:gap-3", className)}
    >
      <span
        aria-hidden
        className="hidden sm:block sm:w-form-label sm:shrink-0"
      />
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 sm:max-w-form-width">
        {children}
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
