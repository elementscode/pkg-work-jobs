import { ForbiddenError, LiveTable, LiveView, NotFoundError, Sql, db, sql } from "@elements/app";
import { checkedDay, isId, optionalDay, optionalId } from "./checks";
import { aboutJob, allowed, authorize, requireUser } from "./configure";
import { crewOfUser } from "./crews";
import { authorizeMove, checkedRank, recordSchedule, storedJob } from "./jobs";
import { JobStatus, LiveJob, UNSCHEDULED, WorkJobsAction, weekStart } from "./models";
import { named, sentId } from "./viewer";

/* The rows a live view holds: the jobs a where clause keeps that are not
   canceled, each with its property's address and its service's name. No
   price is among the columns, so none is ever sent to a page. */
function liveSelect(where: Sql): Sql {
  return sql`
    select
      j.id,
      j.updatedAt,
      j.number::float8 as number,
      j.status,
      j.source,
      j.scheduledOn::text as scheduledOn,
      j.preferredOn::text as preferredOn,
      j.boardDay,
      j.boardWeek,
      j.startMinute,
      j.endMinute,
      j.durationMinutes,
      j.crewId,
      j.boardRank,
      j.clientId,
      j.propertyId,
      p.name as propertyName,
      p.addressLine1,
      p.addressLine2,
      p.city,
      p.region,
      p.postalCode,
      p.accessNote,
      j.serviceId,
      s.name as serviceName,
      j.planId,
      j.instructions,
      j.startedAt,
      j.finishedAt,
      (j.invoiceLineId is not null) as invoiced,
      (
        select count(*)
        from workJobs.jobNotes n
        where n.jobId = j.id
      )::int as notes
    from workJobs.jobs j
    join workJobs.properties p on p.id = j.propertyId
    join workJobs.services s on s.id = j.serviceId
    where
      ${where}
      and j.status <> ${JobStatus.Canceled}
  `;
}

/* The where clause of a view: one job, one day, one week, or one day of one
   crew. A view opened on none of them holds no row, and so does an id that
   is not the text of an id. */
function ofView(partition: Partial<LiveJob>): Sql {
  const filters: Sql[] = [];

  if (partition.id !== undefined) {
    filters.push(isId(partition.id) ? sql`j.id = ${partition.id}` : sql`false`);
  }

  if (partition.boardDay !== undefined) {
    filters.push(sql`j.boardDay = ${String(partition.boardDay)}`);
  }

  if (partition.boardWeek !== undefined) {
    filters.push(sql`j.boardWeek = ${String(partition.boardWeek)}`);
  }

  if (partition.crewId !== undefined) {
    filters.push(isId(partition.crewId) ? sql`j.crewId = ${partition.crewId}` : sql`false`);
  }

  return filters.length === 0 ? sql`false` : sql.join(filters, sql` and `);
}

/* One stored job as a view holds it. */
function readLive(id: string): LiveJob {
  const row = db.query<LiveJob>(liveSelect(sql`j.id = ${id}`)).first();

  if (!row) {
    throw new NotFoundError("No job has that id.");
  }

  return row;
}

/* What the board sends when a card is dropped on a crew, a day or a place
   in a column: the job's row with the crew, the day and the place it was
   dropped at. This is the one write a browser makes through a view.
   Elements has already refused a row whose stored partition is not the
   view's. The handler does not rely on that alone: who may move the job and
   where it may go are decided from the stored row. */
function moveOnBoard(item: LiveJob): LiveJob {
  requireUser();

  // Four fields of the sent row are read, here, and no other: the id, the
  // crew, the day and the place. Each is checked before the hook is asked.
  // The client, the price, the status and every other field of the row are
  // the browser's word, and nothing below reads them.
  const jobId = sentId(item.id, "job");
  const crewId = optionalId(item.crewId, "A job's crew") ?? null;
  const scheduledOn = optionalDay(item.scheduledOn, "A job's day") ?? null;
  const boardRank = checkedRank(item.boardRank);

  // The stored job is read by its id, and the hook is asked about it, and
  // about the target crew when the drop names another crew.
  authorizeMove(jobId, crewId);

  return db.tx(() => {
    // A job that has started, a canceled job and an archived crew are
    // refused here, and only the day, the crew, the place and the status
    // are written.
    recordSchedule(jobId, { scheduledOn, crewId, boardRank });

    return readLive(jobId);
  });
}

/**
 * The jobs a page keeps current: the board, a crew's day on a phone and
 * the page of one job. Every write to workJobs.jobs reaches the open views
 * that show the row, on every app server, through the trigger of the
 * migration. A view is opened by boardDayView, boardWeekView, crewDayView
 * or jobView, each after its access check. A row has no price, and a
 * canceled job is in no view.
 *
 * A page writes one thing through a view: an update that moves a job, with
 * the row's `crewId`, `scheduledOn` (null for the queue) and `boardRank`
 * set to where the card was dropped. The row sent keeps the `boardDay`,
 * `boardWeek` or `id` its view was opened on: the day is named in
 * `scheduledOn`, and Elements refuses a row that names another value of a
 * column its view was opened on. The update needs the Schedule action about
 * the stored job. A move to another day takes the row out of the view it
 * was written through, and Elements sends a delete to the pages of the old
 * day and an insert to the pages of the new one. No job is added or deleted
 * through a view.
 */
export const liveJobs: LiveTable<LiveJob> = new LiveTable<LiveJob>({
  table: "workJobs.jobs",
  channel: "workJobs.jobs",
  fields: ["boardDay", "boardWeek", "crewId"],
  select: (partition) => liveSelect(ofView(partition as Partial<LiveJob>)),

  insert: () => refuseWrite(),
  update: (item) => moveOnBoard(item),
  delete: () => refuseWrite(),
});

/* No job is added or deleted through a view, whoever asks. Nobody signed in
   gets the error of a missing sign-in, as from every other entry point. */
function refuseWrite(): never {
  requireUser();

  throw new ForbiddenError();
}

/**
 * A live view of the jobs of one day, for the board: every crew's jobs and
 * the unassigned ones. `day` is a day such as "2026-06-01", or
 * "unscheduled" for the queue of jobs with no day. It needs the Read
 * action, asked with no crew.
 *
 * @server
 */
export function boardDayView(day: string): LiveView<LiveJob> {
  requireUser();

  const boardDay = day === UNSCHEDULED ? UNSCHEDULED : checkedDay(day, "The board's day");

  authorize(WorkJobsAction.Read);

  return liveJobs.view({ boardDay });
}

/**
 * A live view of the jobs of one week, for the board's week view. `day` is
 * any day of the week. It needs the Read action, asked with no crew.
 *
 * @server
 */
export function boardWeekView(day: string): LiveView<LiveJob> {
  requireUser();

  const boardWeek = weekStart(checkedDay(day, "The board's week"));

  authorize(WorkJobsAction.Read);

  return liveJobs.view({ boardWeek });
}

/**
 * A live view of one day's jobs of the current user's crew, for a crew
 * member's phone, or null for a user who is in no crew. The crew is read on
 * the server from the current user, and nothing a browser sends names it.
 * It needs the Read action, asked about that crew.
 *
 * @server
 */
export function crewDayView(day: string): LiveView<LiveJob> | null {
  const userId = requireUser();
  const boardDay = checkedDay(day, "The crew's day");
  const crew = crewOfUser(userId);

  authorize(WorkJobsAction.Read, { crewId: crew?.id ?? null });

  if (crew === null) {
    return null;
  }

  return liveJobs.view({ boardDay, crewId: crew.id });
}

/**
 * A live view of one job, for its page. It needs the Read action, asked
 * about the stored job. For an id no job has, a caller the hook refuses
 * gets the ForbiddenError a stored job gives, and a caller it allows gets a
 * NotFoundError.
 *
 * The hook is then asked about the same job with no crew. A caller it
 * refuses that second time may read the job only because of its crew, and
 * that caller's view is opened on the job and that crew: when the job goes
 * to another crew the row leaves the view, and an update through the view
 * finds no job. A caller the hook allows with no crew, such as the office,
 * gets a view of the job alone, which holds the job whatever its crew is.
 *
 * @server
 */
export function jobView(id: string): LiveView<LiveJob> {
  return openJobView(id).view;
}

/**
 * The live view of one job, and whether it was opened on the job's crew
 * because the caller reads the job only as a member of that crew.
 */
export interface OpenedJobView {
  view: LiveView<LiveJob>;
  ownCrewOnly: boolean;
}

/**
 * Opens the live view of one job as jobView does, with the same checks,
 * and says which of the two views it opened. The page of a job calls it,
 * so the rule is decided once and the hook is asked twice for a page.
 *
 * @server
 */
export function openJobView(id: string): OpenedJobView {
  requireUser();

  const jobId = sentId(id, "job");
  const stored = named(storedJob(jobId), WorkJobsAction.Read, {}, "job");
  const about = aboutJob(stored);

  authorize(WorkJobsAction.Read, about);

  if (stored.crewId !== null && !allowed(WorkJobsAction.Read, { ...about, crewId: null })) {
    return { view: liveJobs.view({ id: stored.id, crewId: stored.crewId }), ownCrewOnly: true };
  }

  return { view: liveJobs.view({ id: stored.id }), ownCrewOnly: false };
}
