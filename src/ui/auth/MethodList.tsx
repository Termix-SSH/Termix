import type { PublicLoginMethod } from "@/api/auth-methods-api";
import { useLoginMethods } from "@/plugin-host/auth-registry";
import { PluginLoginMethodView, type ShowError } from "./PluginLoginParts";

export interface MethodActions {
  submit: (
    methodId: string,
    body: Record<string, unknown>,
    instanceId?: string,
  ) => Promise<void>;
  startRedirect: (methodId: string, instanceId?: string) => Promise<void>;
  complete: (response: Record<string, unknown>) => Promise<void>;
  onError: ShowError;
}

/** Splits the server's methods into ones under the password form and others. */
export function splitMethods(
  methods: PublicLoginMethod[],
  inlineUiIds: string[],
) {
  const inlineIds = new Set([
    ...inlineUiIds,
    ...methods.filter((m) => m.placement === "inline").map((m) => m.id),
  ]);
  return {
    inline: methods.filter((m) => inlineIds.has(m.id)),
    external: methods.filter(
      (m) => m.id !== "password" && !inlineIds.has(m.id),
    ),
  };
}

/** Login methods (SSO, LDAP, passkeys), each drawn by its plugin or core. */
export function MethodList({
  methods,
  view,
  busy,
  username,
  rememberMe,
  actions,
}: {
  methods: PublicLoginMethod[];
  view: "password" | "external";
  busy: boolean;
  username: string;
  rememberMe: boolean;
  actions: MethodActions;
}) {
  const uis = useLoginMethods();
  if (methods.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      {methods.map((method) => {
        const ui = uis.find((candidate) => candidate.id === method.id);
        const submit = (body: Record<string, unknown>, instanceId?: string) =>
          actions.submit(method.id, body, instanceId);
        const startRedirect = (instanceId?: string) =>
          actions.startRedirect(method.id, instanceId);
        if (ui?.component) {
          const Component = ui.component;
          return (
            <Component
              key={method.id}
              methodId={method.id}
              instances={method.instances}
              rememberMe={rememberMe}
              disabled={busy}
              username={username}
              view={view}
              submit={submit}
              startRedirect={startRedirect}
              complete={(response: Record<string, unknown>) =>
                actions
                  .complete(response)
                  .catch((error) =>
                    actions.onError(error, "errors.loginFailed"),
                  )
              }
            />
          );
        }
        return (
          <PluginLoginMethodView
            key={method.id}
            method={method}
            view={view}
            disabled={busy}
            username={username}
            submit={submit}
            startRedirect={startRedirect}
            onError={actions.onError}
          />
        );
      })}
    </div>
  );
}
