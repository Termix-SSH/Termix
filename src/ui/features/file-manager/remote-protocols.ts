import type { ComponentType } from "react";
import type {
  HostEditorSectionProps,
  QuickConnectOptions,
  TermixApp,
} from "@/app-api";
import { FileDirectoryIcon } from "@/components/icons";
import { lazyPart } from "@/lib/lazy-part";
import { REMOTE_PROTOCOLS, type RemoteProtocolId } from "./lib/file-protocol";

const FtpHostSection = lazyPart(() =>
  import("./RemoteHostSections.tsx").then((m) => m.FtpHostSection),
);
const SmbHostSection = lazyPart(() =>
  import("./RemoteHostSections.tsx").then((m) => m.SmbHostSection),
);
const WebdavHostSection = lazyPart(() =>
  import("./RemoteHostSections.tsx").then((m) => m.WebdavHostSection),
);

/**
 * How each protocol shows in Quick Connect and the host editor. A new one is
 * its id in lib/file-protocol.ts, an entry here, and its server side in
 * backend/features/file-manager/remote-fs.
 */
const PROTOCOLS: Record<
  RemoteProtocolId,
  {
    defaultPort: number;
    section: ComponentType<HostEditorSectionProps>;
    quickConnect: QuickConnectOptions;
  }
> = {
  ftp: {
    defaultPort: 21,
    section: FtpHostSection,
    quickConnect: {
      fields: [
        {
          key: "secure",
          labelKey: "ftp.security",
          kind: "select",
          defaultValue: "none",
          options: [
            { value: "none", labelKey: "ftp.securityNone" },
            { value: "explicit", labelKey: "ftp.securityExplicit" },
            { value: "implicit", labelKey: "ftp.securityImplicit" },
          ],
        },
        {
          key: "allowSelfSigned",
          labelKey: "ftp.allowSelfSigned",
          kind: "switch",
        },
      ],
    },
  },
  webdav: {
    defaultPort: 443,
    section: WebdavHostSection,
    quickConnect: {
      fields: [
        {
          key: "https",
          labelKey: "webdav.https",
          hintKey: "webdav.httpsDesc",
          kind: "switch",
          defaultValue: "true",
        },
        { key: "path", labelKey: "webdav.path", hintKey: "webdav.pathHint" },
        {
          key: "allowSelfSigned",
          labelKey: "ftp.allowSelfSigned",
          kind: "switch",
        },
      ],
    },
  },
  smb: {
    defaultPort: 445,
    section: SmbHostSection,
    quickConnect: {
      showDomain: true,
      fields: [
        { key: "share", labelKey: "smb.share", hintKey: "smb.shareHint" },
      ],
    },
  },
};

export function registerRemoteProtocols(app: TermixApp): void {
  const ids = Object.keys(PROTOCOLS) as RemoteProtocolId[];
  ids.forEach((id, index) => {
    const { defaultPort, section, quickConnect } = PROTOCOLS[id];
    app.registerHostProtocol({
      id,
      settingKey: REMOTE_PROTOCOLS[id],
      portKey: `${id}Port`,
      defaultPort,
      titleKey: `${id}.title`,
      descriptionKey: `${id}.description`,
      connectionOriginNoteKey: `${id}.originNote`,
      icon: FileDirectoryIcon,
      order: 70 + index,
      quickConnect,
    });
    app.registerHostEditorSection({
      id,
      group: "top",
      titleKey: `${id}.title`,
      icon: FileDirectoryIcon,
      order: 14 + index,
      visible: (protocols) => !!protocols[REMOTE_PROTOCOLS[id]],
      // Shown in the simple host editor (SDK 2.10.0).
      ...{ simple: true },
      component: section,
    });
  });
}
