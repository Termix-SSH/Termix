// What the installer told the system about links and .rdp files. Run by
// itself after an uninstall, it fails when any of it is still there.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const SCHEMES = ["ssh", "rdp", "vnc"];
const CLASSES = "Software\\Classes";
const CAPABILITIES = "Software\\Termix\\Capabilities";
const MIME_FILE = "/usr/share/mime/packages/termix.xml";

/** A registry value for this user or the whole computer, or null. */
function registry(key, name) {
  for (const root of ["HKCU", "HKLM"]) {
    try {
      const text = execFileSync(
        "reg",
        ["query", `${root}\\${key}`, ...(name ? ["/v", name] : ["/ve"])],
        { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
      );
      const found = /REG_\w+[ \t]*(.*)/.exec(text);
      if (found) return found[1].trim();
    } catch {
      // Not there.
    }
  }
  return null;
}

const command = (id) => registry(`${CLASSES}\\${id}\\shell\\open\\command`);

function onWindows(app) {
  const opens = `"${app}" "%1"`.toLowerCase();
  for (const id of ["Termix.link", "Termix.rdp"])
    assert.equal(command(id)?.toLowerCase(), opens, id);
  for (const scheme of SCHEMES)
    assert.equal(
      registry(`${CAPABILITIES}\\URLAssociations`, scheme),
      "Termix.link",
    );
  assert.equal(
    registry(`${CAPABILITIES}\\FileAssociations`, ".rdp"),
    "Termix.rdp",
  );
  assert.equal(
    registry("Software\\RegisteredApplications", "Termix"),
    CAPABILITIES,
  );
  assert.notEqual(
    registry(`${CLASSES}\\.rdp\\OpenWithProgids`, "Termix.rdp"),
    null,
  );
  // Offered, not taken.
  assert.doesNotMatch(registry(`${CLASSES}\\.rdp`) ?? "", /termix/i);
  for (const scheme of SCHEMES)
    assert.doesNotMatch(command(scheme) ?? "", /termix/i);
}

function onMac(resources) {
  const list = JSON.parse(
    execFileSync(
      "plutil",
      ["-convert", "json", "-o", "-", path.join(resources, "../Info.plist")],
      { encoding: "utf8" },
    ),
  );
  const schemes = list.CFBundleURLTypes.flatMap((t) => t.CFBundleURLSchemes);
  assert.deepEqual(schemes.sort(), ["rdp", "ssh", "termix", "vnc"]);
  const file = list.CFBundleDocumentTypes.find((type) =>
    type.CFBundleTypeExtensions?.includes("rdp"),
  );
  assert.equal(file?.LSHandlerRank, "Alternate");
}

function onLinux(desktopFile, installed) {
  const types = /^MimeType=(.*)$/m
    .exec(fs.readFileSync(desktopFile, "utf8"))[1]
    .split(";");
  for (const type of [
    ...["termix", ...SCHEMES].map((scheme) => "x-scheme-handler/" + scheme),
    "application/x-rdp",
  ])
    assert(types.includes(type), "Missing " + type);
  if (installed) assert.match(fs.readFileSync(MIME_FILE, "utf8"), /\*\.rdp/);
}

export function checkRegistered({ app, resources, format, desktopFile }) {
  if (process.platform === "win32") {
    if (format !== "portable") onWindows(app);
  } else if (process.platform === "darwin") onMac(resources);
  // The plain archive tells the system nothing.
  else if (format !== "portable")
    onLinux(desktopFile, format === "deb" || format === "rpm");
}

function checkRemoved({ desktopFile }) {
  if (process.platform === "linux") {
    for (const file of [desktopFile, MIME_FILE])
      assert(!fs.existsSync(file), "Still there: " + file);
    return;
  }
  for (const id of ["Termix.link", "Termix.rdp", "termix", ...SCHEMES])
    assert.doesNotMatch(command(id) ?? "", /termix/i, id + " is still there");
  for (const [key, name] of [
    ["Software\\RegisteredApplications", "Termix"],
    [`${CLASSES}\\.rdp\\OpenWithProgids`, "Termix.rdp"],
    [CAPABILITIES, "ApplicationName"],
  ])
    assert.equal(registry(key, name), null, key + " is still there");
}

if (import.meta.url === pathToFileURL(process.argv[1]).href)
  checkRemoved({ desktopFile: process.env.DESKTOP_FILE });
