import type { Router } from "express";
import { STACK_NAME_RE as NAME_RE } from "../../hosts/scripts/index.js";
import { registerHistoryRoutes } from "./history-routes.js";
import { registerGitRoutes } from "./git/routes.js";
import { createStackScope, type StackDeps } from "./stack-scope.js";
import { createStackVersions } from "./stack-versions.js";
import { registerStackReadRoutes } from "./stack-read.js";
import { registerStackDeployRoutes } from "./stack-deploy.js";

export function registerStacks(router: Router, deps: StackDeps) {
  const scope = createStackScope(deps);
  const versions = createStackVersions(scope);

  router.param("stackName", (_req, res, next, value) => {
    if (!NAME_RE.test(value)) {
      res.status(400).json({ error: "Invalid stack name" });
      return;
    }
    next();
  });

  registerStackReadRoutes(router, scope, versions);
  registerStackDeployRoutes(router, scope, versions);

  registerHistoryRoutes(router, {
    canEdit: scope.canEdit,
    sessions: scope.sessions,
    history: scope.history,
    stackSession: scope.stackSession,
    noteHostFiles: versions.noteHostFiles,
    writeStackFile: versions.writeStackFile,
    layoutOf: scope.layoutOf,
    fail: scope.fail,
  });

  registerGitRoutes(router, {
    git: scope.git,
    sessions: scope.sessions,
    log: scope.log,
    stackSession: scope.stackSession,
    keepFiles: versions.keepFiles,
    fail: scope.fail,
  });
}
