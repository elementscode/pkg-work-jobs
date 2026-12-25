import { ForbiddenError, NotFoundError, Session, test, assert, equal, throws, db, session } from "@elements/app";
import { recordCrewMembers } from "./crews";
import { findJob, recordCancel, scheduleJob } from "./jobs";
import { boardDayView, boardWeekView, crewDayView, jobView, liveJobs } from "./live";
import { JobStatus, LiveJob, UNSCHEDULED } from "./models";
import { crew, ground, job, person, setUp } from "./test-data";

/* Days no other test file uses, so a view of one holds this file's jobs
   alone. 2031-03-03 is a Monday. */
const MONDAY = "2031-03-03";

const TUESDAY = "2031-03-04";

const NEXT_MONDAY = "2031-03-10";

/* The numbers of the jobs a view holds, lowest first. */
function numbers(rows: Iterable<LiveJob>): number[] {
  return [...rows].map((row) => row.number).sort((a, b) => a - b);
}

/* The numbers of the jobs among `mine` that a view holds. The queue of
   unscheduled jobs is shared with every test that runs at once. */
function held(rows: Iterable<LiveJob>, mine: { id: string }[]): string[] {
  const ids = new Set(mine.map((each) => each.id));

  return [...rows].map((row) => row.id).filter((id) => ids.has(id)).sort();
}

/* An update as a browser sends one: through the view its page was given,
   named by the partition the server opened that view on. Elements reads the
   row through the view's query first, then runs the handler. */
async function fromBrowser(partition: Partial<LiveJob>, item: LiveJob): Promise<LiveJob> {
  return await liveJobs.applyMutationAsync("update", partition, item, session as unknown as Session);
}

/* The error a promise rejects with, or null when it resolves. */
async function refusal(call: Promise<unknown>): Promise<unknown> {
  try {
    await call;

    return null;
  } catch (err) {
    return err;
  }
}

/* The scheduling columns of a stored job, read from the table. */
function stored(id: string): Record<string, unknown> {
  return db.query<Record<string, unknown>>`
    select
      j.scheduledOn::text as scheduledOn,
      j.boardDay,
      j.boardWeek,
      j.crewId,
      j.boardRank,
      j.status
    from workJobs.jobs j
    where j.id = ${id}
  `.firstOrThrow();
}

test("live views", () => {
  test("the generated columns hold the day, and the Monday of its week, as text", () => {
    setUp();

    const made = ground();
    const tuesday = job(made, { scheduledOn: TUESDAY });
    const queued = job(made);

    equal([stored(tuesday.id).boardDay, stored(tuesday.id).boardWeek], [TUESDAY, MONDAY]);
    equal([stored(queued.id).boardDay, stored(queued.id).boardWeek], [UNSCHEDULED, UNSCHEDULED]);

    const sunday = job(made, { scheduledOn: "2031-03-09" });
    const early = job(made, { scheduledOn: "0987-01-05" });

    equal(stored(sunday.id).boardWeek, MONDAY, "a week runs from Monday to Sunday");
    equal(stored(early.id).boardDay, "0987-01-05", "a year before 1000 keeps four digits");
  });

  test("a view opened on a day holds that day's jobs, with the address and the service and no price", () => {
    setUp();

    const made = ground();
    const monday = job(made, { scheduledOn: MONDAY, crewId: made.crew.id, startMinute: 480, endMinute: 600 });
    const other = job(made, { scheduledOn: MONDAY });

    job(made, { scheduledOn: TUESDAY });

    const view = liveJobs.view({ boardDay: MONDAY });

    equal(numbers(view), [monday.number, other.number].sort((a, b) => a - b));

    const row = view.get(monday.id) as LiveJob;

    equal([row.boardDay, row.boardWeek, row.scheduledOn], [MONDAY, MONDAY, MONDAY]);
    equal([row.crewId, row.startMinute, row.endMinute], [made.crew.id, 480, 600]);
    equal([row.propertyName, row.addressLine1, row.accessNote], ["Office", "12 Quay Street", "Gate code 4411"]);
    equal([row.serviceName, row.status, row.invoiced, row.notes], [made.service.name, JobStatus.Scheduled, false, 0]);
    assert(!("priceCents" in row), "a live row has no price");
    equal(numbers(boardDayView(MONDAY)), numbers(view));
  });

  test("a view opened on unscheduled holds the jobs with no day", () => {
    setUp();

    const made = ground();
    const queued = job(made);
    const dated = job(made, { scheduledOn: MONDAY });

    equal(held(liveJobs.view({ boardDay: UNSCHEDULED }), [queued, dated]), [queued.id]);
    equal(held(boardDayView(UNSCHEDULED), [queued, dated]), [queued.id]);
  });

  test("a view opened on a week holds the jobs from its Monday to its Sunday", () => {
    setUp();

    const made = ground();
    const monday = job(made, { scheduledOn: MONDAY });
    const sunday = job(made, { scheduledOn: "2031-03-09" });

    job(made, { scheduledOn: NEXT_MONDAY });
    job(made);

    const view = liveJobs.view({ boardWeek: MONDAY });

    equal(numbers(view), [monday.number, sunday.number]);
    equal(numbers(boardWeekView(TUESDAY)), [monday.number, sunday.number], "any day of the week opens it");
  });

  test("a view opened on a day and a crew holds that crew's jobs of the day", () => {
    const me = person();

    setUp({ currentUserId: () => me });

    const made = ground();
    const south = crew("South");
    const ours = job(made, { scheduledOn: MONDAY, crewId: made.crew.id });

    job(made, { scheduledOn: MONDAY, crewId: south.id });
    job(made, { scheduledOn: MONDAY });
    job(made, { scheduledOn: TUESDAY, crewId: made.crew.id });

    equal(numbers(liveJobs.view({ boardDay: MONDAY, crewId: made.crew.id })), [ours.number]);

    // The crew's day is opened on the crew of the current user, read on the server.
    equal(crewDayView(MONDAY), null, "a person in no crew has no crew day");

    recordCrewMembers(made.crew.id, [me]);

    equal(numbers(crewDayView(MONDAY) ?? []), [ours.number]);
  });

  test("a view opened on an id holds that job, and no canceled job is in any view", () => {
    setUp();

    const made = ground();
    const one = job(made, { scheduledOn: MONDAY });
    const gone = job(made, { scheduledOn: MONDAY });

    job(made, { scheduledOn: MONDAY });

    equal(numbers(liveJobs.view({ id: one.id })), [one.number]);
    equal(numbers(jobView(one.id)), [one.number]);

    recordCancel(gone.id);

    equal(liveJobs.view({ id: gone.id }).length, 0);
    assert(!numbers(liveJobs.view({ boardDay: MONDAY })).includes(gone.number), "the day view leaves it out");
    equal(liveJobs.view({}).length, 0, "a view opened on nothing holds nothing");
  });

  test("a crew member's view of a job is opened on the job's crew, and no longer holds the job once the office gives it to another crew", async () => {
    const member = person();
    const office = person();
    let me = member;

    // The office reads every job. Anyone else reads a job of their own crew.
    setUp({
      currentUserId: () => me,
      authorize: (action, about) => {
        return about.userId === office || (about.crewId !== null && about.crewId === about.userCrewId);
      },
    });

    const made = ground();
    const south = crew("South");
    const visit = job(made, { scheduledOn: MONDAY, crewId: made.crew.id });

    recordCrewMembers(made.crew.id, [member]);

    const mine = jobView(visit.id);
    const row = mine.get(visit.id) as LiveJob;

    equal(mine.partition, { id: visit.id, crewId: made.crew.id });
    equal([numbers(mine), row.crewId], [[visit.number], made.crew.id]);

    me = office;

    const theirs = jobView(visit.id);

    equal(theirs.partition, { id: visit.id });
    scheduleJob(visit.id, { crewId: south.id });
    equal(stored(visit.id).crewId, south.id);

    // The crew member's view, read again, holds no job. The office's does.
    equal(numbers(liveJobs.view(mine.partition)), []);
    equal(numbers(liveJobs.view(theirs.partition)), [visit.number]);

    // The page the crew member still has open writes through its old view.
    me = member;

    const refused = await refusal(fromBrowser(mine.partition, { ...row, boardRank: 9 }));

    assert(refused instanceof NotFoundError, `got ${refused}`);
    equal(stored(visit.id).crewId, south.id);
    assert(throws(() => jobView(visit.id)) instanceof ForbiddenError, "the job is another crew's now");
  });

  test("an update through a day view gives the job a crew and a place, and the row returned is the stored one", () => {
    setUp();

    const made = ground();
    const moved = job(made, { scheduledOn: MONDAY });
    const view = liveJobs.view({ boardDay: MONDAY });
    const row = view.get(moved.id) as LiveJob;

    view.update({ ...row, crewId: made.crew.id, boardRank: 7.5 });

    equal(stored(moved.id), {
      scheduledOn: MONDAY,
      boardDay: MONDAY,
      boardWeek: MONDAY,
      crewId: made.crew.id,
      boardRank: 7.5,
      status: JobStatus.Scheduled,
    });

    const after = liveJobs.view({ boardDay: MONDAY }).get(moved.id) as LiveJob;

    equal([after.crewId, after.boardRank], [made.crew.id, 7.5]);
  });

  test("an update through the week, crew and id views moves the job too", () => {
    setUp();

    const made = ground();
    const south = crew("South");
    const moved = job(made, { scheduledOn: MONDAY, crewId: made.crew.id });

    const week = liveJobs.view({ boardWeek: MONDAY });

    week.update({ ...(week.get(moved.id) as LiveJob), scheduledOn: TUESDAY, boardRank: 1 });
    equal([stored(moved.id).scheduledOn, stored(moved.id).boardRank], [TUESDAY, 1]);

    const ofCrew = liveJobs.view({ boardDay: TUESDAY, crewId: made.crew.id });

    ofCrew.update({ ...(ofCrew.get(moved.id) as LiveJob), boardRank: 2 });
    equal(stored(moved.id).boardRank, 2);

    const one = liveJobs.view({ id: moved.id });

    one.update({ ...(one.get(moved.id) as LiveJob), crewId: south.id, boardRank: 3 });
    equal([stored(moved.id).crewId, stored(moved.id).boardRank], [south.id, 3]);
  });

  test("a job dropped from the queue on a day leaves the queue's view and is in the day's view", () => {
    setUp();

    const made = ground();
    const queued = job(made);
    const queue = liveJobs.view({ boardDay: UNSCHEDULED });
    const day = liveJobs.view({ boardDay: MONDAY });
    const row = queue.get(queued.id) as LiveJob;

    equal(held(day, [queued]), []);

    // The handler moves the row out of the partition it was written
    // through: the row it returns is a row of the day, not of the queue.
    queue.update({ ...row, scheduledOn: MONDAY, crewId: made.crew.id, boardRank: 1 });

    equal(stored(queued.id), {
      scheduledOn: MONDAY,
      boardDay: MONDAY,
      boardWeek: MONDAY,
      crewId: made.crew.id,
      boardRank: 1,
      status: JobStatus.Scheduled,
    });

    equal(findJob(queued.id).status, JobStatus.Scheduled);

    // Views opened after the move.
    equal(held(liveJobs.view({ boardDay: UNSCHEDULED }), [queued]), [], "the queue no longer holds it");
    equal(held(liveJobs.view({ boardDay: MONDAY }), [queued]), [queued.id], "the day holds it");
    equal(held(liveJobs.view({ boardDay: MONDAY, crewId: made.crew.id }), [queued]), [queued.id]);

  });

  test("a browser's drop from the queue on a day is written, and its next write through the queue finds no job", async () => {
    setUp();

    const made = ground();
    const queued = job(made);
    const row = liveJobs.view({ boardDay: UNSCHEDULED }).get(queued.id) as LiveJob;

    // The row a browser sends keeps the boardDay of the view it is written
    // through, and names the day in scheduledOn.
    const returned = await fromBrowser({ boardDay: UNSCHEDULED }, { ...row, scheduledOn: MONDAY, boardRank: 2 });

    equal([returned.id, returned.boardDay, returned.scheduledOn], [queued.id, MONDAY, MONDAY]);
    equal([returned.status, returned.boardRank], [JobStatus.Scheduled, 2]);
    equal([stored(queued.id).boardDay, stored(queued.id).status], [MONDAY, JobStatus.Scheduled]);
    equal(held(liveJobs.view({ boardDay: MONDAY }), [queued]), [queued.id]);

    // The queue's query no longer returns the job, so Elements refuses the
    // browser's next write through the queue before the handler runs.
    const again = await refusal(fromBrowser({ boardDay: UNSCHEDULED }, { ...row, boardRank: 9 }));

    assert(again instanceof NotFoundError, `got ${again}`);
    equal(stored(queued.id).boardRank, 2);

    // Through the day's view the same job moves.
    const day = liveJobs.view({ boardDay: MONDAY }).get(queued.id) as LiveJob;

    await fromBrowser({ boardDay: MONDAY }, { ...day, boardRank: 9 });
    equal(stored(queued.id).boardRank, 9);
  });

  test("a job dropped from a day on the queue loses its day and is unscheduled", () => {
    setUp();

    const made = ground();
    const dated = job(made, { scheduledOn: MONDAY, crewId: made.crew.id });
    const day = liveJobs.view({ boardDay: MONDAY });

    day.update({ ...(day.get(dated.id) as LiveJob), scheduledOn: null, crewId: null, boardRank: 4 });

    equal(stored(dated.id), {
      scheduledOn: null,
      boardDay: UNSCHEDULED,
      boardWeek: UNSCHEDULED,
      crewId: null,
      boardRank: 4,
      status: JobStatus.Unscheduled,
    });

    equal(held(liveJobs.view({ boardDay: UNSCHEDULED }), [dated]), [dated.id]);
    equal(held(liveJobs.view({ boardDay: MONDAY }), [dated]), []);
  });
});
