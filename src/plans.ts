import { NotFoundError, Sql, ValidationError, db, sql } from "@elements/app";
import {
  PAGE_LIMIT,
  checkedDay,
  checkedId,
  checkedPrice,
  checkedWindow,
  isId,
  optionalDay,
  optionalId,
  pageOffset,
  rowLimit,
} from "./checks";
import { planColumns } from "./columns";
import { About, authorize, requireUser } from "./configure";
import { storedCrew } from "./crews";
import {
  CrewStatus,
  HORIZON_WEEKS,
  JobSource,
  JobStatus,
  NewPlan,
  Paged,
  Plan,
  PlanRow,
  PlanStatus,
  PropertyStatus,
  ServiceStatus,
  WorkJobsAction,
  addDays,
  localDay,
  planDays,
  weekdayOf,
} from "./models";
import { storedService } from "./price-list";
import { storedProperty } from "./properties";
import { named, priced, sentId } from "./viewer";

/* Which plans a list holds. */
export interface PlanFilter {
  propertyId?: string;
  status?: PlanStatus;
}

/**
 * The plans that pass a filter, each with the names of its property, its
 * service and its crew, its price, and the day of its next visit from
 * `today` on. The plans of a property are together, by the property's name.
 *
 * @server
 */
export function listPlans(
  filter: PlanFilter = {},
  today: string = localDay(new Date()),
): PlanRow[] {
  return db.query<PlanRow>(selectPlans(planFilter(filter), today)).all();
}

/**
 * One page of the plans that pass a filter, in the order listPlans gives
 * them, and how many plans pass the filter. page counts from 1, and a page
 * holds 200 plans at most.
 *
 * @server
 */
export function listPlansPage(
  filter: PlanFilter,
  page: number,
  pageSize: number,
  today: string = localDay(new Date()),
): Paged<PlanRow> {
  const where = planFilter(filter);
  const size = rowLimit(pageSize, PAGE_LIMIT);

  const counted = db.query<{ total: number }>`
    select count(*)::int as total
    from workJobs.plans pl
    where ${where}
  `.firstOrThrow();

  const tail = sql`
    limit ${size}::int
    offset ${pageOffset(page, size)}::bigint
  `;

  return {
    rows: db.query<PlanRow>(selectPlans(where, today, tail)).all(),
    total: counted.total,
  };
}

/* The where clause of a plan filter. */
function planFilter(filter: PlanFilter): Sql {
  const filters: Sql[] = [sql`true`];

  if (filter.propertyId !== undefined) {
    filters.push(sql`pl.propertyId = ${checkedId(filter.propertyId, "A property")}`);
  }

  if (filter.status !== undefined) {
    filters.push(sql`pl.status = ${filter.status}`);
  }

  return sql.join(filters, sql` and `);
}

/* The plans a where clause keeps, each with the names a list shows and the
   day of its next visit from `today` on. tail is a limit. */
function selectPlans(where: Sql, today: string, tail: Sql = sql``): Sql {
  return sql`
    select
      ${planColumns()},
      p.name as propertyName,
      p.addressLine1,
      s.name as serviceName,
      c.name as crewName,
      (
        select min(j.scheduledOn)::text
        from workJobs.jobs j
        where
          j.planId = pl.id
          and j.scheduledOn >= ${checkedDay(today, "Today")}::date
          and j.status <> ${JobStatus.Canceled}
      ) as nextOn
    from workJobs.plans pl
    join workJobs.properties p on p.id = pl.propertyId
    join workJobs.services s on s.id = pl.serviceId
    left join workJobs.crews c on c.id = pl.crewId
    where ${where}
    order by
      lower(p.name),
      pl.createdAt,
      pl.id
    ${tail}
  `;
}

/**
 * The plan with an id, with its price, or null when no plan has the id.
 *
 * @server
 */
export function storedPlan(id: string): Plan | null {
  if (!isId(id)) {
    return null;
  }

  return db.query<Plan>`
    select ${planColumns()}
    from workJobs.plans pl
    join workJobs.properties p on p.id = pl.propertyId
    where pl.id = ${id}
  `.first() ?? null;
}

/**
 * The plan with an id, with its price. It throws a NotFoundError when no
 * plan has the id.
 *
 * @server
 */
export function findPlan(id: string): Plan {
  const plan = storedPlan(id);

  if (plan === null) {
    throw new NotFoundError("No plan has that id.");
  }

  return plan;
}

/* What a plan holds that a person sets. */
interface PlanFacts {
  propertyId: string;
  serviceId: string;
  crewId: string | null;
  everyWeeks: number;
  weekday: number;
  startMinute: number | null;
  endMinute: number | null;
  startsOn: string;
  endsOn: string | null;
  priceCents: number;
}

/* A whole number from low to high, or a ValidationError with a sentence. */
function checkedCount(value: unknown, low: number, high: number, sentence: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < low || value > high) {
    throw new ValidationError(sentence);
  }

  return value;
}

/* The property a new plan is at and the service of a plan, which must be
   stored, and in use when the plan takes them now. */
function checkPlanTakes(facts: PlanFacts, stored: Plan | null): number {
  const property = storedProperty(facts.propertyId);

  if (property === null) {
    throw new ValidationError("No property has that id.");
  }

  if (stored === null && property.status === PropertyStatus.Archived) {
    throw new ValidationError("An archived property takes no new jobs.");
  }

  const service = storedService(facts.serviceId);

  if (service === null) {
    throw new ValidationError("No service has that id.");
  }

  if (stored?.serviceId !== service.id && service.status === ServiceStatus.Archived) {
    throw new ValidationError("An archived service takes no new jobs.");
  }

  if (facts.crewId !== null && facts.crewId !== stored?.crewId) {
    const crew = storedCrew(facts.crewId);

    if (crew === null) {
      throw new ValidationError("No crew has that id.");
    }

    if (crew.status === CrewStatus.Archived) {
      throw new ValidationError("An archived crew takes no jobs.");
    }
  }

  return service.priceCents ?? 0;
}

/* What a plan will hold: the input over the stored row, checked. A stored
   plan keeps its property. A new plan, and a plan whose service changes,
   takes the service's price unless the input gives one. */
function checkedPlan(input: NewPlan, stored: Plan | null): PlanFacts {
  const startsOn = checkedDay(input.startsOn ?? stored?.startsOn, "A plan's first day");
  const endsOn = input.endsOn === undefined
    ? stored?.endsOn ?? null
    : optionalDay(input.endsOn, "A plan's last day") ?? null;
  const window = checkedWindow(
    input.startMinute === undefined ? stored?.startMinute : input.startMinute,
    input.endMinute === undefined ? stored?.endMinute : input.endMinute,
  );

  if (endsOn !== null && endsOn < startsOn) {
    throw new ValidationError("A plan cannot end before it starts.");
  }

  const propertyId = stored === null
    ? checkedId(input.propertyId, "A plan's property")
    : stored.propertyId;
  const crewId = input.crewId === undefined
    ? stored?.crewId ?? null
    : optionalId(input.crewId, "A plan's crew") ?? null;

  const facts: PlanFacts = {
    propertyId,
    serviceId: checkedId(input.serviceId ?? stored?.serviceId, "A plan's service"),
    crewId,
    everyWeeks: checkedCount(
      input.everyWeeks ?? stored?.everyWeeks ?? 1,
      1,
      52,
      "A plan repeats every 1 to 52 weeks.",
    ),
    weekday: checkedCount(
      input.weekday ?? stored?.weekday ?? weekdayOf(startsOn),
      1,
      7,
      "A plan's weekday is a number from 1 for Monday to 7 for Sunday.",
    ),
    startMinute: window.startMinute,
    endMinute: window.endMinute,
    startsOn,
    endsOn,
    priceCents: stored?.priceCents ?? 0,
  };

  const servicePrice = checkPlanTakes(facts, stored);

  if (stored === null || stored.serviceId !== facts.serviceId) {
    facts.priceCents = servicePrice;
  }

  if (input.priceCents !== undefined) {
    facts.priceCents = checkedPrice(input.priceCents);
  }

  return facts;
}

/* Whether what a person set of a plan differs from the stored plan. */
function differs(facts: PlanFacts, stored: Plan): boolean {
  return facts.serviceId !== stored.serviceId
    || facts.crewId !== stored.crewId
    || facts.everyWeeks !== stored.everyWeeks
    || facts.weekday !== stored.weekday
    || facts.startMinute !== stored.startMinute
    || facts.endMinute !== stored.endMinute
    || facts.startsOn !== stored.startsOn
    || facts.endsOn !== stored.endsOn
    || facts.priceCents !== stored.priceCents;
}

/* Takes away a plan's visits after `today` that are still only scheduled,
   and sets the plan to make its jobs again from the day after `today`. A
   visit that was started, finished, canceled or unscheduled stays. So does
   a visit that holds something a person or an invoice put on it: a note, a
   start or an invoice line. Such a job is left as it is, and the plan makes
   no second job for its day. */
function dropComingJobs(planId: string, today: string): void {
  db.query`
    delete from workJobs.jobs j
    where
      j.planId = ${planId}
      and j.status = ${JobStatus.Scheduled}
      and j.scheduledOn > ${today}::date
      and j.startedAt is null
      and j.invoiceLineId is null
      and not exists (
        select 1
        from workJobs.jobNotes n
        where n.jobId = j.id
      )
  `;

  db.query`
    update workJobs.plans pl
    set generatedThroughOn = ${today}::date
    where
      pl.id = ${planId}
      and pl.generatedThroughOn > ${today}::date
  `;
}

/* How many weeks before `today` recordPastVisits goes back at most. */
const PAST_WEEKS = 52;

/* The last day a run on `today` makes jobs through: HORIZON_WEEKS later. */
function horizonOf(today: string): string {
  return addDays(today, HORIZON_WEEKS * 7);
}

/* Makes a plan's jobs from `today` through throughOn, or through
   HORIZON_WEEKS after `today` when throughOn is later, and returns how many
   it made. It starts at the latest of `today`, the plan's first day and the
   day after the last day the plan's jobs were made through, so a run makes
   no job before `today` and at most the jobs of HORIZON_WEEKS, whatever the
   plan's first day and throughOn are. */
function generateForPlan(plan: Plan, today: string, throughOn: string): number {
  const horizon = horizonOf(today);
  const through = throughOn > horizon ? horizon : throughOn;
  let fromOn = plan.generatedThroughOn === null
    ? plan.startsOn
    : addDays(plan.generatedThroughOn, 1);

  if (fromOn < today) {
    fromOn = today;
  }

  if (through < fromOn) {
    return 0;
  }

  const made = insertVisits(plan.id, planDays(plan, fromOn, through));

  db.query`
    update workJobs.plans pl
    set generatedThroughOn = ${through}::date
    where
      pl.id = ${plan.id}
      and (pl.generatedThroughOn is null or pl.generatedThroughOn < ${through}::date)
  `;

  return made;
}

/* Adds a job of a plan on each of the days, and returns how many it added.
   A day that has a job of the plan is skipped. A plan that is not active,
   and one whose property or service is archived, gets none, and a job takes
   the plan's crew only while that crew is in use. */
function insertVisits(planId: string, days: string[]): number {
  let made = 0;

  if (days.length > 0) {
    made = db.query<{ id: string }>`
      insert into workJobs.jobs (
        clientId,
        propertyId,
        serviceId,
        planId,
        source,
        scheduledOn,
        startMinute,
        endMinute,
        durationMinutes,
        crewId,
        boardRank,
        status,
        priceCents
      )
      select
        p.clientId,
        p.id,
        s.id,
        pl.id,
        ${JobSource.Plan},
        visit.visitOn,
        pl.startMinute,
        pl.endMinute,
        s.durationMinutes,
        c.id,
        (
          select coalesce(max(o.boardRank), 0) + 1
          from workJobs.jobs o
          where
            o.scheduledOn = visit.visitOn
            and o.crewId is not distinct from c.id
        ),
        ${JobStatus.Scheduled},
        pl.priceCents
      from workJobs.plans pl
      join workJobs.properties p
        on p.id = pl.propertyId
        and p.status = ${PropertyStatus.Active}
      join workJobs.services s
        on s.id = pl.serviceId
        and s.status = ${ServiceStatus.Active}
      left join workJobs.crews c
        on c.id = pl.crewId
        and c.status = ${CrewStatus.Active}
      cross join (
        select given.visitOn::date as visitOn
        from unnest(${days}::text[]) as given(visitOn)
      ) visit
      where
        pl.id = ${planId}
        and pl.status = ${PlanStatus.Active}
      on conflict do nothing
      returning id
    `.length;
  }

  return made;
}

/**
 * Makes each active plan's jobs from `today` up to a day, and returns how
 * many jobs it made. A throughOn later than 8 weeks after `today` is read
 * as that day, and no job is made before `today`, so one run makes at most
 * 8 weeks of each plan's jobs. A day that already has a job of the plan is
 * skipped, so a second run makes nothing, and each plan records the day its
 * jobs were made through. A paused or ended plan makes none. An app runs it
 * each morning through GenerateJobsJob. `today` is the server's local day,
 * and a test or a seed passes its own.
 *
 * @server
 */
export function generateJobs(throughOn: string, today: string = localDay(new Date())): number {
  const day = checkedDay(today, "Today");
  const horizon = horizonOf(day);
  const asked = checkedDay(throughOn, "The last day");
  const through = asked > horizon ? horizon : asked;

  const plans = db.query<Plan>`
    select ${planColumns()}
    from workJobs.plans pl
    join workJobs.properties p on p.id = pl.propertyId
    where
      pl.status = ${PlanStatus.Active}
      and pl.startsOn <= ${through}::date
      and (pl.generatedThroughOn is null or pl.generatedThroughOn < ${through}::date)
    order by pl.id
  `.all();

  let made = 0;

  for (const plan of plans) {
    made += db.tx(() => generateForPlan(plan, day, through));
  }

  return made;
}

/**
 * Makes a plan's visits on its days before `today`, for sample data: a
 * seed or a demo calls it after recordPlan, so a new app has finished work
 * to show. It is not for a plan a person saves: saving a plan makes no
 * visit before today. The visits run from the plan's first day, or from 52
 * weeks before `today` when the plan started earlier, through the day
 * before `today`. A day that has a job of the plan is skipped. It returns
 * how many visits it made, and it has no access check.
 *
 * @server
 */
export function recordPastVisits(planId: string, today: string = localDay(new Date())): number {
  const day = checkedDay(today, "Today");

  return db.tx(() => {
    const plan = findPlan(planId);
    const earliest = addDays(day, -7 * PAST_WEEKS);
    const fromOn = plan.startsOn < earliest ? earliest : plan.startsOn;

    return insertVisits(plan.id, planDays(plan, fromOn, addDays(day, -1)));
  });
}

/**
 * Adds a plan, or with an id changes it, with no access check, and makes
 * its jobs for the next 8 weeks from `today`: no job before `today`,
 * whatever the plan's first day is. An app calls it from a seed or its own
 * code. A stored plan keeps its property, and in a change a
 * field left out keeps its value. A change to a stored plan takes away the
 * plan's visits after `today` that are still only scheduled and makes them
 * again as the plan now says. newId is the id a new plan gets, and null
 * lets the database give one. The plan is returned with its price.
 *
 * @server
 */
export function recordPlan(
  input: NewPlan,
  today: string = localDay(new Date()),
  newId: string | null = null,
): Plan {
  const day = checkedDay(today, "Today");

  return db.tx(() => {
    const stored = input.id === undefined ? null : findPlan(input.id);
    const facts = checkedPlan(input, stored);
    let id = stored?.id ?? "";

    if (stored === null) {
      id = db.query<{ id: string }>`
        insert into workJobs.plans (
          id,
          propertyId,
          serviceId,
          crewId,
          everyWeeks,
          weekday,
          startMinute,
          endMinute,
          startsOn,
          endsOn,
          priceCents
        ) values (
          coalesce(${newId}::uuid, uuidGenerateV7()),
          ${facts.propertyId},
          ${facts.serviceId},
          ${facts.crewId}::uuid,
          ${facts.everyWeeks}::int,
          ${facts.weekday}::int,
          ${facts.startMinute}::int,
          ${facts.endMinute}::int,
          ${facts.startsOn}::date,
          ${facts.endsOn}::date,
          ${facts.priceCents}::bigint
        )
        returning id
      `.firstOrThrow().id;
    } else if (differs(facts, stored)) {
      db.query`
        update workJobs.plans pl
        set
          serviceId = ${facts.serviceId},
          crewId = ${facts.crewId}::uuid,
          everyWeeks = ${facts.everyWeeks}::int,
          weekday = ${facts.weekday}::int,
          startMinute = ${facts.startMinute}::int,
          endMinute = ${facts.endMinute}::int,
          startsOn = ${facts.startsOn}::date,
          endsOn = ${facts.endsOn}::date,
          priceCents = ${facts.priceCents}::bigint
        where pl.id = ${stored.id}
      `;

      dropComingJobs(stored.id, day);
    }

    generateForPlan(findPlan(id), day, horizonOf(day));

    return findPlan(id);
  });
}

/**
 * Sets a plan's status with no access check. A plan that is paused or
 * ended loses its visits after `today` that are still only scheduled. A
 * plan that is made active again gets its jobs for the next 8 weeks from
 * `today`. The plan is returned with its price.
 *
 * @server
 */
export function recordPlanStatus(
  id: string,
  status: PlanStatus,
  today: string = localDay(new Date()),
): Plan {
  const day = checkedDay(today, "Today");

  if (!Object.values(PlanStatus).includes(status)) {
    throw new ValidationError("A plan is active, paused or ended.");
  }

  return db.tx(() => {
    const stored = findPlan(id);

    db.query`
      update workJobs.plans pl
      set status = ${status}
      where pl.id = ${stored.id}
    `;

    if (status === PlanStatus.Active) {
      // A plan that makes jobs again makes none for the days it was off.
      db.query`
        update workJobs.plans pl
        set generatedThroughOn = ${day}::date
        where
          pl.id = ${stored.id}
          and pl.generatedThroughOn < ${day}::date
      `;

      generateForPlan(findPlan(stored.id), day, horizonOf(day));
    } else {
      dropComingJobs(stored.id, day);
    }

    return findPlan(stored.id);
  });
}

/* What a request about a plan at a property is about. */
function aboutPlan(clientId: string, propertyId: string, crewId: string | null): About {
  return { clientId, propertyId, crewId };
}

/**
 * Adds a recurring plan, or with an id changes it, and makes the plan's
 * jobs for the next 8 weeks, as recordPlan does. It needs the ManagePlans
 * action, asked about the plan's stored property and that property's
 * client. A priceCents also needs the Bill action, whatever the amount,
 * and so does a change of a stored plan's service. With no priceCents, a
 * new plan, and a plan whose service changes, takes the service's price. A
 * caller without the Bill action gets the plan back with a null priceCents.
 *
 * @rpc
 */
export function savePlan(input: NewPlan): Plan {
  requireUser();

  // Every id the browser sent is read once, here, and a value that is not
  // an id is refused before the hook is asked. Every line below uses these
  // values and never the ones the browser sent.
  const id = input.id === undefined ? undefined : sentId(input.id, "plan");
  const sentPropertyId = id === undefined
    ? checkedId(input.propertyId, "A plan's property")
    : optionalId(input.propertyId, "A plan's property") ?? undefined;
  const serviceId = id === undefined
    ? checkedId(input.serviceId, "A plan's service")
    : optionalId(input.serviceId, "A plan's service") ?? undefined;
  const crewId = optionalId(input.crewId, "A plan's crew");
  const stored = id === undefined
    ? null
    : named(storedPlan(id), WorkJobsAction.ManagePlans, {}, "plan");
  const property = storedProperty(stored?.propertyId ?? sentPropertyId ?? "");

  if (property === null) {
    authorize(WorkJobsAction.ManagePlans);

    throw new ValidationError("No property has that id.");
  }

  const about = aboutPlan(property.clientId, property.id, stored?.crewId ?? null);

  authorize(WorkJobsAction.ManagePlans, about);

  const priceCents = input.priceCents ?? undefined;

  // A price is the Bill action's. A priceCents needs it whatever the amount
  // is, the stored price included, so the answer tells a caller without
  // Bill nothing about the stored price. A stored plan's change of service
  // needs it too, because the plan would take the new service's price.
  const reprices = stored !== null && serviceId !== undefined && serviceId !== stored.serviceId;

  if (priceCents !== undefined || reprices) {
    authorize(WorkJobsAction.Bill, about);
  }

  // Named fields of what the browser sent, and no other.
  const saved = recordPlan({
    id: stored?.id,
    propertyId: property.id,
    serviceId,
    crewId,
    everyWeeks: input.everyWeeks ?? undefined,
    weekday: input.weekday ?? undefined,
    startMinute: input.startMinute,
    endMinute: input.endMinute,
    startsOn: input.startsOn ?? undefined,
    endsOn: input.endsOn,
    priceCents,
  });

  return priced(saved, about);
}

/**
 * Pauses, resumes or ends a plan, as recordPlanStatus does. It needs the
 * ManagePlans action, asked about the plan's stored property and that
 * property's client. A caller without the Bill action gets the plan back
 * with a null priceCents.
 *
 * @rpc
 */
export function setPlanStatus(id: string, status: PlanStatus): Plan {
  requireUser();

  const stored = named(storedPlan(sentId(id, "plan")), WorkJobsAction.ManagePlans, {}, "plan");
  const about = aboutPlan(stored.clientId, stored.propertyId, stored.crewId);

  authorize(WorkJobsAction.ManagePlans, about);

  return priced(recordPlanStatus(stored.id, status), about);
}
