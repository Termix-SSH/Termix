"use client";

import * as React from "react";
import { EyeClosedIcon, EyeIcon } from "@/components/icons";
import { useTranslation } from "react-i18next";
import { Input } from "@/components/input";
import { cn } from "@/lib/utils";

// Only the forms that offer it load it, never the login page.
const PasswordGenerator = React.lazy(() =>
  import("@/components/password-generator").then((m) => ({
    default: m.PasswordGenerator,
  })),
);

type PasswordInputProps = React.InputHTMLAttributes<HTMLInputElement> & {
  /** Shows a button that makes a password and hands it here. */
  onGenerate?: (password: string) => void;
};

export const PasswordInput = React.forwardRef<
  HTMLInputElement,
  PasswordInputProps
>(({ className, onGenerate, ...props }, ref) => {
  const { t } = useTranslation();
  const [showPassword, setShowPassword] = React.useState(false);

  return (
    <div className="relative w-full">
      <Input
        ref={ref}
        type={showPassword ? "text" : "password"}
        className={cn("h-control", "pe-action-row", className)}
        // Room for both buttons.
        style={
          onGenerate && {
            paddingInlineEnd: "calc(var(--spacing-6)*2 + var(--spacing-2))",
          }
        }
        // These hold secrets for other systems, so the browser must not fill
        // in the saved Termix login.
        autoComplete="new-password"
        {...props}
      />
      <div className="absolute inset-e-1 top-1/2 flex -translate-y-1/2 items-center">
        {onGenerate && (
          <React.Suspense fallback={null}>
            <PasswordGenerator onUse={onGenerate} />
          </React.Suspense>
        )}
        <button
          type="button"
          onClick={() => setShowPassword((prev) => !prev)}
          className="flex size-6 items-center justify-center rounded-control text-fg-dim hover:text-fg"
          aria-label={
            showPassword ? t("common.hidePassword") : t("common.showPassword")
          }
        >
          {showPassword ? (
            <EyeClosedIcon className="size-icon" />
          ) : (
            <EyeIcon className="size-icon" />
          )}
        </button>
      </div>
    </div>
  );
});

PasswordInput.displayName = "PasswordInput";
