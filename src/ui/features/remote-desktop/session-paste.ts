/** What a paste does in a session, and a picture that was copied there. */
import { toast } from "sonner";
import { copyImageToClipboard } from "@/lib/clipboard";
import {
  pasteModifierFor,
  pasteTextToRemote,
  sendPasteKeys,
  type createClipboardSync,
  type GuacamoleClipboardClient,
} from "./guacamole-clipboard.ts";
import {
  filesMark,
  readPicture,
  type LocalFile,
  type LocalPaste,
} from "./local-paste.ts";
import type { OfferResult, SessionClipboard } from "./session-clipboard.ts";

type Translate = (key: string, params?: Record<string, unknown>) => string;
type Sync = ReturnType<typeof createClipboardSync>;

export interface PasteTarget {
  client: GuacamoleClipboardClient;
  /** Null when the session only takes text. */
  clipboard: SessionClipboard | null;
  sync: Sync;
  protocol: string | undefined;
  t: Translate;
}

const REFUSED: Record<Exclude<OfferResult, "">, string> = {
  disabled: "filesOff",
  count: "tooMany",
  size: "tooLargeIn",
  empty: "nothingToPaste",
  server: "notTaken",
  timeout: "notTaken",
};

/** Offers files to the session. False when it did not take them. */
export async function offerFiles(
  { clipboard, sync, t }: Omit<PasteTarget, "client" | "protocol">,
  files: LocalFile[],
): Promise<boolean> {
  const mark = filesMark(files);
  if (!sync.shouldSend(mark)) return true;
  const result: OfferResult = clipboard
    ? await clipboard.offer(files)
    : "disabled";
  if (result === "") return true;
  sync.note("");
  toast.error(t(`remoteDesktop.clipboard.${REFUSED[result]}`));
  return false;
}

/**
 * Brings the session's clipboard up to date with a local paste, then presses
 * its paste keys. Files win over the names a file manager adds as text, and
 * text wins over the picture an office program adds.
 */
export async function pasteInto(
  target: PasteTarget,
  paste: LocalPaste,
  pressed?: Record<number, boolean>,
  useInsert = false,
): Promise<void> {
  const { client, clipboard, sync, t } = target;
  const modifier = pasteModifierFor(target.protocol);
  // A device reads Ctrl+V as a control character. The Telnet engine pastes on
  // Shift+Insert.
  const insert = useInsert || target.protocol === "telnet";
  const keys = () => sendPasteKeys(client, modifier, pressed, insert);
  if (paste.files && clipboard?.allowed.filesIn) {
    if (await offerFiles(target, await paste.files())) keys();
    return;
  }
  if (paste.text) {
    if (sync.shouldSend(paste.text)) {
      pasteTextToRemote(client, paste.text, modifier, pressed, insert);
    } else keys();
    return;
  }
  if (paste.files && clipboard) {
    toast.error(t("remoteDesktop.clipboard.filesOff"));
    return;
  }
  if (paste.picture && clipboard?.allowed.pictureIn) {
    try {
      const { png, mark } = await readPicture(paste.picture);
      if (sync.shouldSend(mark) && !(await clipboard.sendPicture(png))) {
        sync.note("");
        toast.error(t("remoteDesktop.clipboard.pictureTooLarge"));
        return;
      }
    } catch {
      toast.error(t("remoteDesktop.clipboard.pictureUnreadable"));
      return;
    }
  }
  keys();
}

/** Says why something copied in the session did not come over. */
export function refusalKey(reason: string): string {
  if (reason === "count") return "remoteDesktop.clipboard.tooManyOut";
  if (reason === "picture") return "remoteDesktop.clipboard.pictureTooLargeOut";
  return "remoteDesktop.clipboard.tooLargeOut";
}

/** Copies a picture from the session here, or says how to get it. */
export async function keepPicture(
  png: Blob,
  sync: Sync,
  t: Translate,
): Promise<void> {
  try {
    sync.note((await readPicture(png)).mark);
  } catch {
    return;
  }
  if (await copyImageToClipboard(Promise.resolve(png))) return;
  if (!window.isSecureContext) {
    toast.info(t("remoteDesktop.toolbar.screenshotNeedsHttps"));
    return;
  }
  // Firefox and Safari only take a picture right in a click.
  toast.info(t("remoteDesktop.clipboard.pictureWaiting"), {
    action: {
      label: t("remoteDesktop.toolbar.screenshotCopy"),
      onClick: () => {
        void copyImageToClipboard(Promise.resolve(png)).then((copied) => {
          if (!copied) toast.error(t("remoteDesktop.clipboard.pictureFailed"));
        });
      },
    },
  });
}
