/** Why a session can't be opened, as the answer to the request. */
export class ConnectProblem extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
