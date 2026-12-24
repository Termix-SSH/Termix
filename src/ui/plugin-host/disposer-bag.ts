type Disposer = () => void;

/**
 * Everything a plugin registered, undone in one go when it is turned off.
 * An activate that ran on after that still registers things. Nothing would
 * dispose them later, so they are undone at once.
 */
export function createDisposerBag(pluginId: string) {
  const bag: Disposer[] = [];
  let disposed = false;

  return {
    track(disposer: Disposer): Disposer {
      if (disposed) {
        try {
          disposer();
        } catch {
          // A failing disposer must not throw into the plugin's activate.
        }
        return () => {};
      }
      bag.push(disposer);
      return () => {
        const index = bag.indexOf(disposer);
        if (index >= 0) bag.splice(index, 1);
        disposer();
      };
    },

    onDispose(disposer: Disposer): void {
      if (disposed) disposer();
      else bag.push(disposer);
    },

    dispose(): void {
      disposed = true;
      while (bag.length > 0) {
        const disposer = bag.pop()!;
        try {
          disposer();
        } catch (error) {
          console.error(`[plugins] ${pluginId}: a disposer threw`, error);
        }
      }
    },
  };
}
