import { buttonVariants } from "@/components/button-variants";

/** Buttons shared by every PanePrompt, so confirms and prompts match. */
export const PROMPT_BUTTON = buttonVariants({ variant: "normal" });

export const PROMPT_PRIMARY_BUTTON = buttonVariants({ variant: "primary" });

export const PROMPT_DESTRUCTIVE_BUTTON = buttonVariants({ variant: "danger" });
