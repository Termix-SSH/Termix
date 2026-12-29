/**
 * Tells the app that a list on the server changed, so whoever shows it loads
 * it again. Sent on window, where plugins hear it too.
 */
function changeEvent(name: string, ...oldNames: string[]) {
  const names = [name, ...oldNames];
  return {
    notify(): void {
      window.dispatchEvent(new CustomEvent(name));
    },
    /** Returns the way out. */
    subscribe(listener: () => void): () => void {
      const heard = () => listener();
      for (const each of names) window.addEventListener(each, heard);
      return () => {
        for (const each of names) window.removeEventListener(each, heard);
      };
    },
  };
}

// Core no longer sends the older two names, but a plugin still can.
export const hostsChanged = changeEvent(
  "termix:hosts-changed",
  "hosts:refresh",
  "ssh-hosts:changed",
);
export const credentialsChanged = changeEvent("termix:credentials-changed");
export const pluginsChanged = changeEvent("termix:plugins-changed");
export const smartFoldersChanged = changeEvent("termix:smart-folders-changed");
export const hostTemplatesChanged = changeEvent(
  "termix:host-templates-changed",
);
