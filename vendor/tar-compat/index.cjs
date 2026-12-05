// node-gyp passes tar.extract({ cwd, ... }) to stream.pipeline as a stream.
// tar 8 reads its input from an option, so without input or file this hands
// pipeline a function that feeds it the source. Drop this once node-gyp takes
// tar 8 (nodejs/node-gyp#3396).
const tar = require("tar");

function extract(options, files) {
  if (options && options.file == null && options.input == null) {
    return (source) => tar.extract({ ...options, input: source }, files);
  }
  return tar.extract(options, files);
}

module.exports = { ...tar, extract, x: extract };
