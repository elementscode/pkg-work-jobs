import { Job } from "@elements/app";
import { HORIZON_WEEKS, addDays, localDay } from "../models";
import { generateJobs } from "../plans";

/**
 * Makes each active plan's jobs for the next 8 weeks, counted from the day
 * it runs. A day that already has a job of a plan is skipped, so a retry
 * and a second run on the same day make nothing.
 */
export class GenerateJobsJob extends Job {
  run(): void {
    generateJobs(addDays(localDay(new Date()), HORIZON_WEEKS * 7));
  }
}

/**
 * Schedules GenerateJobsJob and returns the id of the scheduled job. An app
 * calls it each morning from a cron entry in its index.ts:
 *
 *   app.cron("every day at 5am", "plan jobs", () => workJobs.scheduleGenerateJobs());
 *
 * @server
 */
export function scheduleGenerateJobs(): string {
  return new GenerateJobsJob().schedule();
}
