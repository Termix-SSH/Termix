// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { runAxe } from "./a11y/axe.mjs";

const page = {
  addScriptTag: async () => {},
  evaluate: async (fn: () => unknown) => fn(),
};

function outsideLandmarks(...targets: string[]) {
  Object.assign(window, {
    axe: {
      run: async () => ({
        violations: [
          {
            id: "region",
            impact: "moderate",
            help: "landmarks",
            // axe cuts long attribute names short.
            nodes: targets.map((target) => ({
              target: [target],
              html: '<div data-radix-popper-co...="">',
            })),
          },
        ],
      }),
    },
  });
  return runAxe(page);
}

describe("runAxe", () => {
  it("leaves out an open menu and its items, but nothing else", async () => {
    document.body.innerHTML = `
      <div data-radix-popper-content-wrapper=""><div class="item"></div></div>
      <p>loose text</p>`;
    const found = await outsideLandmarks(
      "div[data-radix-popper-content-wrapper]",
      ".item",
      "p",
    );
    expect(found[0].nodes.map((n: { target: string }) => n.target)).toEqual([
      "p",
    ]);
  });
});
