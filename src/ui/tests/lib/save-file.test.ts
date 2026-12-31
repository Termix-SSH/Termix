import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { saveFile } from "@/lib/save-file";

const create = vi.fn(() => "blob:x");
const revoke = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke });
});

afterEach(() => vi.useRealTimers());

it("clicks a link with the name, then lets go of the file", () => {
  const clicked: string[] = [];
  const click = vi
    .spyOn(HTMLAnchorElement.prototype, "click")
    .mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push(`${this.download} ${this.href} ${this.isConnected}`);
    });
  saveFile("notes.txt", new Blob(["hi"]));
  expect(clicked).toEqual(["notes.txt blob:x true"]);
  expect(document.querySelector("a")).toBeNull();

  // Firefox drops a download whose address is gone too early.
  expect(revoke).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1000);
  expect(revoke).toHaveBeenCalledWith("blob:x");
  click.mockRestore();
});
