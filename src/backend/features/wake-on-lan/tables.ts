import {
  boolean,
  defineTable,
  id,
  integer,
  refHost,
  text,
  timestamp,
  varchar,
} from "../../plugins/sdk/db.js";

/**
 * The plugin's table, one row per host. Core only reads the SecureON password
 * and the port from it; the rest stays for a server that goes back to 26.12.
 */
export const devices = defineTable(
  "devices",
  {
    id: id(),
    hostId: refHost(),
    lanIp: varchar(64).notNull().default(""),
    netmask: varchar(64).notNull().default(""),
    description: text(),
    linkUrl: text(),
    autoOpenLink: boolean().notNull().default(false),

    wakeFrom: integer(),
    wakePort: integer().notNull().default(9),
    wakeMode: varchar(12).notNull().default("magic"),
    wakeCommandSealed: text(),
    wakeTimeout: integer().notNull().default(120),
    wakeConfirm: boolean().notNull().default(false),
    wakeCron: varchar(120).notNull().default(""),
    secureOnSealed: text(),

    statusFrom: integer(),
    ports: varchar(255).notNull().default(""),
    pingCommandSealed: text(),

    shutdownMode: varchar(12).notNull().default("none"),
    shutdownCommandSealed: text(),
    shutdownTimeout: integer().notNull().default(120),
    shutdownConfirm: boolean().notNull().default(true),
    shutdownCron: varchar(120).notNull().default(""),

    commandTarget: varchar(12).notNull().default("host"),
    commandRelay: integer(),

    solEnabled: boolean().notNull().default(false),
    solPort: integer().notNull().default(8009),
    solUser: varchar(120).notNull().default(""),
    solPasswordSealed: text(),

    useBmc: boolean().notNull().default(false),

    status: varchar(12).notNull().default("unknown"),
    openPorts: varchar(255).notNull().default(""),
    statusChangedAt: timestamp(),
    lastSeenAt: timestamp(),
    lastWakeRunAt: timestamp(),
    lastShutdownRunAt: timestamp(),
    updatedBy: varchar(255),
  },
  {
    uniques: [{ name: "idx_p_wake_on_lan_devices_host", columns: ["hostId"] }],
  },
);
