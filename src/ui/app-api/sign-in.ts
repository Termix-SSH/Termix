import type { IconComponent } from "./hosts.js";
import type { ComponentType } from "react";

export type OnboardingMode = "full" | "partial" | "rerun";

/**
 * Where a plugin step sits in onboarding. "setup" comes right after the
 * appearance steps, for things that need doing before the feature works
 * (like the address of a server it talks to). "explore" (the default) comes after
 * that, "security" after the account security step. "start" comes before
 * the appearance steps, for choices that shape how the rest looks. Onboarding is for
 * choices, not for explaining features.
 */
export type OnboardingSection = "start" | "setup" | "explore" | "security";

export interface OnboardingStepProps {
  /**
   * "full" is a new user's first run, "partial" shows only steps they have
   * not seen yet (a plugin installed later, a step whose version went up),
   * "rerun" is the user running setup again from settings.
   */
  mode: OnboardingMode;
  isAdmin: boolean;
  isDesktop: boolean;
  /** Blocks or allows Next. Steps can continue by default. */
  setCanContinue: (ok: boolean) => void;
  /**
   * Runs when Next is pressed, before moving on. Return false to stay on the
   * step (to show an error, say). Pass null to clear it.
   */
  setBeforeNext: (fn: (() => boolean | Promise<boolean>) | null) => void;
  /**
   * False on a first run, which shows before the app shell exists: app.tabs
   * and the shell callbacks do nothing until it is true.
   */
  shellReady: boolean;
}

export interface OnboardingStepContribution {
  /** Unique within the plugin. Lowercase letters, digits and dashes. */
  id: string;
  /**
   * Starts at 1. Raise it when the step changes enough that people who saw
   * it should see it again; they get just this step, not all of onboarding.
   */
  version?: number;
  titleKey: string;
  descriptionKey?: string;
  icon?: IconComponent;
  component: ComponentType<OnboardingStepProps>;
  /** "admin" shows it only to users who can manage plugins. */
  audience?: "all" | "admin";
  /** A permission the user must hold, like registerAction's. */
  permission?: string;
  section?: OnboardingSection;
  order?: number;
  /**
   * Exact place in the flow, 1 to 99, instead of a section. Core steps sit at
   * 10 (plugins), 20, 25, 30 (preset), 40 (appearance) and 90 (security).
   */
  position?: number;
  /**
   * Older step keys this step took over, like "preset". People who already
   * saw one of them are not shown this step again.
   */
  replaces?: string[];
  when?: (context: {
    isAdmin: boolean;
    isDesktop: boolean;
    mode: OnboardingMode;
  }) => boolean;
}

interface SshAuthEditorProps {
  form: Record<string, unknown>;
  setField: (key: string, value: unknown) => void;
}

export interface SshAuthEditorContribution {
  /** The value stored in the host's authType. */
  authType: string;
  titleKey: string;
  hintKey?: string;
  component?: ComponentType<SshAuthEditorProps>;
}

/** What the login screen hands a login method's UI. */
export interface LoginMethodUIProps {
  methodId: string;
  /** Enabled instances from the server, e.g. one per SSO provider. */
  instances: Array<{ id: string; label: string }>;
  rememberMe: boolean;
  disabled: boolean;
  /** What the user typed in the username field, when there is one. */
  username?: string;
  /**
   * Which page of the login screen this is drawn on, for a button that only
   * belongs on one. Termix 26.11.1+.
   */
  view?: "password" | "external";
  /**
   * Form methods: posts the body to the method's verify endpoint, then the
   * login screen finishes the login or shows the second-factor step.
   */
  submit: (body: Record<string, unknown>, instanceId?: string) => Promise<void>;
  /** Redirect methods: sends the browser (or the system browser) away. */
  startRedirect: (instanceId?: string) => Promise<void>;
  /** Hands a login response from a request the UI made itself. */
  complete: (response: Record<string, unknown>) => Promise<void>;
}

/**
 * A button or form on the login screen. `id` matches the login method the
 * backend registered with ctx.auth.registerLoginMethod; the screen shows it
 * only while the server reports that method as enabled.
 */
export interface LoginMethodContribution {
  id: string;
  titleKey: string;
  icon?: IconComponent;
  /**
   * Only for a plugin whose UI runs in the page. Since Termix 26.11.2 the
   * login screen draws a method from what its backend describes (fields,
   * kind "webauthn"), so a plugin in a frame passes only `enrollment`.
   */
  component?: ComponentType<LoginMethodUIProps>;
  /**
   * "inline" also draws the method under the password form, for a local
   * method people use instead of a password (a passkey). Otherwise it only
   * shows in the list of other sign-in methods.
   */
  placement?: "inline";
  /** Enrolment, shown in Settings > Security (registering a passkey). */
  enrollment?: ComponentType<Record<string, unknown>>;
}

/**
 * How an SSH keyboard-interactive prompt is shown by TOTPDialog: a code field
 * (the default), a password, a menu choice, or a push approval.
 */
export type MFAPromptMode = "totp" | "password" | "menu" | "push";

/** What the second-factor step hands a factor's UI. */
export interface SecondFactorUIProps {
  factorId: string;
  rememberMe: boolean;
  disabled: boolean;
  /** Sends the user's answer; the login screen finishes or shows the error. */
  verify: (body: Record<string, unknown>) => Promise<void>;
  /** Whatever the backend factor's challenge() returns. */
  challenge: () => Promise<unknown>;
  cancel: () => void;
}

export interface SecondFactorContribution {
  /** Matches the id the backend registered with ctx.auth.registerSecondFactor. */
  id: string;
  titleKey: string;
  /**
   * The challenge shown after the first login step, only for a plugin whose
   * UI runs in the page. Otherwise the backend factor's `prompt` says what
   * the shell draws, and a plugin in a frame passes only `enrollment`.
   */
  component?: ComponentType<SecondFactorUIProps>;
  /** Enrolment, shown in Settings > Security. */
  enrollment?: ComponentType<Record<string, unknown>>;
}

/** How to open the serial port the person picks. */
interface SerialRequestOptions {
  baudRate: number;
  dataBits?: 7 | 8;
  stopBits?: 1 | 2;
  parity?: "none" | "even" | "odd";
  /** Limits the picker to these USB devices. */
  filters?: Array<{ usbVendorId?: number; usbProductId?: number }>;
}

/** An open serial port. Bytes only; nothing else about the port is shared. */
interface SerialPortHandle {
  write: (data: Uint8Array) => Promise<void>;
  close: () => Promise<void>;
}

export interface SerialApi {
  /** False when the browser has no Web Serial (Firefox, Safari, mobile). */
  readonly available: boolean;
  /** Null when the person closed the picker without picking a port. */
  request: (
    options: SerialRequestOptions,
    events: { onData: (chunk: Uint8Array) => void; onClose: () => void },
  ) => Promise<SerialPortHandle | null>;
}
