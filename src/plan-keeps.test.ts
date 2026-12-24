import { test, equal } from "@elements/app";
import { markInvoiced } from "./invoicing";
import { listJobs, recordFinish, recordNote, recordStart } from "./jobs";
import { JobStatus, PlanStatus } from "./models";
import { recordPlan, recordPlanStatus } from "./plans";
import { ADA, LINE_ONE, ground, setUp } from "./test-data";

/* A Monday no other test file uses. */
const TODAY = "2033-01-03";

/* The days of a plan's jobs with the status of each, the earliest first. */
function visits(planId: string): string[] {
  return listJobs({ planId }).map((each) => `${each.scheduledOn} ${each.status}`).sort();
}

/* A weekly plan on Mondays with a crew, and three of its coming visits that
   hold something: a note, a start, and an invoice line. */
function planWithKept() {
  const made = ground();

  const plan = recordPlan({
    propertyId: made.property.id,
    serviceId: made.service.id,
    crewId: made.crew.id,
    startsOn: TODAY,
  }, TODAY);

  const coming = listJobs({ planId: plan.id }).sort((a, b) => (a.scheduledOn ?? "") < (b.scheduledOn ?? "") ? -1 : 1);
  const noted = coming[1];
  const started = coming[2];
  const invoiced = coming[3];

  recordNote(noted.id, ADA.id, "The customer asked for the back gate.");
  recordStart(started.id);
  recordStart(invoiced.id);
  recordFinish(invoiced.id);
  markInvoiced([invoiced.id], LINE_ONE);

  return { plan, noted, started, invoiced };
}

const KEPT = ["2033-01-10 scheduled", "2033-01-17 inProgress", "2033-01-24 done"];

test("a plan keeps the visits that hold something", () => {
  test("a changed plan leaves a visit with a note, a started visit and an invoiced one, and makes the others again", () => {
    setUp();

    const made = planWithKept();

    // The plan moves to Wednesdays. Its first visit is today and stays.
    recordPlan({ id: made.plan.id, weekday: 3 }, TODAY);

    const after = visits(made.plan.id);

    equal(after.filter((each) => KEPT.includes(each)), KEPT, "the three visits are as they were");
    equal(after.filter((each) => each.startsWith("2033-01-05")), ["2033-01-05 scheduled"], "the new days are made");
    equal(after.filter((each) => each.startsWith("2033-01-31")), [], "a plain Monday visit is taken away");

    const noted = listJobs({ planId: made.plan.id }).find((each) => each.id === made.noted.id);

    equal([noted?.status, noted?.scheduledOn, noted?.crewId], [JobStatus.Scheduled, "2033-01-10", made.noted.crewId]);
  });

  test("a plan changed back makes no second job on the day of a kept visit", () => {
    setUp();

    const made = planWithKept();

    recordPlan({ id: made.plan.id, weekday: 3 }, TODAY);
    recordPlan({ id: made.plan.id, weekday: 1 }, TODAY);

    const mondays = visits(made.plan.id).filter((each) => each < "2033-01-31");

    equal(mondays, ["2033-01-03 scheduled", ...KEPT], "each kept day has its one job");
  });

  test("a paused plan and an ended plan leave the same three visits", () => {
    setUp();

    const paused = planWithKept();

    recordPlanStatus(paused.plan.id, PlanStatus.Paused, TODAY);
    equal(visits(paused.plan.id), ["2033-01-03 scheduled", ...KEPT]);

    const ended = planWithKept();

    recordPlanStatus(ended.plan.id, PlanStatus.Ended, TODAY);
    equal(visits(ended.plan.id), ["2033-01-03 scheduled", ...KEPT]);
  });
});
