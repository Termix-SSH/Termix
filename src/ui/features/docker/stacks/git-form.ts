import type { GitForm } from "@/features/docker/stacks/GitStackFields";

export const EMPTY_GIT_FORM: GitForm = {
  url: "",
  branch: "",
  composePath: "",
  credentialId: "",
};
