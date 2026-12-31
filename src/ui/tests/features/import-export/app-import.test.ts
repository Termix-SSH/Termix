import { gzipSync } from "node:zlib";
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import {
  decodeFileBytes,
  importErrorMessage,
  ImportTooLargeError,
  importSummary,
  readImportFiles,
} from "@/features/import-export/app-import";
import { zipSshConfig } from "@/features/import-export/ssh-config-download";

const utf16le = (text: string, bom = true) => {
  const body = new Uint8Array(text.length * 2);
  for (let i = 0; i < text.length; i++) {
    body[i * 2] = text.charCodeAt(i) & 0xff;
    body[i * 2 + 1] = text.charCodeAt(i) >> 8;
  }
  return bom ? new Uint8Array([0xff, 0xfe, ...body]) : body;
};

describe("decodeFileBytes", () => {
  const reg =
    "Windows Registry Editor Version 5.00\r\n[HKEY_CURRENT_USER\\Software]";

  it("reads a regedit export written as UTF-16", () => {
    expect(decodeFileBytes(utf16le(reg))).toBe(reg);
  });

  it("reads UTF-16 without a byte order mark", () => {
    expect(decodeFileBytes(utf16le(reg, false))).toBe(reg);
  });

  it("reads UTF-8 with and without a mark", () => {
    const bytes = new TextEncoder().encode("Label,Host\nü,1");
    expect(decodeFileBytes(bytes)).toBe("Label,Host\nü,1");
    expect(decodeFileBytes(new Uint8Array([0xef, 0xbb, 0xbf, ...bytes]))).toBe(
      "Label,Host\nü,1",
    );
  });

  it("reads a file written in the Windows code page", () => {
    // "Büro – 1" as Windows-1252, which is not valid UTF-8.
    const bytes = new Uint8Array([
      0x42, 0xfc, 0x72, 0x6f, 0x20, 0x96, 0x20, 0x31,
    ]);
    expect(decodeFileBytes(bytes)).toBe("B\u00fcro \u2013 1");
  });
});

describe("readImportFiles", () => {
  const xml = "<RTSZDocument><RoyalDocument/></RTSZDocument>";
  const file = (bytes: Uint8Array | string, name: string) =>
    new File([bytes as BlobPart], name);
  const zipped = async (entries: Record<string, string>) => {
    const zip = new JSZip();
    for (const [name, content] of Object.entries(entries)) {
      zip.file(name, content);
    }
    return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
  };

  it("reads plain files as they are", async () => {
    expect(await readImportFiles([file(xml, "a.rtsz")])).toEqual([
      { name: "a.rtsz", content: xml },
    ]);
  });

  it("unpacks a zipped Royal TS document", async () => {
    const bytes = await zipped({ "doc.rtsx": xml, "icon.png": "no" });
    expect(await readImportFiles([file(bytes, "a.rtsz")])).toEqual([
      { name: "a.rtsz", content: xml },
    ]);
  });

  it("unpacks a gzipped Royal TS document", async () => {
    const bytes = new Uint8Array(gzipSync(xml));
    expect(await readImportFiles([file(bytes, "a.rtsz")])).toEqual([
      { name: "a.rtsz", content: xml },
    ]);
  });

  it("stops at files that unpack or add up to too much", async () => {
    const huge = "a".repeat(21 * 1024 * 1024);
    const zip = await zipped({ "doc.xml": huge });
    for (const picked of [
      file(zip, "a.rtsz"),
      file(new Uint8Array(gzipSync(huge)), "a.rtsz"),
      file(huge, "a.csv"),
    ]) {
      await expect(readImportFiles([picked])).rejects.toBeInstanceOf(
        ImportTooLargeError,
      );
    }
  });
});

describe("zipSshConfig", () => {
  it("keeps the config and keys private to their owner", async () => {
    const bytes = await zipSshConfig({
      config: "Host web\n",
      keys: [{ path: "termix/web", content: "KEY" }],
      count: 1,
    });
    const zip = await JSZip.loadAsync(bytes);
    expect(await zip.files["termix_config"].async("string")).toBe("Host web\n");
    expect(await zip.files["termix/web"].async("string")).toBe("KEY");
    expect(Number(zip.files["termix/web"].unixPermissions) & 0o777).toBe(0o600);
  });
});

describe("importSummary", () => {
  const t = (key: string, options: { count: number }) =>
    `${options.count} ${key.split(".")[1]}`;

  it("says what was skipped and leaves out what did not happen", () => {
    expect(importSummary(t, { success: 1, updated: 0, skipped: 2 })).toBe(
      "1 imported, 2 skipped",
    );
    expect(importSummary(t, { success: 0, updated: 3, failed: 1 })).toBe(
      "0 imported, 3 updated, 1 failed",
    );
  });
});

describe("importErrorMessage", () => {
  const t = (key: string, values?: Record<string, unknown>) =>
    values ? `${key}:${JSON.stringify(values)}` : key;
  const answer = (data: Record<string, unknown>) =>
    Object.assign(new Error("Request failed with status code 400"), {
      response: { data },
    });

  it("says what is wrong instead of the status code", () => {
    expect(importErrorMessage(t, answer({ code: "unknownFormat" }), "f")).toBe(
      "appImport.unknownFormat",
    );
    expect(importErrorMessage(t, answer({ code: "tooMany" }), "f")).toBe(
      'appImport.tooMany:{"max":10000}',
    );
    expect(
      importErrorMessage(
        t,
        answer({ code: "wrongPassword", error: "The vault is wrong" }),
        "f",
      ),
    ).toBe("The vault is wrong");
    expect(importErrorMessage(t, new Error("Network Error"), "f")).toBe("f");
  });
});
