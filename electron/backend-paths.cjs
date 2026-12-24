// Files the system or another process opens have to be real ones, next to the
// asar. A macOS build for both chips names its archives app-arm64.asar and
// app-x64.asar.

/** @param {string} appRoot */
function getUnpackedAppRoot(appRoot) {
  return appRoot.replace(
    /app(-[a-z0-9]+)?\.asar(?!\.unpacked)/,
    "app$1.asar.unpacked",
  );
}

module.exports = { getUnpackedAppRoot };
