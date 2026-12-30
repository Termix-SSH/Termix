/**
 * The XML a WebDAV server answers a folder request with. It comes in pieces of
 * any size, and the pieces must not change what is read.
 */
import assert from "node:assert";
import {
  MultistatusReader,
  parseMultistatus,
} from "../../../features/file-manager/remote-fs/webdav-listing.js";
import { fuzz, hostile } from "../../fuzz/harness.js";

const answer =
  '<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">' +
  "<d:response><d:href>/dav/photos/</d:href><d:propstat><d:prop>" +
  "<d:resourcetype><d:collection/></d:resourcetype>" +
  "<d:getlastmodified>Thu, 24 Dec 2026 10:15:00 GMT</d:getlastmodified>" +
  "</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>" +
  "<D:response><D:href>http://box/dav/photos/a%20&amp;%C3%A9.jpg</D:href>" +
  "<D:propstat><D:prop><D:resourcetype/>" +
  "<D:getcontentlength>120</D:getcontentlength></D:prop></D:propstat>" +
  "</D:response></d:multistatus>";

function attempt<T>(read: () => T): T | null {
  try {
    return read();
  } catch (error) {
    if ((error as Error).name !== "RemoteStopError") throw error;
    return null;
  }
}

fuzz({
  name: "webdav-multistatus",
  input: hostile([answer], {
    words: [
      "<d:response>",
      "</d:response>",
      "<d:href>",
      "</d:href>",
      "<d:collection/>",
      "<d:getcontentlength>",
      "<",
      ">",
      "&amp;",
      "%",
      "%2e%2e%2f",
      "../",
    ],
  }),
  run(input) {
    const xml = input.toString("utf8");
    const whole = attempt(() => parseMultistatus(xml, "/dav"));
    const pieces = attempt(() => {
      const reader = new MultistatusReader("/dav");
      for (let at = 0, n = 0; at < xml.length; n++) {
        const size = 1 + (input[n % input.length] % 97);
        reader.feed(xml.slice(at, (at += size)));
      }
      return reader.entries;
    });
    for (const entry of whole ?? []) {
      assert(entry.path.startsWith("/"), "a path without its slash");
    }
    if (whole && pieces) assert.deepStrictEqual(pieces, whole);
  },
});
