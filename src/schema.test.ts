import { test, assert, equal, throws, db } from "@elements/app";
import { findCrew, recordCrew, recordCrewMembers } from "./crews";
import { findJob, listJobNotes, recordCancel, recordFinish, recordNote, recordStart } from "./jobs";
import {
  CrewStatus,
  JOB_STATUSES,
  Job,
  JobSource,
  JobStatus,
  PlanStatus,
  PropertyStatus,
  ServiceStatus,
} from "./models";
import { findPlan, recordPlan, recordPlanStatus } from "./plans";
import { findService, recordService } from "./price-list";
import { findProperty, recordProperty } from "./properties";
import {
  ADA,
  Ground,
  HARBOR,
  LINE_ONE,
  LINE_TWO,
  NORTHWIND,
  crew,
  ground,
  job,
  person,
  property,
  service,
  setUp,
  unique,
} from "./test-data";

/* Each test writes rows with SQL the functions would refuse, so what is
   checked is the database's own constraint or trigger. */

const DAY = "2031-04-07";

function refused(write: () => unknown, named: string): void {
  const err = throws(write);

  assert(String(err.message).includes(named), `expected ${named}, got ${err}`);
}

/* A job in a status, reached the way a job gets there. */
function inStatus(made: Ground, status: JobStatus): Job {
  if (status === JobStatus.Unscheduled) {
    return job(made);
  }

  const scheduled = job(made, { scheduledOn: DAY, crewId: made.crew.id });

  if (status === JobStatus.Scheduled) {
    return scheduled;
  }

  if (status === JobStatus.Canceled) {
    return recordCancel(scheduled.id);
  }

  const started = recordStart(scheduled.id);

  return status === JobStatus.InProgress ? started : recordFinish(started.id);
}

/* Sets a job's status with SQL, with every column the check constraints
   ask of that status, so only the trigger decides. */
function setStatus(made: Ground, id: string, status: JobStatus): void {
  db.query`
    update workJobs.jobs
    set
      status = ${status},
      scheduledOn = case when ${status} = 'unscheduled' then null else ${DAY}::date end,
      crewId = ${made.crew.id},
      startedAt = now(),
      finishedAt = case when ${status} = 'done' then now() end,
      canceledAt = case when ${status} = 'canceled' then now() end
    where id = ${id}
  `;
}

/*
 * Each column that holds one of a list of values: the column, its check
 * constraint under the name Postgres stores, which is the migration's name
 * in snake_case, and the TypeScript enum that is the list.
 */
const VALUE_COLUMNS = [
  {
    column: "workJobs.services.status",
    constraint: "services_status_check",
    values: Object.values(ServiceStatus) as string[],
  },
  {
    column: "workJobs.properties.status",
    constraint: "properties_status_check",
    values: Object.values(PropertyStatus) as string[],
  },
  {
    column: "workJobs.crews.status",
    constraint: "crews_status_check",
    values: Object.values(CrewStatus) as string[],
  },
  {
    column: "workJobs.plans.status",
    constraint: "plans_status_check",
    values: Object.values(PlanStatus) as string[],
  },
  {
    column: "workJobs.jobs.source",
    constraint: "jobs_source_check",
    values: Object.values(JobSource) as string[],
  },
  {
    column: "workJobs.jobs.status",
    constraint: "jobs_status_check",
    values: Object.values(JobStatus) as string[],
  },
];

/*
 * The values each check constraint of the package's tables allows, by the
 * constraint's stored name, in the order the migration lists them. The
 * tables are named in the query, because Elements converts a name written
 * in the SQL and passes a ${} value as it is.
 */
function allowedValues(): Record<string, string[]> {
  const rows = db.query<{ name: string; definition: string }>`
    select
      held.conname as name,
      pg_get_constraintdef(held.oid) as definition
    from pg_constraint as held
    where
      held.contype = 'c'
      and held.conrelid in (
        'workJobs.services'::regclass,
        'workJobs.properties'::regclass,
        'workJobs.crews'::regclass,
        'workJobs.plans'::regclass,
        'workJobs.jobs'::regclass
      )
  `.all();

  const allowed: Record<string, string[]> = {};

  for (const row of rows) {
    allowed[row.name] = [...row.definition.matchAll(/'((?:[^']|'')*)'::text/g)].map((found) => found[1]);
  }

  return allowed;
}

test("schema", () => {
  test("each check constraint allows exactly the values of its TypeScript enum", () => {
    const constraints = allowedValues();

    for (const each of VALUE_COLUMNS) {
      const allowed = constraints[each.constraint] ?? [];
      const where = `${each.column} (${each.constraint})`;

      for (const value of each.values) {
        equal(allowed.includes(value), true, `${where} does not allow "${value}", a value of the enum`);
      }

      for (const value of allowed) {
        equal(each.values.includes(value), true, `${where} allows "${value}", which the enum does not have`);
      }

      equal(allowed, each.values, `${where} lists its values in another order than the enum`);
    }
  });

  test("every status of a service, a property, a crew and a plan is stored and read back as its enum member", () => {
    setUp();

    const made = ground();

    for (const status of Object.values(ServiceStatus)) {
      equal(findService(recordService({ name: unique("Edging"), durationMinutes: 30, status }).id).status, status);
    }

    for (const status of Object.values(PropertyStatus)) {
      const saved = recordProperty({ clientId: HARBOR.id, name: "Yard", addressLine1: "1 Quay Street", status });

      equal(findProperty(saved.id).status, status);
    }

    for (const status of Object.values(CrewStatus)) {
      equal(findCrew(recordCrew({ name: unique("East"), status }).id).status, status);
    }

    const plan = recordPlan({ propertyId: made.property.id, serviceId: made.service.id, startsOn: DAY });

    for (const status of [PlanStatus.Paused, PlanStatus.Ended, PlanStatus.Active]) {
      recordPlanStatus(plan.id, status);
      equal(findPlan(plan.id).status, status);
    }
  });

  test("every status and source of a job is stored and read back as its enum member", () => {
    setUp();

    const made = ground();

    for (const status of JOB_STATUSES) {
      equal(findJob(inStatus(made, status).id).status, status);
    }

    equal(Object.values(JobStatus), JOB_STATUSES);

    for (const source of Object.values(JobSource)) {
      equal(findJob(job(made, { source }).id).source, source);
    }
  });

  test("a value outside a list is refused by the database", () => {
    setUp();

    const made = ground();
    const visit = job(made);
    const plan = recordPlan({ propertyId: made.property.id, serviceId: made.service.id, startsOn: DAY });

    refused(() => db.query`update workJobs.services set status = 'retired' where id = ${made.service.id}`, "services_status_check");
    refused(() => db.query`update workJobs.properties set status = 'sold' where id = ${made.property.id}`, "properties_status_check");
    refused(() => db.query`update workJobs.crews set status = 'away' where id = ${made.crew.id}`, "crews_status_check");
    refused(() => db.query`update workJobs.plans set status = 'stopped' where id = ${plan.id}`, "plans_status_check");
    // A change of a stored job's status meets the trigger first, so the
    // check constraint is shown with a new row.
    refused(() => db.query`
      insert into workJobs.jobs (
        clientId,
        propertyId,
        serviceId,
        durationMinutes,
        priceCents,
        status
      ) values (
        ${made.property.clientId},
        ${made.property.id},
        ${made.service.id},
        30,
        0,
        'requested'
      )
    `, "jobs_status_check");

    refused(() => db.query`update workJobs.jobs set status = 'requested' where id = ${visit.id}`, "cannot go from");
    refused(() => db.query`update workJobs.jobs set source = 'phone' where id = ${visit.id}`, "jobs_source_check");
  });

  test("a service needs a name, one of a name, a description that is null or text, a price and a duration", () => {
    setUp();

    const mowing = service("Mowing");

    refused(() => db.query`update workJobs.services set name = '  ' where id = ${mowing.id}`, "services_name_given");
    refused(() => db.query`update workJobs.services set description = '' where id = ${mowing.id}`, "services_description_given");
    refused(() => db.query`update workJobs.services set priceCents = -1 where id = ${mowing.id}`, "services_price");
    refused(() => db.query`update workJobs.services set durationMinutes = 0 where id = ${mowing.id}`, "services_duration");

    refused(() => db.query`
      insert into workJobs.services (
        name,
        durationMinutes
      ) values (
        ${mowing.name.toUpperCase()},
        30
      )
    `, "services_name");
  });

  test("a property needs a name and an address, and its other text is null or text", () => {
    setUp();

    const office = property();

    refused(() => db.query`update workJobs.properties set name = '' where id = ${office.id}`, "properties_name_given");
    refused(() => db.query`update workJobs.properties set addressLine1 = ' ' where id = ${office.id}`, "properties_address_given");

    const empties = [
      () => db.query`update workJobs.properties set addressLine2 = '' where id = ${office.id}`,
      () => db.query`update workJobs.properties set city = '' where id = ${office.id}`,
      () => db.query`update workJobs.properties set region = '' where id = ${office.id}`,
      () => db.query`update workJobs.properties set postalCode = '' where id = ${office.id}`,
      () => db.query`update workJobs.properties set country = '' where id = ${office.id}`,
      () => db.query`update workJobs.properties set accessNote = '' where id = ${office.id}`,
    ];

    for (const empty of empties) {
      refused(empty, "given");
    }
  });

  test("a crew needs a name and one of a name, a person is in one crew, and a crew's members go with it", () => {
    setUp();

    const lead = person();
    const mate = person();
    const north = crew("North", [lead]);
    const south = crew("South");

    refused(() => db.query`update workJobs.crews set name = '' where id = ${north.id}`, "crews_name_given");
    refused(() => db.query`update workJobs.crews set name = ${north.name.toLowerCase()} where id = ${south.id}`, "crews_name");

    refused(() => db.query`
      insert into workJobs.crewMembers (
        crewId,
        userId
      ) values (
        ${south.id},
        ${lead}
      )
    `, "crew_members_user_id");

    recordCrewMembers(south.id, [mate]);

    db.query`
      delete from workJobs.crews
      where id = ${south.id}
    `;

    equal(db.query`select 1 from workJobs.crewMembers where userId = ${mate}`.length, 0);
  });

  test("a plan repeats every 1 to 52 weeks on a weekday from 1 to 7, in a whole window, and does not end before it starts", () => {
    setUp();

    const made = ground();
    const plan = recordPlan({ propertyId: made.property.id, serviceId: made.service.id, startsOn: DAY });

    for (const weeks of [0, 53]) {
      refused(() => db.query`update workJobs.plans set everyWeeks = ${weeks} where id = ${plan.id}`, "plans_every_weeks");
    }

    for (const weekday of [0, 8]) {
      refused(() => db.query`update workJobs.plans set weekday = ${weekday} where id = ${plan.id}`, "plans_weekday");
    }

    refused(() => db.query`update workJobs.plans set startMinute = 480 where id = ${plan.id}`, "plans_window_whole");
    refused(() => db.query`update workJobs.plans set startMinute = 600, endMinute = 600 where id = ${plan.id}`, "plans_window");
    refused(() => db.query`update workJobs.plans set startMinute = -1, endMinute = 600 where id = ${plan.id}`, "plans_window");
    refused(() => db.query`update workJobs.plans set startMinute = 600, endMinute = 1441 where id = ${plan.id}`, "plans_window");
    refused(() => db.query`update workJobs.plans set endsOn = '2031-04-06' where id = ${plan.id}`, "plans_days");
    refused(() => db.query`update workJobs.plans set priceCents = -1 where id = ${plan.id}`, "plans_price");
  });

  test("a property, a service and a crew that a plan or a job has cannot be deleted", () => {
    setUp();

    const made = ground();
    const other = ground();

    recordPlan({ propertyId: made.property.id, serviceId: made.service.id, crewId: made.crew.id, startsOn: DAY });
    job(other, { scheduledOn: DAY, crewId: other.crew.id });

    refused(() => db.query`delete from workJobs.properties where id = ${made.property.id}`, "foreign key");
    refused(() => db.query`delete from workJobs.services where id = ${made.service.id}`, "foreign key");
    refused(() => db.query`delete from workJobs.crews where id = ${made.crew.id}`, "foreign key");
    refused(() => db.query`delete from workJobs.properties where id = ${other.property.id}`, "jobs_property");
    refused(() => db.query`delete from workJobs.services where id = ${other.service.id}`, "foreign key");
    refused(() => db.query`delete from workJobs.crews where id = ${other.crew.id}`, "foreign key");
  });

  test("a job's property must be a property of the job's client", () => {
    setUp();

    const made = ground();
    const visit = job(made);

    refused(() => db.query`
      insert into workJobs.jobs (
        clientId,
        propertyId,
        serviceId,
        durationMinutes,
        priceCents
      ) values (
        ${NORTHWIND.id},
        ${made.property.id},
        ${made.service.id},
        30,
        0
      )
    `, "jobs_property");

    refused(() => db.query`update workJobs.jobs set clientId = ${NORTHWIND.id} where id = ${visit.id}`, "jobs_property");
  });

  test("a job's window is whole and ends after it starts, and its duration, price, instructions and number are held", () => {
    setUp();

    const made = ground();
    const visit = job(made);
    const other = job(made);

    refused(() => db.query`update workJobs.jobs set endMinute = 600 where id = ${visit.id}`, "jobs_window_whole");
    refused(() => db.query`update workJobs.jobs set startMinute = 600, endMinute = 540 where id = ${visit.id}`, "jobs_window");
    refused(() => db.query`update workJobs.jobs set startMinute = -5, endMinute = 540 where id = ${visit.id}`, "jobs_window");
    refused(() => db.query`update workJobs.jobs set startMinute = 600, endMinute = 1500 where id = ${visit.id}`, "jobs_window");
    refused(() => db.query`update workJobs.jobs set durationMinutes = 0 where id = ${visit.id}`, "jobs_duration");
    refused(() => db.query`update workJobs.jobs set priceCents = -1 where id = ${visit.id}`, "jobs_price");
    refused(() => db.query`update workJobs.jobs set instructions = '' where id = ${visit.id}`, "jobs_instructions_given");
    refused(() => db.query`update workJobs.jobs set number = ${other.number} where id = ${visit.id}`, "jobs_number");
    assert(other.number > visit.number, "a number comes from the sequence");
  });

  test("an unscheduled job has no day, and a scheduled, started or finished job has one", () => {
    setUp();

    const made = ground();
    const queued = inStatus(made, JobStatus.Unscheduled);
    const scheduled = inStatus(made, JobStatus.Scheduled);
    const started = inStatus(made, JobStatus.InProgress);
    const done = inStatus(made, JobStatus.Done);

    refused(() => db.query`update workJobs.jobs set scheduledOn = ${DAY} where id = ${queued.id}`, "jobs_unscheduled_no_day");

    for (const each of [scheduled, started, done]) {
      refused(() => db.query`update workJobs.jobs set scheduledOn = null where id = ${each.id}`, "jobs_scheduled_day");
    }
  });

  test("a started or finished job has a crew and a startedAt", () => {
    setUp();

    const made = ground();
    const scheduled = inStatus(made, JobStatus.Scheduled);
    const started = inStatus(made, JobStatus.InProgress);
    const done = inStatus(made, JobStatus.Done);

    refused(() => db.query`update workJobs.jobs set status = 'inProgress' where id = ${scheduled.id}`, "jobs_started_crew");

    for (const each of [started, done]) {
      refused(() => db.query`update workJobs.jobs set crewId = null where id = ${each.id}`, "jobs_started_crew");
      refused(() => db.query`update workJobs.jobs set startedAt = null where id = ${each.id}`, "jobs_started_crew");
    }
  });

  test("a job has a finishedAt exactly when it is done, and a canceledAt exactly when it is canceled", () => {
    setUp();

    const made = ground();
    const started = inStatus(made, JobStatus.InProgress);
    const done = inStatus(made, JobStatus.Done);
    const canceled = inStatus(made, JobStatus.Canceled);

    refused(() => db.query`update workJobs.jobs set status = 'done' where id = ${started.id}`, "jobs_finished");
    refused(() => db.query`update workJobs.jobs set finishedAt = now() where id = ${started.id}`, "jobs_finished");
    refused(() => db.query`update workJobs.jobs set finishedAt = null where id = ${done.id}`, "jobs_finished");
    refused(() => db.query`update workJobs.jobs set status = 'canceled' where id = ${started.id}`, "jobs_canceled");
    refused(() => db.query`update workJobs.jobs set canceledAt = now() where id = ${started.id}`, "jobs_canceled");
    refused(() => db.query`update workJobs.jobs set canceledAt = null where id = ${canceled.id}`, "jobs_canceled");
  });

  test("only a finished job is invoiced", () => {
    setUp();

    const made = ground();

    for (const status of [JobStatus.Unscheduled, JobStatus.Scheduled, JobStatus.InProgress, JobStatus.Canceled]) {
      const visit = inStatus(made, status);

      refused(() => db.query`update workJobs.jobs set invoiceLineId = ${LINE_ONE} where id = ${visit.id}`, "jobs_invoiced_done");
    }

    const done = inStatus(made, JobStatus.Done);

    db.query`update workJobs.jobs set invoiceLineId = ${LINE_ONE} where id = ${done.id}`;
    equal(findJob(done.id).invoiceLineId, LINE_ONE);
  });

  test("a plan has one job for a day", () => {
    setUp();

    const made = ground();
    const plan = recordPlan(
      { propertyId: made.property.id, serviceId: made.service.id, startsOn: DAY, endsOn: DAY },
      "2031-04-01",
    );
    const visit = job(made, { scheduledOn: "2031-04-08" });

    equal(db.query`select 1 from workJobs.jobs where planId = ${plan.id} and scheduledOn = ${DAY}`.length, 1);

    refused(() => db.query`
      update workJobs.jobs
      set
        planId = ${plan.id},
        scheduledOn = ${DAY}
      where id = ${visit.id}
    `, "jobs_plan_id_scheduled_on");

    // Two single jobs share a day.
    job(made, { scheduledOn: "2031-04-08" });
  });

  test("a job's status moves only forward, to canceled before it is done, and from scheduled back to unscheduled", () => {
    setUp();

    const made = ground();

    const moves: Record<JobStatus, JobStatus[]> = {
      [JobStatus.Unscheduled]: [JobStatus.Scheduled, JobStatus.Canceled],
      [JobStatus.Scheduled]: [JobStatus.Unscheduled, JobStatus.InProgress, JobStatus.Canceled],
      [JobStatus.InProgress]: [JobStatus.Done, JobStatus.Canceled],
      [JobStatus.Done]: [],
      [JobStatus.Canceled]: [],
    };

    for (const from of JOB_STATUSES) {
      for (const to of JOB_STATUSES) {
        if (from === to) {
          continue;
        }

        const visit = inStatus(made, from);

        if (moves[from].includes(to)) {
          setStatus(made, visit.id, to);
          equal([from, findJob(visit.id).status], [from, to]);
        } else {
          refused(() => setStatus(made, visit.id, to), `A job cannot go from ${from} to ${to}.`);
          equal([to, findJob(visit.id).status], [to, from]);
        }
      }
    }
  });

  test("an invoiced job keeps its client and its price, and moves to no other invoice line", () => {
    setUp();

    const made = ground();
    const elsewhere = property(NORTHWIND.id, "Depot");
    const done = inStatus(made, JobStatus.Done);

    db.query`update workJobs.jobs set invoiceLineId = ${LINE_ONE} where id = ${done.id}`;

    refused(() => db.query`update workJobs.jobs set priceCents = 1 where id = ${done.id}`, "keeps its client and its price");

    refused(() => db.query`
      update workJobs.jobs
      set
        clientId = ${NORTHWIND.id},
        propertyId = ${elsewhere.id}
      where id = ${done.id}
    `, "keeps its client and its price");

    refused(() => db.query`update workJobs.jobs set invoiceLineId = ${LINE_TWO} where id = ${done.id}`, "cannot move to another invoice line");

    refused(() => db.query`
      update workJobs.jobs
      set
        invoiceLineId = null,
        priceCents = 1
      where id = ${done.id}
    `, "keeps its client and its price");

    // Its instructions can change, and a released job can change its price.
    db.query`update workJobs.jobs set instructions = 'Corrected' where id = ${done.id}`;
    db.query`update workJobs.jobs set invoiceLineId = null where id = ${done.id}`;
    db.query`update workJobs.jobs set priceCents = 1 where id = ${done.id}`;

    equal([findJob(done.id).priceCents, findJob(done.id).invoiceLineId], [1, null]);
  });

  test("a note is from 1 to 4000 characters, and a job's notes go with it", () => {
    setUp();

    const made = ground();
    const visit = job(made);
    const note = recordNote(visit.id, ADA.id, "Gate was open.");

    refused(() => db.query`update workJobs.jobNotes set body = '   ' where id = ${note.id}`, "job_notes_body");
    refused(() => db.query`update workJobs.jobNotes set body = ${"x".repeat(4001)} where id = ${note.id}`, "job_notes_body");

    db.query`update workJobs.jobNotes set body = ${"x".repeat(4000)} where id = ${note.id}`;
    equal(listJobNotes(visit.id).length, 1);

    db.query`
      delete from workJobs.jobs
      where id = ${visit.id}
    `;

    equal(db.query`select 1 from workJobs.jobNotes where id = ${note.id}`.length, 0);
  });

  test("updatedAt moves when a row is changed", () => {
    setUp();

    const made = ground();
    const visit = job(made);

    db.query`
      update workJobs.jobs
      set
        instructions = 'Use the side gate',
        updatedAt = '2020-01-01'
      where id = ${visit.id}
    `;

    assert(findJob(visit.id).updatedAt.getFullYear() >= 2026, "the trigger set updatedAt");
  });
});
