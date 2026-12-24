import { ForbiddenError, NotFoundError, Session, ValidationError, test, assert, equal, throws, db, session, uuidv7 } from "@elements/app";
import { recordCrew, recordCrewMembers } from "./crews";
import { markInvoiced } from "./invoicing";
import { recordCancel, recordFinish, recordStart } from "./jobs";
import { crewDayView, liveJobs } from "./live";
import { CrewStatus, JobStatus, LiveJob, UNSCHEDULED, WorkJobsAction } from "./models";
import { recordPlan } from "./plans";
import { Ground, LINE_ONE, NORTHWIND, NO_ID, allowOnly, crew, ground, job, person, property, service, setUp } from "./test-data";

/* A Monday no other test file uses, and the day after it. */
const DAY = "2031-07-07";

const NEXT_DAY = "2031-07-08";

/* Every column of a stored job, as text, so a write that changed any of
   them is seen. */
function stored(id: string): Record<string, unknown> {
  return db.query<Record<string, unknown>>`
    select
      j.clientId,
      j.propertyId,
      j.serviceId,
      j.planId,
      j.source,
      j.scheduledOn::text as scheduledOn,
      j.startMinute,
      j.endMinute,
      j.durationMinutes,
      j.crewId,
      j.boardRank,
      j.status,
      j.instructions,
      j.priceCents::float8 as priceCents,
      j.number::float8 as number,
      j.startedAt,
      j.finishedAt,
      j.canceledAt,
      j.invoiceLineId,
      j.updatedAt
    from workJobs.jobs j
    where j.id = ${id}
  `.firstOrThrow();
}

/* The row of a job as the view of a day holds it. */
function rowOf(id: string, boardDay: string = DAY): LiveJob {
  return liveJobs.view({ boardDay }).get(id) as LiveJob;
}

/* An update as a browser sends one: named by the partition the server
   opened the page's view on. Elements reads the row through the view's
   query first, then runs the handler. It returns the error, or null. */
async function fromBrowser(partition: Partial<LiveJob>, item: LiveJob): Promise<unknown> {
  try {
    await liveJobs.applyMutationAsync("update", partition, item, session as unknown as Session);

    return null;
  } catch (err) {
    return err;
  }
}

/* A scheduled job of a ground's crew on the day. */
function scheduled(made: Ground, day: string = DAY): string {
  return job(made, { scheduledOn: day, crewId: made.crew.id, startMinute: 480, endMinute: 600 }).id;
}

test("live jobs", () => {
  test("a drop writes the crew, the day, the place and the status, and keeps the window and every other column", () => {
    setUp();

    const made = ground();
    const south = crew("South");
    const id = scheduled(made);
    const before = stored(id);
    const view = liveJobs.view({ boardDay: DAY });

    const returned = view.update({ ...rowOf(id), crewId: south.id, scheduledOn: NEXT_DAY, boardRank: 2.5 });
    const after = stored(id);

    equal([returned.id, returned.crewId, returned.scheduledOn, returned.boardDay], [id, south.id, NEXT_DAY, NEXT_DAY]);
    equal([returned.boardRank, returned.status], [2.5, JobStatus.Scheduled]);
    assert(!("priceCents" in returned), "the row returned has no price");

    equal({ ...after, updatedAt: null }, {
      ...before,
      crewId: south.id,
      scheduledOn: NEXT_DAY,
      boardRank: 2.5,
      updatedAt: null,
    });
  });

  test("the client, the price, the status and every other field of the sent row are ignored", () => {
    setUp();

    const made = ground();
    const elsewhere = property(NORTHWIND.id, "Depot");
    const cheaper = service("Edging", 100);
    const id = scheduled(made);
    const before = stored(id);

    const forged = {
      ...rowOf(id),
      clientId: NORTHWIND.id,
      propertyId: elsewhere.id,
      serviceId: cheaper.id,
      planId: NO_ID,
      status: JobStatus.Done,
      source: "plan",
      number: 1,
      instructions: "Forged",
      startMinute: 0,
      endMinute: 1,
      durationMinutes: 1,
      startedAt: new Date(),
      finishedAt: new Date(),
      invoiced: true,
      priceCents: 1,
      invoiceLineId: LINE_ONE,
      boardRank: 6,
    } as unknown as LiveJob;

    liveJobs.view({ boardDay: DAY }).update(forged);

    equal({ ...stored(id), updatedAt: null }, { ...before, boardRank: 6, updatedAt: null });
  });

  test("a crew member's drop through their crew's day is refused, and nothing is written", () => {
    setUp();

    const made = ground();
    const south = crew("South");
    const id = scheduled(made);

    const me = person();

    recordCrewMembers(made.crew.id, [me]);

    // A crew member reads and works, and holds no Schedule.
    allowOnly([WorkJobsAction.Read, WorkJobsAction.Work], { currentUserId: () => me });

    const view = crewDayView(DAY);
    const before = stored(id);

    assert(view !== null, "a member has a crew day");

    const row = view?.get(id) as LiveJob;
    const drops = [
      { ...row, boardRank: 9 },
      { ...row, scheduledOn: NEXT_DAY, boardRank: 9 },
      { ...row, scheduledOn: null, boardRank: 9 },
    ];

    for (const drop of drops) {
      assert(throws(() => view?.update(drop)) instanceof ForbiddenError, "a drop");
    }

    // The crew is part of what the view was opened on, so a row that names
    // another crew is refused before the handler runs.
    assert(throws(() => view?.update({ ...row, crewId: south.id, boardRank: 9 })) instanceof Error, "another crew");
    equal(stored(id), before);
  });

  test("a drop that names a job of another view is refused: by Elements for a browser, and by the hook's answer about the stored job", async () => {
    setUp();

    const made = ground();
    const south = crew("South");
    const ours = scheduled(made);
    const theirs = job(made, { scheduledOn: NEXT_DAY, crewId: south.id }).id;
    const before = stored(theirs);

    // The other day's job, sent as a row of this view's day.
    const forged = { ...rowOf(ours), id: theirs, boardRank: 9 };
    const refused = await fromBrowser({ boardDay: DAY }, forged);
    const ofCrew = await fromBrowser({ boardDay: DAY, crewId: made.crew.id }, { ...forged, boardDay: DAY });

    assert(refused instanceof NotFoundError, `the day's view: ${refused}`);
    assert(ofCrew instanceof NotFoundError, `the crew's view: ${ofCrew}`);
    equal(stored(theirs), before);

    // The view's own job is written through the same call.
    equal(await fromBrowser({ boardDay: DAY }, { ...rowOf(ours), boardRank: 9 }), null);
    equal(stored(ours).boardRank, 9);

    // A person the hook allows the jobs of one crew only: the handler asks
    // about the stored job, whatever row and view carried its id.
    setUp({ authorize: (action, about) => about.crewId === made.crew.id });

    assert(throws(() => liveJobs.view({ boardDay: DAY }).update(forged)) instanceof ForbiddenError, "the stored job's crew");
    assert(throws(() => liveJobs.view({ boardDay: DAY }).update({ ...rowOf(ours), crewId: south.id, boardRank: 1 })) instanceof ForbiddenError, "the target crew");
    equal(stored(theirs), before);
    equal(stored(ours).crewId, made.crew.id);
  });

  test("a drop on an archived crew, and on a crew no row has, is refused", () => {
    setUp();

    const made = ground();
    const retired = crew("Retired");
    const id = scheduled(made);
    const before = stored(id);
    const view = liveJobs.view({ boardDay: DAY });

    recordCrew({ id: retired.id, name: retired.name, status: CrewStatus.Archived });

    const archived = throws(() => view.update({ ...rowOf(id), crewId: retired.id, boardRank: 1 }));
    const unknown = throws(() => view.update({ ...rowOf(id), crewId: NO_ID, boardRank: 1 }));

    assert(archived instanceof ValidationError, `got ${archived}`);
    equal(archived.message, "An archived crew takes no jobs.");
    assert(unknown instanceof ValidationError, `got ${unknown}`);
    equal(unknown.message, "No crew has that id.");
    equal(stored(id), before);
  });

  test("a job that has started, a finished job and a canceled job cannot be moved", () => {
    setUp();

    const made = ground();
    const started = scheduled(made);
    const done = scheduled(made);
    const canceled = scheduled(made);
    const template = rowOf(started);

    recordStart(started);
    recordFinish(recordStart(done).id);
    recordCancel(canceled);

    const view = liveJobs.view({ boardDay: DAY });

    for (const id of [started, done]) {
      const before = stored(id);
      const err = throws(() => view.update({ ...rowOf(id), scheduledOn: NEXT_DAY, crewId: null, boardRank: 1 }));

      assert(err instanceof ValidationError, `got ${err}`);
      equal(err.message, "A job that has started cannot be moved.");
      equal(stored(id), before);
    }

    // A canceled job is in no view, so its id is sent in another job's row.
    const before = stored(canceled);
    const err = throws(() => view.update({ ...template, id: canceled, boardRank: 1 }));

    assert(err instanceof ValidationError, `got ${err}`);
    equal(err.message, "A canceled job cannot be moved.");
    equal(stored(canceled), before);
  });

  test("a place that is no number and a day that is no day are refused", () => {
    setUp();

    const made = ground();
    const id = scheduled(made);
    const before = stored(id);
    const view = liveJobs.view({ boardDay: DAY });
    const row = rowOf(id);

    for (const boardRank of [Number.NaN, Number.POSITIVE_INFINITY, "3", null, undefined]) {
      const err = throws(() => view.update({ ...row, boardRank } as unknown as LiveJob));

      assert(err instanceof ValidationError, `${String(boardRank)}: ${err}`);
      equal(err.message, "A job's place on the board is a number.");
    }

    for (const scheduledOn of ["tomorrow", "2031-02-30", 20310707]) {
      const err = throws(() => view.update({ ...row, scheduledOn, boardRank: 1 } as unknown as LiveJob));

      assert(err instanceof ValidationError, `${String(scheduledOn)}: ${err}`);
    }

    equal(stored(id), before);
  });

  test("a plan's job is not dropped on a day the plan already has a job on", () => {
    setUp();

    const made = ground();
    const plan = recordPlan({ propertyId: made.property.id, serviceId: made.service.id, startsOn: DAY }, "2031-07-01");

    const visits = db.query<{ id: string; scheduledOn: string }>`
      select
        j.id,
        j.scheduledOn::text as scheduledOn
      from workJobs.jobs j
      where j.planId = ${plan.id}
      order by j.scheduledOn
      limit 2
    `.all();

    equal(visits.map((visit) => visit.scheduledOn), [DAY, "2031-07-14"]);

    const view = liveJobs.view({ boardDay: DAY });
    const err = throws(() => view.update({ ...rowOf(visits[0].id), scheduledOn: "2031-07-14", boardRank: 1 }));

    assert(err instanceof ValidationError, `got ${err}`);
    equal(err.message, "This plan already has a job on that day.");

    view.update({ ...rowOf(visits[0].id), scheduledOn: NEXT_DAY, boardRank: 1 });
    equal(stored(visits[0].id).scheduledOn, NEXT_DAY);
  });

  test("an invoiced job stays where it is", () => {
    setUp();

    const made = ground();
    const id = scheduled(made);

    recordFinish(recordStart(id).id);
    markInvoiced([id], LINE_ONE);

    const before = stored(id);
    const err = throws(() => liveJobs.view({ boardDay: DAY }).update({ ...rowOf(id), scheduledOn: null, boardRank: 1 }));

    assert(err instanceof ValidationError, `got ${err}`);
    equal(stored(id), before);
    equal(rowOf(id).invoiced, true);
  });

  test("no job is added or deleted through a view", () => {
    setUp();

    const made = ground();
    const id = scheduled(made);
    const view = liveJobs.view({ boardDay: DAY });
    const queue = liveJobs.view({ boardDay: UNSCHEDULED });
    const row = rowOf(id);

    const jobs = () => db.query<{ count: number }>`
      select count(*)::int as count
      from workJobs.jobs j
      where j.propertyId = ${made.property.id}
    `.firstOrThrow().count;

    assert(throws(() => view.insert({ ...row, id: uuidv7() })) instanceof ForbiddenError, "insert");
    assert(throws(() => queue.insert({ ...row, id: uuidv7(), boardDay: UNSCHEDULED, scheduledOn: null })) instanceof ForbiddenError, "insert in the queue");
    assert(throws(() => view.delete(row)) instanceof ForbiddenError, "delete");
    equal(jobs(), 1);
    equal(stored(id).status, JobStatus.Scheduled);
  });
});
