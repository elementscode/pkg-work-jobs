/**
 * These tests commit for real, because they run two transactions at once
 * on two connections: inside a test's own transaction there is one
 * connection, and the two calls would run one after the other. Each test
 * writes rows of its own and removes what it wrote.
 *
 * @test tx=false
 */
import { ForbiddenError, ValidationError, test, assert, equal, db } from "@elements/app";
import { findJob, finishJob, listJobNotes, listJobs, recordJob, recordSchedule, requestJob, scheduleJob, startJob } from "./jobs";
import { Job, JobSource, JobStatus, WorkJobsAction, WorkJobsRequest } from "./models";
import { findPlan, generateJobs, recordPlan } from "./plans";
import { Ground, crew, ground, person, property, service, setUp } from "./test-data";

/* Days no other test file uses. 2032-06-07 is a Monday. */
const DAY = "2032-06-07";

const NEXT_DAY = "2032-06-08";

/* What one call came to: what it returned, or the error it threw. */
interface Outcome<T> {
  value: T | null;
  error: unknown;
}

/* One call as a promise that keeps its error. It is marked async, so the
   build does not wait for it at the call and two of them run at once. */
async function attempt<T>(run: () => T | Promise<T>): Promise<Outcome<T>> {
  try {
    return { value: await run(), error: null };
  } catch (error) {
    return { value: null, error };
  }
}

/* Removes what a test committed: the jobs and plans at its property, then
   the property, the service and the crews. */
function cleanUp(made: Ground, crewIds: string[] = []): void {
  db.query`
    delete from workJobs.jobs
    where propertyId = ${made.property.id}
  `;

  db.query`
    delete from workJobs.plans
    where propertyId = ${made.property.id}
  `;

  db.query`
    delete from workJobs.properties
    where id = ${made.property.id}
  `;

  db.query`
    delete from workJobs.services
    where id = ${made.service.id}
  `;

  db.query`
    delete from workJobs.crews
    where id = any(${[made.crew.id, ...crewIds]}::uuid[])
  `;
}

/* A promise a test opens when it is ready to go on. */
interface Gate {
  open: () => void;
  opened: Promise<void>;
}

function gate(): Gate {
  let open: () => void = () => undefined;

  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });

  return { open, opened };
}

/* An app's authorize hook that allows a customer to ask for a visit only
   while fewer than three of that customer's requests wait for a day, and
   allows every other action. It counts the requests when it is asked. */
async function upToThreeRequests(action: WorkJobsAction, about: WorkJobsRequest): Promise<boolean> {
  if (action !== WorkJobsAction.Request) {
    return true;
  }

  const waiting = await db.queryAsync<{ open: number }>`
    select count(*)::int as open
    from workJobs.jobs j
    where
      j.clientId = ${about.clientId}
      and j.source = ${JobSource.Request}
      and j.status = ${JobStatus.Unscheduled}
  `;

  return waiting.firstOrThrow().open < 3;
}

/* A committed job of a ground's crew on the day. */
function scheduled(made: Ground): Job {
  return recordJob({ propertyId: made.property.id, serviceId: made.service.id, scheduledOn: DAY, crewId: made.crew.id });
}

test("two people on one job", () => {
  test("two moves of one job at once both land, one after the other", async () => {
    setUp();

    const made = ground();
    const south = crew("South");

    try {
      for (let round = 0; round < 6; round += 1) {
        const visit = scheduled(made);

        const [ada, ben] = await Promise.all([
          attempt(() => recordSchedule(visit.id, { crewId: south.id, boardRank: 10 + round })),
          attempt(() => recordSchedule(visit.id, { scheduledOn: NEXT_DAY, boardRank: 20 + round })),
        ]);

        equal([ada.error, ben.error], [null, null]);

        const stored = findJob(visit.id);

        // Each move wrote the field it changed, so the job has both, and
        // the place of whichever landed second.
        equal([stored.crewId, stored.scheduledOn, stored.status], [south.id, NEXT_DAY, JobStatus.Scheduled]);
        assert([10 + round, 20 + round].includes(stored.boardRank), `the place is one of the two: ${stored.boardRank}`);
      }
    } finally {
      cleanUp(made, [south.id]);
    }
  });

  test("two people who press Start at once write once, and both get the started job", async () => {
    setUp();

    const made = ground();

    try {
      for (let round = 0; round < 6; round += 1) {
        const visit = scheduled(made);

        const [ada, ben] = await Promise.all([
          attempt(() => startJob(visit.id)),
          attempt(() => startJob(visit.id)),
        ]);

        equal([ada.error, ben.error], [null, null]);

        const stored = findJob(visit.id);

        equal([ada.value?.status, ben.value?.status, stored.status], [JobStatus.InProgress, JobStatus.InProgress, JobStatus.InProgress]);
        equal([ada.value?.startedAt, ben.value?.startedAt], [stored.startedAt, stored.startedAt], "one instant, written once");
        equal([ada.value?.updatedAt, ben.value?.updatedAt], [stored.updatedAt, stored.updatedAt], "the row was changed once");
      }
    } finally {
      cleanUp(made);
    }
  });

  test("two people who press Finish at once finish once: one note, and the app is told once", async () => {
    let told = 0;

    setUp({ onFinished: () => void (told += 1) });

    const made = ground();

    try {
      for (let round = 0; round < 6; round += 1) {
        const visit = scheduled(made);

        startJob(visit.id);
        told = 0;

        const [ada, ben] = await Promise.all([
          attempt(() => finishJob(visit.id, "Finished by one.")),
          attempt(() => finishJob(visit.id, "Finished by the other.")),
        ]);

        equal([ada.error, ben.error], [null, null]);

        const stored = findJob(visit.id);

        equal([ada.value?.finishedAt, ben.value?.finishedAt], [stored.finishedAt, stored.finishedAt]);
        equal([stored.status, listJobNotes(visit.id).length, told], [JobStatus.Done, 1, 1]);
      }
    } finally {
      cleanUp(made);
    }
  });

  test("a move and a Start at once: the move lands first, or it is refused because the job has started", async () => {
    setUp();

    const made = ground();

    try {
      for (let round = 0; round < 6; round += 1) {
        const visit = scheduled(made);

        const [moved, started] = await Promise.all([
          attempt(() => scheduleJob(visit.id, { scheduledOn: NEXT_DAY })),
          attempt(() => startJob(visit.id)),
        ]);

        const stored = findJob(visit.id);

        equal(started.error, null, "the start always lands");
        equal(stored.status, JobStatus.InProgress);
        equal(stored.scheduledOn, moved.error === null ? NEXT_DAY : DAY);

        if (moved.error !== null) {
          assert(moved.error instanceof ValidationError, `got ${moved.error}`);
          equal((moved.error as Error).message, "A job that has started cannot be moved.");
        }
      }
    } finally {
      cleanUp(made);
    }
  });

  test("eight requests of one customer at once, under a hook that allows three open requests, store three and refuse five", async () => {
    const asker = { id: person(), name: "Asks Often" };

    setUp({ clients: () => [asker], authorize: upToThreeRequests });

    const made = { property: property(asker.id), service: service(), crew: crew() };
    const fresh = { propertyId: made.property.id, serviceId: made.service.id };

    try {
      const calls = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => attempt(() => requestJob({ ...fresh, note: `Request ${n}` })));
      const outcomes = await Promise.all(calls);
      const stored = listJobs({ clientId: asker.id });

      equal(stored.length, 3, "three requests are stored");
      equal(outcomes.filter((outcome) => outcome.error === null).length, 3);
      equal(outcomes.filter((outcome) => outcome.error instanceof ForbiddenError).length, 5);
      equal(stored.map((each) => [each.source, each.status]), [1, 2, 3].map(() => [JobSource.Request, JobStatus.Unscheduled]));
      equal(stored.map((each) => listJobNotes(each.id).length), [1, 1, 1], "each stored request has its note and no refused one left a note");
    } finally {
      cleanUp(made);
    }
  });

  test("a request waits for the lock of its own customer's requests, and another customer's request does not", async () => {
    const asker = { id: person(), name: "Asks Often" };
    const other = { id: person(), name: "Asks Once" };

    setUp({ clients: () => [asker, other] });

    const made = { property: property(asker.id), service: service(), crew: crew() };
    const theirs = { property: property(other.id), service: service(), crew: crew() };
    const held = gate();
    const release = gate();

    // The test holds the lock of the first customer's requests, as a
    // request of that customer does until its transaction ends.
    const holder = db.txAsync(async () => {
      db.query`
        select pg_advisory_xact_lock(hashtextextended(${`workJobs.requests:${asker.id}`}, 0))
      `;

      held.open();
      await release.opened;
    });

    try {
      await held.opened;

      let landed = false;

      const waiting = attempt(() => requestJob({ propertyId: made.property.id, serviceId: made.service.id })).then((outcome) => {
        landed = true;

        return outcome;
      });

      // The other customer's request is written while the lock is held.
      const apart = await attempt(() => requestJob({ propertyId: theirs.property.id, serviceId: theirs.service.id }));

      equal(apart.error, null);
      equal(listJobs({ clientId: other.id }).length, 1);
      equal([landed, listJobs({ clientId: asker.id }).length], [false, 0], "the first customer's request waits");

      release.open();
      await holder;

      equal((await waiting).error, null);
      equal([landed, listJobs({ clientId: asker.id }).length], [true, 1]);
    } finally {
      release.open();
      await holder;
      cleanUp(made);
      cleanUp(theirs);
    }
  });

  test("two runs of the generation at once make each of a plan's jobs once", async () => {
    setUp();

    const made = ground();

    try {
      // A plan whose jobs were never made.
      const plan = recordPlan({ propertyId: made.property.id, serviceId: made.service.id, startsOn: DAY }, "2020-01-01");

      const runs = await Promise.all([
        attempt(() => generateJobs("2032-08-02", DAY)),
        attempt(() => generateJobs("2032-08-02", DAY)),
        attempt(() => generateJobs("2032-08-02", DAY)),
      ]);

      equal(runs.map((run) => run.error), [null, null, null]);

      const days = listJobs({ planId: plan.id }).map((each) => each.scheduledOn).sort();

      equal(days.length, 9);
      equal(new Set(days).size, 9, "no day has two jobs");
      equal(runs.reduce((sum, run) => sum + (run.value ?? 0), 0), 9, "the runs made 9 jobs between them");
      equal(findPlan(plan.id).generatedThroughOn, "2032-08-02");
    } finally {
      cleanUp(made);
    }
  });
});
