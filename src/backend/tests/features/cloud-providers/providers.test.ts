import { createVerify } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { signOci } from "../../../features/cloud-providers/providers/oracle.js";
import {
  childText,
  items,
  parseXml,
} from "../../../features/cloud-providers/providers/xml.js";
import { PROVIDERS } from "../../../features/cloud-providers/providers/index.js";
import {
  ec2Answer,
  ec2Instance,
  fakeFetch,
  json,
  keyPair,
  KEYS,
  list,
  status,
  text,
  tokens,
} from "./fake-cloud.js";

const error = (name: string) => ({
  key: `features.cloud-providers.errors.${name}`,
});

describe("digitalocean", () => {
  it("pages droplets and splits public and private addresses", async () => {
    const fetch = fakeFetch((url) =>
      url.searchParams.get("page") === "2"
        ? json({ droplets: [{ id: 2, name: "b", status: "off" }] })
        : json({
            droplets: [
              {
                id: 1,
                name: "a",
                status: "active",
                tags: ["web"],
                region: { slug: "nyc1" },
                networks: {
                  v4: [
                    { ip_address: "10.0.0.2", type: "private" },
                    { ip_address: "1.2.3.4", type: "public" },
                  ],
                },
              },
            ],
            links: {
              pages: {
                next: "https://api.digitalocean.com/v2/droplets?page=2",
              },
            },
          }),
    );
    const { instances } = await list("digitalocean", KEYS.digitalocean, fetch);
    expect(instances).toEqual([
      {
        id: "1",
        name: "a",
        publicIp: "1.2.3.4",
        privateIp: "10.0.0.2",
        region: "nyc1",
        state: "running",
        tags: ["web"],
      },
      expect.objectContaining({ id: "2", publicIp: null, state: "stopped" }),
    ]);
    expect(fetch.calls[0].init.headers?.authorization).toBe("Bearer hidden");
  });

  it("does not take its token to another server's next page", async () => {
    const fetch = fakeFetch(() =>
      json({
        droplets: [],
        links: { pages: { next: "https://elsewhere.example/v2/droplets" } },
      }),
    );
    await expect(
      list("digitalocean", KEYS.digitalocean, fetch),
    ).rejects.toMatchObject(error("badAnswer"));
    expect(fetch.calls).toHaveLength(1);
  });
});

describe("hetzner", () => {
  it("follows pagination and reads labels and the location", async () => {
    const fetch = fakeFetch((url) => {
      const page = url.searchParams.get("page");
      return json({
        servers: [
          {
            id: Number(page),
            name: `s${page}`,
            status: "running",
            public_net: { ipv4: { ip: `5.5.5.${page}` } },
            private_net: [{ ip: "10.1.0.1" }],
            ...(page === "1"
              ? { location: { name: "fsn1" } }
              : { datacenter: { location: { name: "nbg1" } } }),
            labels: { env: "prod", flag: "" },
          },
        ],
        meta: { pagination: { next_page: page === "1" ? 2 : null } },
      });
    });
    const { instances } = await list("hetzner", KEYS.hetzner, fetch);
    expect(instances.map((entry) => entry.publicIp)).toEqual([
      "5.5.5.1",
      "5.5.5.2",
    ]);
    expect(instances.map((entry) => entry.region)).toEqual(["fsn1", "nbg1"]);
    expect(instances[0].tags).toEqual(["env:prod", "flag"]);
  });

  it("reaches an IPv6 only server on the first address of its network", async () => {
    const server = (id: number, private_net: Array<{ ip: string }>) => ({
      id,
      name: `s${id}`,
      status: "running",
      public_net: { ipv4: null, ipv6: { ip: "2a01:4f8:c17:1::/64" } },
      private_net,
    });
    const fetch = fakeFetch(() =>
      json({ servers: [server(1, []), server(2, [{ ip: "10.1.0.2" }])] }),
    );
    const { instances } = await list("hetzner", KEYS.hetzner, fetch);
    expect(instances.map((entry) => entry.publicIp)).toEqual([
      "2a01:4f8:c17:1::1",
      null,
    ]);
  });

  it("fails when the pages never end, instead of cutting the list off", async () => {
    const fetch = fakeFetch(() =>
      json({ servers: [], meta: { pagination: { next_page: 2 } } }),
    );
    await expect(list("hetzner", KEYS.hetzner, fetch)).rejects.toMatchObject(
      error("tooMany"),
    );
  });
});

describe("linode", () => {
  it("separates private addresses from public ones", async () => {
    const fetch = fakeFetch((url) => {
      const page = Number(url.searchParams.get("page"));
      return json({
        data: [
          {
            id: page,
            label: "l",
            status: "offline",
            region: "us-east",
            ipv4: ["192.168.1.5", "9.9.9.9"],
          },
        ],
        page,
        pages: 2,
      });
    });
    const { instances } = await list("linode", KEYS.linode, fetch);
    expect(instances).toHaveLength(2);
    expect(instances[0]).toMatchObject({
      publicIp: "9.9.9.9",
      privateIp: "192.168.1.5",
      state: "stopped",
    });
  });
});

describe("vultr", () => {
  it("treats 0.0.0.0 as no address and follows the cursor", async () => {
    const fetch = fakeFetch((url) =>
      url.searchParams.get("cursor") === "abc"
        ? json({
            instances: [
              { id: "b", main_ip: "7.7.7.7", os: "Windows 2022 Standard" },
            ],
            meta: { links: { next: "" } },
          })
        : json({
            instances: [
              {
                id: "a",
                label: "one",
                main_ip: "0.0.0.0",
                power_status: "stopped",
              },
            ],
            meta: { links: { next: "abc" } },
          }),
    );
    const { instances } = await list("vultr", KEYS.vultr, fetch);
    expect(instances.map((entry) => entry.publicIp)).toEqual([null, "7.7.7.7"]);
    expect(instances[0].state).toBe("stopped");
    expect(instances[1]).toMatchObject({ name: "b", windows: true });
  });
});

describe("scaleway", () => {
  const server = (id: number) => ({
    id: `s${id}`,
    name: "n",
    state: "running",
  });

  it("lists each zone and stops on a short page", async () => {
    const fetch = fakeFetch((url) => {
      if (!url.pathname.includes("fr-par-1")) return json({ servers: [] });
      return json({
        servers:
          url.searchParams.get("page") === "1"
            ? Array.from({ length: 100 }, (_, id) => server(id))
            : [
                {
                  ...server(100),
                  public_ips: [
                    { address: "2001:db8::1", family: "inet6" },
                    { address: "2.2.2.2", family: "inet" },
                  ],
                },
              ],
      });
    });
    const { instances } = await list(
      "scaleway",
      { secretKey: "k", zones: "fr-par-1, nl-ams-1" },
      fetch,
    );
    expect(instances).toHaveLength(101);
    expect(instances[100]).toMatchObject({
      publicIp: "2.2.2.2",
      region: "fr-par-1",
    });
    expect(fetch.calls[0].init.headers?.["x-auth-token"]).toBe("k");
    expect(fetch.calls).toHaveLength(3);
  });

  it("reads every zone when none is chosen", async () => {
    const fetch = fakeFetch(() => json({ servers: [] }));
    await list("scaleway", { secretKey: "k", zones: "" }, fetch);
    expect(fetch.calls).toHaveLength(9);
  });
});

describe("upcloud", () => {
  const answer = (count: number) =>
    fakeFetch((url) =>
      url.pathname === "/1.3/server"
        ? json({
            servers: {
              server: Array.from({ length: count }, (_, id) => ({
                uuid: `u${id}`,
                title: "t",
                state: "started",
                zone: "de-fra1",
              })),
            },
          })
        : json({
            server: {
              ip_addresses: {
                ip_address: [
                  { access: "utility", address: "10.0.0.1", family: "IPv4" },
                  { access: "public", address: "3.3.3.3", family: "IPv4" },
                  { access: "public", address: "::1", family: "IPv6" },
                ],
              },
            },
          }),
    );

  it("reads each server for its addresses", async () => {
    const fetch = answer(1);
    const { instances } = await list("upcloud", KEYS.upcloud, fetch);
    expect(instances[0]).toMatchObject({
      publicIp: "3.3.3.3",
      state: "running",
    });
    expect(fetch.calls[0].init.headers?.authorization).toBe(
      `Basic ${Buffer.from("u:hidden").toString("base64")}`,
    );
  });

  it("skips the addresses of a long pick list, and never those of a sync", async () => {
    const quick = answer(60);
    await list("upcloud", KEYS.upcloud, quick, { quick: true });
    expect(quick.calls).toHaveLength(1);
    const onProgress = vi.fn();
    const full = answer(60);
    await list("upcloud", KEYS.upcloud, full, { onProgress });
    expect(full.calls).toHaveLength(61);
    expect(onProgress).toHaveBeenLastCalledWith(60, 60);
  });

  it("fails when one server cannot be read", async () => {
    const fetch = fakeFetch((url) =>
      url.pathname === "/1.3/server"
        ? json({ servers: { server: [{ uuid: "a" }, { uuid: "b" }] } })
        : status(500),
    );
    await expect(list("upcloud", KEYS.upcloud, fetch)).rejects.toMatchObject({
      ...error("status"),
      params: { status: 500 },
    });
  });
});

describe("aws", () => {
  it("signs requests, pages, and skips terminated instances", async () => {
    const fetch = fakeFetch((_url, init) =>
      init.body?.includes("NextToken=tok")
        ? ec2Answer(ec2Instance("i-2", "terminated"))
        : ec2Answer(
            ec2Instance(
              "i-1",
              "running",
              "<ipAddress>54.1.1.1</ipAddress><platform>windows</platform>",
            ),
            "<nextToken>tok</nextToken>",
          ),
    );
    const found = await list(
      "aws",
      { ...KEYS.aws, sessionToken: "short" },
      fetch,
    );
    expect(found).toEqual({
      account: "1234",
      instances: [
        {
          id: "us-east-1/i-1",
          name: "web & i-1",
          publicIp: "54.1.1.1",
          privateIp: "10.0.0.4",
          region: "us-east-1",
          state: "running",
          tags: ["termix-user:ubuntu", "flag"],
          windows: true,
        },
      ],
    });
    const { url, init } = fetch.calls[0];
    expect(url).toBe("https://ec2.us-east-1.amazonaws.com/");
    expect(init.headers?.authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AK\/\d{8}\/us-east-1\/ec2\/aws4_request/,
    );
    expect(init.headers?.["x-amz-security-token"]).toBe("short");
    expect(init.body).toContain("Action=DescribeInstances");
  });

  it("asks for the enabled regions when none are chosen", async () => {
    for (const regions of ["", "all"]) {
      const fetch = fakeFetch((_url, init) =>
        init.body?.includes("DescribeRegions")
          ? text(
              "<R><regionInfo><item><regionName>eu-west-1</regionName></item></regionInfo></R>",
            )
          : ec2Answer(ec2Instance("i-9", "stopped")),
      );
      const { instances } = await list("aws", { ...KEYS.aws, regions }, fetch);
      expect(fetch.calls[1].url).toBe("https://ec2.eu-west-1.amazonaws.com/");
      expect(instances[0]).toMatchObject({
        region: "eu-west-1",
        state: "stopped",
      });
    }
  });

  it("reads Lightsail instances and their username", async () => {
    const fetch = fakeFetch((_url, init) =>
      init.body?.includes("two")
        ? json({ instances: [] })
        : json({
            nextPageToken: "two",
            instances: [
              {
                name: "ls",
                arn: "arn:aws:lightsail:eu-west-2:98765:Instance/x",
                username: "admin",
                blueprintId: "windows_server_2022",
                publicIpAddress: "18.1.1.1",
                state: { name: "running" },
                tags: [{ key: "env", value: "dev" }],
              },
            ],
          }),
    );
    const found = await list(
      "aws",
      { ...KEYS.aws, regions: "eu-west-2", service: "lightsail" },
      fetch,
    );
    expect(fetch.calls[0].init.headers?.["x-amz-target"]).toBe(
      "Lightsail_20161128.GetInstances",
    );
    expect(found.account).toBe("98765");
    expect(found.instances).toEqual([
      expect.objectContaining({
        id: "lightsail/eu-west-2/ls",
        publicIp: "18.1.1.1",
        user: "admin",
        tags: ["env:dev"],
        windows: true,
      }),
    ]);
  });

  it("reads both, and every Lightsail region when none is chosen", async () => {
    const fetch = fakeFetch((url, init) => {
      if (url.host.startsWith("lightsail")) return json({ instances: [] });
      return init.body?.includes("DescribeRegions")
        ? text(
            "<R><regionInfo><item><regionName>eu-west-1</regionName></item></regionInfo></R>",
          )
        : ec2Answer("");
    });
    const found = await list(
      "aws",
      { ...KEYS.aws, regions: "", service: "both" },
      fetch,
    );
    expect(found).toEqual({ instances: [], account: null });
    expect(fetch.calls).toHaveLength(2 + 14);
  });

  it("fails as a whole when one region does", async () => {
    const fetch = fakeFetch((url) =>
      url.host.includes("eu-west-1")
        ? status(503)
        : ec2Answer(ec2Instance("i-1", "running")),
    );
    await expect(
      list("aws", { ...KEYS.aws, regions: "us-east-1 eu-west-1" }, fetch),
    ).rejects.toMatchObject(error("status"));
  });

  it("knows a refused key behind a 400", async () => {
    const fetch = fakeFetch(() =>
      status(400, '{"__type":"UnrecognizedClientException"}'),
    );
    await expect(
      list("aws", { ...KEYS.aws, service: "lightsail" }, fetch),
    ).rejects.toMatchObject(error("refused"));
  });

  it.each([
    [503, "<Code>RequestLimitExceeded</Code>"],
    [400, '{"__type":"ThrottlingException"}'],
  ])("says it is throttled on a %i", async (code, body) => {
    const fetch = fakeFetch(() => status(code, body));
    await expect(list("aws", KEYS.aws, fetch)).rejects.toMatchObject(
      error("rateLimited"),
    );
  });

  it("does not read a cut off answer as fewer machines", async () => {
    const whole = await ec2Answer(ec2Instance("i-1", "running")).text();
    const fetch = fakeFetch(() => text(whole.slice(0, -60)));
    await expect(list("aws", KEYS.aws, fetch)).rejects.toMatchObject(
      error("badAnswer"),
    );
  });
});

describe("azure", () => {
  const base = "/subscriptions/S/resourceGroups/rg/providers";
  const vmId = `${base}/Microsoft.Compute/virtualMachines/VM1`;
  const nicId = `${base}/Microsoft.Network/networkInterfaces/nic1`;
  const ipId = `${base}/Microsoft.Network/publicIPAddresses/ip1`;

  it("joins vms, nics, public addresses and power state", async () => {
    const fetch = fakeFetch(tokens, (url) => {
      if (url.searchParams.get("statusOnly")) {
        return json({
          value: [
            {
              id: vmId.toUpperCase(),
              properties: {
                instanceView: {
                  statuses: [
                    { code: "ProvisioningState/succeeded" },
                    { code: "PowerState/running" },
                  ],
                },
              },
            },
          ],
        });
      }
      if (url.pathname.endsWith("/virtualMachines")) {
        return json({
          value: [
            {
              id: vmId,
              name: "vm1",
              location: "westeurope",
              tags: { env: "prod" },
              properties: {
                osProfile: { adminUsername: "azadmin" },
                storageProfile: { osDisk: { osType: "Linux" } },
                networkProfile: { networkInterfaces: [{ id: nicId }] },
              },
            },
          ],
        });
      }
      if (url.pathname.endsWith("/networkInterfaces")) {
        return json({
          value: [
            {
              id: nicId.toLowerCase(),
              properties: {
                ipConfigurations: [
                  {
                    properties: {
                      privateIPAddress: "10.5.0.4",
                      publicIPAddress: { id: ipId },
                    },
                  },
                ],
              },
            },
          ],
        });
      }
      return url.searchParams.get("page")
        ? json({ value: [{ id: ipId, properties: { ipAddress: "20.1.1.1" } }] })
        : json({ value: [], nextLink: `${url.origin}${url.pathname}?page=2` });
    });
    const { instances } = await list("azure", KEYS.azure, fetch);
    expect(instances).toEqual([
      {
        id: vmId.toLowerCase(),
        name: "vm1",
        publicIp: "20.1.1.1",
        privateIp: "10.5.0.4",
        region: "westeurope",
        state: "running",
        tags: ["env:prod"],
        user: "azadmin",
        windows: false,
      },
    ]);
    expect(fetch.calls[0].init.body).toContain("grant_type=client_credentials");
    expect(fetch.calls[1].init.headers?.authorization).toBe("Bearer tok");
  });

  it("does not take a tenant that leads elsewhere", async () => {
    const fetch = fakeFetch(tokens);
    await expect(
      list("azure", { ...KEYS.azure, tenantId: "../x" }, fetch),
    ).rejects.toMatchObject(error("badTenant"));
    expect(fetch.calls).toHaveLength(0);
  });
});

describe("gcp", () => {
  const zone = (extra: object) => ({
    kind: "compute#instanceAggregatedList",
    items: { "zones/us-central1-a": extra },
  });
  const vm = {
    id: "123",
    name: "vm",
    status: "TERMINATED",
    zone: "https://x/zones/us-central1-a",
    labels: { team: "a" },
    disks: [{ guestOsFeatures: [{ type: "WINDOWS" }] }],
    networkInterfaces: [
      { networkIP: "10.128.0.2", accessConfigs: [{ natIP: "35.1.1.1" }] },
    ],
  };

  it("trades a signed JWT for a token and flattens the zones", async () => {
    const fetch = fakeFetch(tokens, (url) =>
      url.searchParams.get("pageToken")
        ? json({ kind: "compute#instanceAggregatedList" })
        : json({
            ...zone({ instances: [vm] }),
            nextPageToken: "two",
          }),
    );
    const { instances } = await list("gcp", KEYS.gcp, fetch);
    expect(instances).toEqual([
      {
        id: "123",
        name: "vm",
        publicIp: "35.1.1.1",
        privateIp: "10.128.0.2",
        region: "us-central1-a",
        state: "stopped",
        tags: ["team:a"],
        windows: true,
      },
    ]);
    // Never the token_uri in the key file.
    expect(fetch.calls[0].url).toBe("https://oauth2.googleapis.com/token");
    expect(fetch.calls[1].url).toContain("/projects/proj/aggregated/instances");
  });

  it.each([
    [{ warning: { code: "UNREACHABLE" } }, {}],
    [{ instances: [vm] }, { unreachables: ["zones/x"] }],
  ])("fails when a zone could not be read", async (inZone, top) => {
    const fetch = fakeFetch(tokens, () => json({ ...zone(inZone), ...top }));
    await expect(list("gcp", KEYS.gcp, fetch)).rejects.toMatchObject(
      error("zoneDown"),
    );
  });

  it.each([
    ["nope", "badServiceAccount"],
    ["{}", "badServiceAccount"],
    ["null", "badServiceAccount"],
    [
      '{"client_email":"a@b","private_key":"x","project_id":"p"}',
      "badServiceAccount",
    ],
    ['{"client_email":"a@b","private_key":"x"}', "noProject"],
  ])("explains the key file %s", async (serviceAccount, name) => {
    await expect(
      list("gcp", { serviceAccount }, fakeFetch(tokens)),
    ).rejects.toMatchObject(error(name));
  });
});

describe("oracle", () => {
  const server = (id: string, lifecycleState = "RUNNING") => ({
    id,
    displayName: id,
    lifecycleState,
  });

  it("takes the main network card and skips terminated servers", async () => {
    const fetch = fakeFetch((url) => {
      if (url.pathname.endsWith("/instances")) {
        return url.searchParams.get("page")
          ? json([server("b", "TERMINATED")])
          : json([server("a")], { "opc-next-page": "two" });
      }
      if (url.pathname.endsWith("/vnicAttachments")) {
        return json(
          ["x", "y", "z"].map((vnicId) => ({
            instanceId: "a",
            vnicId,
            lifecycleState: vnicId === "z" ? "DETACHED" : "ATTACHED",
          })),
        );
      }
      return url.pathname.endsWith("/vnics/y")
        ? json({
            publicIp: "129.1.1.1",
            privateIp: "10.0.0.9",
            isPrimary: true,
          })
        : json({ privateIp: "10.9.9.9" });
    });
    const { instances } = await list("oracle", KEYS.oracle, fetch);
    expect(instances).toEqual([
      {
        id: "a",
        name: "a",
        publicIp: "129.1.1.1",
        privateIp: "10.0.0.9",
        region: "us-ashburn-1",
        state: "running",
        tags: [],
      },
    ]);
    expect(
      fetch.calls.every(({ init }) =>
        init.headers?.authorization.startsWith('Signature version="1"'),
      ),
    ).toBe(true);
    // The whole tenancy when no compartment is given.
    expect(fetch.calls[0].url).toContain("compartmentId=ocid1.tenancy.x");
  });

  it("reads each compartment", async () => {
    const fetch = fakeFetch(() => json([]));
    await list("oracle", { ...KEYS.oracle, compartments: "a, b" }, fetch);
    expect(fetch.calls).toHaveLength(2);
  });

  it("explains a key it cannot sign with", async () => {
    await expect(
      list("oracle", { ...KEYS.oracle, privateKey: "nope" }, fakeFetch()),
    ).rejects.toMatchObject(error("badPrivateKey"));
  });

  it("signs over request target, host and date", () => {
    const date = new Date("2026-01-01T00:00:00Z");
    const headers = signOci({
      url: "https://iaas.us-ashburn-1.oraclecloud.com/20160918/instances?compartmentId=c&limit=100",
      tenancyId: "ten",
      userId: "usr",
      fingerprint: "aa:bb",
      privateKey: KEYS.oracle.privateKey,
      date,
    });
    expect(headers.authorization).toContain('keyId="ten/usr/aa:bb"');
    const signature = /signature="([^"]+)"/.exec(headers.authorization)![1];
    expect(
      createVerify("RSA-SHA256")
        .update(
          [
            "(request-target): get /20160918/instances?compartmentId=c&limit=100",
            "host: iaas.us-ashburn-1.oraclecloud.com",
            `date: ${date.toUTCString()}`,
          ].join("\n"),
        )
        .verify(keyPair.publicKey, Buffer.from(signature, "base64")),
    ).toBe(true);
  });
});

describe("every provider", () => {
  const each = PROVIDERS.map(({ id }) => id);

  it("covers all ten", () => {
    expect(each).toEqual(Object.keys(KEYS).sort());
  });

  it.each(each)("%s says when the key is refused", async (id) => {
    for (const code of [401, 403]) {
      await expect(
        list(
          id,
          KEYS[id],
          fakeFetch(() => status(code, "hidden")),
        ),
      ).rejects.toMatchObject(error("refused"));
    }
  });

  it.each(each)("%s never shows what the cloud or a key says", async (id) => {
    const failures = [
      () => status(500, "hidden"),
      () => status(429, "hidden"),
      () => text("hidden { not json"),
      () => json({ hidden: true }),
      () => text("<hidden/>"),
      () => {
        throw new Error("hidden");
      },
    ];
    for (const failure of failures) {
      const failed = await list(id, KEYS[id], fakeFetch(tokens, failure)).then(
        () => null,
        (reason: unknown) => reason,
      );
      expect(failed).toMatchObject({ name: "SourceError" });
      expect(`${failed}${JSON.stringify(failed)}`).not.toContain("hidden");
    }
  });

  it.each(each)("%s only talks to its own hosts", async (id) => {
    const fetch = fakeFetch(tokens, () => status(500));
    await list(id, KEYS[id], fetch).catch(() => {});
    expect(fetch.calls.length).toBeGreaterThan(0);
    for (const { url } of fetch.calls) {
      expect(url).toMatch(
        /^https:\/\/([a-z0-9-]+\.)*(amazonaws|azure|microsoftonline|googleapis|digitalocean|hetzner|linode|vultr|oraclecloud|scaleway|upcloud)\.(com|cloud)\//,
      );
    }
  });

  it.each(["aws", "oracle", "scaleway"])(
    "%s refuses a region that is part of an address",
    async (id) => {
      for (const region of ["evil.example/x-1", "a@b-1", "x#-1", "local"]) {
        const fetch = fakeFetch(() => json([]));
        await expect(
          list(id, { ...KEYS[id], regions: region, zones: region }, fetch),
        ).rejects.toMatchObject(error("badRegion"));
        expect(fetch.calls).toHaveLength(0);
      }
    },
  );

  it.each(each)("%s stops when it is told to", async (id) => {
    const abort = new AbortController();
    const fetch = fakeFetch(() => {
      abort.abort(new Error("stopped"));
      throw new Error("aborted");
    });
    await expect(
      list(id, KEYS[id], fetch, { signal: abort.signal }),
    ).rejects.toThrow("stopped");
  });
});

describe("parseXml", () => {
  it("reads nested sets and unescapes text once", () => {
    const root = parseXml(
      '<?xml version="1.0"?><!-- c --><R a="1"><set><item><k>a&amp;lt;b</k></item><item><k>&#x41;&#66;&#9999999;</k></item></set><empty/></R>',
    );
    expect(items(root, "set").map((item) => childText(item, "k"))).toEqual([
      "a&lt;b",
      "AB&#9999999;",
    ]);
    expect(items(root, "nothing")).toEqual([]);
  });
});
