import { toast } from "sonner";
import type { TerminalSession } from "./terminal-session";
import {
  buildFileUploadFormData,
  buildImageUploadFormData,
  isConvertibleImage,
  selectImageUploadApi,
  type TerminalImageUploadSource,
} from "../terminal-image-upload";
import { createTerminalImageDropHandlers } from "../terminal-image-drop";
import { TERMINAL_UPLOAD_MAX_BYTES } from "../../../../../types/ssh-terminal/terminal-upload";
import { getErrorMessage } from "../terminal-helpers";

type ApiError = {
  response?: { data?: { error?: string; message?: string; code?: string } };
};

function uploadErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) return error.message;
  const data = (error as ApiError)?.response?.data;
  return data?.error || data?.message || fallback;
}

/**
 * Posts a file to the server, which saves it on the host and answers with
 * the path. The path is typed at the prompt.
 */
async function upload(
  s: TerminalSession,
  route: "/image-upload" | "/file-upload",
  form: FormData,
  keys: { done: string; notPasted: string; failed: string },
): Promise<void> {
  const t = s.t;
  s.set({ uploading: true });
  try {
    const api = selectImageUploadApi(
      s.sessionOrigin,
      s.env.api,
      s.env.remoteApi,
    );
    const response = await api.post(route, form, {
      headers: { "Content-Type": undefined },
    });
    const { shellPath } = response.data as { shellPath: string };
    if (s.send({ type: "input", data: s.uploadedPath.path(shellPath) })) {
      toast.success(t(keys.done, { path: shellPath }));
    } else {
      toast.warning(t(keys.notPasted, { path: shellPath }));
    }
  } catch (error) {
    const code = (error as ApiError)?.response?.data?.code;
    // With image storage set to local, only images can be uploaded.
    if (code === "FILE_LOCAL_STORAGE_UNSUPPORTED") {
      toast.error(t("terminal.imageChooseFile"));
      return;
    }
    const message = uploadErrorMessage(error, t(keys.failed));
    toast.error(code ? `${message} (${code})` : message);
  } finally {
    s.set({ uploading: false });
  }
}

export async function uploadImage(
  s: TerminalSession,
  file: File,
  source: TerminalImageUploadSource,
): Promise<void> {
  if (s.props.link) return;
  if (file.type && !file.type.startsWith("image/")) {
    toast.error(s.t("terminal.imageChooseFile"));
    return;
  }
  const form = buildImageUploadFormData(
    file,
    s.props.hostConfig.instanceId ?? "",
    source,
  );
  await upload(s, "/image-upload", form, {
    done: "terminal.imageUploaded",
    notPasted: "terminal.imageUploadedNotPasted",
    failed: "terminal.imageUploadFailed",
  });
}

/** A dropped file that is not an image goes up as it is. */
async function uploadFile(s: TerminalSession, file: File): Promise<void> {
  if (file.size > TERMINAL_UPLOAD_MAX_BYTES) {
    toast.error(s.t("terminal.fileTooLarge", { name: file.name }));
    return;
  }
  const form = buildFileUploadFormData(
    file,
    s.props.hostConfig.instanceId ?? "",
  );
  await upload(s, "/file-upload", form, {
    done: "terminal.fileUploaded",
    notPasted: "terminal.fileUploadedNotPasted",
    failed: "terminal.fileUploadFailed",
  });
}

/** One at a time, so the paths are typed in drop order. */
export async function uploadDroppedFiles(
  s: TerminalSession,
  files: File[],
): Promise<void> {
  for (const file of files) {
    if (isConvertibleImage(file)) await uploadImage(s, file, "file");
    else await uploadFile(s, file);
  }
}

/** The Upload image menu entry: pick a picture from this device. */
export function pickImage(s: TerminalSession): void {
  if (s.state.uploading) return;
  const input = document.createElement("input");
  input.type = "file";
  input.accept = "image/*";
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    if (file) void uploadImage(s, file, "file");
  });
  input.click();
}

async function toPng(blob: Blob, type: string): Promise<File> {
  const original = new File([blob], "clipboard-image.png", { type });
  // Native PNG bytes stay as they are; some platforms decode transparent
  // PNGs wrong through canvas. Only other formats are converted.
  if (type === "image/png" || typeof createImageBitmap !== "function") {
    return original;
  }
  try {
    const bitmap = await createImageBitmap(blob);
    try {
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext("2d");
      if (!context) return original;
      context.drawImage(bitmap, 0, 0);
      const png = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/png"),
      );
      return png
        ? new File([png], "clipboard-image.png", { type: "image/png" })
        : original;
    } finally {
      bitmap.close();
    }
  } catch {
    return original;
  }
}

/** The Paste image menu entry. */
export async function pasteClipboardImage(s: TerminalSession): Promise<void> {
  const t = s.t;
  if (!navigator.clipboard?.read) {
    toast.error(t("terminal.imageClipboardUnavailable"));
    return;
  }
  s.set({ uploading: true });
  try {
    for (const item of await navigator.clipboard.read()) {
      const type = item.types.find((type) => type.startsWith("image/"));
      if (!type) continue;
      const file = await toPng(await item.getType(type), type);
      await uploadImage(s, file, "clipboard");
      return;
    }
    toast.error(t("terminal.imageClipboardEmpty"));
  } catch (error) {
    toast.error(getErrorMessage(error, t("terminal.clipboardImageReadFailed")));
  } finally {
    s.set({ uploading: false });
  }
}

/** Drag and drop on the terminal box. */
export function dropHandlers(s: TerminalSession) {
  return createTerminalImageDropHandlers({
    uploadFiles: (files) => void uploadDroppedFiles(s, files),
    rejectFolders: () => toast.error(s.t("terminal.fileDropFolder")),
    setDragging: (dragOver) => s.set({ dragOver }),
  });
}
