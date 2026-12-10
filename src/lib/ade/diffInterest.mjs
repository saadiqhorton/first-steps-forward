/**
 * Serializes Diff-tab interest POSTs so an older in-flight watch cannot leave
 * interest true after a later unwatch (open→close race / Strict Mode remount).
 *
 * Each watch() call owns a cancelled flag. Cleanup either prevents the watch
 * POST, or pairs it with an unwatch once the watch has landed.
 *
 * @param {(projectId: string, diff: boolean) => Promise<void>} post
 */
export function createDiffInterestController(post) {
  let chain = Promise.resolve();

  return {
    /** @param {string} projectId */
    watch(projectId) {
      let cancelled = false;
      let active = false;

      chain = chain
        // eslint-disable-next-line ade/no-swallowed-error -- best-effort follow-up; caller does not own a user-visible failure path
        .catch(() => {})
        .then(async () => {
          if (cancelled) return;
          await post(projectId, true);
          active = true;
          if (cancelled) {
            active = false;
            await post(projectId, false);
          }
        });

      return () => {
        cancelled = true;
        if (!active) return;
        active = false;
        // eslint-disable-next-line ade/no-swallowed-error -- Drain the queue (tests)
        chain = chain.catch(() => {}).then(() => post(projectId, false));
      };
    },
    /** Drain the queue (tests). */
    idle() {
      // eslint-disable-next-line ade/no-swallowed-error -- best-effort follow-up; caller does not own a user-visible failure path
      return chain.catch(() => {});
    },
  };
}
