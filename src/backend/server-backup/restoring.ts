/**
 * While a restore runs no account is made here. It would be gone after the
 * restart, along with everything saved in it.
 */

let restoring = false;

export const isRestoring = () => restoring;

export function setRestoring(value: boolean): void {
  restoring = value;
}
