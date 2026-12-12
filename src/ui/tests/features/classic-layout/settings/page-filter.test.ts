import { describe, expect, it } from "vitest";
import {
  filterSettingsPage,
  HIDDEN_ATTR,
} from "@/features/classic-layout/settings/page-filter";

function page() {
  const root = document.createElement("div");
  root.innerHTML = `
    <div class="bg-card" id="theme">
      <span>Appearance</span>
      <div data-setting-row="" id="font">Font size</div>
      <div data-setting-row="" id="accent">Accent color</div>
    </div>
    <div class="bg-card" id="account"><span>Account</span><div data-setting-row="" id="name">Username</div></div>
    <div class="hidden"><div class="bg-card" id="admin">Font policy</div></div>
  `;
  return root;
}

const hidden = (root: HTMLElement, id: string) =>
  root.querySelector(`#${id}`)!.hasAttribute(HIDDEN_ATTR);

describe("filterSettingsPage", () => {
  it("finds a plugin section by its label when its content is in a frame", () => {
    const root = document.createElement("div");
    root.innerHTML = `
      <section data-section="tmux" data-search-label="Tmux Monitor" id="a"><iframe></iframe></section>
      <section data-section="docker" data-search-label="Docker" id="b"><iframe></iframe></section>
    `;
    expect(filterSettingsPage(root, "tmux", "[data-section]")).toBe(1);
    expect(hidden(root, "a")).toBe(false);
    expect(hidden(root, "b")).toBe(true);
  });

  it("treats tile cards as blocks", () => {
    const root = document.createElement("div");
    root.innerHTML = `
      <div data-tile-card="" id="a"><span>Theme</span></div>
      <div data-tile-card="" id="b"><span>Account</span></div>
    `;
    expect(filterSettingsPage(root, "theme")).toBe(1);
    expect(hidden(root, "a")).toBe(false);
    expect(hidden(root, "b")).toBe(true);
  });

  it("keeps only matching cards and rows", () => {
    const root = page();
    expect(filterSettingsPage(root, "font")).toBe(1);
    expect(hidden(root, "theme")).toBe(false);
    expect(hidden(root, "font")).toBe(false);
    expect(hidden(root, "accent")).toBe(true);
    expect(hidden(root, "account")).toBe(true);
  });

  it("keeps every row when only the card title matches", () => {
    const root = page();
    filterSettingsPage(root, "appearance");
    expect(hidden(root, "font")).toBe(false);
    expect(hidden(root, "accent")).toBe(false);
  });

  it("ignores cards in hidden panels and clears on an empty query", () => {
    const root = page();
    expect(filterSettingsPage(root, "policy")).toBe(0);
    expect(filterSettingsPage(root, "")).toBe(2);
    expect(root.querySelectorAll(`[${HIDDEN_ATTR}]`).length).toBe(0);
  });
});
