// The EFF large word list for passphrases, 7776 words.
// https://www.eff.org/dice by the Electronic Frontier Foundation, CC BY 3.0 US.
import words from "./eff-words.txt?raw";

export const PASSWORD_WORDS = words.trim().split(/\s+/);
