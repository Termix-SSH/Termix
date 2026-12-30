export type LoginView =
  "login" | "register" | "reset" | "second-factor" | "external" | "restore";

interface Heading {
  title: string;
  description?: string;
}

const HEADINGS: Record<Exclude<LoginView, "register">, Heading> = {
  login: { title: "auth.loginTitle" },
  external: {
    title: "auth.loginWithExternal",
    description: "auth.loginWithExternalDesc",
  },
  reset: { title: "auth.forgotPassword" },
  "second-factor": {
    title: "auth.twoFactorAuth",
    description: "auth.secondFactorText",
  },
  restore: { title: "firstRun.restore" },
};

/** The text keys above the form of a view. */
export function loginHeading(
  view: LoginView,
  { firstUser, invited }: { firstUser: boolean; invited: boolean },
): Heading {
  if (view !== "register") return HEADINGS[view];
  if (firstUser)
    return {
      title: "auth.firstAdmin.title",
      description: "auth.firstAdmin.text",
    };
  if (invited)
    return { title: "auth.invite.title", description: "auth.inviteIntro" };
  return { title: "auth.registerTitle" };
}
