import { APP_VERSION } from "@/lib/app-version";

/** The release notes of this build, or every release in a dev build. */
export function whatsNewUrl(version = APP_VERSION): string {
  return version ? `${RELEASES}/tag/v${version}` : RELEASES;
}

/** Account, alerts, settings and hide sidebar, at the sidebar foot. */
export const RELEASES = "https://github.com/Termix-SSH/Termix/releases";
