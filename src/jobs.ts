import { ForbiddenError, NotFoundError, Sql, ValidationError, db, sql } from "@elements/app";
import {
  PAGE_LIMIT,
  TEXT_LIMIT,
  capped,
  checkedDay,
  checkedDuration,
  checkedId,
  checkedNote,
  checkedPrice,
  checkedWindow,
  isId,
  optionalDay,
  optionalId,
  pageOffset,
  rowLimit,
  typed,
} from "./checks";
import { jobColumns, lastRank } from "./columns";
import {
  About,
  aboutJob,
  authorize,
  clientOptions,
  reportFinished,
  reportRequested,
  requireUser,
} from "./configure";
import { crewOfUser, storedCrew } from "./crews";
import {
  ClientJobsFilter,
  ClientOption,
  CrewStatus,
  DayCount,
  JOB_STATUSES,
  Job,
  JobChange,
  JobFilter,
  JobNote,
  JobRequest,
  JobRow,
  JobSchedule,
  JobSource,
  JobStatus,
  NewJob,
  Paged,
  PropertyStatus,
  RecordedJob,
  ServiceStatus,
  WorkJobsAction,
  addDays,
  localDay,
} from "./models";
import { storedService } from "./price-list";
import { storedProperty } from "./properties";
import { named, priced, sentId } from "./viewer";

/* The jobs a where clause keeps, each with the names a list shows. tail is
   an order and a limit. */
function selectJobs(where: Sql, tail: Sql = sql``): Sql {
  return sql`
    select
      ${jobColumns()},
      p.name as propertyName,
      p.addressLine1,
      p.city,
      s.name as serviceName,
      c.name as crewName
    from workJobs.jobs j
    join workJobs.properties p on p.id = j.propertyId
    join workJobs.services s on s.id = j.serviceId
    left join workJobs.crews c on c.id = j.crewId
    where ${where}
    ${tail}
  `;
}

/* The order of a list of jobs: the jobs with no day first, then the latest
   day first, and within a day the crew's order. */
function listOrder(): Sql {
  return sql`
    order by
      j.scheduledOn desc nulls first,
      j.boardRank,
      j.number desc,
      j.id
  `;
}

/* The where clause of a job filter. */
function jobFilter(filter: JobFilter): Sql {
  const filters: Sql[] = [sql`true`];

  if (filter.status !== undefined) {
    filters.push(sql`j.status = ${filter.status}`);
  }

  if (filter.crewId !== undefined) {
    filters.push(sql`j.crewId = ${checkedId(filter.crewId, "A crew")}`);
  }

  if (filter.clientId !== undefined) {
    filters.push(sql`j.clientId = ${checkedId(filter.clientId, "A customer")}`);
  }

  if (filter.propertyId !== undefined) {
    filters.push(sql`j.propertyId = ${checkedId(filter.propertyId, "A property")}`);
  }

  if (filter.planId !== undefined) {
    filters.push(sql`j.planId = ${checkedId(filter.planId, "A plan")}`);
  }

  if (filter.fromOn !== undefined) {
    filters.push(sql`j.scheduledOn >= ${checkedDay(filter.fromOn, "The first day")}::date`);
  }

  if (filter.toOn !== undefined) {
    filters.push(sql`j.scheduledOn <= ${checkedDay(filter.toOn, "The last day")}::date`);
  }

  if (filter.uninvoiced === true) {
    filters.push(sql`j.status = ${JobStatus.Done} and j.invoiceLineId is null`);
  }

  return sql.join(filters, sql` and `);
}

/**
 * The jobs that pass a filter, each with the names of its property, its
 * service and its crew, and its price. The jobs with no day come first,
 * then the latest day first.
 *
 * @server
 */
export function listJobs(filter: JobFilter = {}): JobRow[] {
  return db.query<JobRow>(selectJobs(jobFilter(filter), listOrder())).all();
}

/**
 * One page of the jobs that pass a filter, in the order listJobs gives
 * them, and how many jobs pass the filter. page counts from 1, and a page
 * holds 200 jobs at most.
 *
 * @server
 */
export function listJobsPage(filter: JobFilter, page: number, pageSize: number): Paged<JobRow> {
  const where = jobFilter(filter);
  const size = rowLimit(pageSize, PAGE_LIMIT);

  const counted = db.query<{ total: number }>`
    select count(*)::int as total
    from workJobs.jobs j
    where ${where}
  `.firstOrThrow();

  const tail = sql`
    ${listOrder()}
    limit ${size}::int
    offset ${pageOffset(page, size)}::bigint
  `;

  return {
    rows: db.query<JobRow>(selectJobs(where, tail)).all(),
    total: counted.total,
  };
}

/**
 * The job with an id, as listJobs gives it, or null when no job has the
 * id.
 *
 * @server
 */
export function storedJob(id: string): JobRow | null {
  if (!isId(id)) {
    return null;
  }

  return db.query<JobRow>(selectJobs(sql`j.id = ${id}`)).first() ?? null;
}

/**
 * The job with an id, as listJobs gives it. It throws a NotFoundError when
 * no job has the id.
 *
 * @server
 */
export function findJob(id: string): JobRow {
  const job = storedJob(id);

  if (job === null) {
    throw new NotFoundError("No job has that id.");
  }

  return job;
}

/* How many jobs jobsOfClient returns at most. */
const CLIENT_JOBS_LIMIT = 200;

/* How many days after its first day dayCounts reads at most. */
const DAY_COUNTS_DAYS = 366;

/**
 * The jobs of one client, as listJobs gives them, for the client's page or
 * a customer's own list of visits: 200 at most, the jobs with no day
 * first, then the latest day first, and within a day by the place on the
 * board, the highest number first, and last the id. `filter` keeps the
 * jobs from a day, through a day and in the statuses named, and `limit`
 * asks for fewer, from 1 to 200. A client id that is not the text of an id
 * has none. Each job carries its price.
 *
 * @server
 */
export function jobsOfClient(clientId: string, filter: ClientJobsFilter = {}): JobRow[] {
  if (!isId(clientId)) {
    return [];
  }

  const filters = [jobFilter({ clientId, fromOn: filter.fromOn, toOn: filter.toOn })];

  if (filter.statuses !== undefined) {
    const given = Array.isArray(filter.statuses) ? filter.statuses : [];
    const statuses = JOB_STATUSES.filter((status) => given.includes(status));

    filters.push(sql`j.status = any(${statuses}::text[])`);
  }

  const tail = sql`
    ${listOrder()}
    limit ${rowLimit(filter.limit, CLIENT_JOBS_LIMIT)}::int
  `;

  return db.query<JobRow>(selectJobs(sql.join(filters, sql` and `), tail)).all();
}

/**
 * For each day from fromOn to toOn that has a job: how many jobs it has
 * that are not canceled, how many of them are done, and the minutes they
 * take. It reads 367 days at most: a toOn later than 366 days after fromOn
 * is read as that day.
 *
 * @server
 */
export function dayCounts(fromOn: string, toOn: string): DayCount[] {
  const first = checkedDay(fromOn, "The first day");
  const asked = checkedDay(toOn, "The last day");
  const latest = addDays(first, DAY_COUNTS_DAYS);
  const last = asked > latest ? latest : asked;

  return db.query<DayCount>`
    select
      j.scheduledOn::text as scheduledOn,
      count(*)::int as jobs,
      (count(*) filter (where j.status = ${JobStatus.Done}))::int as done,
      sum(j.durationMinutes)::int as minutes
    from workJobs.jobs j
    where
      j.scheduledOn >= ${first}::date
      and j.scheduledOn <= ${last}::date
      and j.status <> ${JobStatus.Canceled}
    group by j.scheduledOn
    order by j.scheduledOn
  `.all();
}

/** How many of a job's notes listJobNotes returns: the latest ones. */
export const JOB_NOTES_LIMIT = 100;

/**
 * The latest 100 notes of a job, the oldest of them first, and within one
 * instant by id. A job id that is not the text of an id has none.
 *
 * @server
 */
export function listJobNotes(jobId: string): JobNote[] {
  if (!isId(jobId)) {
    return [];
  }

  return db.query<JobNote>`
    select
      latest.id,
      latest.createdAt,
      latest.jobId,
      latest.userId,
      latest.body
    from (
      select
        n.id,
        n.createdAt,
        n.jobId,
        n.userId,
        n.body
      from workJobs.jobNotes n
      where n.jobId = ${jobId}
      order by
        n.createdAt desc,
        n.id desc
      limit ${JOB_NOTES_LIMIT}::int
    ) latest
    order by
      latest.createdAt,
      latest.id
  `.all();
}

/**
 * How many notes a job has in all. A job id that is not the text of an id
 * has none.
 *
 * @server
 */
export function countJobNotes(jobId: string): number {
  if (!isId(jobId)) {
    return 0;
  }

  return db.query<{ total: number }>`
    select count(*)::int as total
    from workJobs.jobNotes n
    where n.jobId = ${jobId}
  `.firstOrThrow().total;
}

/* The job with an id, with its row locked until the transaction ends, so
   two people who change one job at once are served one after the other. */
function lockJob(id: string): Job {
  if (!isId(id)) {
    throw new NotFoundError("No job has that id.");
  }

  const job = db.query<Job>`
    select ${jobColumns()}
    from workJobs.jobs j
    where j.id = ${id}
    for update
  `.first();

  if (!job) {
    throw new NotFoundError("No job has that id.");
  }

  return job;
}

/* What a job is: where, what, and for how much. */
interface Facts {
  clientId: string;
  propertyId: string;
  serviceId: string;
  instructions: string | null;
  durationMinutes: number;
  priceCents: number;
}

/* What a job will be: the input over the stored row, checked. The client is
   the property's client, read from the property's row. A new job, and a job
   whose service changes, takes the service's price and duration unless the
   input gives one. */
function checkedFacts(input: RecordedJob, stored: Job | null): Facts {
  const propertyId = stored !== null && input.propertyId === undefined
    ? stored.propertyId
    : checkedId(input.propertyId, "A job's property");
  const serviceId = stored !== null && input.serviceId === undefined
    ? stored.serviceId
    : checkedId(input.serviceId, "A job's service");
  const clientId = input.clientId === undefined
    ? undefined
    : checkedId(input.clientId, "A job's customer");
  const property = storedProperty(propertyId);

  if (property === null || (clientId !== undefined && clientId !== property.clientId)) {
    throw new ValidationError("Choose a property of this customer.");
  }

  const moved = stored === null || stored.propertyId !== property.id;

  if (moved && property.status === PropertyStatus.Archived) {
    throw new ValidationError("An archived property takes no new jobs.");
  }

  const service = storedService(serviceId);

  if (service === null) {
    throw new ValidationError("No service has that id.");
  }

  const switched = stored === null || stored.serviceId !== service.id;

  if (switched && service.status === ServiceStatus.Archived) {
    throw new ValidationError("An archived service takes no new jobs.");
  }

  const instructions = input.instructions === undefined
    ? stored?.instructions ?? null
    : capped(input.instructions, TEXT_LIMIT, `Instructions are at most ${TEXT_LIMIT} characters.`);

  const facts: Facts = {
    clientId: property.clientId,
    propertyId: property.id,
    serviceId: service.id,
    instructions,
    durationMinutes: service.durationMinutes,
    priceCents: service.priceCents ?? 0,
  };

  if (stored !== null && !switched) {
    facts.durationMinutes = stored.durationMinutes;
    facts.priceCents = stored.priceCents ?? 0;
  }

  if (input.durationMinutes !== undefined) {
    facts.durationMinutes = checkedDuration(input.durationMinutes);
  }

  if (input.priceCents !== undefined) {
    facts.priceCents = checkedPrice(input.priceCents);
  }

  if (stored !== null && stored.invoiceLineId !== null) {
    checkInvoicedKept(facts, stored);
  }

  return facts;
}

/* Refuses a change to the client or the price of an invoiced job. The
   database holds the same rule with a trigger. */
function checkInvoicedKept(facts: Facts, stored: Job): void {
  if (facts.clientId !== stored.clientId) {
    throw new ValidationError("An invoiced job keeps its customer.");
  }

  if (facts.priceCents !== stored.priceCents) {
    throw new ValidationError("An invoiced job keeps its price.");
  }
}

/* The crew with an id, which must be a crew that is given jobs. */
function checkCrewTakesJobs(crewId: string): void {
  const crew = storedCrew(crewId);

  if (crew === null) {
    throw new ValidationError("No crew has that id.");
  }

  if (crew.status === CrewStatus.Archived) {
    throw new ValidationError("An archived crew takes no jobs.");
  }
}

/**
 * Adds a job with no access check. Its client is its property's client. A
 * job with a scheduledOn is scheduled and one without is unscheduled, and
 * it goes last in its crew's day. With no priceCents and no
 * durationMinutes it takes its service's. newId is the id the job gets,
 * and null lets the database give one.
 *
 * @server
 */
export function addJob(input: RecordedJob, newId: string | null = null): Job {
  const facts = checkedFacts(input, null);
  const scheduledOn = optionalDay(input.scheduledOn, "A job's day") ?? null;
  const preferredOn = optionalDay(input.preferredOn, "The preferred day") ?? null;
  const window = checkedWindow(input.startMinute, input.endMinute);
  const crewId = optionalId(input.crewId, "A job's crew") ?? null;
  const planId = optionalId(input.planId, "A job's plan") ?? null;
  const source = input.source ?? JobSource.Office;

  if (!Object.values(JobSource).includes(source)) {
    throw new ValidationError("A job is made by the office, a plan or a request.");
  }

  if (crewId !== null) {
    checkCrewTakesJobs(crewId);
  }

  return db.query<Job>`
    insert into workJobs.jobs as j (
      id,
      clientId,
      propertyId,
      serviceId,
      planId,
      source,
      scheduledOn,
      preferredOn,
      startMinute,
      endMinute,
      durationMinutes,
      crewId,
      boardRank,
      status,
      instructions,
      priceCents
    ) values (
      coalesce(${newId}::uuid, uuidGenerateV7()),
      ${facts.clientId},
      ${facts.propertyId},
      ${facts.serviceId},
      ${planId}::uuid,
      ${source},
      ${scheduledOn}::date,
      ${preferredOn}::date,
      ${window.startMinute}::int,
      ${window.endMinute}::int,
      ${facts.durationMinutes}::int,
      ${crewId}::uuid,
      ${lastRank(scheduledOn, crewId)},
      ${scheduledOn === null ? JobStatus.Unscheduled : JobStatus.Scheduled},
      ${facts.instructions}::text,
      ${facts.priceCents}::bigint
    )
    returning ${jobColumns()}
  `.firstOrThrow();
}

/**
 * Adds a job, or with an id changes it, with no access check. An app calls
 * it from a seed, a job or its own code. In a change, a field left out
 * keeps its value, and a scheduledOn, a window or a crewId moves the job as
 * `scheduleJob` does. planId, source and preferredOn are read for a new job
 * only. The job is returned with its price.
 *
 * @server
 */
export function recordJob(input: RecordedJob): Job {
  return db.tx(() => {
    if (input.id === undefined) {
      return addJob(input);
    }

    const stored = lockJob(input.id);
    const facts = checkedFacts(input, stored);

    const saved = db.query<Job>`
      update workJobs.jobs j
      set
        clientId = ${facts.clientId},
        propertyId = ${facts.propertyId},
        serviceId = ${facts.serviceId},
        instructions = ${facts.instructions}::text,
        durationMinutes = ${facts.durationMinutes}::int,
        priceCents = ${facts.priceCents}::bigint
      where j.id = ${stored.id}
      returning ${jobColumns()}
    `.firstOrThrow();

    const moves = input.scheduledOn !== undefined
      || input.startMinute !== undefined
      || input.endMinute !== undefined
      || input.crewId !== undefined;

    if (!moves) {
      return saved;
    }

    return recordSchedule(stored.id, {
      scheduledOn: input.scheduledOn,
      startMinute: input.startMinute,
      endMinute: input.endMinute,
      crewId: input.crewId,
    });
  });
}

/* Refuses a day on which the job's plan already has another job. The
   database holds the same rule with a unique index. */
function checkPlanDayFree(job: Job, scheduledOn: string): void {
  const taken = db.query<{ id: string }>`
    select o.id
    from workJobs.jobs o
    where
      o.planId = ${job.planId}
      and o.scheduledOn = ${scheduledOn}::date
      and o.id <> ${job.id}
    limit 1
  `;

  if (!taken.empty()) {
    throw new ValidationError("This plan already has a job on that day.");
  }
}

/**
 * Moves a job on the board with no access check: its day, its window, its
 * crew and its place in the crew's day. A field left out keeps its value.
 * A day makes the job scheduled and a null day makes it unscheduled. A job
 * that changes its day or its crew goes last there unless a boardRank is
 * given. A job that is in progress, done or canceled, and a crew that is
 * archived, are refused with a ValidationError. Every other column stays
 * as stored. The job is returned with its price.
 *
 * @server
 */
export function recordSchedule(id: string, schedule: JobSchedule): Job {
  return db.tx(() => {
    const stored = lockJob(id);

    if (stored.status === JobStatus.InProgress || stored.status === JobStatus.Done) {
      throw new ValidationError("A job that has started cannot be moved.");
    }

    if (stored.status === JobStatus.Canceled) {
      throw new ValidationError("A canceled job cannot be moved.");
    }

    const scheduledOn = schedule.scheduledOn === undefined
      ? stored.scheduledOn
      : optionalDay(schedule.scheduledOn, "A job's day") ?? null;
    const crewId = schedule.crewId === undefined
      ? stored.crewId
      : optionalId(schedule.crewId, "A job's crew") ?? null;
    const window = checkedWindow(
      schedule.startMinute === undefined ? stored.startMinute : schedule.startMinute,
      schedule.endMinute === undefined ? stored.endMinute : schedule.endMinute,
    );

    if (crewId !== null && crewId !== stored.crewId) {
      checkCrewTakesJobs(crewId);
    }

    if (stored.planId !== null && scheduledOn !== null && scheduledOn !== stored.scheduledOn) {
      checkPlanDayFree(stored, scheduledOn);
    }

    const moved = scheduledOn !== stored.scheduledOn || crewId !== stored.crewId;
    let rank = moved ? lastRank(scheduledOn, crewId) : sql`${stored.boardRank}::float8`;

    if (schedule.boardRank !== undefined) {
      rank = sql`${checkedRank(schedule.boardRank)}::float8`;
    }

    return db.query<Job>`
      update workJobs.jobs j
      set
        scheduledOn = ${scheduledOn}::date,
        startMinute = ${window.startMinute}::int,
        endMinute = ${window.endMinute}::int,
        crewId = ${crewId}::uuid,
        boardRank = ${rank},
        status = ${scheduledOn === null ? JobStatus.Unscheduled : JobStatus.Scheduled}
      where j.id = ${stored.id}
      returning ${jobColumns()}
    `.firstOrThrow();
  });
}

/** A job's place in its crew's day: a finite number, or a ValidationError. */
export function checkedRank(rank: unknown): number {
  if (typeof rank !== "number" || !Number.isFinite(rank)) {
    throw new ValidationError("A job's place on the board is a number.");
  }

  return rank;
}

/**
 * Starts a job with no access check: a scheduled job with a crew becomes
 * inProgress, with the instant in startedAt. A job that is already in
 * progress is returned as it is and nothing is written, so two people who
 * start one job at once write once. `at` is the instant, now with none.
 *
 * @server
 */
export function recordStart(id: string, at: Date | null = null): Job {
  return db.tx(() => {
    const stored = lockJob(id);

    if (stored.status === JobStatus.InProgress) {
      return stored;
    }

    if (stored.status !== JobStatus.Scheduled) {
      throw new ValidationError("Only a scheduled job can be started.");
    }

    if (stored.crewId === null) {
      throw new ValidationError("A job needs a crew before it starts.");
    }

    // The update names the status it expects, so a start that lost a race
    // writes nothing.
    return db.query<Job>`
      update workJobs.jobs j
      set
        status = ${JobStatus.InProgress},
        startedAt = coalesce(${at}::timestamptz, now())
      where
        j.id = ${stored.id}
        and j.status = ${JobStatus.Scheduled}
      returning ${jobColumns()}
    `.firstOrThrow();
  });
}

/* Who finishes a job, what they wrote, and when. */
interface Finish {
  userId: string | null;
  note?: string | null;
  at?: Date | null;
}

/**
 * Finishes a job with no access check: a job in progress becomes done,
 * with the instant in finishedAt. A note, when given with a userId, is
 * stored as a note of the job by that user. The app's onFinished hook is
 * called in the same transaction, so a throw in it undoes the finish. A
 * job that is already done is returned as it is: nothing is written and
 * the hook is not called.
 *
 * @server
 */
export function recordFinish(id: string, finish: Finish = { userId: null }): Job {
  return db.tx(() => {
    const stored = lockJob(id);

    if (stored.status === JobStatus.Done) {
      return stored;
    }

    if (stored.status !== JobStatus.InProgress) {
      throw new ValidationError("Only a started job can be finished.");
    }

    const done = db.query<Job>`
      update workJobs.jobs j
      set
        status = ${JobStatus.Done},
        finishedAt = coalesce(${finish.at ?? null}::timestamptz, now())
      where
        j.id = ${stored.id}
        and j.status = ${JobStatus.InProgress}
      returning ${jobColumns()}
    `.firstOrThrow();

    if (finish.userId !== null && finish.note !== undefined && finish.note !== null) {
      recordNote(done.id, finish.userId, finish.note);
    }

    reportFinished(done);

    return done;
  });
}

/**
 * Cancels a job with no access check: a job that is not done becomes
 * canceled, with the instant in canceledAt. A finished job is refused with
 * a ValidationError, and a canceled job is returned as it is.
 *
 * @server
 */
export function recordCancel(id: string): Job {
  return db.tx(() => {
    const stored = lockJob(id);

    if (stored.status === JobStatus.Canceled) {
      return stored;
    }

    if (stored.status === JobStatus.Done) {
      throw new ValidationError("A finished job cannot be canceled.");
    }

    return db.query<Job>`
      update workJobs.jobs j
      set
        status = ${JobStatus.Canceled},
        canceledAt = now()
      where j.id = ${stored.id}
      returning ${jobColumns()}
    `.firstOrThrow();
  });
}

/**
 * Adds a note to a job with no access check. The text is trimmed, and must
 * be from 1 to 4000 characters.
 *
 * @server
 */
export function recordNote(jobId: string, userId: string, body: string): JobNote {
  return db.query<JobNote>`
    insert into workJobs.jobNotes as n (
      jobId,
      userId,
      body
    ) values (
      ${checkedId(jobId, "A note's job")},
      ${checkedId(userId, "A note's author")},
      ${checkedNote(body)}
    )
    returning
      n.id,
      n.createdAt,
      n.jobId,
      n.userId,
      n.body
  `.firstOrThrow();
}

/* The stored job a browser named by an id that passed sentId, for an
   action. See named() for what a caller gets for an id no job has. */
function jobNamed(id: string, action: WorkJobsAction, change: JobChange): JobRow {
  return named(storedJob(id), action, { change }, "job");
}

/* The job saveJob was sent: named fields and no other, with every id in it
   checked. An id that is not the text of a row id throws here, before the
   authorize hook is asked: the NotFoundError of a job for the job's own id,
   and the ValidationError of the field for the others. A new job needs a
   property and a service. A null price is no price. */
function sentJob(input: NewJob): NewJob {
  const id = input.id === undefined ? undefined : sentId(input.id, "job");
  const isNew = id === undefined;

  return {
    id,
    clientId: optionalId(input.clientId, "A job's customer") ?? undefined,
    propertyId: isNew
      ? checkedId(input.propertyId, "A job's property")
      : optionalId(input.propertyId, "A job's property") ?? undefined,
    serviceId: isNew
      ? checkedId(input.serviceId, "A job's service")
      : optionalId(input.serviceId, "A job's service") ?? undefined,
    instructions: input.instructions,
    durationMinutes: input.durationMinutes ?? undefined,
    priceCents: input.priceCents ?? undefined,
  };
}

/**
 * Adds a job, or with an id changes its property, service, instructions,
 * duration and price. A new job is unscheduled: `scheduleJob` gives it a
 * day. It needs the ManageJobs action. The hook is asked about the stored
 * job for a change, and about the stored property and its client for a new
 * job and for a change that moves the job to another property. The job's
 * client is always the property's client, read from the property's row. A
 * priceCents also needs the Bill action, whatever the amount, and so does
 * a change of a stored job's service. With no priceCents, a new job, and a
 * job whose service changes, takes the service's price. A caller without
 * the Bill action gets the job back with a null priceCents.
 *
 * @rpc
 */
export function saveJob(input: NewJob): Job {
  requireUser();

  // Every id the browser sent is read once, here, and a value that is not
  // an id is refused before the hook is asked. Every line below uses these
  // values and never the ones the browser sent.
  const sent = sentJob(input);
  const stored = sent.id === undefined
    ? null
    : jobNamed(sent.id, WorkJobsAction.ManageJobs, JobChange.Edit);
  const change = stored === null ? JobChange.Add : JobChange.Edit;
  let about: About = { change };

  if (stored !== null) {
    about = { ...aboutJob(stored), change };

    authorize(WorkJobsAction.ManageJobs, about);
  }

  const propertyId = sent.propertyId ?? stored?.propertyId ?? "";

  // A new job, and a change that moves a job to another property, is asked
  // about the property the job is written under, read from its row.
  if (stored === null || propertyId !== stored.propertyId) {
    const property = storedProperty(propertyId);

    if (property === null) {
      authorize(WorkJobsAction.ManageJobs, { change });

      throw new ValidationError("Choose a property of this customer.");
    }

    about = { ...about, clientId: property.clientId, propertyId: property.id };

    authorize(WorkJobsAction.ManageJobs, about);
  }

  // A price is the Bill action's. A priceCents needs it whatever the amount
  // is, the stored price included, so the answer tells a caller without
  // Bill nothing about the stored price. A stored job's change of service
  // needs it too, because the job would take the new service's price.
  const reprices = stored !== null
    && sent.serviceId !== undefined
    && sent.serviceId !== stored.serviceId;

  if (sent.priceCents !== undefined || reprices) {
    authorize(WorkJobsAction.Bill, about);
  }

  const saved = recordJob(sent);

  return priced(saved, aboutJob(saved));
}

/* What scheduleJob was sent: named fields and no other, with the crew's id
   checked before the authorize hook is asked. */
function sentSchedule(schedule: JobSchedule): JobSchedule {
  const sent: JobSchedule = {};

  if (schedule.scheduledOn !== undefined) {
    sent.scheduledOn = optionalDay(schedule.scheduledOn, "A job's day") ?? null;
  }

  if (schedule.startMinute !== undefined) {
    sent.startMinute = schedule.startMinute;
  }

  if (schedule.endMinute !== undefined) {
    sent.endMinute = schedule.endMinute;
  }

  if (schedule.crewId !== undefined) {
    sent.crewId = optionalId(schedule.crewId, "A job's crew") ?? null;
  }

  if (schedule.boardRank !== undefined && schedule.boardRank !== null) {
    sent.boardRank = checkedRank(schedule.boardRank);
  }

  return sent;
}

/**
 * Asks the authorize hook whether the current user may move a job: the
 * Schedule action about the stored job, and a second time about the target
 * crew when the move names another crew. For an id no job has the hook is
 * asked with no stored row and a NotFoundError follows. jobId and crewId
 * have passed the id check.
 *
 * @server
 */
export function authorizeMove(jobId: string, crewId: string | null | undefined): void {
  const change = JobChange.Schedule;
  const stored = jobNamed(jobId, WorkJobsAction.Schedule, change);

  authorize(WorkJobsAction.Schedule, { ...aboutJob(stored), change });

  if (crewId === undefined || crewId === null || crewId === stored.crewId) {
    return;
  }

  const crew = storedCrew(crewId);

  if (crew === null) {
    throw new ValidationError("No crew has that id.");
  }

  authorize(WorkJobsAction.Schedule, { ...aboutJob(stored), crewId: crew.id, change });
}

/**
 * Moves a job: its day, its time window, its crew and its place in the
 * crew's day, as recordSchedule does. A field left out keeps its value. It
 * needs the Schedule action, asked about the stored job and a second time
 * about the target crew when the move names another crew. A job that has
 * started, a canceled job and an archived crew are refused. A caller
 * without the Bill action gets the job back with a null priceCents.
 *
 * @rpc
 */
export function scheduleJob(id: string, schedule: JobSchedule): Job {
  requireUser();

  const jobId = sentId(id, "job");
  const sent = sentSchedule(schedule);

  authorizeMove(jobId, sent.crewId);

  const moved = recordSchedule(jobId, sent);

  return priced(moved, aboutJob(moved));
}

/**
 * Cancels a job. It needs the ManageJobs action, asked about the stored
 * job. A finished job, and so an invoiced one, is refused. A caller without
 * the Bill action gets the job back with a null priceCents.
 *
 * @rpc
 */
export function cancelJob(id: string): Job {
  requireUser();

  const change = JobChange.Cancel;
  const stored = jobNamed(sentId(id, "job"), WorkJobsAction.ManageJobs, change);

  authorize(WorkJobsAction.ManageJobs, { ...aboutJob(stored), change });

  const canceled = recordCancel(stored.id);

  return priced(canceled, aboutJob(canceled));
}

/**
 * Starts a job. It needs the Work action, asked about the stored job, so
 * an app can allow it to the members of the job's crew. Two people who
 * start one job at once write once, and both get the started job. A caller
 * without the Bill action gets the job back with a null priceCents.
 *
 * @rpc
 */
export function startJob(id: string): Job {
  requireUser();

  const change = JobChange.Start;
  const stored = jobNamed(sentId(id, "job"), WorkJobsAction.Work, change);

  authorize(WorkJobsAction.Work, { ...aboutJob(stored), change });

  const started = recordStart(stored.id);

  return priced(started, aboutJob(started));
}

/**
 * Finishes a job, with an optional note by the current user. It needs the
 * Work action, asked about the stored job. The app's onFinished hook is
 * called in the same transaction. A caller without the Bill action gets
 * the job back with a null priceCents.
 *
 * @rpc
 */
export function finishJob(id: string, note: string | null = null): Job {
  const userId = requireUser();
  const change = JobChange.Finish;
  const stored = jobNamed(sentId(id, "job"), WorkJobsAction.Work, change);

  authorize(WorkJobsAction.Work, { ...aboutJob(stored), change });

  const finished = recordFinish(stored.id, {
    userId,
    note: typed(note) === null ? null : checkedNote(note),
  });

  return priced(finished, aboutJob(finished));
}

/**
 * Adds a note to a job. The author is the current user. It needs the Work
 * action, asked about the stored job. A canceled job takes no note: the
 * call is refused with a ForbiddenError and nothing is written.
 *
 * @rpc
 */
export function addJobNote(jobId: string, body: string): JobNote {
  const userId = requireUser();
  const change = JobChange.Note;
  const stored = jobNamed(sentId(jobId, "job"), WorkJobsAction.Work, change);

  authorize(WorkJobsAction.Work, { ...aboutJob(stored), change });

  return db.tx(() => {
    // The job's row is locked, so a note and a cancel at once are served
    // one after the other, and the note is refused when the cancel won.
    if (lockJob(stored.id).status === JobStatus.Canceled) {
      throw new ForbiddenError();
    }

    return recordNote(stored.id, userId, body);
  });
}

/**
 * The customers of the jobs the current user's crew has today, each as its
 * id and its name from the app's clients hook. A crew's day calls it when a
 * job joins the day after the page was loaded, to name that job's customer.
 * It takes no argument: the crew is read on the server from the current
 * user, and the day is the server's local day. A canceled job names no
 * customer. A person in no crew gets none. It needs the Read action, asked
 * about that crew.
 *
 * @rpc
 */
export function crewDayClients(): ClientOption[] {
  const userId = requireUser();
  const crew = crewOfUser(userId);

  authorize(WorkJobsAction.Read, { crewId: crew?.id ?? null });

  if (crew === null) {
    return [];
  }

  const served = db.query<{ clientId: string }>`
    select distinct j.clientId
    from workJobs.jobs j
    where
      j.crewId = ${crew.id}
      and j.scheduledOn = ${localDay(new Date())}::date
      and j.status <> ${JobStatus.Canceled}
  `.all();

  if (served.length === 0) {
    return [];
  }

  const ids = new Set(served.map((row) => row.clientId));

  // The id and the name are copied, so no other field of what the app's
  // hook returns is sent to a crew member's browser.
  return clientOptions()
    .filter((client) => ids.has(client.id))
    .map((client) => ({ id: client.id, name: client.name }));
}

/* Makes the transaction the only one that adds a request of this client
   until it ends. The lock is a Postgres advisory lock on the package's
   name and the client's id, so it meets no other package's lock. */
function lockRequests(clientId: string): void {
  db.query`
    select pg_advisory_xact_lock(hashtextextended(${`workJobs.requests:${clientId}`}, 0))
  `;
}

/**
 * Asks for a visit at a property, as a customer does. It needs a signed-in
 * user and the Request action, asked about the stored property and its
 * client, so an app allows it for the customer's own properties only. The
 * hook is asked twice: before the transaction, and again inside it once
 * the transaction holds the lock of the customer's requests, so a hook
 * that counts a customer's requests is not passed by two calls at once. It
 * makes an unscheduled job with the source `request` at the service's
 * price. preferredOn is stored as the day the customer would like and
 * gives the job no day. The note is stored as a note of the job by the
 * current user. The app's onRequested hook is called in the same
 * transaction. A caller without the Bill action gets the job back with a
 * null priceCents.
 *
 * @rpc
 */
export function requestJob(input: JobRequest): Job {
  const userId = requireUser();

  // Both ids are read once, here, and a value that is not an id is refused
  // before the hook is asked.
  const propertyId = checkedId(input.propertyId, "A job's property");
  const serviceId = checkedId(input.serviceId, "A job's service");
  const change = JobChange.Request;
  const property = storedProperty(propertyId);

  if (property === null) {
    authorize(WorkJobsAction.Request, { change });

    throw new ValidationError("Choose a property of this customer.");
  }

  const about: About = {
    clientId: property.clientId,
    propertyId: property.id,
    change,
  };

  authorize(WorkJobsAction.Request, about);

  const preferredOn = optionalDay(input.preferredOn, "The preferred day") ?? null;
  const note = typed(input.note) === null ? null : checkedNote(input.note);

  return db.tx(() => {
    // The requests of one customer are written one after the other, and
    // the hook is asked again once this one has its turn. A hook that
    // counts the customer's requests then counts every request that was
    // written before this one.
    lockRequests(property.clientId);
    authorize(WorkJobsAction.Request, about);

    const job = addJob({
      propertyId: property.id,
      serviceId,
      source: JobSource.Request,
      preferredOn,
    });

    if (note !== null) {
      recordNote(job.id, userId, note);
    }

    reportRequested(job);

    return priced(job, aboutJob(job));
  });
}
