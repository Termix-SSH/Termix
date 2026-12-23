/**
 * Lets libraries that add <style> tags or set style="" text work under
 * style-src 'self'. Must be the first import of the app entry.
 *
 * The page policy is the same text on every answer (nginx, the backend and
 * the desktop app send it), so there is no nonce to give to them, and what
 * xterm, the scroll lock and the editor write changes at run time, so it has
 * no fixed hash either. Constructed style sheets and element.style are not
 * inline styles for the policy, so both kinds are sent through those. Markup
 * with styles in it stays blocked.
 */

const TAG = "termix-style";

interface StyleRoot extends ParentNode {
  adoptedStyleSheets: CSSStyleSheet[];
}

/** Style sheets of ours, to tell them from ones a library adopted itself. */
const ours = new WeakSet<CSSStyleSheet>();

function isStyleRoot(node: Node): node is Node & StyleRoot {
  return "adoptedStyleSheets" in node;
}

/** Keeps the sheets in the order their tags have in the page. */
function adoptInPageOrder(root: StyleRoot): void {
  const others = root.adoptedStyleSheets.filter((sheet) => !ours.has(sheet));
  const mine = [...root.querySelectorAll<StandInStyle>(TAG)].flatMap(
    (element) => element.sheet ?? [],
  );
  root.adoptedStyleSheets = [...others, ...mine];
}

/** Stands in for a <style> element and draws its text as a real sheet. */
class StandInStyle extends HTMLElement {
  private readonly made = new CSSStyleSheet();
  private root: StyleRoot | null = null;
  private applied = "";

  constructor() {
    super();
    ours.add(this.made);
    new MutationObserver(() => this.apply()).observe(this, {
      childList: true,
      characterData: true,
      subtree: true,
    });
  }

  /** Null while out of the page, like a real style element. */
  get sheet(): CSSStyleSheet | null {
    return this.root ? this.made : null;
  }

  override get textContent(): string {
    return super.textContent ?? "";
  }

  override set textContent(text: string | null) {
    super.textContent = text;
    this.apply();
  }

  override get innerText(): string {
    return this.textContent;
  }

  override set innerText(text: string) {
    this.textContent = text;
  }

  override get innerHTML(): string {
    return this.textContent;
  }

  override set innerHTML(text: string) {
    this.textContent = text;
  }

  connectedCallback(): void {
    // The text of an unknown element would show.
    this.style.display = "none";
    const root = this.getRootNode();
    if (!isStyleRoot(root)) return;
    this.root = root;
    this.apply();
    adoptInPageOrder(root);
  }

  disconnectedCallback(): void {
    const root = this.root;
    this.root = null;
    if (root) adoptInPageOrder(root);
  }

  /** Rules a library inserted by hand stay until the text changes. */
  private apply(): void {
    const text = this.textContent;
    if (text === this.applied) return;
    this.applied = text;
    this.made.replaceSync(text);
  }
}

export function installStrictCsp(): void {
  if (customElements.get(TAG)) return;
  customElements.define(TAG, StandInStyle);

  const createElement = document.createElement.bind(document);
  document.createElement = ((name: string, options?: ElementCreationOptions) =>
    createElement(
      String(name).toLowerCase() === "style" ? TAG : name,
      options,
    )) as typeof document.createElement;

  const setAttribute = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function (name: string, value: string) {
    if (name === "style" && "style" in this) {
      (this as HTMLElement).style.cssText = value;
      return;
    }
    setAttribute.call(this, name, value);
  };
}

interface PolicyFactory {
  createPolicy(
    name: string,
    rules: {
      createScriptURL: (url: string) => string | null;
      createHTML: (html: string) => string | null;
    },
  ): unknown;
}

/**
 * The one Trusted Types policy. The browser asks it whenever code hands a
 * plain string to a script URL sink: the service worker and the pdf.js
 * worker, which only takes strings. No HTML gets through but the empty string,
 * which react-pdf sets to clear its text layer.
 */
export function installTrustedTypes(): void {
  const factory = (window as { trustedTypes?: PolicyFactory }).trustedTypes;
  try {
    factory?.createPolicy("default", {
      createScriptURL: ownScriptUrl,
      createHTML: (html) => (html === "" ? html : null),
    });
  } catch {
    // A login proxy can send a policy of its own that refuses ours.
  }
}

/** The address when it is on this site, else null, which refuses it. */
export function ownScriptUrl(url: string): string | null {
  const target = new URL(url, document.baseURI);
  // Not origin: it is "null" for app:// in some engines.
  return target.protocol === location.protocol && target.host === location.host
    ? url
    : null;
}
