/**
 * A server that ran the TOTP and Passkeys plugins keeps everything when core
 * takes them over: the migration rows the plugins recorded still match, so
 * nothing runs again, and the rows they wrote still sign people in.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { base32Decode, hotp } from "../../auth/totp.js";
import { splitStatements } from "../../plugins/sdk/ddl.js";

vi.mock("../../crypto/system-crypto.js", () =>
  import("../fixtures/feature-harness.js").then((m) => m.mockSystemCrypto),
);
vi.mock("../../database/repositories/factory.js", () =>
  import("../fixtures/feature-harness.js").then((m) => m.mockRepositoryFactory),
);
vi.mock("../../auth/core-auth.js", () =>
  import("../fixtures/feature-harness.js").then((m) => m.mockCoreAuth),
);
vi.mock("../../auth/login-rate-limiter.js", () =>
  import("../fixtures/feature-harness.js").then((m) => m.mockLoginRateLimiter),
);
vi.mock("../../audit/audit-logger.js", () =>
  import("../fixtures/feature-harness.js").then((m) => m.mockAuditLogger),
);
vi.mock("../../database/db/connection.js", () => ({ getDb: vi.fn() }));
const certs = vi.hoisted(() => ({ applyCertificateAuth: vi.fn() }));
vi.mock("../../hosts/ssh-certs.js", () => certs);

import {
  startFeature,
  type FeatureServer,
} from "../fixtures/feature-harness.js";
import { getSecondFactor } from "../../auth/registry.js";
import {
  applyMigrationList,
  checksum,
  migrationsFromSource,
  PluginMigrationChecksumError,
  type MigrationRunner,
} from "../../plugins/migrations.js";
import { sealForPlugin } from "../../plugins/plugin-seal.js";
import { runAsActor } from "../../plugins/actor.js";
import { getDb } from "../../database/db/connection.js";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { BUILT_IN_FEATURES } from "../../features/list.js";
import type { FeatureMigrations } from "../../features/migrations.js";
import { manifest as totpManifest } from "../../features/totp/manifest.js";
import { migrations as totpMigrations } from "../../features/totp/migrations.js";
import { manifest as webauthnManifest } from "../../features/webauthn/manifest.js";
import { migrations as webauthnMigrations } from "../../features/webauthn/migrations.js";
import { manifest as homepageManifest } from "../../features/homepage/manifest.js";
import { migrations as homepageMigrations } from "../../features/homepage/migrations.js";
import { manifest as opksshManifest } from "../../features/opkssh/manifest.js";
import { migrations as opksshMigrations } from "../../features/opkssh/migrations.js";
import {
  getSshAuthProvider,
  resetSshAuthRegistryForTests,
} from "../../hosts/connect/auth-provider-registry.js";

type Dialect = "sqlite" | "postgres" | "mysql";
const DIALECTS: Dialect[] = ["sqlite", "postgres", "mysql"];

/** What servers recorded for the released plugins: TOTP 1.1.0, Passkeys 1.4.0. */
const RELEASED: Record<string, Record<Dialect, Record<string, string>>> = {
  alerts: {
    sqlite: {
      "0001_create_alerts":
        "0d9682715a72bb913cf2332b27cc9c6b5eead1b9e9faa417bf0b3b316be539d6",
    },
    postgres: {
      "0001_create_alerts":
        "69c0e6562d60bdc11d2dce99809d02e38d3a622710397064aa83dc49d6f23b33",
    },
    mysql: {
      "0001_create_alerts":
        "2d6d63e9266c9e1ee4197f2899f6a09c51fd668fd7f3a83af9340bc09b8f8736",
    },
  },
  "host-metrics": {
    sqlite: {
      "0001_adopt_host_metrics_tables":
        "a6e93ea8af9671bc1034e4860c3551d54386f09b1be347096b4104b751b8eab6",
      "0002_bigint_network_bytes":
        "03b57ef4a4a3e387f70f87def69eeb0767ac3d28542a31f330bba3a910284ae4",
      "0003_layout_templates":
        "1cd12426de6ce2d71492d780ba80974c7773d82bd92eb2f89aaf6028123bb145",
      "0004_sync_ids":
        "8cc4807d8d9874a4b50a7dd66e6f3032f7f35af7d7da638bd1227636ebed741a",
      "0005_swap_usage":
        "a79863af20506eb2831f4cbb2903426b1ffc5153b93b8d9f794830e1a25c0e1d",
    },
    postgres: {
      "0001_adopt_host_metrics_tables":
        "b6f2cc4ba0b33054c76d258b04981197502358f263857b4fb1e8bad1d0bc91bb",
      "0002_bigint_network_bytes":
        "ac5440047754cda79088ecb477a6e8a7b15f9dfad9fbaaedefda303f0f033087",
      "0003_layout_templates":
        "1dda6476d6b2746252cc3177ed8183a1edfbc018e7f9679cf5d5a1d3b3b76b22",
      "0004_sync_ids":
        "a167a006a652afae8fafbe599cc7da1202ee03c3dd1ed5a2ffbee5d7df2de84e",
      "0005_swap_usage":
        "306411ab2c3725366beb784dc52889f516223a39fb72906d14c347e4f2f5779b",
    },
    mysql: {
      "0001_adopt_host_metrics_tables":
        "545d56a710f37cf14ae6248b96efaea121a8fcbc0ffe04811b26fb30e92e25e3",
      "0002_bigint_network_bytes":
        "3e624f91cefaedca7b0bdb013ee9d9a356acba11d04cfa72d9f5ea21a52a7cce",
      "0003_layout_templates":
        "c951dea0a7614ab994d7d1421399f9f63a2f670dd2b937417bacca2952ae181b",
      "0004_sync_ids":
        "f2bf62b5c6b2d33acda1d69c8544a6f002b95cf3b9e4875136db9cab9c401075",
      "0005_swap_usage":
        "1001b127681212efc99ac73ffbac5876c3c640d489b6d233371592715d8bc9a8",
    },
  },
  ldap: {
    sqlite: {
      "0001_create_providers":
        "70e912fdf7c9dea27505c98331ee2bfe48700174d2f91ac2d517ba3db042c035",
    },
    postgres: {
      "0001_create_providers":
        "b0bec959cb272f44b608d5f3d6d1e92780d76bb116c57fd500b7ad384050e895",
    },
    mysql: {
      "0001_create_providers":
        "670f18b00d40e74fdbc65d8f867d1034105f615480e13205f90720b6965d3812",
    },
  },
  opkssh: {
    sqlite: {
      "0001_adopt_opkssh_tokens":
        "14fd9ab840daac87fd7b7efda7b0ae3962d260ad406a14109c54810dc3f58ea1",
    },
    postgres: {
      "0001_adopt_opkssh_tokens":
        "953c78bdf9703b4642ff92c60fd7fa3cb96b8bd9be0f5a00dc4cb8181863541a",
    },
    mysql: {
      "0001_adopt_opkssh_tokens":
        "f4f279b010e4a15da43d61047c510693d8fcf4f7c2ca6d4c8643d8c7f926bf54",
    },
  },
  homepage: {
    sqlite: {
      "0001_adopt_homepage_tables":
        "a6656b11bbd2ffb7afa1de3cba85d38fa89408cfc16507fcc1f9caf3e1df3473",
      "0002_mysql_long_text":
        "739aa6d616ce4390f13098f5a1595d2b3ac12b41ee28a0d0ae4d38f330ab2431",
      "0003_adopt_recent_activity":
        "59ae4dbefa107a46d7895f3c04f08f3fc879fe421d2efbcef82b3c1b3c36cc5b",
    },
    postgres: {
      "0001_adopt_homepage_tables":
        "01687082c38240ad331313134dfd1b8e48e4a13574f8b098e0b0507631ab419c",
      "0002_mysql_long_text":
        "739aa6d616ce4390f13098f5a1595d2b3ac12b41ee28a0d0ae4d38f330ab2431",
      "0003_adopt_recent_activity":
        "e99ae318b05a1d38a5c4e11f505a939e3da84c417ff3f4291d5cc0216fc622de",
    },
    mysql: {
      "0001_adopt_homepage_tables":
        "9895a5172f116136b981c3ea897a2fbc6793ae70e3c85f6843264d7a8cff361f",
      "0002_mysql_long_text":
        "efe8ea791d9779e14dae16e718f59f8fcda28672cf64f752b5bd7b9d7d60118b",
      "0003_adopt_recent_activity":
        "2ce560cad46d712d9e9fdc301e9b597264547ccb1676fcb388385fc0b7e3aa1a",
    },
  },
  "file-manager": {
    sqlite: {
      "0001_adopt_file_manager_tables":
        "1394d3fc74d5866f6da85e098255ae5a064a4487f0da205dd02c729c33700743",
    },
    postgres: {
      "0001_adopt_file_manager_tables":
        "33e5aab5f84f349b15dd3315208c6356f3f9f714805cac2e5985358a3140f1a4",
    },
    mysql: {
      "0001_adopt_file_manager_tables":
        "0e783ebbc1a2e82f6a3d8a60be32a2b83b5fb2039ae781c7d60a2967a29d4ae8",
    },
  },
  "cloud-providers": {
    sqlite: {
      "0001_create_cloud_providers":
        "8ab4ac841b98642f6998c903e39b5ccd50282c31f60ccb5d2e8c2a3541774a84",
    },
    postgres: {
      "0001_create_cloud_providers":
        "6b343faa57172a55ab8bc60f9c51e1ce02c24856ca7b0e98cff249cd0d120666",
    },
    mysql: {
      "0001_create_cloud_providers":
        "27a4421de0021b6f478f0553329807e4fd6734432c053fc6676e553c3c05fe95",
    },
  },
  proxmox: {
    sqlite: {
      "0001_adopt_proxmox_stats":
        "4de904372841fb8d4570e0c91e515e59be3b2d7d9b49f34e7b2fec1516b54077",
      "0002_mysql_indexes":
        "a39985cc16dd124935a0fa2d3f87b74113b05b74f5b1fb89147ac6e75735d263",
    },
    postgres: {
      "0001_adopt_proxmox_stats":
        "3b73ff0d140333b81eac3b0edd9c446acabf77fd2c18af10f6ed04c6d86b9ddb",
      "0002_mysql_indexes":
        "a39985cc16dd124935a0fa2d3f87b74113b05b74f5b1fb89147ac6e75735d263",
    },
    mysql: {
      "0001_adopt_proxmox_stats":
        "64396da1486ac1288c8addca305ad223408be90ebc8ce9dc2bd0f8322f1f214c",
      "0002_mysql_indexes":
        "601d5fe544e8ef6e4c6813a52d22987526dc3778c6fe731bd428d02b6d8ce276",
    },
  },
  sso: {
    sqlite: {
      "0001_adopt_sso_providers":
        "0260e43e8b0fb4f75e41b7680046814ce4ae78f83fd9867e6911d78f77880ea1",
      "0002_legacy_callback":
        "d7f2fb32ca6e5bfd19001c399595e91abf956da71c2ad3482b93b15513eafea6",
      "0003_drop_legacy_callback":
        "532ef7243a163807482aa2fa818c6995fe88583d08e7361ec9337250419b4743",
      "0004_restore_legacy_callback":
        "b616e105d8dd7011e16950db2dd876deabb977ffaf36c1dafecbdc4de2a9f76b",
    },
    postgres: {
      "0001_adopt_sso_providers":
        "d50f9abde898298df78b1f411901e13a4345c79f809d0f994e0e06f0401fd73e",
      "0002_legacy_callback":
        "f27ece50d5826d5ed2d2949594ea67578c40d630f0d9fcef9fa7e30359a01b9f",
      "0003_drop_legacy_callback":
        "532ef7243a163807482aa2fa818c6995fe88583d08e7361ec9337250419b4743",
      "0004_restore_legacy_callback":
        "30cfda73bb1bc1ad1a54fb2a70129732b6eaa86dca90302eeb12b1d674daf84e",
    },
    mysql: {
      "0001_adopt_sso_providers":
        "05f645ef5d01fb7f89be017476faf8893c72a1b5a8ec8eb532f5166cc1381a1e",
      "0002_legacy_callback":
        "172eb1718804c8545da03c8bd248bfa212c0740820e8e49d96196a07283f55ac",
      "0003_drop_legacy_callback":
        "11d5f01acc7389f6ab9b5a724de98e2144b2097312c04c0653995089b29c8c6e",
      "0004_restore_legacy_callback":
        "f0fe3a072215f6bbf63e6dd01f843391a069a43152a6d3b12a6ffbf0f03c28cb",
    },
  },
  sync: {
    sqlite: {
      "0001_create_sync":
        "665d68803ec5b918b84ed2ddec3ad7d86cacae4b4ca249be94d236faf4a4b424",
      "0002_mirror_site_hosts":
        "3cd971012fddcd4ad9957b4f135cd46acb7b219e67298bccd0b7c739e82767e6",
    },
    postgres: {
      "0001_create_sync":
        "519bda759ec638e921dfdfbfc9d1179b2aa131372066244d284d8fb0144bbbde",
      "0002_mirror_site_hosts":
        "86b3da7d5eb732564e9e3189b65a26fc89aba79dd47a8606048c7c36e75a7545",
    },
    mysql: {
      "0001_create_sync":
        "cf0db94ab57a008f64553d1a64533d3697eacbe138eb03384f4e8d32b5ce2a37",
      "0002_mirror_site_hosts":
        "00840b7f230341c52729255f2d1ed2c61fec2978f7874ddc9bc525d31cd2d507",
    },
  },
  tunnels: {
    sqlite: {
      "0001_adopt_c2s_tunnel_presets":
        "6a89d2f838d2ea0ee7efd93c79126e58216c8eda644203e6684dafa1b3ab35eb",
      "0002_update":
        "d4191ce8d62867341407ee8683cfddc5ac7bc69dfc2d74a2284bf3a8adfa6ea5",
      "0003_scan_guests":
        "7bd1e0ed802bb5ac6eb23c73c63c0f2b0211036461b5054c5cd56adf95d152a3",
    },
    mysql: {
      "0001_adopt_c2s_tunnel_presets":
        "6a0cf9a5a8bb69c2bc4df608bb64d56acd3a00cd1866f844fde959470ed1d3e7",
      "0002_update":
        "3173fb791438172a73e7ad67b0b9db3cfebeade976672125cb67da134d385203",
      "0003_scan_guests":
        "0ee4243f82d9e55e7c6346436dfeab5ee1cb8ed66e67d71fa11f60a5e23e08a9",
    },
    postgres: {
      "0001_adopt_c2s_tunnel_presets":
        "081082b508308897bd8c6fdc6f18dac1d3d8b636425aa4419633b7d63e4f974f",
      "0002_update":
        "1b3b8aee7879973085acc57966de972bfb3144c89f8bf93c7c291d052548783d",
      "0003_scan_guests":
        "facef9707ee17c961b862a8836ed98896559ffb4d604ca77ba87ce0c908d8c34",
    },
  },
  "secret-sources": {
    sqlite: {
      "0001_adopt_secret_sources":
        "2472c21dff6646a0df878ff6b658e313dc63861cae1ef6696a7522e46d75b5c4",
    },
    postgres: {
      "0001_adopt_secret_sources":
        "c56146a41d96a8b886b5491f2c943af5d2d4d04447004ba13fd034019f6de72f",
    },
    mysql: {
      "0001_adopt_secret_sources":
        "66a0619d5bfe61f65d26bd176599573d645c0bde97ca3466674b89ea3a75fff7",
    },
  },
  "session-recording": {
    sqlite: {
      "0001_adopt_session_recordings":
        "1662f4ca63d60b8bc5a08bc2f3f1b672c3fa7cfe2430c6b5067a35e93db2d4d9",
      "0002_pam":
        "fa2d77df600001704501a1f83172ca4c21984fcdf5c306a6bacc812b8e3015e6",
    },
    postgres: {
      "0001_adopt_session_recordings":
        "6ce6a9fdad5ed73cb011a094391591c2482af06e6c6f1c4afd46d48b90362dc5",
      "0002_pam":
        "147ac41b43b296bbfbe2758f20e291fad311852841cee8dba5d6bedcb85faa5f",
    },
    mysql: {
      "0001_adopt_session_recordings":
        "b262cf5e674102c5d5e791579472cd4e9fe0b40999225cd8201f6669cdb94917",
      "0002_pam":
        "f85e92f91aef855d02e74e999023b636122378c43507acf9f4a4c4082c81d862",
    },
  },
  "session-sharing": {
    sqlite: {
      "0001_adopt_session_sharing":
        "67f3d40201b0787219d3847518b919bb946b6da4473c1df49b2440f9bb41c354",
    },
    postgres: {
      "0001_adopt_session_sharing":
        "aba839727ffb268a0769427f388b3b255bdd58cb9ccdf577270dd163701fc064",
    },
    mysql: {
      "0001_adopt_session_sharing":
        "7772fce7fdf43dbc2366e96f349350d573944c8cdda2a1679bd78cbfc18616c6",
    },
  },
  snippets: {
    sqlite: {
      "0001_adopt_snippets_tables":
        "0316149d3a38519814b2b4414d0e936038068e4630f6f1a47dee4739db390202",
      "0002_mysql_long_text":
        "3f389c5b0bc53716c108562ab528bb0759411ff47abe98486406c061d2160b7a",
      "0003_secrets":
        "ec283ced7c140d5c6c99a208c32ddd10a2e7c4fbc86c4f49607a5525f00fef91",
    },
    postgres: {
      "0001_adopt_snippets_tables":
        "bcdbdd2f4ee76771eff05b75a6eaa334335a95fa9789c3bc0c865a66132b6e82",
      "0002_mysql_long_text":
        "3f389c5b0bc53716c108562ab528bb0759411ff47abe98486406c061d2160b7a",
      "0003_secrets":
        "aafb27f00a2dfc708dc48a949f905d593ab84b90b440efa93a9ddfe21aba4dcf",
    },
    mysql: {
      "0001_adopt_snippets_tables":
        "254f248356aa6e6a884ab0c2dfe047185d9f8e30d188ae1a2c627f3eeafe89fb",
      "0002_mysql_long_text":
        "7ba2ab167cb5121907fdb59f76aa1092a548fd2a94dfde648e0a15263d7a9892",
      "0003_secrets":
        "98029ec0c216afe1e901e1bd929d9071a73914e86fb69dbc0e4530ffccda3460",
    },
  },
  "ssh-terminal": {
    mysql: {
      "0001_adopt_command_history":
        "eee834dc99b1ec9e750546d9932442a74ed85edd6c1a9e7b82d72451863c2112",
    },
    sqlite: {
      "0001_adopt_command_history":
        "f1e3b37fdd9a8c060cc9bd3e30d6ff88d72523f65a12a31e12438287ab10000b",
    },
    postgres: {
      "0001_adopt_command_history":
        "2140d5eccdcfde3944a0edd7084e3df20e71750634300d390feec09ca5051b79",
    },
  },
  totp: {
    sqlite: {
      "0001_create_enrollments":
        "658de52df95cd576a327403c503a1a43c0820b85068dc9a9889531fe5444f128",
    },
    postgres: {
      "0001_create_enrollments":
        "821e6ed21cd027993ad27f885f79d577dd72053fbd075ca7538ecd179229fb5d",
    },
    mysql: {
      "0001_create_enrollments":
        "0c3b023f7ceeb81e728e6f91005a5dce0672591e1ed9fcda2ab1ee7c4181911e",
    },
  },
  "step-ca": {
    sqlite: {
      "0001_create_certs":
        "3838be9a33617ab10246db13b02ccb22f9fc4bb0d56c38623903f2e2c39fd1f5",
    },
    postgres: {
      "0001_create_certs":
        "c89eb0f739ffce7b06c255fa7d08795f2c582033cd8d666e5cf067723787b6c4",
    },
    mysql: {
      "0001_create_certs":
        "e263d0f9ea1e22676613a7169d95dfb25910f11eb72916c04a2076abb48fcf56",
    },
  },
  vault: {
    sqlite: {
      "0001_adopt_vault_tables":
        "29b4bc7afa03193695056295e92a64e6776c622ae59744987804aacbbb2dd83e",
      "0002_signer_provider":
        "8e01323847bdd7bd6f457fd51df7e2524e1d7ac8fb4f158198e719f52882a2fe",
    },
    postgres: {
      "0001_adopt_vault_tables":
        "e8ded7179a5af606fdcf00b4f688561e5d8c81ae4a92dc94dedc1d79856b4ee6",
      "0002_signer_provider":
        "54fd41c795597673bfe663e3fed342b70c43f0659aac90db60747e0ea5502d11",
    },
    mysql: {
      "0001_adopt_vault_tables":
        "b4e7027c39102a4083d9f8dad59f8b3f7e66e92ba39764222ab7406a839b4026",
      "0002_signer_provider":
        "fc6dc9b76deda20e7c1fc882dee3b7f91e3d51a883308ae457ec1b60c891e359",
    },
  },
  webauthn: {
    sqlite: {
      "0001_adopt_webauthn_credentials":
        "98d99bcd4551088b41c7278e604870a586e6bb53dc851007e338ea62637b55b2",
      "0002_create_factors":
        "613eca643daf879f5e519f9e4f8a6f63ccddcb7d6e4b62cab4aa3f5b13a2536f",
    },
    postgres: {
      "0001_adopt_webauthn_credentials":
        "8b8e171dfc18ceb489ff445f63f23fdd0998fff52f64f8f1e8ec45fe70f1c50f",
      "0002_create_factors":
        "86903fe0eb39399d27be46ef91254d6fbc12f89f674b2ee7052dce111713bd39",
    },
    mysql: {
      "0001_adopt_webauthn_credentials":
        "58db03a1c2729ab95d28dbd9053f2b11da9c1029cd1e6307f3e1e2399d1a7de7",
      "0002_create_factors":
        "250aaf6d258b211d1c5efa98b9c1e52bda7b7e4b7b4b84f6eaabe92bea6cb450",
    },
  },
  "wake-on-lan": {
    sqlite: {
      "0001_update":
        "1c54d4ca73b39e57874a7051a1e197e7a65a054e26f2bd02247b6d315c088b86",
      "0002_update":
        "98103a1c84939a34da02e4a25e1f11504afb19e49f063ff414e0aa48d95d3f4c",
    },
    postgres: {
      "0001_update":
        "f0a142b1ba8ca8c9e0b0191ec89772bd135c473ac7f1c8d92a788ee1a84e3f63",
      "0002_update":
        "8e1c144e08b0389a1c43be4861d4544914eeaab295218e453de02933915a6418",
    },
    mysql: {
      "0001_update":
        "05e1ee86e951ba4d853b75c3b4e385da3f8a184d908ab49ff3b573223fa8aaca",
      "0002_update":
        "724eb38c19e7a8f8113143908a314375831cad4fec006119388290939f47ce96",
    },
  },
  // Had no tables as a plugin.
  "host-status": { sqlite: {}, postgres: {}, mysql: {} },
  docker: { sqlite: {}, postgres: {}, mysql: {} },
  // Began in core. The old Workspaces plugin has tables of its own.
  "saved-workspaces": { sqlite: {}, postgres: {}, mysql: {} },
};

/** Migrations core added after the plugin's last release, run once on upgrade. */
const ADDED_IN_CORE: Record<string, string[]> = {
  alerts: ["0002_quiet_hours_maintenance_repeats"],
  docker: ["0001_update", "0002_update"],
  "file-manager": ["0002_uploads"],
  "host-metrics": ["0006_history_index"],
  "host-status": ["0001_status_changes"],
  "saved-workspaces": ["0001_workspaces"],
  "session-recording": [
    "0003_keep_without_host",
    "0004_notes",
    "0005_started_index",
  ],
  "session-sharing": ["0002_link_password"],
  snippets: ["0004_history_schedules", "0005_shared_copies"],
  "ssh-terminal": ["0002_history_newest_first", "0003_history_host_index"],
  vault: ["0003_certificate_authorities"],
};

const withMigrations = BUILT_IN_FEATURES.filter((f) => f.migrations);

/** A runner that only records, as Postgres and MySQL servers use. */
function recordingRunner(
  dialect: Dialect,
  recorded: Record<string, string>,
): MigrationRunner & { executed: string[][] } {
  const executed: string[][] = [];
  return {
    dialect,
    executed,
    listApplied: async () =>
      Object.entries(recorded).map(([migrationId, sum]) => ({
        migrationId,
        checksum: sum,
      })),
    execute: async (statements) => {
      executed.push(statements);
    },
    record: async () => undefined,
  };
}

describe("migration records", () => {
  it("covers exactly the features that own tables", () => {
    expect(withMigrations.map((f) => f.manifest.id).sort()).toEqual(
      Object.keys(RELEASED).sort(),
    );
  });

  for (const feature of withMigrations) {
    const id = feature.manifest.id;
    for (const dialect of DIALECTS) {
      const added = ADDED_IN_CORE[id] ?? [];

      it(`${id} on ${dialect} matches what the plugin recorded`, () => {
        const sums = Object.fromEntries(
          feature
            .migrations![dialect].filter((m) => !added.includes(m.id))
            .map((m) => [m.id, checksum(m.sql)]),
        );
        expect(sums).toEqual(RELEASED[id][dialect]);
      });

      it(`${id} on ${dialect} runs only core's new migrations on an upgraded server`, async () => {
        const runner = recordingRunner(dialect, RELEASED[id][dialect]);
        const applied = await applyMigrationList(
          id,
          migrationsFromSource(feature.migrations![dialect]),
          runner,
          { bundled: true },
        );
        expect(applied).toEqual(added);
        expect(runner.executed.length).toBe(added.length);
      });

      it(`${id} on ${dialect} creates its tables on a fresh install`, async () => {
        const runner = recordingRunner(dialect, {});
        const applied = await applyMigrationList(
          id,
          migrationsFromSource(feature.migrations![dialect]),
          runner,
          { bundled: true },
        );
        expect(applied).toEqual([
          ...Object.keys(RELEASED[id][dialect]),
          ...added,
        ]);
        expect(runner.executed.flat().join("\n")).toContain(
          `p_${id.replaceAll("-", "_")}_`,
        );
      });
    }
  }

  it("refuses to run when a recorded migration was changed", async () => {
    const changed: FeatureMigrations = {
      ...totpMigrations,
      sqlite: [{ ...totpMigrations.sqlite[0], sql: "SELECT 1;" }],
    };
    await expect(
      applyMigrationList(
        "totp",
        migrationsFromSource(changed.sqlite),
        recordingRunner("sqlite", RELEASED.totp.sqlite),
        { bundled: true },
      ),
    ).rejects.toBeInstanceOf(PluginMigrationChecksumError);
  });
});

/** Puts a database in the state the plugin left it: tables, rows, records. */
function asThePluginLeftIt(
  sqlite: FeatureServer["sqlite"],
  id: string,
  migrations: FeatureMigrations,
): void {
  sqlite
    .prepare("INSERT INTO users (id, username) VALUES (?, ?)")
    .run("user-1", "user-1");
  for (const migration of migrations.sqlite) {
    for (const statement of splitStatements(migration.sql)) {
      sqlite.exec(statement);
    }
    sqlite
      .prepare(
        "INSERT INTO plugin_migrations (plugin_id, migration_id, checksum) VALUES (?, ?, ?)",
      )
      .run(id, migration.id, RELEASED[id].sqlite[migration.id]);
  }
}

let server: FeatureServer | null = null;

afterEach(async () => {
  await server?.close();
  server = null;
  resetSshAuthRegistryForTests();
});

describe("data the plugins wrote", () => {
  it("signs in with a TOTP code set up under the plugin", async () => {
    // A secret speakeasy made, which the plugin used.
    const secret = "NNEFCKTPFFWD4UDOM4WHIRB2JM6EKYTUGU5FEVTMOQ3W6M2MIVXA";
    const sealed = await sealForPlugin("totp", secret);
    server = await startFeature({
      manifest: totpManifest,
      migrations: totpMigrations,
      load: () => import("../../features/totp/index.js"),
      before: (sqlite) => {
        asThePluginLeftIt(sqlite, "totp", totpMigrations);
        sqlite
          .prepare(
            "INSERT INTO p_totp_enrollments (user_id, secret) VALUES (?, ?)",
          )
          .run("user-1", sealed);
      },
    });
    expect(server.applied).toEqual([]);
    const factor = getSecondFactor("totp", "totp")!;
    expect(await factor.isEnrolled("user-1")).toBe(true);
    const code = hotp(base32Decode(secret), Math.floor(Date.now() / 30_000));
    expect(await factor.verify("user-1", { totp_code: code })).toBe(true);
    expect((await server.request("GET", "/status")).body).toEqual({
      enabled: true,
    });
  });

  it("lists passkeys and keeps the key step registered under the plugin", async () => {
    server = await startFeature({
      manifest: webauthnManifest,
      migrations: webauthnMigrations,
      load: () => import("../../features/webauthn/index.js"),
      before: (sqlite) => {
        asThePluginLeftIt(sqlite, "webauthn", webauthnMigrations);
        sqlite.exec(`INSERT INTO p_webauthn_credentials
          (id, user_id, name, credential_id, public_key, counter, transports)
          VALUES ('p1', 'user-1', 'Laptop', 'cred-1', 'AQID', 3, '[]')`);
        sqlite.exec(
          `INSERT INTO p_webauthn_factors (user_id) VALUES ('user-1')`,
        );
      },
    });
    expect(server.applied).toEqual([]);
    const listed = await server.request("GET", "/credentials");
    expect(listed.status).toBe(200);
    expect(JSON.stringify(listed.body)).toContain("Laptop");
    const factor = getSecondFactor("webauthn", "security-key")!;
    expect(await factor.isEnrolled("user-1")).toBe(true);
  });

  it("keeps the Homepage widgets and layout saved under the plugin", async () => {
    const layout = JSON.stringify({
      version: 2,
      entries: [{ itemId: 4, x: 0, y: 0, w: 6, h: 120 }],
    });
    server = await startFeature({
      manifest: homepageManifest,
      migrations: homepageMigrations,
      coreServices: true,
      load: () => import("../../features/homepage/index.js"),
      before: (sqlite) => {
        // Core's services read core's database for the feature's tables.
        vi.mocked(getDb).mockReturnValue(drizzle(sqlite) as never);
        asThePluginLeftIt(sqlite, "homepage", homepageMigrations);
        sqlite
          .prepare(
            "INSERT INTO p_homepage_homepage_items (id, user_id, type_id, title, config) VALUES (?, ?, ?, ?, ?)",
          )
          .run(4, "user-1", "clock", "Office", '{"format":"24h"}');
        sqlite
          .prepare(
            "INSERT INTO p_homepage_homepage_layouts (user_id, layout) VALUES (?, ?)",
          )
          .run("user-1", layout);
      },
    });
    expect(server.applied).toEqual([]);
    const service = server.services.find(
      (entry) => entry.service === "homepage.items",
    )!.implementation as {
      list: () => Promise<Array<Record<string, unknown>>>;
    };
    const items = await runAsActor("user-1", "request", () => service.list());
    expect(items).toEqual([{ id: 4, typeId: "clock", title: "Office" }]);
    expect(
      server.sqlite
        .prepare("SELECT config FROM p_homepage_homepage_items WHERE id = 4")
        .get(),
    ).toEqual({ config: '{"format":"24h"}' });
    expect(
      server.sqlite
        .prepare("SELECT layout FROM p_homepage_homepage_layouts")
        .get(),
    ).toEqual({ layout });
  });

  it("connects with an OPKSSH certificate cached under the plugin", async () => {
    const sshCert = await sealForPlugin(
      "opkssh",
      "ssh-ed25519-cert-v01@openssh.com AAAA",
    );
    const privateKey = await sealForPlugin(
      "opkssh",
      "-----BEGIN OPENSSH PRIVATE KEY-----",
    );
    server = await startFeature({
      manifest: opksshManifest,
      migrations: opksshMigrations,
      load: () => import("../../features/opkssh/index.js"),
      before: (sqlite) => {
        asThePluginLeftIt(sqlite, "opkssh", opksshMigrations);
        sqlite.exec("INSERT INTO ssh_data (id) VALUES (7)");
        sqlite
          .prepare(
            "INSERT INTO p_opkssh_tokens (user_id, host_id, ssh_cert, private_key, email, expires_at) VALUES (?, ?, ?, ?, ?, ?)",
          )
          .run(
            "user-1",
            7,
            sshCert,
            privateKey,
            "me@example.com",
            "2099-01-01T00:00:00.000Z",
          );
      },
    });
    expect(server.applied).toEqual([]);
    const provider = getSshAuthProvider("opkssh")!;
    expect(provider.pluginId).toBe("opkssh");
    const config: Record<string, unknown> = {};
    const outcome = await provider.prepare(
      config as never,
      { id: 7, ip: "10.0.0.7", port: 22, username: "root", authType: "opkssh" },
      {
        client: { on: () => undefined },
        userId: "user-1",
        hostId: 7,
        purpose: "terminal",
        interactive: true,
        log: () => {},
      } as never,
    );
    expect(outcome).toEqual({ status: "ready" });
    expect(certs.applyCertificateAuth).toHaveBeenCalledWith(
      config,
      expect.anything(),
      {
        privateKey: "-----BEGIN OPENSSH PRIVATE KEY-----",
        certificate: "ssh-ed25519-cert-v01@openssh.com AAAA",
      },
      "root",
    );
  });
});
