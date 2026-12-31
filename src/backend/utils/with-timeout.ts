/** The promise's answer, or an error once it takes longer than this. */
export function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  error: string | (() => Error),
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(typeof error === "string" ? new Error(error) : error()),
      ms,
    );
    promise.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}
