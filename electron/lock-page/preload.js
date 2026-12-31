const { contextBridge, ipcRenderer } = require("electron");

/** @type {import("../types").LockPageBridge} */
const lockPage = {
  state: () => ipcRenderer.invoke("lock-page:state"),
  pin: (pin) => ipcRenderer.invoke("lock-page:pin", pin),
  touchId: () => ipcRenderer.invoke("lock-page:touch-id"),
  helloAsk: () => ipcRenderer.invoke("lock-page:hello-ask"),
  helloUnlock: (answer) => ipcRenderer.invoke("lock-page:hello-unlock", answer),
  helloCreated: (answer) =>
    ipcRenderer.invoke("lock-page:hello-created", answer),
  startOver: () => ipcRenderer.invoke("lock-page:start-over"),
};
contextBridge.exposeInMainWorld("lockPage", lockPage);
