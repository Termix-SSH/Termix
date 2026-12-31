import { aws } from "./aws.js";
import { azure } from "./azure.js";
import { digitalocean } from "./digitalocean.js";
import { gcp } from "./gcp.js";
import { hetzner } from "./hetzner.js";
import { linode } from "./linode.js";
import { oracle } from "./oracle.js";
import { scaleway } from "./scaleway.js";
import type { Provider } from "./types.js";
import { upcloud } from "./upcloud.js";
import { vultr } from "./vultr.js";

export const PROVIDERS: readonly Provider[] = [
  aws,
  azure,
  digitalocean,
  gcp,
  hetzner,
  linode,
  oracle,
  scaleway,
  upcloud,
  vultr,
];
