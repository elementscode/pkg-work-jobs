import { ForbiddenError, NotFoundError, ValidationError, test, assert, equal, throws, db } from "@elements/app";
import { recordCrew, recordCrewMembers, saveCrew, setCrewMembers } from "./crews";
import { createInvoiceFor } from "./invoicing";
import { addJob, addJobNote, cancelJob, finishJob, recordStart, requestJob, saveJob, scheduleJob, startJob } from "./jobs";
import { jobView, liveJobs } from "./live";
import { ClientOption, LiveJob, PlanStatus } from "./models";
import { recordPlan, savePlan, setPlanStatus } from "./plans";
import { archiveService, recordService, saveService } from "./price-list";
import { archiveProperty, recordProperty, saveProperty } from "./properties";
import { NO_ID, setUp, unique } from "./test-data";

/* The ids in this file are in no other test file. Each has letters, so the
   id in capitals is another text. */
const CLIENT: ClientOption = { id: "abcdef21-2d2d-4d2d-8d2d-2d2d2d2d2d2d", name: "Ids Held Co" };

const OTHER_CLIENT: ClientOption = { id: "abcdef22-2d2d-4d2d-8d2d-2d2d2d2d2d2d", name: "Ids Other Co" };

const PROPERTY_ID = "abcdef23-2d2d-4d2d-8d2d-2d2d2d2d2d2d";

const SERVICE_ID = "abcdef24-2d2d-4d2d-8d2d-2d2d2d2d2d2d";

const CREW_ID = "abcdef25-2d2d-4d2d-8d2d-2d2d2d2d2d2d";

const PLAN_ID = "abcdef26-2d2d-4d2d-8d2d-2d2d2d2d2d2d";

/* A job with no day, a scheduled one and one in progress. */
const QUEUED_ID = "abcdef27-2d2d-4d2d-8d2d-2d2d2d2d2d2d";

const SCHEDULED_ID = "abcdef28-2d2d-4d2d-8d2d-2d2d2d2d2d2d";

const STARTED_ID = "abcdef29-2d2d-4d2d-8d2d-2d2d2d2d2d2d";

/* A person who is in no crew. */
const MEMBER_ID = "abcdef2a-2d2d-4d2d-8d2d-2d2d2d2d2d2d";

const DAY = "2031-06-02";

/* A value that is not the text of an id and that code which converts it to
   text reads as the id: each with its name. */
function shapesOf(id: string): Record<string, unknown> {
  return {
    "an array that holds the id": [id],
    "an object whose toString returns the id": { toString: () => id },
    "a number": 12345,
    "the id with spaces around it": ` ${id} `,
    "the id in capitals": id.toUpperCase(),
  };
}

/* The live view of the day and the row of its scheduled job. */
interface Listed {
  view: ReturnType<typeof liveJobs.view>;
  row: LiveJob;
}

/* A property, a service, a crew, a plan and three jobs under fixed ids,
   written with the functions that check no access. */
function ground(): Listed {
  setUp({ clients: () => [CLIENT, OTHER_CLIENT], users: undefined });

  recordProperty({ clientId: CLIENT.id, name: "Ids Yard", addressLine1: "3 Quay Street" }, PROPERTY_ID);

  const service = recordService({ name: unique("Ids Mowing"), durationMinutes: 30, priceCents: 5000 });
  const crew = recordCrew({ name: unique("Ids Crew") });

  db.query`
    update workJobs.services
    set id = ${SERVICE_ID}
    where id = ${service.id}
  `;

  db.query`
    update workJobs.crews
    set id = ${CREW_ID}
    where id = ${crew.id}
  `;

  recordPlan({ propertyId: PROPERTY_ID, serviceId: SERVICE_ID, startsOn: DAY }, "2026-01-01", PLAN_ID);
  addJob({ propertyId: PROPERTY_ID, serviceId: SERVICE_ID }, QUEUED_ID);
  addJob({ propertyId: PROPERTY_ID, serviceId: SERVICE_ID, scheduledOn: DAY, crewId: CREW_ID }, SCHEDULED_ID);
  addJob({ propertyId: PROPERTY_ID, serviceId: SERVICE_ID, scheduledOn: DAY, crewId: CREW_ID }, STARTED_ID);
  recordStart(STARTED_ID);

  const view = liveJobs.view({ boardDay: DAY });

  return { view, row: view.get(SCHEDULED_ID) as LiveJob };
}

/* Every row of the package's tables, as lines, with when it was last changed. */
function stored(): string[] {
  const lines = db.query<{ line: string }>`
    select 'service | ' || s.id::text || ' | ' || s.name || ' | ' || s.status || ' | ' || s.updatedAt::text as line
    from workJobs.services s
    where s.id = ${SERVICE_ID}
    union all
    select 'property | ' || p.id::text || ' | ' || p.clientId::text || ' | ' || p.name || ' | ' || p.status || ' | ' || p.updatedAt::text
    from workJobs.properties p
    where p.clientId = any(${[CLIENT.id, OTHER_CLIENT.id]}::uuid[])
    union all
    select 'crew | ' || c.id::text || ' | ' || c.name || ' | ' || c.updatedAt::text
    from workJobs.crews c
    where c.id = ${CREW_ID}
    union all
    select 'member | ' || m.crewId::text || ' | ' || m.userId::text
    from workJobs.crewMembers m
    where m.crewId = ${CREW_ID}
    union all
    select 'plan | ' || pl.id::text || ' | ' || pl.status || ' | ' || pl.everyWeeks::text || ' | ' || pl.updatedAt::text
    from workJobs.plans pl
    where pl.propertyId = ${PROPERTY_ID}
    union all
    select
      'job | ' || j.id::text || ' | ' || j.clientId::text || ' | ' || j.status || ' | ' || coalesce(j.crewId::text, 'no crew')
        || ' | ' || coalesce(j.invoiceLineId::text, 'no line') || ' | ' || j.updatedAt::text
    from workJobs.jobs j
    where j.clientId = any(${[CLIENT.id, OTHER_CLIENT.id]}::uuid[])
    union all
    select 'note | ' || n.jobId::text || ' | ' || n.body
    from workJobs.jobNotes n
    join workJobs.jobs j on j.id = n.jobId
    where j.clientId = any(${[CLIENT.id, OTHER_CLIENT.id]}::uuid[])
  `.all();

  return lines.map((row) => row.line).sort();
}

/*
 * Every argument of an @rpc function, a function that opens a view and a
 * handler of the live jobs that names a row, with the real id it is tested
 * with and a call that sends a value in its place. The ids of the other
 * arguments are real, so only the one value is wrong.
 */
function entryPoints(listed: Listed): Record<string, { id: string; call: (sent: any) => unknown }> {
  const place = { name: "Ids Yard", addressLine1: "3 Quay Street" };
  const fresh = { propertyId: PROPERTY_ID, serviceId: SERVICE_ID };

  return {
    "jobView id": { id: SCHEDULED_ID, call: (sent) => jobView(sent) },
    "saveJob id": { id: QUEUED_ID, call: (sent) => saveJob({ id: sent, instructions: "Ids taken" }) },
    "saveJob propertyId of a new job": { id: PROPERTY_ID, call: (sent) => saveJob({ ...fresh, propertyId: sent }) },
    "saveJob serviceId of a new job": { id: SERVICE_ID, call: (sent) => saveJob({ ...fresh, serviceId: sent }) },
    "saveJob clientId of a new job": { id: CLIENT.id, call: (sent) => saveJob({ ...fresh, clientId: sent }) },
    "saveJob propertyId of a stored job": { id: PROPERTY_ID, call: (sent) => saveJob({ id: QUEUED_ID, propertyId: sent }) },
    "saveJob serviceId of a stored job": { id: SERVICE_ID, call: (sent) => saveJob({ id: QUEUED_ID, serviceId: sent }) },
    "saveJob clientId of a stored job": { id: CLIENT.id, call: (sent) => saveJob({ id: QUEUED_ID, clientId: sent }) },
    "scheduleJob id": { id: QUEUED_ID, call: (sent) => scheduleJob(sent, { scheduledOn: DAY }) },
    "scheduleJob crewId": { id: CREW_ID, call: (sent) => scheduleJob(QUEUED_ID, { scheduledOn: DAY, crewId: sent }) },
    "cancelJob id": { id: QUEUED_ID, call: (sent) => cancelJob(sent) },
    "startJob id": { id: SCHEDULED_ID, call: (sent) => startJob(sent) },
    "finishJob id": { id: STARTED_ID, call: (sent) => finishJob(sent) },
    "addJobNote jobId": { id: SCHEDULED_ID, call: (sent) => addJobNote(sent, "Ids note") },
    "requestJob propertyId": { id: PROPERTY_ID, call: (sent) => requestJob({ ...fresh, propertyId: sent }) },
    "requestJob serviceId": { id: SERVICE_ID, call: (sent) => requestJob({ ...fresh, serviceId: sent }) },
    "saveProperty id": { id: PROPERTY_ID, call: (sent) => saveProperty({ ...place, id: sent, name: "Ids Taken" }) },
    "saveProperty clientId of a new property": { id: CLIENT.id, call: (sent) => saveProperty({ ...place, clientId: sent }) },
    "saveProperty clientId of a stored property": {
      id: CLIENT.id,
      call: (sent) => saveProperty({ ...place, id: PROPERTY_ID, clientId: sent }),
    },
    "archiveProperty id": { id: PROPERTY_ID, call: (sent) => archiveProperty(sent) },
    "saveService id": { id: SERVICE_ID, call: (sent) => saveService({ id: sent, name: "Ids Taken" }) },
    "archiveService id": { id: SERVICE_ID, call: (sent) => archiveService(sent) },
    "saveCrew id": { id: CREW_ID, call: (sent) => saveCrew({ id: sent, name: "Ids Taken" }) },
    "setCrewMembers crewId": { id: CREW_ID, call: (sent) => setCrewMembers(sent, [MEMBER_ID]) },
    "setCrewMembers a user id": { id: MEMBER_ID, call: (sent) => setCrewMembers(CREW_ID, [sent]) },
    "setCrewMembers leadUserId": { id: MEMBER_ID, call: (sent) => setCrewMembers(CREW_ID, [MEMBER_ID], sent) },
    "savePlan id": { id: PLAN_ID, call: (sent) => savePlan({ id: sent, everyWeeks: 2 }) },
    "savePlan propertyId of a new plan": {
      id: PROPERTY_ID,
      call: (sent) => savePlan({ propertyId: sent, serviceId: SERVICE_ID, startsOn: DAY }),
    },
    "savePlan serviceId of a new plan": {
      id: SERVICE_ID,
      call: (sent) => savePlan({ propertyId: PROPERTY_ID, serviceId: sent, startsOn: DAY }),
    },
    "savePlan serviceId of a stored plan": { id: SERVICE_ID, call: (sent) => savePlan({ id: PLAN_ID, serviceId: sent }) },
    "savePlan crewId": { id: CREW_ID, call: (sent) => savePlan({ id: PLAN_ID, crewId: sent }) },
    "setPlanStatus id": { id: PLAN_ID, call: (sent) => setPlanStatus(sent, PlanStatus.Paused) },
    "createInvoiceFor clientId": { id: CLIENT.id, call: (sent) => createInvoiceFor(sent) },
    "a view's update id": { id: SCHEDULED_ID, call: (sent) => listed.view.update({ ...listed.row, id: sent, boardRank: 9 }) },
    "a view's update crewId": {
      id: CREW_ID,
      call: (sent) => listed.view.update({ ...listed.row, crewId: sent, boardRank: 9 }),
    },
  };
}

/*
 * The entry points that name the row they act on by its id, each with the
 * id of a stored row. A refused caller gets one answer for it and for an id
 * no row has.
 */
function namedRows(listed: Listed): Record<string, { id: string; call: (sent: string) => unknown }> {
  const points = entryPoints(listed);

  const names = [
    "jobView id",
    "saveJob id",
    "scheduleJob id",
    "cancelJob id",
    "startJob id",
    "finishJob id",
    "addJobNote jobId",
    "saveProperty id",
    "archiveProperty id",
    "saveService id",
    "archiveService id",
    "saveCrew id",
    "setCrewMembers crewId",
    "savePlan id",
    "setPlanStatus id",
    "a view's update id",
  ];

  return Object.fromEntries(names.map((name) => [name, points[name]]));
}

test("ids", () => {
  test("a value that is not the text of an id is refused by every function and handler before the hook is asked, and nothing is written", () => {
    let asked = 0;

    const listed = ground();

    setUp({
      clients: () => [CLIENT, OTHER_CLIENT],
      users: undefined,

      authorize: () => {
        asked++;

        return true;
      },
    });

    const before = stored();

    assert(before.length >= 7, `the rows are stored: ${before.length}`);

    for (const [name, entry] of Object.entries(entryPoints(listed))) {
      for (const [shape, sent] of Object.entries(shapesOf(entry.id))) {
        const err = throws(() => entry.call(sent));

        assert(
          err instanceof NotFoundError || err instanceof ValidationError,
          `${name} sent ${shape} threw ${err}`,
        );

        equal([name, shape, asked], [name, shape, 0]);
        equal([name, shape, stored()], [name, shape, before]);
      }
    }
  });

  test("the real id is taken by every one of them: the hook is asked, and refuses", () => {
    let asked = 0;

    const listed = ground();

    setUp({
      clients: () => [CLIENT, OTHER_CLIENT],
      users: undefined,

      authorize: () => {
        asked++;

        return false;
      },
    });

    const before = stored();

    for (const [name, entry] of Object.entries(entryPoints(listed))) {
      const was = asked;
      const err = throws(() => entry.call(entry.id));

      assert(err instanceof ForbiddenError, `${name} threw ${err}`);
      equal([name, asked], [name, was + 1]);
    }

    equal(stored(), before);
  });

  test("a refused person gets one answer for an id that names a row and an id that names none", () => {
    const listed = ground();
    const before = stored();

    // A hook that refuses everything, and one that allows a person the
    // rows of another client only: for both, an id no row has is refused
    // as a stored row is.
    const hooks = [
      () => false,
      (action: unknown, about: { clientId: string | null }) => about.clientId === OTHER_CLIENT.id,
    ];

    for (const authorize of hooks) {
      setUp({ clients: () => [CLIENT, OTHER_CLIENT], users: undefined, authorize });

      for (const [name, entry] of Object.entries(namedRows(listed))) {
        const held = throws(() => entry.call(entry.id));
        const none = throws(() => entry.call(NO_ID));

        assert(held instanceof ForbiddenError, `${name} of a stored row threw ${held}`);
        assert(none instanceof ForbiddenError, `${name} of no row threw ${none}`);
        equal([name, none.message], [name, held.message]);
      }

      // A property a new job or a request names is the same.
      for (const call of [requestJob, saveJob]) {
        const held = throws(() => call({ propertyId: PROPERTY_ID, serviceId: SERVICE_ID }));
        const none = throws(() => call({ propertyId: NO_ID, serviceId: SERVICE_ID }));

        assert(held instanceof ForbiddenError && none instanceof ForbiddenError, `${call.name}: ${held}, ${none}`);
      }
    }

    equal(stored(), before);
  });

  test("a person the hook allows is told when an id names no row", () => {
    const listed = ground();

    setUp({ clients: () => [CLIENT, OTHER_CLIENT], users: undefined });

    const before = stored();

    for (const [name, entry] of Object.entries(namedRows(listed))) {
      const err = throws(() => entry.call(NO_ID));

      assert(err instanceof NotFoundError, `${name} threw ${err}`);
    }

    const asked = throws(() => requestJob({ propertyId: NO_ID, serviceId: SERVICE_ID }));
    const added = throws(() => saveJob({ propertyId: NO_ID, serviceId: SERVICE_ID }));

    assert(asked instanceof ValidationError, `requestJob threw ${asked}`);
    assert(added instanceof ValidationError, `saveJob threw ${added}`);
    equal(stored(), before);
  });

  test("a job sent with another client's id in capitals is not added to that client", () => {
    ground();

    recordProperty({ clientId: OTHER_CLIENT.id, name: "Ids Depot", addressLine1: "9 Quay Street" });

    // A person who may work for every client but one: the hook refuses the
    // id of that client.
    setUp({
      clients: () => [CLIENT, OTHER_CLIENT],
      authorize: (action, about) => about.clientId !== CLIENT.id,
    });

    const before = stored();
    const capitals = { propertyId: PROPERTY_ID.toUpperCase(), serviceId: SERVICE_ID, clientId: CLIENT.id.toUpperCase() };

    assert(throws(() => saveJob(capitals)) instanceof ValidationError, "saveJob");
    assert(throws(() => requestJob(capitals)) instanceof ValidationError, "requestJob");
    assert(throws(() => saveJob({ propertyId: PROPERTY_ID, serviceId: SERVICE_ID })) instanceof ForbiddenError, "the id itself");
    equal(stored(), before);
  });

  test("a member's crew is read by the user's id, and a user id that is no id is in no crew", () => {
    ground();
    recordCrewMembers(CREW_ID, [MEMBER_ID]);

    const seen: (string | null)[] = [];

    for (const userId of [MEMBER_ID, MEMBER_ID.toUpperCase(), "someone"]) {
      setUp({
        currentUserId: () => userId,
        authorize: (action, about) => {
          seen.push(about.userCrewId);

          return true;
        },
      });

      jobView(SCHEDULED_ID);
    }

    // jobView asks the hook twice for each user: about the job, and about the job with no crew.
    equal(seen, [CREW_ID, CREW_ID, null, null, null, null]);
  });
});
