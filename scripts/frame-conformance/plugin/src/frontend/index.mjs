// One control per browser feature a plugin page needs. The runner clicks
// each and reads the result back from the page.
import { createElement as h, useState } from "react";
import { toast } from "sonner";
import { Bug } from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@termix-ssh/plugin-sdk/ui";

let app = null;

function ConformanceTab() {
  const [results, setResults] = useState({});
  const set = (key, value) =>
    setResults((current) => ({ ...current, [key]: value }));
  const run = (key, fn) => async () => {
    try {
      set(key, String((await fn()) ?? "ok"));
    } catch (error) {
      set(key, `error: ${error?.message ?? error}`);
    }
  };
  const button = (id, label, onClick) =>
    h("button", { id, type: "button", onClick }, label);

  return h(
    "div",
    { style: { padding: 16, display: "grid", gap: 8, maxWidth: 520 } },
    h("input", { id: "focus-target", placeholder: "focus" }),
    button(
      "small-download",
      "Small download",
      run("small-download", () => {
        const url = URL.createObjectURL(
          new Blob(['{"ok":true}'], { type: "application/json" }),
        );
        const link = document.createElement("a");
        link.href = url;
        link.download = "conformance.json";
        link.click();
        URL.revokeObjectURL(url);
      }),
    ),
    button(
      "big-download",
      "Big download",
      run("big-download", () =>
        app.downloadFromApi(`/file?size=${50 * 1024 * 1024}`, {
          fileName: "conformance.bin",
        }),
      ),
    ),
    h(
      "form",
      {
        onSubmit: (event) => {
          event.preventDefault();
          set("form", new FormData(event.currentTarget).get("q"));
        },
      },
      h("input", { id: "form-field", name: "q" }),
      h("button", { id: "form-submit", type: "submit" }, "Submit"),
    ),
    button(
      "open-link",
      "Open link",
      run("open-link", () => {
        window.open("https://example.com/termix-conformance", "_blank");
      }),
    ),
    button(
      "copy",
      "Copy",
      run("copy", () => navigator.clipboard.writeText("conformance-clip")),
    ),
    button(
      "paste",
      "Paste",
      run("paste", () => navigator.clipboard.readText()),
    ),
    button(
      "toast",
      "Toast",
      run("toast", () => {
        toast.success("conformance toast");
      }),
    ),
    button(
      "fetch",
      "Fetch own route",
      run("fetch", async () => (await app.api.get("/ping")).data.pong),
    ),
    h(
      Select,
      { onValueChange: (value) => set("select", value) },
      h(
        SelectTrigger,
        { id: "select-trigger" },
        h(SelectValue, { placeholder: "Pick" }),
      ),
      h(
        SelectContent,
        null,
        h(SelectItem, { value: "one" }, "One"),
        h(SelectItem, { value: "two" }, "Two"),
      ),
    ),
    h("iframe", {
      id: "nested",
      src: new URL(
        "../../../plugin-api/frame-conformance/page",
        window.location.href,
      ).href,
      style: { height: 40 },
    }),
    h("pre", { id: "results" }, JSON.stringify(results)),
  );
}

export function activate(next) {
  app = next;
  app.registerTab("frame-conformance", ConformanceTab, {
    titleKey: "tab.title",
    singleton: true,
    hostless: true,
  });
  app.registerRailItem({
    id: "frame-conformance",
    icon: Bug,
    titleKey: "tab.title",
    kind: "tab",
    // New users start on the Simple preset, which hides other rail items.
    simplePreset: true,
  });
}
