import { discord } from "./discord.js";
import { email } from "./email.js";
import { gotify } from "./gotify.js";
import { matrix } from "./matrix.js";
import { mobile } from "./mobile.js";
import { ntfy } from "./ntfy.js";
import { pushover } from "./pushover.js";
import { slack } from "./slack.js";
import { teams } from "./teams.js";
import { telegram } from "./telegram.js";
import { webhook } from "./webhook.js";
import { webpush } from "./webpush.js";
import type { ChannelList } from "./types.js";

/**
 * Every place alerts can go. A new one is a file here, its id in
 * types/alerts/types.ts, its fields in ui/features/alerts/channels.ts and a
 * test.
 */
export const CHANNELS: ChannelList = {
  webhook,
  ntfy,
  discord,
  telegram,
  slack,
  teams,
  gotify,
  pushover,
  matrix,
  email,
  mobile,
  webpush,
};
