import { NotFoundError, ValidationError, test, assert, equal, throws, db } from "@elements/app";
import { recordCrew } from "./crews";
import { markInvoiced } from "./invoicing";
import {
  addJobNote,
  cancelJob,
  dayCounts,
  findJob,
  finishJob,
  jobsOfClient,
  listJobNotes,
  listJobs,
  listJobsPage,
  recordFinish,
  recordJob,
  recordStart,
  requestJob,
  saveJob,
  scheduleJob,
  startJob,
} from "./jobs";
import { CrewStatus, Job, JobSource, JobStatus, PropertyStatus, ServiceStatus } from "./models";
import { recordService } from "./price-list";
import { recordProperty } from "./properties";
import { ADA, HARBOR, LINE_ONE, NORTHWIND, NO_ID, crew, ground, job, person, property, service, setUp } from "./test-data";

/* A Monday no other test file uses, and the day after it. */
const DAY = "2031-08-04";

const NEXT_DAY = "2031-08-05";

/* The sentence a call is refused with. */
function sentence(call: () => unknown): string {
  const err = throws(call);

  assert(err instanceof ValidationError, `got ${err}`);

  return String(err.message);
}

test("jobs", () => {
  test("a new job is unscheduled, for its property's client, at its service's price and duration", () => {
    setUp();

    const made = ground();
    const saved = saveJob({ propertyId: made.property.id, serviceId: made.service.id, instructions: "  Use the side gate  " });

    equal([saved.status, saved.source, saved.scheduledOn, saved.crewId], [JobStatus.Unscheduled, JobSource.Office, null, null]);
    equal([saved.clientId, saved.propertyId, saved.serviceId], [HARBOR.id, made.property.id, made.service.id]);
    equal([saved.priceCents, saved.durationMinutes, saved.instructions], [6000, 45, "Use the side gate"]);
    assert(saved.number >= 1001, `a number from the sequence: ${saved.number}`);

    const row = findJob(saved.id);

    equal([row.propertyName, row.addressLine1, row.serviceName, row.crewName], ["Office", "12 Quay Street", made.service.name, null]);
    equal(jobsOfClient(HARBOR.id).filter((each) => each.id === saved.id).length, 1);
    equal(jobsOfClient("harbor"), []);
  });

  test("a job's client is its property's, and a client that is not the property's is refused", () => {
    setUp();

    const made = ground();
    const depot = property(NORTHWIND.id, "Depot");
    const fresh = { propertyId: made.property.id, serviceId: made.service.id };

    equal(sentence(() => saveJob({ ...fresh, clientId: NORTHWIND.id })), "Choose a property of this customer.");
    equal(sentence(() => saveJob({ ...fresh, propertyId: NO_ID })), "Choose a property of this customer.");
    equal(saveJob({ ...fresh, clientId: HARBOR.id }).clientId, HARBOR.id);

    const saved = saveJob(fresh);

    // A change of the customer alone names a property of another customer.
    equal(sentence(() => saveJob({ id: saved.id, clientId: NORTHWIND.id })), "Choose a property of this customer.");

    const moved = saveJob({ id: saved.id, clientId: NORTHWIND.id, propertyId: depot.id });

    equal([moved.clientId, moved.propertyId], [NORTHWIND.id, depot.id]);
  });

  test("a change keeps what it leaves out, a new service brings its price, and a sent price is the job's", () => {
    setUp();

    const made = ground();
    const hedges = service("Hedges", 12000);
    const saved = saveJob({ propertyId: made.property.id, serviceId: made.service.id, instructions: "Bag the clippings" });
    const renamed = saveJob({ id: saved.id, durationMinutes: 90 });

    equal([renamed.instructions, renamed.durationMinutes, renamed.priceCents], ["Bag the clippings", 90, 6000]);

    const switched = saveJob({ id: saved.id, serviceId: hedges.id });

    equal([switched.serviceId, switched.priceCents, switched.durationMinutes], [hedges.id, 12000, 45]);

    const priced = saveJob({ id: saved.id, priceCents: 9900, instructions: "" });

    equal([priced.priceCents, priced.instructions], [9900, null]);
    equal(sentence(() => saveJob({ id: saved.id, priceCents: -1 })), "A price must be a whole number of cents, zero or more.");
    equal(sentence(() => saveJob({ id: saved.id, durationMinutes: 0 })), "A visit takes from 1 minute to 24 hours.");
    equal(findJob(saved.id).priceCents, 9900);
  });

  test("an archived property, an archived service and a service no row has take no new job", () => {
    setUp();

    const made = ground();
    const old = recordService({ name: made.service.name + " old", durationMinutes: 30, status: ServiceStatus.Archived });
    const sold = recordProperty({ clientId: HARBOR.id, name: "Sold", addressLine1: "1 Old Road", status: PropertyStatus.Archived });

    equal(sentence(() => saveJob({ propertyId: sold.id, serviceId: made.service.id })), "An archived property takes no new jobs.");
    equal(sentence(() => saveJob({ propertyId: made.property.id, serviceId: old.id })), "An archived service takes no new jobs.");
    equal(sentence(() => saveJob({ propertyId: made.property.id, serviceId: NO_ID })), "No service has that id.");

    // A job keeps a service and a property that are archived later.
    const kept = job(made);

    recordService({ id: made.service.id, name: made.service.name, status: ServiceStatus.Archived });
    equal(saveJob({ id: kept.id, instructions: "Still the same service" }).serviceId, made.service.id);
  });

  test("an invoiced job keeps its price and its customer", () => {
    setUp();

    const made = ground();
    const depot = property(NORTHWIND.id, "Depot");
    const hedges = service("Hedges", 12000);
    const visit = job(made, { scheduledOn: DAY, crewId: made.crew.id });

    recordFinish(recordStart(visit.id).id);
    markInvoiced([visit.id], LINE_ONE);

    equal(sentence(() => saveJob({ id: visit.id, priceCents: 1 })), "An invoiced job keeps its price.");
    equal(sentence(() => saveJob({ id: visit.id, serviceId: hedges.id })), "An invoiced job keeps its price.");
    equal(sentence(() => saveJob({ id: visit.id, propertyId: depot.id })), "An invoiced job keeps its customer.");
    equal(saveJob({ id: visit.id, instructions: "Corrected", priceCents: 6000 }).instructions, "Corrected");
    equal([findJob(visit.id).priceCents, findJob(visit.id).clientId], [6000, HARBOR.id]);
  });

  test("scheduleJob gives a job a day, a window and a crew, and a null day takes them off the board", () => {
    setUp();

    const made = ground();
    const first = job(made, { scheduledOn: DAY, crewId: made.crew.id });
    const queued = job(made);
    const placed = scheduleJob(queued.id, { scheduledOn: DAY, startMinute: 480, endMinute: 600, crewId: made.crew.id });

    equal([placed.status, placed.scheduledOn, placed.startMinute, placed.endMinute], [JobStatus.Scheduled, DAY, 480, 600]);
    equal(placed.crewId, made.crew.id);
    assert(placed.boardRank > first.boardRank, "a job that changes its day goes last in the crew's day");

    const ranked = scheduleJob(queued.id, { boardRank: 0.5 });

    equal([ranked.boardRank, ranked.scheduledOn, ranked.startMinute, ranked.crewId], [0.5, DAY, 480, made.crew.id]);

    const later = scheduleJob(queued.id, { startMinute: 600, endMinute: 720 });

    equal([later.startMinute, later.endMinute, later.boardRank], [600, 720, 0.5]);

    const off = scheduleJob(queued.id, { scheduledOn: null, crewId: null, startMinute: null, endMinute: null });

    equal([off.status, off.scheduledOn, off.crewId, off.startMinute], [JobStatus.Unscheduled, null, null, null]);
  });

  test("a job's window ends after it starts, and both ends are given or neither", () => {
    setUp();

    const made = ground();
    const visit = job(made, { scheduledOn: DAY });
    const windows = [
      { startMinute: 600, endMinute: 600 },
      { startMinute: 600, endMinute: 540 },
      { startMinute: 600 },
      { endMinute: 600 },
      { startMinute: -1, endMinute: 600 },
      { startMinute: 600, endMinute: 1441 },
      { startMinute: 600.5, endMinute: 700 },
    ];

    for (const window of windows) {
      equal(sentence(() => scheduleJob(visit.id, window)), "A job's window ends after it starts.");
    }

    equal(findJob(visit.id).startMinute, null);
    equal(scheduleJob(visit.id, { startMinute: 0, endMinute: 1440 }).endMinute, 1440);
  });

  test("a job that has started cannot be moved, and neither can a canceled one", () => {
    setUp();

    const made = ground();
    const started = recordStart(job(made, { scheduledOn: DAY, crewId: made.crew.id }).id);
    const done = recordFinish(recordStart(job(made, { scheduledOn: DAY, crewId: made.crew.id }).id).id);
    const canceled = cancelJob(job(made, { scheduledOn: DAY }).id);

    equal(sentence(() => scheduleJob(started.id, { scheduledOn: NEXT_DAY })), "A job that has started cannot be moved.");
    equal(sentence(() => scheduleJob(done.id, { crewId: null })), "A job that has started cannot be moved.");
    equal(sentence(() => scheduleJob(canceled.id, { scheduledOn: NEXT_DAY })), "A canceled job cannot be moved.");
    equal([findJob(started.id).scheduledOn, findJob(done.id).crewId], [DAY, made.crew.id]);
  });

  test("an archived crew and a crew no row has take no job", () => {
    setUp();

    const made = ground();
    const retired = crew("Retired");
    const visit = job(made, { scheduledOn: DAY, crewId: made.crew.id });

    recordCrew({ id: retired.id, name: retired.name, status: CrewStatus.Archived });

    equal(sentence(() => scheduleJob(visit.id, { crewId: retired.id })), "An archived crew takes no jobs.");
    equal(sentence(() => scheduleJob(visit.id, { crewId: NO_ID })), "No crew has that id.");

    // A job keeps a crew that is archived later, and can still be moved.
    recordCrew({ id: made.crew.id, name: made.crew.name, status: CrewStatus.Archived });
    equal(scheduleJob(visit.id, { scheduledOn: NEXT_DAY }).crewId, made.crew.id);
  });

  test("a job is started once it has a day and a crew, and finished once it is started", () => {
    setUp();

    const made = ground();
    const queued = job(made);
    const crewless = job(made, { scheduledOn: DAY });
    const visit = job(made, { scheduledOn: DAY, crewId: made.crew.id });

    equal(sentence(() => startJob(queued.id)), "Only a scheduled job can be started.");
    equal(sentence(() => startJob(crewless.id)), "A job needs a crew before it starts.");
    equal(sentence(() => finishJob(visit.id)), "Only a started job can be finished.");

    const started = startJob(visit.id);

    equal(started.status, JobStatus.InProgress);
    assert(started.startedAt !== null && started.finishedAt === null, "a started job has when it started");

    // A second Start finds the job started and writes nothing.
    equal(startJob(visit.id).startedAt, started.startedAt);

    const finished = finishJob(visit.id, "  Trimmed the front hedge too.  ");

    equal(finished.status, JobStatus.Done);
    assert(finished.finishedAt !== null, "a finished job has when it finished");
    equal(listJobNotes(visit.id).map((note) => [note.userId, note.body]), [[ADA.id, "Trimmed the front hedge too."]]);

    // A second Finish finds the job done and adds no second note.
    equal(finishJob(visit.id, "Again").finishedAt, finished.finishedAt);
    equal(listJobNotes(visit.id).length, 1);
    equal(sentence(() => startJob(visit.id)), "Only a scheduled job can be started.");
  });

  test("a job is canceled until it is finished", () => {
    setUp();

    const made = ground();
    const queued = job(made);
    const started = recordStart(job(made, { scheduledOn: DAY, crewId: made.crew.id }).id);
    const done = recordFinish(recordStart(job(made, { scheduledOn: DAY, crewId: made.crew.id }).id).id);

    const canceled = cancelJob(queued.id);

    equal(canceled.status, JobStatus.Canceled);
    assert(canceled.canceledAt !== null, "a canceled job has when it was canceled");
    equal(cancelJob(queued.id).canceledAt, canceled.canceledAt, "a second cancel writes nothing");
    equal(cancelJob(started.id).status, JobStatus.Canceled);
    equal(sentence(() => cancelJob(done.id)), "A finished job cannot be canceled.");
    equal(findJob(done.id).status, JobStatus.Done);
  });

  test("a note is the current user's, trimmed, and from 1 to 4000 characters", () => {
    setUp();

    const made = ground();
    const visit = job(made);
    const note = addJobNote(visit.id, "  Gate was open.  ");

    equal([note.jobId, note.userId, note.body], [visit.id, ADA.id, "Gate was open."]);
    equal(sentence(() => addJobNote(visit.id, "   ")), "A note needs text.");
    equal(sentence(() => addJobNote(visit.id, "x".repeat(4001))), "A note is at most 4000 characters.");
    equal(addJobNote(visit.id, "x".repeat(4000)).body.length, 4000);
    equal(listJobNotes(visit.id).length, 2);
    equal(listJobNotes("visit"), []);
  });

  test("a request is an unscheduled job at the service's price, with the day asked for kept apart and the note stored", () => {
    setUp();

    const made = ground();
    const asked = requestJob({
      propertyId: made.property.id,
      serviceId: made.service.id,
      preferredOn: DAY,
      note: "After ten, please.",
    });

    equal([asked.status, asked.source, asked.scheduledOn, asked.preferredOn], [JobStatus.Unscheduled, JobSource.Request, null, DAY]);
    equal([asked.clientId, asked.priceCents, asked.crewId], [HARBOR.id, 6000, null]);
    equal(listJobNotes(asked.id).map((note) => [note.userId, note.body]), [[ADA.id, "After ten, please."]]);

    // What the browser sends beyond the four fields is not read.
    const forged = {
      propertyId: made.property.id,
      serviceId: made.service.id,
      priceCents: 1,
      clientId: NORTHWIND.id,
      scheduledOn: DAY,
      crewId: made.crew.id,
      status: JobStatus.Done,
    };

    const plain = requestJob(forged);

    equal([plain.priceCents, plain.clientId, plain.scheduledOn, plain.crewId], [6000, HARBOR.id, null, null]);
    equal([plain.status, plain.preferredOn, listJobNotes(plain.id).length], [JobStatus.Unscheduled, null, 0]);
  });

  test("a request with a day that is no day, a long note, an archived property or a service not offered writes nothing", () => {
    setUp();

    const made = ground();
    const sold = recordProperty({ clientId: HARBOR.id, name: "Sold", addressLine1: "1 Old Road", status: PropertyStatus.Archived });
    const fresh = { propertyId: made.property.id, serviceId: made.service.id };
    const before = listJobs({ clientId: HARBOR.id }).length;

    equal(sentence(() => requestJob({ ...fresh, preferredOn: "next week" })), "The preferred day must be a day such as 2026-12-21.");
    equal(sentence(() => requestJob({ ...fresh, note: "x".repeat(4001) })), "A note is at most 4000 characters.");
    equal(sentence(() => requestJob({ ...fresh, propertyId: sold.id })), "An archived property takes no new jobs.");
    equal(sentence(() => requestJob({ ...fresh, serviceId: NO_ID })), "No service has that id.");
    equal(listJobs({ clientId: HARBOR.id }).length, before);
  });

  test("listJobs filters by status, crew, client, property, days and not invoiced, and pages in one order", () => {
    setUp();

    const made = ground();
    const south = crew("South");
    const queued = job(made);
    const monday = job(made, { scheduledOn: DAY, crewId: made.crew.id });
    const tuesday = job(made, { scheduledOn: NEXT_DAY, crewId: south.id });
    const done = recordFinish(recordStart(job(made, { scheduledOn: DAY, crewId: made.crew.id }).id).id);
    const here = { propertyId: made.property.id };
    const ids = (jobs: Job[]) => jobs.map((each) => each.id);

    equal(ids(listJobs(here)), [queued.id, tuesday.id, monday.id, done.id]);
    equal(ids(listJobs({ ...here, status: JobStatus.Scheduled })), [tuesday.id, monday.id]);
    equal(ids(listJobs({ ...here, crewId: south.id })), [tuesday.id]);
    equal(ids(listJobs({ ...here, fromOn: NEXT_DAY })), [tuesday.id]);
    equal(ids(listJobs({ ...here, toOn: DAY })), [monday.id, done.id]);
    equal(ids(listJobs({ ...here, uninvoiced: true })), [done.id]);
    equal(ids(listJobs({ clientId: NORTHWIND.id, propertyId: made.property.id })), []);

    markInvoiced([done.id], LINE_ONE);
    equal(listJobs({ ...here, uninvoiced: true }), []);

    const first = listJobsPage(here, 1, 3);
    const second = listJobsPage(here, 2, 3);

    equal([first.total, ids(first.rows), ids(second.rows)], [4, [queued.id, tuesday.id, monday.id], [done.id]]);
    assert(throws(() => listJobs({ crewId: "south" })) instanceof ValidationError, "a crew that is no id");
    assert(throws(() => findJob(NO_ID)) instanceof NotFoundError, "no job");
  });

  test("dayCounts counts a day's jobs that are not canceled, the done ones and their minutes", () => {
    setUp();

    const made = ground();

    job(made, { scheduledOn: DAY });
    cancelJob(job(made, { scheduledOn: DAY }).id);
    recordFinish(recordStart(job(made, { scheduledOn: DAY, crewId: made.crew.id }).id).id);
    job(made, { scheduledOn: NEXT_DAY });
    job(made);

    equal(dayCounts(DAY, NEXT_DAY), [
      { scheduledOn: DAY, jobs: 2, done: 1, minutes: 90 },
      { scheduledOn: NEXT_DAY, jobs: 1, done: 0, minutes: 45 },
    ]);
  });

  test("jobsOfClient returns at most its limit, 200 with none, in the order of listJobs, and keeps the days and statuses named", () => {
    const client = { id: person(), name: "Many Visits" };

    setUp({ clients: () => [client] });

    const made = { property: property(client.id), service: service(), crew: crew() };
    const queued = job(made);
    const monday = job(made, { scheduledOn: DAY, crewId: made.crew.id });
    const tuesday = job(made, { scheduledOn: NEXT_DAY, crewId: made.crew.id });
    const done = recordFinish(recordStart(job(made, { scheduledOn: DAY, crewId: made.crew.id }).id).id);
    const ids = (jobs: Job[]) => jobs.map((each) => each.id);

    equal(ids(jobsOfClient(client.id)), [queued.id, tuesday.id, monday.id, done.id]);
    equal(ids(jobsOfClient(client.id, { limit: 2 })), [queued.id, tuesday.id]);
    equal(ids(jobsOfClient(client.id, { statuses: [JobStatus.Scheduled, JobStatus.InProgress] })), [tuesday.id, monday.id]);
    equal(ids(jobsOfClient(client.id, { statuses: [JobStatus.Done], limit: 20 })), [done.id]);
    equal(ids(jobsOfClient(client.id, { statuses: [] })), []);
    equal(ids(jobsOfClient(client.id, { fromOn: NEXT_DAY })), [tuesday.id]);
    equal(ids(jobsOfClient(client.id, { toOn: DAY })), [monday.id, done.id]);

    for (let n = 0; n < 201; n += 1) {
      job(made);
    }

    const every = ids(listJobs({ clientId: client.id }));
    const capped = ids(jobsOfClient(client.id));

    equal([every.length, capped.length], [205, 200]);
    equal(capped, every.slice(0, 200), "the first 200 in the order of listJobs");
    equal(jobsOfClient(client.id, { limit: 100000 }).length, 200, "a limit over 200 is 200");
    equal(jobsOfClient(client.id, { limit: 0 }).length, 200, "a limit that is no count is 200");
    equal(ids(jobsOfClient(client.id, { limit: 3 })), every.slice(0, 3));
  });

  test("a page holds 200 rows at most, and dayCounts reads 367 days at most", () => {
    const client = { id: person(), name: "Long Range" };

    setUp({ clients: () => [client] });

    const made = { property: property(client.id), service: service(), crew: crew() };
    const far = "2036-02-04";

    for (let n = 0; n < 203; n += 1) {
      job(made);
    }

    const page = listJobsPage({ clientId: client.id }, 1, 100000);

    equal([page.total, page.rows.length], [203, 200]);
    equal(listJobsPage({ clientId: client.id }, 2, 100000).rows.length, 3);
    equal(listJobsPage({ clientId: client.id }, -4, 2).rows.length, 2, "a page that is no page is the first");

    // 2036-02-04 is 366 days after 2035-02-03, and the day after it is out of reach.
    job(made, { scheduledOn: far });
    job(made, { scheduledOn: "2036-02-05" });

    equal(dayCounts("2035-02-03", "2099-01-01").map((count) => count.scheduledOn), [far]);
  });

  test("recordJob changes a stored job and moves it when it names a day or a crew", () => {
    setUp();

    const made = ground();
    const visit = job(made);
    const moved = recordJob({ id: visit.id, instructions: "Front only", scheduledOn: DAY, crewId: made.crew.id });

    equal([moved.instructions, moved.scheduledOn, moved.crewId, moved.status], ["Front only", DAY, made.crew.id, JobStatus.Scheduled]);
    equal(db.query`select 1 from workJobs.jobs where id = ${visit.id}`.length, 1);
  });
});
