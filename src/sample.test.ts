import { ForbiddenError, ValidationError, test, assert, equal, throws, uuidv7 } from "@elements/app";
import { listCrews } from "./crews";
import { listJobs } from "./jobs";
import { JobRow, JobSource, JobStatus, PlanStatus, addDays } from "./models";
import { listPlans } from "./plans";
import { listServices } from "./price-list";
import { listProperties } from "./properties";
import { sample } from "./sample";
import { person, setUp } from "./test-data";

/* A Wednesday no other test file uses. */
const TODAY = "2032-09-15";

/* Eight clients of this test alone. */
function clients(): string[] {
  return Array.from({ length: 8 }, () => uuidv7());
}

/* Every job of the clients, in the order listJobs gives them. */
function jobsOf(clientIds: string[]): JobRow[] {
  return clientIds.flatMap((clientId) => listJobs({ clientId }));
}

/* What a run wrote, as text that is the same when the rows are the same. */
function fingerprint(clientIds: string[]): string {
  return JSON.stringify(jobsOf(clientIds).map((job) => {
    return [job.id, job.number, job.status, job.scheduledOn, job.crewId, job.priceCents, job.updatedAt.getTime()];
  }));
}

/* Runs a call as a deploy machine, which Elements marks in the environment. */
function onDeployMachine(run: () => unknown): unknown {
  const before = process.env.ELEMENTS_DEPLOY_MACHINE;

  process.env.ELEMENTS_DEPLOY_MACHINE = "1";

  try {
    return throws(run);
  } finally {
    if (before === undefined) {
      delete process.env.ELEMENTS_DEPLOY_MACHINE;
    } else {
      process.env.ELEMENTS_DEPLOY_MACHINE = before;
    }
  }
}

test("sample", () => {
  test("it writes a price list, two crews, a property and a plan for each client, and the plans' visits up to today", () => {
    let told = 0;

    setUp({ onFinished: () => void (told += 1) });

    const clientIds = clients();
    const userIds = [person(), person(), person(), person()];
    const counts = sample({ clientIds, userIds, today: TODAY });
    const jobs = jobsOf(clientIds);

    equal([counts.services, counts.crews, counts.properties, counts.plans], [6, 2, 10, 10]);
    equal(counts.jobs, jobs.length);
    assert(counts.jobs > 80, `fourteen weeks of visits: ${counts.jobs}`);

    // Each client has a property, and every fourth a second one.
    equal(clientIds.map((clientId) => listProperties({ clientId }).length), [1, 1, 1, 2, 1, 1, 1, 2]);

    const crews = listCrews().filter((crew) => ["North crew", "South crew"].includes(crew.name));

    equal(crews.map((crew) => crew.members.length), [2, 2]);
    equal(crews.map((crew) => crew.members.filter((member) => member.isLead).length), [1, 1]);
    equal(crews.flatMap((crew) => crew.members.map((member) => member.userId)).sort(), [...userIds].sort());

    const plans = clientIds.flatMap((clientId) => listProperties({ clientId })).flatMap((property) => {
      return listPlans({ propertyId: property.id }, TODAY);
    });

    equal(plans.length, 10);
    assert(plans.every((plan) => plan.status === PlanStatus.Active && plan.crewId !== null), "every plan is active with a crew");
    assert(plans.every((plan) => plan.nextOn !== null && plan.nextOn >= TODAY), "every plan has a coming visit");

    // The visits before today happened: each is done, or one of the few canceled.
    const past = jobs.filter((job) => job.scheduledOn !== null && job.scheduledOn < TODAY);
    const today = jobs.filter((job) => job.scheduledOn === TODAY);
    const coming = jobs.filter((job) => job.scheduledOn !== null && job.scheduledOn > TODAY);
    const waiting = jobs.filter((job) => job.scheduledOn === null);
    const done = jobs.filter((job) => job.status === JobStatus.Done);

    assert(past.length > 30, `six weeks of past visits: ${past.length}`);
    assert(past.every((job) => [JobStatus.Done, JobStatus.Canceled].includes(job.status)), "no past visit is still open");
    assert(today.length >= 1, `today has visits: ${today.length}`);
    assert(coming.length > 40 && coming.every((job) => job.status === JobStatus.Scheduled), "the coming visits are scheduled");
    assert(coming.every((job) => job.scheduledOn !== null && job.scheduledOn <= addDays(TODAY, 56)), "through 8 weeks ahead");

    equal([counts.done, counts.canceled], [done.length, jobs.filter((job) => job.status === JobStatus.Canceled).length]);
    equal(counts.inProgress, jobs.filter((job) => job.status === JobStatus.InProgress).length);
    assert(counts.canceled >= 1 && counts.canceled < counts.done / 5, `a few are canceled: ${counts.canceled}`);
    equal(told, counts.done, "the app was told of every finished visit");
    assert(done.every((job) => job.crewId !== null && job.startedAt !== null && job.finishedAt !== null), "a done visit has its crew and its times");
    assert(done.every((job) => (job.finishedAt?.getTime() ?? 0) > (job.startedAt?.getTime() ?? 0)), "it finished after it started");

    // Three single jobs wait for a day, one of them asked for by a customer.
    equal(waiting.map((job) => job.status), [JobStatus.Unscheduled, JobStatus.Unscheduled, JobStatus.Unscheduled]);
    equal(waiting.filter((job) => job.source === JobSource.Request).map((job) => job.preferredOn), [addDays(TODAY, 5)]);
    assert(jobs.every((job) => (job.priceCents ?? 0) > 0), "every job has a price");
  });

  test("a second call adds nothing, whatever today is then", () => {
    setUp();

    const clientIds = clients();
    const first = sample({ clientIds, today: TODAY });
    const before = fingerprint(clientIds);
    const services = listServices().length;
    const zero = { services: 0, crews: 0, properties: 0, plans: 0, jobs: 0, done: 0, inProgress: 0, canceled: 0 };

    assert(first.jobs > 0 && first.done > 0, "the first call wrote jobs");
    equal(sample({ clientIds, today: TODAY }), zero);
    equal(sample({ clientIds, today: addDays(TODAY, 30) }), zero);
    equal(fingerprint(clientIds), before);
    equal(listServices().length, services);
  });

  test("with no people the crews have no members, and the plans still have their crews", () => {
    setUp();

    const clientIds = clients().slice(0, 2);
    const counts = sample({ clientIds, today: TODAY });
    const crews = listCrews().filter((crew) => ["North crew", "South crew"].includes(crew.name));

    equal([counts.properties, counts.plans, counts.crews], [2, 2, 2]);
    equal(crews.map((crew) => crew.members), [[], []]);
    assert(counts.done > 0, "the visits are finished by the crews");
  });

  test("it refuses on a deploy machine, with no client and with a day that is no day", () => {
    setUp();

    const clientIds = clients();

    assert(onDeployMachine(() => sample({ clientIds, today: TODAY })) instanceof ForbiddenError, "a deploy machine");
    equal(jobsOf(clientIds), []);
    assert(throws(() => sample({ clientIds: [], today: TODAY })) instanceof ValidationError, "no client");
    assert(throws(() => sample({ clientIds: ["harbor"], today: TODAY })) instanceof ValidationError, "a client that is no id");
    assert(throws(() => sample({ clientIds, today: "today" })) instanceof ValidationError, "a day that is no day");
    equal(jobsOf(clientIds), []);
  });
});
