// What a catch block caught can be anything, so read it through these.

/**
 * @param {unknown} error
 * @returns {string}
 */
function errorMessage(error) {
  if (error && typeof error === "object" && "message" in error) {
    if (error.message) return String(error.message);
  }
  return String(error);
}

/**
 * The code of a Node or Termix error, such as "ENOENT".
 * @param {unknown} error
 * @returns {unknown}
 */
function errorCode(error) {
  if (error && typeof error === "object" && "code" in error) return error.code;
  return undefined;
}

module.exports = { errorMessage, errorCode };
