import { useEffect, useRef, type RefObject } from "react";
import { useTranslation } from "@/app-api";
import {
  isComposingKeyboardEvent,
  keysymsForBeforeInput,
  specialKeysymFromKeyboardEvent,
  textToKeysyms,
  type PressedKeyTracker,
} from "./guacamole-soft-keyboard.ts";

/**
 * The hidden text box a phone's keyboard types into. Its keys go to the
 * remote screen, and held keys are let go when it loses focus.
 */
export function SoftKeyboardInput({
  inputRef,
  softKeys,
  send,
  hasClient,
}: {
  inputRef: RefObject<HTMLTextAreaElement | null>;
  softKeys: PressedKeyTracker;
  send: (keysyms: number[]) => void;
  hasClient: () => boolean;
}) {
  const { t } = useTranslation();
  const inputHandledRef = useRef(false);
  const composingRef = useRef(false);
  const markHandled = () => {
    inputHandledRef.current = true;
    window.setTimeout(() => {
      inputHandledRef.current = false;
    }, 0);
  };

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    const onBeforeInput = (event: InputEvent) => {
      let paste = "";
      try {
        paste = event.dataTransfer?.getData("text/plain") ?? "";
      } catch {
        paste = "";
      }
      const keysyms = keysymsForBeforeInput({
        inputType: event.inputType,
        data: event.data ?? paste,
        isComposing: event.isComposing || composingRef.current,
      });
      if (keysyms == null) return;
      event.preventDefault();
      input.value = "";
      markHandled();
      send(keysyms);
    };
    input.addEventListener("beforeinput", onBeforeInput);
    return () => input.removeEventListener("beforeinput", onBeforeInput);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- listens once, send only reads the client ref
  }, []);

  // A held soft-keyboard key never gets its keyup once focus leaves, so
  // release everything whenever the textarea or the page loses focus.
  useEffect(() => {
    const input = inputRef.current;
    const releaseAll = () => softKeys.releaseAll();
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") releaseAll();
    };
    input?.addEventListener("blur", releaseAll);
    window.addEventListener("blur", releaseAll);
    window.addEventListener("pagehide", releaseAll);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      input?.removeEventListener("blur", releaseAll);
      window.removeEventListener("blur", releaseAll);
      window.removeEventListener("pagehide", releaseAll);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      releaseAll();
    };
  }, [inputRef, softKeys]);

  return (
    <textarea
      ref={inputRef}
      aria-label={t("remoteDesktop.toolbar.showKeyboard")}
      autoCapitalize="off"
      autoComplete="off"
      autoCorrect="off"
      spellCheck={false}
      inputMode="text"
      tabIndex={-1}
      rows={1}
      defaultValue=""
      onKeyDown={(event) => {
        if (
          isComposingKeyboardEvent({
            key: event.key,
            keyCode: event.keyCode,
            isComposing: event.nativeEvent.isComposing,
          })
        ) {
          return;
        }
        const keysym = specialKeysymFromKeyboardEvent(event);
        if (keysym == null) return;
        event.preventDefault();
        if (!hasClient()) return;
        softKeys.press(keysym);
      }}
      onKeyUp={(event) => {
        if (
          isComposingKeyboardEvent({
            key: event.key,
            keyCode: event.keyCode,
            isComposing: event.nativeEvent.isComposing,
          })
        ) {
          return;
        }
        const keysym = specialKeysymFromKeyboardEvent(event);
        if (keysym == null) return;
        event.preventDefault();
        if (!hasClient()) return;
        softKeys.release(keysym);
      }}
      onInput={(event) => {
        if (inputHandledRef.current) {
          inputHandledRef.current = false;
          event.currentTarget.value = "";
          return;
        }
        if (event.nativeEvent.isComposing || composingRef.current) return;
        const text = event.currentTarget.value;
        event.currentTarget.value = "";
        if (!text) return;
        send(textToKeysyms(text));
      }}
      onCompositionStart={() => {
        composingRef.current = true;
      }}
      onCompositionEnd={(event) => {
        composingRef.current = false;
        const text = event.data ?? "";
        event.currentTarget.value = "";
        markHandled();
        if (!text) return;
        send(textToKeysyms(text));
      }}
      style={{
        position: "absolute",
        left: 0,
        bottom: 0,
        width: 1,
        height: 1,
        margin: 0,
        padding: 0,
        opacity: 0,
        // iOS zooms the page into inputs under 16 px, whatever the theme says.
        fontSize: 16,
        border: "none",
        resize: "none",
        overflow: "hidden",
        pointerEvents: "none",
        zIndex: 0,
      }}
    />
  );
}
