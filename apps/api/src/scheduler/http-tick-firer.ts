import { domainError, err, ok, type Result } from "@wayfinder/domain";
import type { DueScheduleFirer } from "@wayfinder/adapters";
import type { UiCallerSigner } from "@wayfinder/shared/ui-caller-token";

// Drives the scheduler from this long-lived process without owning the firing
// logic: each tick POSTs the internal tick endpoint (which holds the AI turn
// machinery) with the shared secret. The SchedulerWorker reports health to
// job_registry around these calls.
export class HttpTickFirer implements DueScheduleFirer {
  constructor(
    private readonly url: string,
    private readonly secret: string,
    // Set in a split deployment, where the tick endpoint admits only signed callers.
    private readonly signCaller?: UiCallerSigner,
  ) {}

  async execute(): Promise<Result<unknown>> {
    try {
      const { pathname, search } = new URL(this.url);
      const callerHeaders = await this.signCaller?.("POST", `${pathname}${search}`);
      const response = await fetch(this.url, {
        method: "POST",
        headers: { "x-scheduler-secret": this.secret, ...callerHeaders },
      });
      if (!response.ok) {
        const body = await response.text().catch(() => "");
        return err(
          domainError("INFRA_FAILURE", `Scheduler tick endpoint returned ${response.status}. ${body}`),
        );
      }
      const payload = (await response.json().catch(() => ({}))) as unknown;
      return ok(payload);
    } catch (cause) {
      return err(domainError("INFRA_FAILURE", "Failed to reach scheduler tick endpoint.", cause));
    }
  }
}
