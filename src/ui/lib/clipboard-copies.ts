let copies = 0;

/** Every copy Termix makes counts, so clearing a password never eats a later one. */
export function noteCopy(): void {
  copies += 1;
}

export function copyCount(): number {
  return copies;
}
