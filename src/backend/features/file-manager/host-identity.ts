import {
  HOST_ADDRESS_MISMATCH_MESSAGE,
  HOST_LOGIN_REQUIRED_MESSAGE,
  HOST_NOT_ON_THIS_SERVER_MESSAGE,
} from "../shared/host-identity.js";

export type ConnectionStage =
  | "dns"
  | "tcp"
  | "handshake"
  | "auth"
  | "connected"
  | "connection"
  | "error"
  | "proxy"
  | "jump"
  | "sftp_connecting"
  | "sftp_auth"
  | "sftp_connected";

export type LogEntry = {
  id: string;
  timestamp: Date;
  type: "info" | "success" | "warning" | "error";
  stage: ConnectionStage;
  message: string;
  details?: Record<string, unknown> | string;
};

export function createConnectionLog(
  type: LogEntry["type"],
  stage: ConnectionStage,
  message: string,
  details?: Record<string, unknown>,
): Omit<LogEntry, "id" | "timestamp"> {
  return { type, stage, message, details };
}

/** The person has to send something else, and the message says what. */
export class ConnectInputError extends Error {}

export class HostAddressMismatchError extends ConnectInputError {
  constructor() {
    super(HOST_ADDRESS_MISMATCH_MESSAGE);
    this.name = "HostAddressMismatchError";
  }
}

export class HostNotOnThisServerError extends ConnectInputError {
  constructor() {
    super(HOST_NOT_ON_THIS_SERVER_MESSAGE);
    this.name = "HostNotOnThisServerError";
  }
}

/** A shared host the user can reach but has no login for. */
export class HostLoginRequiredError extends HostNotOnThisServerError {
  constructor() {
    super();
    this.message = HOST_LOGIN_REQUIRED_MESSAGE;
    this.name = "HostLoginRequiredError";
  }
}
