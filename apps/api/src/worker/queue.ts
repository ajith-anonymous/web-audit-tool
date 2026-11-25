import { logger } from "../lib/logger.js";
import type { JobDispatcher } from "../services/jobDispatcher.js";
import type { WorkerRepository } from "../services/auditRepository.js";
import { runAuditPipeline, type PipelineDeps } from "./pipeline.js";

/**
 * In-process audit queue. Fine for a single API instance; for several instances,
 * move this behind Cloud Tasks / Pub/Sub and run the worker as its own service.
 */
export class AuditQueue implements JobDispatcher {
  private queue: string[] = [];
  private running = 0;

  constructor(
    private readonly deps: PipelineDeps,
    private readonly concurrency: number,
    private readonly maxQueue: number,
  ) {}

  hasCapacity() {
    return this.queue.length < this.maxQueue;
  }

  async dispatch(auditId: string) {
    if (this.queue.includes(auditId)) return;
    this.queue.push(auditId);
    logger.info("audit enqueued", { auditId, position: this.queue.length, running: this.running });
    this.pump();
  }

  private pump() {
    while (this.running < this.concurrency && this.queue.length) {
      const id = this.queue.shift()!;
      this.running++;
      runAuditPipeline(id, this.deps)
        .catch((err) => logger.error("pipeline crashed", { auditId: id, err }))
        .finally(() => {
          this.running--;
          this.pump();
        });
    }
  }

  /** On boot: audits left "running" by a crash are failed honestly; recent "queued" ones are resumed. */
  async recover(repo: WorkerRepository) {
    for (const a of await repo.findByStatus("running", 50)) {
      const stages = (await import("@website-audit/shared")).AUDIT_STAGES.map((s) => ({ id: s.id, label: s.label, state: "skipped" as const, note: "Interrupted by a server restart." }));
      await repo.fail(a.id, { code: "interrupted", message: "The audit was interrupted by a server restart. Please start a new audit." }, stages);
      logger.warn("failed interrupted audit", { auditId: a.id });
    }
    const hourAgo = Date.now() - 3600_000;
    for (const a of await repo.findByStatus("queued", 50)) {
      if (a.createdAt && a.createdAt.getTime() > hourAgo) await this.dispatch(a.id);
    }
  }
}
