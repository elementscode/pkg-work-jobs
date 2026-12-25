import { ForbiddenError, ValidationError, db, isDeployMachine } from "@elements/app";
import { isId } from "./checks";
import { listCrews, recordCrew, recordCrewMembers } from "./crews";
import { addJob, recordCancel, recordFinish, recordStart } from "./jobs";
import {
  CrewStatus,
  JobSource,
  JobStatus,
  ServiceStatus,
  addDays,
  isDay,
  localDay,
  weekStart,
} from "./models";
import { recordPastVisits, recordPlan } from "./plans";
import { listServices, recordService } from "./price-list";
import { recordProperty } from "./properties";

/**
 * What the sample data is made from. Every day is counted from `today`, so
 * the board looks current whenever it is written.
 */
export interface SampleOptions {
  /** The ids of the app's clients, the first 200 read. Each gets a property, and every fourth a second one. */
  clientIds: string[];

  /** The user ids of the people who do the work. They are put in the two sample crews in turn. */
  userIds?: string[];

  /** The day the data is written for, such as "2026-12-24". With none, the server's local day. */
  today?: string;
}

/** How many rows a call wrote. Each is 0 on a second call. */
export interface SampleCounts {
  services: number;
  crews: number;
  properties: number;
  plans: number;

  /** Every job written: the visits of the plans and the single jobs. */
  jobs: number;

  /** How many of the jobs were finished, started and canceled. */
  done: number;
  inProgress: number;
  canceled: number;
}

/* An invented price list for a lawn and landscape business. */
const SERVICES = [
  {
    name: "Lawn mowing",
    description: "Mow, edge and clear the walks.",
    priceCents: 6500,
    durationMinutes: 45,
  },
  {
    name: "Hedge trimming",
    description: "Trim and shape the hedges and haul the cuttings.",
    priceCents: 12000,
    durationMinutes: 90,
  },
  {
    name: "Leaf cleanup",
    description: "Rake and remove the leaves from lawn and beds.",
    priceCents: 18000,
    durationMinutes: 120,
  },
  {
    name: "Fertilizing",
    description: "One application for the season.",
    priceCents: 9500,
    durationMinutes: 30,
  },
  {
    name: "Mulch and beds",
    description: "Weed the beds and lay fresh mulch.",
    priceCents: 24000,
    durationMinutes: 180,
  },
  {
    name: "Irrigation check",
    description: "Run each zone and adjust the heads.",
    priceCents: 8500,
    durationMinutes: 60,
  },
];

/* A visit of a sample plan, as `advance` reads it. */
interface Visit {
  id: string;
  scheduledOn: string;
  startMinute: number | null;
  durationMinutes: number;
}

const CREWS = ["North crew", "South crew"];

/* Invented addresses. None is a real place. */
const STREETS = [
  "14 Alder Lane",
  "208 Birchwood Drive",
  "37 Cedar Hollow Road",
  "5 Dogwood Court",
  "121 Elm Park Way",
  "66 Fernbrook Terrace",
  "9 Granite Ridge Road",
  "450 Hazel Street",
  "18 Ironwood Close",
  "73 Juniper Lane",
  "302 Lakeshore Drive",
  "27 Maple Court",
  "88 Old Mill Road",
  "11 Pinecrest Avenue",
  "240 Quarry Road",
  "59 Saltmarsh Way",
];

const TOWNS = ["Maple Hollow", "Riverbend", "Oak Glen", "Stonebridge"];

const ACCESS = [
  "Gate code 2468.",
  null,
  "A dog is in the yard. Close the gate.",
  null,
  "Park on the street, not in the drive.",
  "The side gate sticks. Lift and push.",
  null,
];

const INSTRUCTIONS = [
  null,
  "Bag the clippings.",
  null,
  "Skip the bed by the back fence.",
  null,
  "Mind the new sod by the walk.",
];

/* The windows a plan's visits are in: early, late morning, afternoon. */
const WINDOWS = [
  { startMinute: 480, endMinute: 600 },
  { startMinute: 600, endMinute: 720 },
  { startMinute: 780, endMinute: 900 },
];

/* How many weeks back the sample plans start. */
const WEEKS_BACK = 6;

/* How many clients the sample data is written for at most: the first ones. */
const SAMPLE_CLIENTS = 200;

/* The fixed id of a sample row: kind is 1 for a property, 2 for a plan and
   3 for a single job. A second run finds the row by it. */
function sampleId(kind: number, n: number): string {
  return `5a3b1e5a-000${kind}-4000-8000-${n.toString(16).padStart(12, "0")}`;
}

/* The ids among `ids` that a table already has a row for. */
function have(table: "properties" | "plans" | "jobs", ids: string[]): Set<string> {
  const stored = db.query<{ id: string }>`
    select p.id
    from workJobs.properties p
    where
      ${table} = 'properties'
      and p.id = any(${ids}::uuid[])
    union all
    select pl.id
    from workJobs.plans pl
    where
      ${table} = 'plans'
      and pl.id = any(${ids}::uuid[])
    union all
    select j.id
    from workJobs.jobs j
    where
      ${table} = 'jobs'
      and j.id = any(${ids}::uuid[])
  `.all();

  return new Set(stored.map((row) => row.id));
}

/* Writes the services of the sample price list a business does not have
   yet, and returns the id of each service in use, by its name. */
function sampleServices(counts: SampleCounts): Map<string, string> {
  const stored = listServices();

  for (const service of SERVICES) {
    if (!stored.some((each) => each.name.toLowerCase() === service.name.toLowerCase())) {
      stored.push(recordService(service));
      counts.services += 1;
    }
  }

  const ids = new Map<string, string>();

  for (const service of stored) {
    if (service.status === ServiceStatus.Active) {
      ids.set(service.name.toLowerCase(), service.id);
    }
  }

  return ids;
}

/* Writes the two sample crews a business does not have yet, with the
   people who are in no crew as their members in turn, and returns the ids
   of the sample crews in use. */
function sampleCrews(userIds: string[], counts: SampleCounts): string[] {
  const stored = listCrews();
  const taken = new Set(stored.flatMap((crew) => crew.members.map((member) => member.userId)));
  const free = userIds.filter((userId) => !taken.has(userId));
  const ids: string[] = [];

  CREWS.forEach((name, at) => {
    let crew = stored.find((each) => each.name.toLowerCase() === name.toLowerCase());

    if (!crew) {
      const members = free.filter((userId, place) => place % CREWS.length === at);

      crew = recordCrew({ name });
      recordCrewMembers(crew.id, members, members[0] ?? null);
      counts.crews += 1;
    }

    if (crew.status === CrewStatus.Active) {
      ids.push(crew.id);
    }
  });

  return ids;
}

/* The numbers of the sample properties: one for each client, and a second
   for every fourth client. */
function propertyNumbers(clients: number): { n: number; client: number; second: boolean }[] {
  const numbers: { n: number; client: number; second: boolean }[] = [];

  for (let client = 0; client < clients; client += 1) {
    numbers.push({ n: client * 2, client, second: false });

    if (client % 4 === 3) {
      numbers.push({ n: client * 2 + 1, client, second: true });
    }
  }

  return numbers;
}

/* The instant a number of minutes after midnight of a day, where the code runs. */
function instant(day: string, minutes: number): Date {
  return new Date(new Date(`${day}T00:00:00`).getTime() + minutes * 60000);
}

/* Brings the visits of the plans written now up to today: a visit before
   today is done, one in eleven of them canceled, and of today's visits a
   third are done and a third in progress. */
function advance(planIds: string[], today: string, counts: SampleCounts): void {
  const visits = db.query<Visit>`
    select
      j.id,
      j.scheduledOn::text as scheduledOn,
      j.startMinute,
      j.durationMinutes
    from workJobs.jobs j
    where
      j.planId = any(${planIds}::uuid[])
      and j.status = ${JobStatus.Scheduled}
      and j.crewId is not null
      and j.scheduledOn <= ${today}::date
    order by
      j.scheduledOn,
      j.number
  `.all();

  visits.forEach((visit, at) => {
    const startedAt = instant(visit.scheduledOn, visit.startMinute ?? 540);
    const isToday = visit.scheduledOn === today;

    if (!isToday && at % 11 === 10) {
      recordCancel(visit.id);
      counts.canceled += 1;

      return;
    }

    if (isToday && at % 3 === 2) {
      return;
    }

    recordStart(visit.id, startedAt);

    if (isToday && at % 3 === 1) {
      counts.inProgress += 1;

      return;
    }

    const endMinute = (visit.startMinute ?? 540) + visit.durationMinutes;

    recordFinish(visit.id, { userId: null, at: instant(visit.scheduledOn, endMinute) });
    counts.done += 1;
  });
}

/**
 * Fills the package with a believable lawn and landscape business: a price
 * list, two crews with the people the app passes, a property for each
 * client the app passes, a weekly or monthly plan at each property that
 * started six weeks ago, the plans' visits from then to eight weeks ahead,
 * and three single jobs waiting for a day. The visits before `today` are
 * done, a few canceled, and some of today's are done or in progress. It
 * writes through the package's own functions, so the onFinished hook is
 * called for every finished visit as it would be for a real business.
 *
 * Each sample property, plan and single job has a fixed id, and a service
 * or a crew is found by its name. A second call finds them and adds
 * nothing, whatever `today` is then. It throws a ForbiddenError on a deploy
 * machine. An app calls it from a migration for development, or with
 * `elements run`.
 *
 * @server
 */
export function sample(options: SampleOptions): SampleCounts {
  if (isDeployMachine()) {
    throw new ForbiddenError();
  }

  if (options.today !== undefined && !isDay(options.today)) {
    throw new ValidationError("today must be a day such as 2026-12-24.");
  }

  const today = options.today ?? localDay(new Date());
  const clientIds = [...new Set((options.clientIds ?? []).filter(isId))].slice(0, SAMPLE_CLIENTS);
  const userIds = [...new Set((options.userIds ?? []).filter(isId))];

  if (clientIds.length === 0) {
    throw new ValidationError(
      "The sample data needs the ids of the customers its properties belong to.",
    );
  }

  const counts: SampleCounts = {
    services: 0,
    crews: 0,
    properties: 0,
    plans: 0,
    jobs: 0,
    done: 0,
    inProgress: 0,
    canceled: 0,
  };

  return db.tx(() => {
    const services = sampleServices(counts);
    const crews = sampleCrews(userIds, counts);
    const numbers = propertyNumbers(clientIds.length);
    const properties = have("properties", numbers.map((each) => sampleId(1, each.n)));
    const plans = have("plans", numbers.map((each) => sampleId(2, each.n)));
    const startsOn = addDays(weekStart(today), -7 * WEEKS_BACK);
    const written: string[] = [];

    for (const each of numbers) {
      const propertyId = sampleId(1, each.n);
      const planId = sampleId(2, each.n);

      if (!properties.has(propertyId)) {
        recordProperty({
          clientId: clientIds[each.client],
          name: each.second ? "Lake house" : "Home",
          addressLine1: STREETS[each.n % STREETS.length],
          city: TOWNS[each.n % TOWNS.length],
          accessNote: ACCESS[each.n % ACCESS.length],
        }, propertyId);

        counts.properties += 1;
      }

      // Three properties in four are mowed every week or every other week.
      // The fourth has its hedges trimmed every four weeks.
      const hedges = each.n % 4 === 3;
      const serviceId = services.get(hedges ? "hedge trimming" : "lawn mowing");

      let everyWeeks = each.n % 3 === 2 ? 2 : 1;

      if (hedges) {
        everyWeeks = 4;
      }

      if (plans.has(planId) || serviceId === undefined) {
        continue;
      }

      recordPlan({
        propertyId,
        serviceId,
        // A customer's number, not a property's, picks the crew: a
        // property's number is even for every first property, which would
        // give one crew every job.
        crewId: crews.length === 0 ? null : crews[each.client % crews.length],
        everyWeeks,
        weekday: (each.n % 5) + 1,
        ...WINDOWS[each.n % WINDOWS.length],
        startsOn,
      }, today, planId);

      recordPastVisits(planId, today);

      written.push(planId);
      counts.plans += 1;
    }

    counts.jobs += singleJobs(numbers.map((each) => sampleId(1, each.n)), services, today);

    if (written.length > 0) {
      counts.jobs += db.query<{ jobs: number }>`
        select count(*)::int as jobs
        from workJobs.jobs j
        where j.planId = any(${written}::uuid[])
      `.firstOrThrow().jobs;

      advance(written, today, counts);
    }

    return counts;
  });
}

/* Writes three jobs with no day at the first sample properties, the last
   of them asked for by a customer, and returns how many it wrote. */
function singleJobs(propertyIds: string[], services: Map<string, string>, today: string): number {
  const wanted = ["mulch and beds", "leaf cleanup", "irrigation check"];
  const ids = wanted.map((name, n) => sampleId(3, n));
  const stored = have("jobs", ids);
  let made = 0;

  wanted.forEach((name, n) => {
    const serviceId = services.get(name);
    const propertyId = propertyIds[n % propertyIds.length];
    const asked = n === wanted.length - 1;

    if (stored.has(ids[n]) || serviceId === undefined) {
      return;
    }

    addJob({
      propertyId,
      serviceId,
      source: asked ? JobSource.Request : JobSource.Office,
      preferredOn: asked ? addDays(today, 5) : null,
      instructions: INSTRUCTIONS[(n + 1) % INSTRUCTIONS.length],
    }, ids[n]);

    made += 1;
  });

  return made;
}
