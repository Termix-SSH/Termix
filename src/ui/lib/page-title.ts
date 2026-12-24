let app = "Termix";
let page = "";

const show = () => {
  document.title = page ? `${page} | ${app}` : app;
};

/** The app's own name, which branding can change. */
export function setAppTitle(name: string) {
  app = name;
  show();
}

/** What is open now, so browser tabs, history and screen readers can tell. */
export function setPageTitle(name: string) {
  page = name;
  show();
}
