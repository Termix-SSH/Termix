/** What a session's page knows about its recording. */
export interface SessionRecording {
  active: boolean;
  /** An admin requires it, so it can't be stopped. */
  required: boolean;
  /** Why it ended before the session did. */
  cutShort?: string;
}
