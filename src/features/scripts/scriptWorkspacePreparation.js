// React closes annotation surfaces on the next render. A new run must remove
// only that intentional block before the controller checks the current runtime.
export function updateScriptWorkspaceRuntime(runtime, blocked, annotationsBlocked, runBlocked = blocked) {
  runtime.current.blockedWithoutAnnotations = !!blocked;
  runtime.current.blocked = !!blocked || !!annotationsBlocked;
  runtime.current.runBlockedWithoutAnnotations = !!runBlocked;
  runtime.current.runBlocked = !!runBlocked || !!annotationsBlocked;
}

export function prepareScriptWorkspaceRun({ runtime, annotations, search, focus }) {
  annotations.close();
  prepareScriptWorkspaceReport({ search, focus });
  runtime.current.blocked = runtime.current.blockedWithoutAnnotations;
  runtime.current.runBlocked = runtime.current.runBlockedWithoutAnnotations;
}

// A late report is not a new run. Keep any annotation surface opened while the
// script was executing, including its protection against applying/locating.
export function prepareScriptWorkspaceReport({ search, focus }) {
  search.controller.closePanel();
  focus.select('normal');
}
