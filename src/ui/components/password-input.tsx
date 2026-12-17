"use client";

import * as React from "react";
import { EyeClosedIcon, EyeIcon } from "@/components/icons";
import { useTranslation } from "react-i18next";
import { Input } from "@/components/input";
import { cn } from "@/lib/utils";

type PasswordInputProps = React.InputHTMLAttributes<HTMLInputElement>;

export const PasswordInput = React.forwardRef<
  HTMLInputElement,
  PasswordInputProps
>(({ className, ...props }, ref) => {
  const { t } = useTranslation();
  const [showPassword, setShowPassword] = React.useState(false);

  return (
    <div className="relative w-full">
      <Input
        ref={ref}
        type={showPassword ? "text" : "password"}
        className={cn("h-control pr-6", className)}
        // These hold secrets for other systems, so the browser must not fill
        // in the saved Termix login.
        autoComplete="new-password"
        {...props}
      />
      <button
        type="button"
        onClick={() => setShowPassword((prev) => !prev)}
        className="absolute right-2 top-1/2 -translate-y-1/2 text-fg-dim hover:text-fg"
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
  );
});

PasswordInput.displayName = "PasswordInput";
