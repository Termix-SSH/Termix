import type { TFunction } from "i18next";
import { describe, expect, it } from "vitest";
import {
  CREDENTIAL_LABELS,
  credentialEditOf,
  credentialEditShape as shape,
  credentialPartText,
} from "@/credential/credential-edit-shape";
import { emptyCredentialForm } from "@/credential/credential-form-data";
import type { Credential } from "@/types/ui-types";

const t = ((key: string, opts?: { count?: number }) =>
  opts?.count === undefined ? key : `${key}:${opts.count}`) as TFunction;
const edit = (over: Partial<Credential> = {}) =>
  credentialEditOf({ name: "Web", type: "password", ...over } as Credential);

describe("credential edit shape", () => {
  it("covers every field of the form", () => {
    const covered = Object.keys(CREDENTIAL_LABELS).flatMap((part) =>
      Object.keys(
        shape.take(
          { ...edit(), form: {} as never },
          { ...edit(), form: emptyCredentialForm() },
          part,
        ).form,
      ),
    );
    // Only set when it is made, and a tag still being typed.
    const never = ["localOnly", "tagInput"];
    expect([...covered, ...never].sort()).toEqual(
      Object.keys(emptyCredentialForm()).sort(),
    );
  });

  it("takes a reminder with its date and says what it is", () => {
    const mine = edit({ secretReminder: "90" });
    const theirs = edit({ secretReminder: "2027-05-01" });
    expect(shape.read(mine, "reminder")).not.toEqual(
      shape.read(theirs, "reminder"),
    );
    const taken = shape.take(mine, theirs, "reminder");
    expect(taken.form).toMatchObject({
      reminder: "date",
      reminderDate: "2027-05-01",
    });
    expect(credentialPartText(t, mine, "reminder")).toBe(
      "credentialChecks.reminderDays:90",
    );
    expect(credentialPartText(t, theirs, "reminder")).toBe("2027-05-01");
    expect(credentialPartText(t, edit(), "reminder")).toBe(
      "credentialChecks.reminderNone",
    );
  });

  it("never gives the text of a secret", () => {
    expect(credentialPartText(t, edit(), "password")).toBeNull();
    expect(credentialPartText(t, edit(), "key")).toBeNull();
  });
});
