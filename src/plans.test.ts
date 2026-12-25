import { NotFoundError, ValidationError, test, assert, equal, throws, db } from "@elements/app";
import { recordCrew } from "./crews";
import { GenerateJobsJob } from "./jobs/generate-jobs";
import { listJobs, recordCancel, recordFinish, recordStart, scheduleJob } from "./jobs";
import { CrewStatus, JobSource, JobStatus, PlanStatus, PropertyStatus, addDays, localDay, planDays, weekStart, weekdayOf } from "./models";
import { findPlan, generateJobs, listPlans, recordPastVisits, recordPlan, recordPlanStatus, savePlan, setPlanStatus } from "./plans";
import { recordProperty } from "./properties";
import { Ground, HARBOR, NO_ID, crew, ground, service, setUp } from "./test-data";

/* A Monday no other test file uses. A plan saved on TODAY has its jobs made
   through HORIZON, 8 weeks later. */
const TODAY = "2032-01-05";

const HORIZON = "2032-03-01";

/* The days of a plan's jobs, the earliest first. */
function days(planId: string): string[] {
  return listJobs({ planId }).map((each) => each.scheduledOn ?? "none").sort();
}

/* A weekly plan at a ground's property that starts on TODAY. */
function weekly(made: Ground, fields: Parameters<typeof recordPlan>[0] = {}) {
  return recordPlan({ propertyId: made.property.id, serviceId: made.service.id, startsOn: TODAY, ...fields }, TODAY);
}

/* The sentence a call is refused with. */
function sentence(call: () => unknown): string {
  const err = throws(call);

  assert(err instanceof ValidationError, `got ${err}`);

  return String(err.message);
}

test("plans", () => {
  test("planDays gives every so many weeks on a weekday, from the first such day on or after the start", () => {
    const plan = { everyWeeks: 1, weekday: 3, startsOn: TODAY, endsOn: null };

    equal(planDays(plan, TODAY, "2032-01-21"), ["2032-01-07", "2032-01-14", "2032-01-21"]);
    equal(planDays({ ...plan, everyWeeks: 2 }, TODAY, "2032-02-05"), ["2032-01-07", "2032-01-21", "2032-02-04"]);
    equal(planDays({ ...plan, weekday: 1 }, TODAY, "2032-01-12"), [TODAY, "2032-01-12"]);
    equal(planDays({ ...plan, weekday: 7 }, TODAY, "2032-01-12"), ["2032-01-11"]);
    equal(planDays({ ...plan, endsOn: "2032-01-14" }, TODAY, "2032-03-01"), ["2032-01-07", "2032-01-14"]);
    equal(planDays({ ...plan, everyWeeks: 2 }, "2032-01-08", "2032-02-05"), ["2032-01-21", "2032-02-04"], "the weeks are counted from the start");
    equal(planDays(plan, "2032-01-08", "2032-01-08"), []);
    equal([weekdayOf(TODAY), weekdayOf("2032-01-11"), weekStart("2032-01-11")], [1, 7, TODAY]);
  });

  test("saving a plan makes its jobs for the next 8 weeks, each for the property's client at the plan's price", () => {
    setUp();

    const made = ground();
    const plan = weekly(made, { crewId: made.crew.id, startMinute: 480, endMinute: 600, priceCents: 5500 });
    const jobs = listJobs({ planId: plan.id });

    equal(days(plan.id), planDays(plan, TODAY, HORIZON));
    equal(jobs.length, 9);
    equal([plan.status, plan.generatedThroughOn, plan.weekday, plan.everyWeeks], [PlanStatus.Active, HORIZON, 1, 1]);
    equal([plan.clientId, plan.priceCents], [HARBOR.id, 5500]);

    for (const each of jobs) {
      equal([each.clientId, each.propertyId, each.serviceId], [HARBOR.id, made.property.id, made.service.id]);
      equal([each.source, each.status, each.crewId], [JobSource.Plan, JobStatus.Scheduled, made.crew.id]);
      equal([each.startMinute, each.endMinute, each.durationMinutes, each.priceCents], [480, 600, 45, 5500]);
    }

    assert(new Set(jobs.map((each) => each.number)).size === 9, "each job has its own number");
  });

  test("generation run twice makes each job once, and goes on from the day it was made through", () => {
    setUp();

    const made = ground();
    const plan = weekly(made);
    const first = days(plan.id);

    generateJobs(HORIZON, TODAY);
    generateJobs(HORIZON, TODAY);

    equal(days(plan.id), first, "a second and a third run make nothing");

    // Two weeks later the morning run makes the two weeks that came into reach.
    generateJobs("2032-03-15", "2032-01-19");
    generateJobs("2032-03-15", "2032-01-19");

    equal(days(plan.id), [...first, "2032-03-08", "2032-03-15"]);
    equal(findPlan(plan.id).generatedThroughOn, "2032-03-15");

    // An earlier day makes nothing and leaves the plan's day where it is.
    generateJobs("2032-02-01", "2032-01-19");
    equal([days(plan.id).length, findPlan(plan.id).generatedThroughOn], [11, "2032-03-15"]);
  });

  test("a day that has a job of the plan is skipped, and a job moved off its day is not made again", () => {
    setUp();

    const made = ground();
    const plan = recordPlan({ propertyId: made.property.id, serviceId: made.service.id, startsOn: TODAY }, "2031-12-01");

    equal(days(plan.id), [TODAY, "2032-01-12", "2032-01-19", "2032-01-26"]);

    // The office moves the first visit to Tuesday and cancels the second.
    const [first, second] = listJobs({ planId: plan.id }).sort((a, b) => a.number - b.number);

    scheduleJob(first.id, { scheduledOn: "2032-01-06" });
    recordCancel(second.id);

    // The days were made through once, so a later run does not fill them again.
    db.query`
      update workJobs.plans
      set generatedThroughOn = '2032-01-18'
      where id = ${plan.id}
    `;

    generateJobs("2032-02-02", "2032-01-10");

    equal(days(plan.id), ["2032-01-06", "2032-01-12", "2032-01-19", "2032-01-26", "2032-02-02"]);
    equal(listJobs({ planId: plan.id, status: JobStatus.Canceled }).map((each) => each.scheduledOn), ["2032-01-12"]);
  });

  test("a plan every two weeks on a Thursday makes those days, and none after its last day", () => {
    setUp();

    const made = ground();
    const plan = weekly(made, { everyWeeks: 2, weekday: 4, endsOn: "2032-02-10" });

    equal(days(plan.id), ["2032-01-08", "2032-01-22", "2032-02-05"]);

    generateJobs("2032-06-01", "2032-04-10");

    equal(days(plan.id), ["2032-01-08", "2032-01-22", "2032-02-05"], "nothing after endsOn");
    equal(findPlan(plan.id).endsOn, "2032-02-10");
  });

  test("a paused and an ended plan make no job, lose their coming visits, and a resumed plan makes them from today", () => {
    setUp();

    const made = ground();
    const plan = weekly(made, { crewId: made.crew.id });
    const [first, second] = listJobs({ planId: plan.id }).sort((a, b) => a.number - b.number);

    recordFinish(recordStart(first.id).id);
    scheduleJob(second.id, { scheduledOn: null });

    const paused = recordPlanStatus(plan.id, PlanStatus.Paused, "2032-01-14");

    // The finished visit and the one taken off the board stay. The visits
    // after the day it was paused are gone.
    equal(paused.status, PlanStatus.Paused);
    equal(days(plan.id), [TODAY, "none"]);

    generateJobs("2032-04-01", "2032-02-10");
    equal(days(plan.id), [TODAY, "none"], "a paused plan makes none");

    const resumed = recordPlanStatus(plan.id, PlanStatus.Active, "2032-02-03");

    equal(resumed.status, PlanStatus.Active);
    equal(days(plan.id).slice(0, 4), [TODAY, "2032-02-09", "2032-02-16", "2032-02-23"], "none for the weeks it was off");
    equal(resumed.generatedThroughOn, addDays("2032-02-03", 56));

    recordPlanStatus(plan.id, PlanStatus.Ended, "2032-02-10");
    generateJobs("2032-09-01", "2032-07-10");

    equal(days(plan.id), [TODAY, "2032-02-09", "none"]);
    equal(sentence(() => recordPlanStatus(plan.id, "stopped" as PlanStatus)), "A plan is active, paused or ended.");
  });

  test("a change to a plan makes its coming visits again as the plan now says, and leaves the past and the started ones", () => {
    setUp();

    const made = ground();
    const hedges = service("Hedges", 12000);
    const plan = weekly(made, { crewId: made.crew.id });
    const visits = listJobs({ planId: plan.id }).sort((a, b) => a.number - b.number);

    recordFinish(recordStart(visits[0].id).id);
    recordStart(visits[1].id);

    const changed = recordPlan({ id: plan.id, weekday: 3, serviceId: hedges.id, startMinute: 600, endMinute: 720 }, "2032-01-13");

    equal([changed.weekday, changed.serviceId, changed.priceCents, changed.propertyId], [3, hedges.id, 12000, made.property.id]);

    const after = listJobs({ planId: plan.id }).sort((a, b) => (a.scheduledOn ?? "").localeCompare(b.scheduledOn ?? ""));

    // The finished visit and the started one stay as they were. From the
    // day after the change the visits are on Wednesdays.
    equal(after.slice(0, 4).map((each) => [each.scheduledOn, each.status, each.serviceId]), [
      [TODAY, JobStatus.Done, made.service.id],
      ["2032-01-12", JobStatus.InProgress, made.service.id],
      ["2032-01-14", JobStatus.Scheduled, hedges.id],
      ["2032-01-21", JobStatus.Scheduled, hedges.id],
    ]);

    equal([after[2].startMinute, after[2].priceCents], [600, 12000]);
    equal(after[after.length - 1].scheduledOn, "2032-03-03");

    // A save that changes nothing keeps the visits.
    const ids = after.map((each) => each.id);

    recordPlan({ id: plan.id, weekday: 3 }, "2032-01-13");
    equal(listJobs({ planId: plan.id }).map((each) => each.id).sort(), ids.sort());
  });

  test("a plan with an archived crew makes unassigned jobs, and one at an archived property makes none", () => {
    setUp();

    const made = ground();
    const other = ground();
    const plan = recordPlan({ propertyId: made.property.id, serviceId: made.service.id, crewId: made.crew.id, startsOn: TODAY }, "2031-12-01");
    const closed = recordPlan({ propertyId: other.property.id, serviceId: other.service.id, startsOn: TODAY }, "2031-12-01");

    recordCrew({ id: made.crew.id, name: made.crew.name, status: CrewStatus.Archived });

    recordProperty({
      id: other.property.id,
      name: other.property.name,
      addressLine1: other.property.addressLine1,
      status: PropertyStatus.Archived,
    });

    generateJobs("2032-02-09", "2032-01-27");

    const later = listJobs({ planId: plan.id, fromOn: "2032-02-01" });

    equal(later.map((each) => [each.scheduledOn, each.crewId]), [["2032-02-09", null], ["2032-02-02", null]]);
    equal(listJobs({ planId: closed.id, fromOn: "2032-02-01" }), []);
  });

  test("savePlan takes its service's price, and refuses what a plan cannot be", () => {
    setUp();

    const made = ground();
    const retired = crew("Retired");
    const fresh = { propertyId: made.property.id, serviceId: made.service.id, startsOn: TODAY };
    const saved = savePlan({ ...fresh, crewId: made.crew.id, weekday: 5 });

    recordCrew({ id: retired.id, name: retired.name, status: CrewStatus.Archived });

    equal([saved.priceCents, saved.weekday, saved.everyWeeks, saved.crewId], [6000, 5, 1, made.crew.id]);
    equal([saved.startMinute, saved.endMinute, saved.endsOn, saved.clientId], [null, null, null, HARBOR.id]);
    equal(savePlan({ id: saved.id, priceCents: 7000 }).priceCents, 7000);
    equal(savePlan({ id: saved.id, crewId: null }).crewId, null);

    equal(sentence(() => savePlan({ ...fresh, everyWeeks: 0 })), "A plan repeats every 1 to 52 weeks.");
    equal(sentence(() => savePlan({ ...fresh, everyWeeks: 53 })), "A plan repeats every 1 to 52 weeks.");
    equal(sentence(() => savePlan({ ...fresh, weekday: 8 })), "A plan's weekday is a number from 1 for Monday to 7 for Sunday.");
    equal(sentence(() => savePlan({ ...fresh, startMinute: 600, endMinute: 540 })), "A job's window ends after it starts.");
    equal(sentence(() => savePlan({ ...fresh, endsOn: "2032-01-04" })), "A plan cannot end before it starts.");
    equal(sentence(() => savePlan({ ...fresh, startsOn: "soon" })), "A plan's first day must be a day such as 2026-12-21.");
    equal(sentence(() => savePlan({ ...fresh, propertyId: NO_ID })), "No property has that id.");
    equal(sentence(() => savePlan({ ...fresh, serviceId: NO_ID })), "No service has that id.");
    equal(sentence(() => savePlan({ ...fresh, crewId: NO_ID })), "No crew has that id.");
    equal(sentence(() => savePlan({ ...fresh, crewId: retired.id })), "An archived crew takes no jobs.");
    equal(sentence(() => savePlan({ ...fresh, priceCents: -5 })), "A price must be a whole number of cents, zero or more.");
    assert(throws(() => findPlan(NO_ID)) instanceof NotFoundError, "no plan");
  });

  test("a plan saved with a first day far in the past makes no job before today, and 8 weeks of jobs at most", () => {
    setUp();

    const made = ground();
    const today = localDay(new Date());
    const plan = savePlan({ propertyId: made.property.id, serviceId: made.service.id, startsOn: "1990-01-01", everyWeeks: 1 });
    const visits = days(plan.id);

    equal(visits, planDays(plan, today, addDays(today, 56)));
    assert(visits.length >= 8 && visits.length <= 9, `8 weeks of visits: ${visits.length}`);
    assert(visits.every((day) => day >= today), `no visit before today: ${visits[0]}`);
    equal(findPlan(plan.id).generatedThroughOn, addDays(today, 56));

    // The first visit from a day is worked out from a first day however far back.
    equal(planDays({ everyWeeks: 2, weekday: 1, startsOn: "0001-01-01", endsOn: null }, TODAY, "2032-02-02"), ["2032-01-12", "2032-01-26"]);
    equal(planDays({ everyWeeks: 1, weekday: 1, startsOn: "0001-01-01", endsOn: null }, "0001-01-01", "9999-12-31").length, 366);
    equal(planDays({ everyWeeks: 0, weekday: 1, startsOn: TODAY, endsOn: null }, TODAY, HORIZON), []);
  });

  test("generateJobs with a day far ahead makes no job past 8 weeks from today, and none before today", () => {
    setUp();

    const made = ground();

    // A plan saved long before its first day, whose jobs were never made.
    const plan = recordPlan({ propertyId: made.property.id, serviceId: made.service.id, startsOn: "2031-11-03" }, "2031-01-06");

    equal(days(plan.id), []);

    generateJobs("2099-12-31", TODAY);

    equal(days(plan.id), planDays(plan, TODAY, HORIZON));
    equal([days(plan.id).length, days(plan.id)[0], days(plan.id)[8]], [9, TODAY, HORIZON]);
    equal(findPlan(plan.id).generatedThroughOn, HORIZON);
  });

  test("recordPastVisits makes a sample plan's visits before today, a year back at most, each once", () => {
    setUp();

    const made = ground();
    const old = ground();
    const plan = recordPlan({ propertyId: made.property.id, serviceId: made.service.id, startsOn: "2031-11-24" }, TODAY);
    const ahead = days(plan.id);

    equal(ahead[0], TODAY);
    equal(recordPastVisits(plan.id, TODAY), 6);
    equal(recordPastVisits(plan.id, TODAY), 0, "a second call makes none");
    equal(days(plan.id), [...planDays(plan, "2031-11-24", "2032-01-04"), ...ahead]);

    const long = recordPlan({ propertyId: old.property.id, serviceId: old.service.id, startsOn: "1990-01-01" }, TODAY);

    equal(recordPastVisits(long.id, TODAY), 52);
    equal(days(long.id)[0], addDays(TODAY, -364));
    assert(throws(() => recordPastVisits(NO_ID, TODAY)) instanceof NotFoundError, "no plan");
  });

  test("setPlanStatus pauses and resumes a plan, and listPlans names each plan's next visit", () => {
    setUp();

    const made = ground();
    const today = localDay(new Date());
    const plan = savePlan({ propertyId: made.property.id, serviceId: made.service.id, crewId: made.crew.id, startsOn: today });
    const next = planDays(plan, today, addDays(today, 56))[0];
    const row = listPlans({ propertyId: made.property.id })[0];

    equal([row.id, row.nextOn, row.propertyName, row.serviceName, row.crewName], [plan.id, next, "Office", made.service.name, made.crew.name]);
    equal(setPlanStatus(plan.id, PlanStatus.Paused).status, PlanStatus.Paused);
    equal(listPlans({ propertyId: made.property.id, status: PlanStatus.Paused }).map((each) => each.id), [plan.id]);
    equal(listPlans({ propertyId: made.property.id, status: PlanStatus.Active }), []);
    equal(setPlanStatus(plan.id, PlanStatus.Active).status, PlanStatus.Active);
    assert(days(plan.id).length >= 8, `a resumed plan has its coming visits: ${days(plan.id).length}`);
  });

  test("GenerateJobsJob makes each active plan's jobs for the next 8 weeks from the day it runs", () => {
    setUp();

    const made = ground();
    const today = localDay(new Date());

    // A plan saved long ago, whose jobs were never made.
    const plan = recordPlan({ propertyId: made.property.id, serviceId: made.service.id, startsOn: today }, "2020-01-01");

    equal(days(plan.id), []);

    new GenerateJobsJob().run();

    equal(days(plan.id), planDays(plan, today, addDays(today, 56)));
    equal(findPlan(plan.id).generatedThroughOn, addDays(today, 56));
  });
});
