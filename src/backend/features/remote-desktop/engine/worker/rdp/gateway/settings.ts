/** What the server adds to a session's settings for an RD Gateway. */
export const GATEWAY_SETTING_PREFIX = "termix-gateway-";
export const GATEWAY_DIAL_HOST = `${GATEWAY_SETTING_PREFIX}dial-host`;
export const GATEWAY_DIAL_PORT = `${GATEWAY_SETTING_PREFIX}dial-port`;
export const GATEWAY_CERTIFICATE = `${GATEWAY_SETTING_PREFIX}certificate`;
export const GATEWAY_CONSENT = `${GATEWAY_SETTING_PREFIX}consent`;
export const GATEWAY_CAN_ASK = `${GATEWAY_SETTING_PREFIX}can-ask`;

/** The instruction that shows a question to the session's owner. */
export const GATEWAY_QUESTION = "termix-gateway-question";
