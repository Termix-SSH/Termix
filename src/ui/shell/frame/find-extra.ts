import { ZapIcon } from "@/components/icons";
import { parsePastedAddress } from "@/hosts/editor/parse-address";
import { setTypedAddress } from "@/lib/typed-address";
import type { FindSection } from "./find-types";
import type { PageDef } from "./pages";

/** What other tools call a page, so people who come from them find it. */
const OTHER_NAMES: Record<string, string[]> = {
  hosts: ["sessions", "servers", "machines"],
  credentials: ["keychain", "identities", "ssh keys", "passwords", "logins"],
  tunnel: ["port forwarding", "forwards", "socks proxy"],
  snippets: ["scripts", "commands", "macros"],
  connections: ["open sessions", "background sessions"],
  "quick-connect": ["ad hoc connect", "new session"],
  "local-terminal": ["local shell", "powershell", "wsl"],
  recordings: ["session logs", "playback"],
};

export function otherNames(pageId: string): string[] {
  return OTHER_NAMES[pageId] ?? [];
}

const IPV4 = /^(?:\d{1,3}\.){3}\d{1,3}$/;

/**
 * "Connect to ..." for a typed address, like root@10.0.0.5, 10.0.0.5:2222 or
 * a whole ssh command. It opens Quick connect filled in, so nothing connects
 * by itself.
 */
export function connectSections(
  query: string,
  pages: PageDef[],
  open: (type: string) => void,
  t: (key: string, values?: Record<string, unknown>) => string,
): FindSection[] {
  if (!pages.some((page) => page.id === "quick-connect")) return [];
  const text = query.trim();
  const address =
    parsePastedAddress(text) ?? (IPV4.test(text) ? { ip: text } : null);
  if (!address) return [];
  const { ip, port, username } = address;
  const host = ip.includes(":") ? `[${ip}]` : ip;
  const name = `${username ? `${username}@` : ""}${host}${port ? `:${port}` : ""}`;
  return [
    {
      id: "connect",
      label: t("nav.quickConnect"),
      items: [
        {
          id: "connect-typed",
          label: t("frame.find.connectTo", { address: name }),
          icon: ZapIcon,
          run: () => {
            setTypedAddress(address);
            open("quick-connect");
          },
        },
      ],
    },
  ];
}
