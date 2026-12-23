export {
  CONTAINER_ID_RE,
  DOCKER_TIMESTAMP_RE,
} from "../../hosts/scripts/index.js";

export type LogLevel = "info" | "success" | "warning" | "error";

/** One line of the connection log the panel shows while connecting. */
export interface ConnectionLogLine {
  type: LogLevel;
  stage: string;
  message: string;
}

export function connectionLog(
  type: LogLevel,
  stage: string,
  message: string,
): ConnectionLogLine {
  return { type, stage, message };
}
