/**
 * The yaml library takes many seconds on a few KB of nested braces, so text
 * that opens more than this at once is not given to it.
 */
const MAX_OPEN = 100;

export function yamlNestsTooDeep(source: string): boolean {
  let open = 0;
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (char === "{" || char === "[") {
      if (++open > MAX_OPEN) return true;
    } else if ((char === "}" || char === "]") && open > 0) {
      open--;
    }
  }
  return false;
}
