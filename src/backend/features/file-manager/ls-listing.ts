import { isPathCheckMarker } from "./path-check-marker.js";
import { joinPath } from "./open-session.js";
import { isExecutableFile, parseLsDateToTimestamp } from "./utils.js";

export interface ListedFile {
  name: string;
  type: "directory" | "link" | "file";
  size: number | undefined;
  modified: string;
  modifiedTimestamp: number;
  permissions: string;
  owner: string;
  group: string;
  linkTarget: string | undefined;
  linkTargetType?: "file" | "directory";
  linkBroken?: boolean;
  path: string;
  executable: boolean;
}

// mode, links, owner, group, size (or a device's numbers), three date words,
// then one space and the name as it is.
const LINE =
  /^(\S+)\s+\d+\s+(\S+)\s+(\S+)\s+(?:\d+,\s*\d+|(\d+))\s+(\S+\s+\S+\s+\S+) (.+)$/;

/**
 * The entries of `ls -la`, or null when the text is not a listing: a real one
 * always has the folder itself in it.
 */
export function parseLsListing(
  text: string,
  folder: string,
): ListedFile[] | null {
  const files: ListedFile[] = [];
  let sawSelf = false;
  for (const line of text.split("\n")) {
    const match = LINE.exec(line);
    if (!match) continue;
    const [, permissions, owner, group, size, date, shown] = match;
    if (shown === ".") sawSelf = true;
    if (shown === "." || shown === ".." || isPathCheckMarker(shown)) continue;

    const isDirectory = permissions.startsWith("d");
    const isLink = permissions.startsWith("l");
    const arrow = isLink ? shown.indexOf(" -> ") : -1;
    const name = arrow < 0 ? shown : shown.slice(0, arrow);
    const modified = date.replace(/\s+/g, " ");
    files.push({
      name,
      type: isDirectory ? "directory" : isLink ? "link" : "file",
      size: isDirectory || !size ? undefined : Number(size),
      modified,
      modifiedTimestamp: parseLsDateToTimestamp(modified),
      permissions,
      owner,
      group,
      linkTarget: arrow < 0 ? undefined : shown.slice(arrow + 4),
      path: joinPath(folder, name),
      executable:
        !isDirectory && !isLink && isExecutableFile(permissions, name),
    });
  }
  return files.length || sawSelf ? files : null;
}
