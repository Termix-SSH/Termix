/** The OSC sequences a server's shell and programs send about themselves. */
import assert from "node:assert";
import {
  readFolderUrl,
  readOsc777,
  readOsc9,
  readOsc99,
  readPlainFolder,
  readPromptMark,
  type ShellFolder,
} from "@/features/ssh-terminal/terminal/shell/osc";
import { PROGRAM_MESSAGE_MAX } from "@/types/ssh-terminal/program-message";
import { fuzz, hostile } from "../../../../../../backend/tests/fuzz/harness";

function folder(found: ShellFolder | null): void {
  if (!found) return;
  assert(found.path.startsWith("/") && !found.path.startsWith("//"));
  assert.doesNotMatch(found.path, /[\u0000-\u001f\u007f-\u009f]/);
  assert.match(found.host, /^[a-z0-9._-]*$/);
}

function message(found: string | null): void {
  if (found === null) return;
  assert(found && [...found].length <= PROGRAM_MESSAGE_MAX);
  assert.doesNotMatch(found, /[\u0000-\u001f\u007f-\u009f\u202a-\u202e]/);
  assert(!found.includes("]("));
}

fuzz({
  name: "osc",
  input: hostile(
    [
      "A;cl=m",
      "D;130",
      "file://web-1/home/ada/My%20Work",
      "file:///C:/Users/ada",
      '9;"C:\\Users\\ada"',
      "Build [done](x)",
      "notify;Title;Body; more",
      "i=1:d=1:p=body:e=1;aGVsbG8gd29ybGQ=",
    ],
    {
      words: [
        ";",
        ":",
        "=",
        "%",
        "%00",
        "%2F",
        "//",
        "\\",
        "\u202e",
        "](",
        "\udb40\udc41",
        "e=1:",
        "d=0:",
        "p=title:",
        "9;",
        "x".repeat(2000),
      ],
    },
  ),
  run(input) {
    const data = input.toString("utf8");
    readPromptMark(data);
    folder(readFolderUrl(data));
    folder(readPlainFolder(data));
    const nine = readOsc9(data);
    if (nine) {
      if ("folder" in nine) folder(nine.folder);
      else message(nine.message);
    }
    message(readOsc777(data));
    message(readOsc99(data));
  },
});
