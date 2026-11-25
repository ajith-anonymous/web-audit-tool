import { logger } from "../lib/logger.js";

/**
 * Hands a newly created audit to the browser worker.
 * Phase 1 ships no worker, so audits stay in "queued" — nothing is faked.
 * Phase 2 replaces this with a real queue (e.g. Cloud Tasks or an in-process worker pool).
 */
export interface JobDispatcher {
  dispatch(auditId: string): Promise<void>;
}

export const noWorkerDispatcher: JobDispatcher = {
  async dispatch(auditId) {
    logger.info("audit queued; no browser worker configured yet (Phase 2)", { auditId });
  },
};
