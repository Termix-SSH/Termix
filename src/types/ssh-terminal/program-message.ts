/** The longest message a program on a host can show. */
export const PROGRAM_MESSAGE_MAX = 200;

// Characters that draw nothing or turn the reading direction around, which
// could make a message look like something else.
const INVISIBLE =
  /[\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]|[\ufe00-\ufe0f]|\udb40[\udc00-\udfff]/g;

/**
 * One line of plain text from what a program sent. The browser and the server
 * both run it, so neither has to trust the other.
 */
export function cleanProgramMessage(value: string): string {
  const text = value
    .slice(0, 4096)
    .replace(INVISIBLE, "")
    .replace(/[\u0000-\u001f\u007f-\u009f\s]+/g, " ")
    // Some alert channels turn [text](address) into a link that hides where
    // it goes.
    .replace(/\]\(/g, "] (")
    .trim();
  const letters = [...text];
  return letters.length > PROGRAM_MESSAGE_MAX
    ? `${letters.slice(0, PROGRAM_MESSAGE_MAX - 1).join("")}…`
    : text;
}
