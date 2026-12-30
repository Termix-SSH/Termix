import { Pane } from "@/components/pane";
import { cn } from "@/lib/utils";
import type { splitMethods } from "@/auth/split-methods";
import { RememberRow } from "./login-fields";
import { MethodList, type MethodActions } from "./MethodList";
import { PasswordForm } from "./PasswordForm";
import { RestoringSignIn } from "./RestoringSignIn";

/** The password form with the other ways in under it, or only those. */
export function SignInForm({
  external,
  username,
  onUsername,
  rememberMe,
  onRememberMe,
  rememberAllowed,
  busy,
  methods,
  actions,
  onForgot,
  onSubmit,
  onMethodsBack,
}: {
  /** Password login is off: only the provider buttons show. */
  external: boolean;
  username: string;
  onUsername: (value: string) => void;
  rememberMe: boolean;
  onRememberMe: (value: boolean) => void;
  rememberAllowed: boolean;
  busy: boolean;
  methods: ReturnType<typeof splitMethods>;
  actions: MethodActions;
  onForgot: (() => void) | null;
  onSubmit: (password: string) => void;
  onMethodsBack: () => void;
}) {
  const shared = {
    busy,
    username,
    rememberMe: rememberAllowed && rememberMe,
    actions,
  };
  return (
    <div className="flex flex-col gap-3">
      <RestoringSignIn onBack={onMethodsBack} />
      {!external && (
        <PasswordForm
          username={username}
          onUsername={onUsername}
          remember={
            rememberAllowed
              ? { checked: rememberMe, onChange: onRememberMe }
              : null
          }
          busy={busy}
          onForgot={onForgot}
          onSubmit={onSubmit}
        >
          <MethodList methods={methods.inline} view="password" {...shared} />
        </PasswordForm>
      )}
      {external && rememberAllowed && (
        <RememberRow
          id="external-remember"
          checked={rememberMe}
          onChange={onRememberMe}
          disabled={busy}
        />
      )}
      {methods.external.length > 0 && (
        <Pane
          edge={external ? "none" : "top"}
          className={cn("flex flex-col gap-3", !external && "pt-3")}
        >
          <MethodList methods={methods.external} view="external" {...shared} />
          {external && (
            <MethodList methods={methods.inline} view="external" {...shared} />
          )}
        </Pane>
      )}
    </div>
  );
}
