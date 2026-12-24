// What sign in servers send, as far as Termix reads it itself. The signed
// SAML answer and the LDAP messages are read by node-saml and ldapts.

import assert from "node:assert";
import * as fc from "fast-check";
import type { Profile } from "@node-saml/node-saml";
import {
  attributeName,
  firstValue,
  readStartTlsAnswer,
} from "../../../features/ldap/connection.js";
import {
  escapeFilterValue,
  fillFilter,
  rateLimitName,
} from "../../../features/ldap/filters.js";
import {
  inGroup,
  parseRoleList,
  parseRoleMap,
  resolveLdapRoles,
} from "../../../features/ldap/roles.js";
import {
  parseIdpMetadata,
  samlUser,
  splitCerts,
} from "../../../features/sso/saml.js";
import type { OidcConfig } from "../../../features/sso/types.js";
import { fuzz, hostile } from "../../fuzz/harness.js";

const certificate = "MIIB".repeat(40);
const metadata = `<?xml version="1.0"?>
<md:EntityDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata" entityID="https://idp.example.com">
  <md:IDPSSODescriptor protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol">
    <md:KeyDescriptor use="signing"><ds:KeyInfo><ds:X509Data>
      <ds:X509Certificate>${certificate}</ds:X509Certificate>
    </ds:X509Data></ds:KeyInfo></md:KeyDescriptor>
    <md:SingleSignOnService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect" Location="https://idp.example.com/sso?a=1&amp;b=2"/>
  </md:IDPSSODescriptor>
</md:EntityDescriptor>`;

fuzz({
  name: "saml-metadata",
  input: hostile([metadata], {
    words: [
      "<md:IDPSSODescriptor>",
      "</md:IDPSSODescriptor>",
      "<KeyDescriptor ",
      "<X509Certificate>",
      "</X509Certificate>",
      "<EntityDescriptor ",
      "<SingleSignOnService ",
      ' entityID="',
      ' Location="',
      "-----BEGIN CERTIFICATE-----",
      "<",
      ">",
      '"',
      " ",
    ],
  }),
  run: (input) => {
    const text = input.toString("utf8");
    splitCerts(text);
    const parsed = parseIdpMetadata(text);
    assert.ok(parsed.saml_entry_point);
    // What is filled into the form has to be readable as certificates.
    assert.ok(parsed.saml_idp_cert.includes("BEGIN CERTIFICATE"));
    splitCerts(parsed.saml_idp_cert);
  },
});

const ATTRIBUTES = [
  "email",
  "mail",
  "uid",
  "name",
  "groups",
  "Role",
  "memberOf",
  "__proto__",
  "constructor",
  "toString",
];

const profile = fc.record({
  nameID: fc.option(fc.string(), { nil: undefined }),
  nameIDFormat: fc.option(fc.string(), { nil: undefined }),
  attributes: fc.dictionary(
    fc.oneof(fc.constantFrom(...ATTRIBUTES), fc.string()),
    fc.anything({ maxDepth: 2 }),
  ),
});

fuzz({
  name: "saml-profile",
  input: fc
    .tuple(profile, fc.string(), fc.string())
    .map((value) =>
      Buffer.from(
        JSON.stringify(value, (_k, v) =>
          typeof v === "bigint" ? Number(v) : v,
        ),
      ),
    ),
  run: (input) => {
    const [given, identifier, groupsName] = JSON.parse(input.toString()) as [
      Profile,
      string,
      string,
    ];
    const user = samlUser(given, {
      saml_identifier_attr: identifier,
      saml_groups_attr: groupsName,
    } as OidcConfig);
    assert.equal(typeof user.subject, "string");
    assert.equal(typeof user.name, "string");
    assert.ok(user.groups.every((group) => typeof group === "string"));
  },
});

/** A StartTLS answer saying yes. */
const startTls = Buffer.from("300c02010178070a010004000400", "hex");

fuzz({
  name: "ldap-starttls",
  input: hostile([startTls], {
    words: [Buffer.from([0x30, 0x84]), Buffer.from([0x78, 0x07, 0x0a, 0x01])],
  }),
  run: (input) => {
    const code = readStartTlsAnswer(input);
    assert.ok(code === null || (code >= 0 && code <= 255));
  },
});

fuzz({
  name: "ldap-values",
  input: hostile(
    [
      "CN=Admins,OU=Groups,DC=example,DC=com:admin\ncn=users:user",
      "uid=a\\,b , ou = people",
    ],
    { words: [",", "=", ":", "\\", "\n", "*", "(", ")", "{{username}}", " "] },
  ),
  run: (input) => {
    const text = input.toString("utf8");
    const escaped = escapeFilterValue(text);
    assert.ok(!/[*()\0]|\\(?![0-9a-f]{2})/.test(escaped));
    assert.equal(
      fillFilter("(uid={{username}})", { username: text }),
      `(uid=${escaped})`,
    );
    // A name is at most 256 characters, however long the filter is.
    const name = text.slice(0, 256);
    fillFilter(text, { username: name, dn: name });
    rateLimitName(text);
    parseRoleList(text);
    const groups = [{ cn: text.slice(0, 40), dn: text }];
    inGroup(groups, text);
    resolveLdapRoles({
      groups,
      roleMap: parseRoleMap(text),
      defaultRoles: parseRoleList(text),
    });
    const entry = {
      dn: text,
      [text]: [input],
      UID: text,
    } as unknown as Parameters<typeof firstValue>[0];
    firstValue(entry, text);
    attributeName(entry, "uid");
  },
});
