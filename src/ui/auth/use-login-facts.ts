import { useCallback, useEffect, useState } from "react";
import {
  getPasswordLoginAllowed,
  getPasswordResetAllowed,
  getRegistrationAllowed,
  getSignInMessage,
} from "@/api/auth-api";
import {
  getLoginMethods,
  getPublicSecondFactors,
  getRememberDeviceAllowed,
  type PublicLoginMethod,
  type SecondFactorRef,
} from "@/api/auth-methods-api";
import { startLoginPlugins } from "./login-plugins";

export interface LoginFacts {
  registrationAllowed: boolean;
  passwordLoginAllowed: boolean;
  passwordResetAllowed: boolean;
  rememberAllowed: boolean;
  publicFactors: SecondFactorRef[];
  methods: PublicLoginMethod[];
  methodsLoaded: boolean;
  pluginsLoading: boolean;
  signInMessage: string;
}

const START: LoginFacts = {
  registrationAllowed: true,
  passwordLoginAllowed: true,
  passwordResetAllowed: false,
  rememberAllowed: true,
  publicFactors: [],
  methods: [],
  methodsLoaded: false,
  pluginsLoading: true,
  signInMessage: "",
};

/** What this server allows on its login page, asked once. */
export function useLoginFacts(enabled: boolean) {
  const [facts, setFacts] = useState<LoginFacts>(START);
  const patch = useCallback(
    (next: Partial<LoginFacts>) => setFacts((old) => ({ ...old, ...next })),
    [],
  );

  useEffect(() => {
    if (!enabled) return;
    getRegistrationAllowed()
      .then((res) => patch({ registrationAllowed: res.allowed }))
      .catch(() => {});
    getPasswordLoginAllowed()
      .then((res) => patch({ passwordLoginAllowed: res.allowed }))
      .catch(() => {});
    getPasswordResetAllowed()
      .then((allowed) => patch({ passwordResetAllowed: allowed }))
      .catch(() => {});
    getSignInMessage()
      .then((signInMessage) => patch({ signInMessage }))
      .catch(() => {});
    getRememberDeviceAllowed()
      .then((allowed) => patch({ rememberAllowed: allowed }))
      .catch(() => {});
    getPublicSecondFactors()
      .then((factors) => patch({ publicFactors: factors }))
      .catch(() => {});
    getLoginMethods()
      .then((methods) => patch({ methods }))
      .catch(() => patch({ methods: [] }))
      .finally(() => patch({ methodsLoaded: true }));
    void startLoginPlugins()
      .catch(() => {})
      .finally(() => patch({ pluginsLoading: false }));
  }, [enabled, patch]);

  const reloadMethods = useCallback(() => {
    void getLoginMethods()
      .then((methods) => patch({ methods }))
      .catch(() => {});
  }, [patch]);

  const retryPlugins = useCallback(async () => {
    patch({ pluginsLoading: true });
    try {
      await startLoginPlugins({ retryFailed: true });
    } finally {
      patch({ pluginsLoading: false });
    }
  }, [patch]);

  return { facts, reloadMethods, retryPlugins };
}
