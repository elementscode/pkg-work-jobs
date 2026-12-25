import { AuthError, ForbiddenError, test, assert, equal, throws, db, uuidv7 } from "@elements/app";
import { readFileSync, readdirSync } from "#fs";
import { allowed, configure } from "./configure";
import { recordCrewMembers, saveCrew, setCrewMembers } from "./crews";
import { createInvoiceFor, markInvoiced } from "./invoicing";
import {
  addJobNote,
  cancelJob,
  crewDayClients,
  findJob,
  finishJob,
  listJobs,
  recordFinish,
  recordJob,
  recordStart,
  requestJob,
  saveJob,
  scheduleJob,
  startJob,
} from "./jobs";
import { boardDayView, boardWeekView, crewDayView, jobView, liveJobs } from "./live";
import { JobChange, JobStatus, LiveJob, PlanStatus, UninvoicedLine, WorkJobsAction, WorkJobsRequest } from "./models";
import { findPlan, recordPlan, savePlan, setPlanStatus } from "./plans";
import { archiveService, findService, saveService } from "./price-list";
import { archiveProperty, saveProperty } from "./properties";
import {
  ACTIONS,
  ADA,
  BEN,
  HARBOR,
  LINE_ONE,
  NORTHWIND,
  allowOnly,
  crew,
  ground,
  job,
  person,
  property,
  service,
  setUp,
  unique,
} from "./test-data";

/* A Monday no other test file uses, and a day the plans of this file count
   their 8 weeks from. */
const DAY = "2031-05-05";

const PLAN_TODAY = "2031-05-01";

type Calls = Record<string, () => unknown>;

/* The functions that open a live view. They are not `@rpc` functions, and
   each checks access as one does. */
const VIEW_FUNCTIONS = ["boardDayView", "boardWeekView", "crewDayView", "jobView"];

/* The rows the guarded functions act on. They are written with the
   functions that check no access, so they exist whatever the hook refuses. */
function rows() {
  const made = ground();
  const south = crew("South");
  const queued = job(made);
  const scheduled = job(made, { scheduledOn: DAY, crewId: made.crew.id });
  const started = recordStart(job(made, { scheduledOn: DAY, crewId: made.crew.id }).id);
  const done = recordFinish(recordStart(job(made, { scheduledOn: DAY, crewId: made.crew.id }).id).id);
  const plan = recordPlan({ propertyId: made.property.id, serviceId: made.service.id, startsOn: DAY }, PLAN_TODAY);
  const view = liveJobs.view({ boardDay: DAY });
  const row = view.get(scheduled.id) as LiveJob;

  return { ...made, south, queued, scheduled, started, done, plan, view, row };
}

type Rows = ReturnType<typeof rows>;

/* How many rows each table holds, how many jobs are invoiced, and when a
   row was last changed, so a refused write that still wrote is seen. */
function counts(): unknown {
  return db.query`
    select
      (select count(*) from workJobs.services)::int as services,
      (select count(*) from workJobs.properties)::int as properties,
      (select count(*) from workJobs.crews)::int as crews,
      (select count(*) from workJobs.crewMembers)::int as members,
      (select count(*) from workJobs.plans)::int as plans,
      (select count(*) from workJobs.jobs)::int as jobs,
      (select count(*) from workJobs.jobNotes)::int as notes,
      (select count(*) from workJobs.jobs where invoiceLineId is not null)::int as invoiced,
      (select max(updatedAt) from workJobs.services) as serviceChangedAt,
      (select max(updatedAt) from workJobs.properties) as propertyChangedAt,
      (select max(updatedAt) from workJobs.crews) as crewChangedAt,
      (select max(updatedAt) from workJobs.plans) as planChangedAt,
      (select max(updatedAt) from workJobs.jobs) as jobChangedAt
  `.firstOrThrow();
}

/* Every function a browser can reach, under the action it passes to the
   authorize hook. */
function guarded(made: Rows): Record<WorkJobsAction, Calls> {
  const place = { name: "Yard", addressLine1: "2 Quay Street" };

  return {
    [WorkJobsAction.Read]: {
      boardDayView: () => boardDayView(DAY),
      boardWeekView: () => boardWeekView(DAY),
      crewDayView: () => crewDayView(DAY),
      jobView: () => jobView(made.scheduled.id),
      crewDayClients: () => crewDayClients(),
    },

    [WorkJobsAction.ManageJobs]: {
      "saveJob adds": () => saveJob({ propertyId: made.property.id, serviceId: made.service.id }),
      "saveJob changes": () => saveJob({ id: made.queued.id, instructions: "Use the side gate" }),
      cancelJob: () => cancelJob(made.queued.id),
    },

    [WorkJobsAction.Schedule]: {
      scheduleJob: () => scheduleJob(made.queued.id, { scheduledOn: DAY, crewId: made.south.id }),
      "a view's update": () => made.view.update({ ...made.row, crewId: made.south.id, boardRank: 5 }),
    },

    [WorkJobsAction.Work]: {
      startJob: () => startJob(made.scheduled.id),
      finishJob: () => finishJob(made.started.id, "All done."),
      addJobNote: () => addJobNote(made.scheduled.id, "Gate was open."),
    },

    [WorkJobsAction.Request]: {
      requestJob: () => requestJob({ propertyId: made.property.id, serviceId: made.service.id, note: "Please come early." }),
    },

    [WorkJobsAction.ManageProperties]: {
      "saveProperty adds": () => saveProperty({ clientId: NORTHWIND.id, ...place }),
      "saveProperty changes": () => saveProperty({ id: made.property.id, ...place }),
      archiveProperty: () => archiveProperty(made.property.id),
    },

    [WorkJobsAction.ManageServices]: {
      "saveService adds": () => saveService({ name: unique("Aeration"), durationMinutes: 60 }),
      "saveService changes": () => saveService({ id: made.service.id, name: unique("Mowing") }),
      archiveService: () => archiveService(made.service.id),
    },

    [WorkJobsAction.ManageCrews]: {
      "saveCrew adds": () => saveCrew({ name: unique("West") }),
      "saveCrew changes": () => saveCrew({ id: made.south.id, name: unique("South") }),
      setCrewMembers: () => setCrewMembers(made.south.id, [BEN.id]),
    },

    [WorkJobsAction.ManagePlans]: {
      "savePlan adds": () => savePlan({ propertyId: made.property.id, serviceId: made.service.id, startsOn: DAY }),
      "savePlan changes": () => savePlan({ id: made.plan.id, everyWeeks: 2 }),
      setPlanStatus: () => setPlanStatus(made.plan.id, PlanStatus.Paused),
    },

    [WorkJobsAction.Bill]: {
      createInvoiceFor: () => createInvoiceFor(HARBOR.id),
      "saveJob sets a price": () => saveJob({ id: made.queued.id, priceCents: 9900 }),
      "saveService sets a price": () => saveService({ id: made.service.id, name: made.service.name, priceCents: 9900 }),
      "savePlan sets a price": () => savePlan({ id: made.plan.id, priceCents: 9900 }),
    },
  };
}

/* One call of each action that returns when the hook allows it. */
function allowedCalls(made: Rows): Record<WorkJobsAction, () => unknown> {
  return {
    [WorkJobsAction.Read]: () => boardDayView(DAY),
    [WorkJobsAction.ManageJobs]: () => saveJob({ propertyId: made.property.id, serviceId: made.service.id }),
    [WorkJobsAction.Schedule]: () => scheduleJob(made.queued.id, { scheduledOn: DAY }),
    [WorkJobsAction.Work]: () => startJob(made.scheduled.id),
    [WorkJobsAction.Request]: () => requestJob({ propertyId: made.property.id, serviceId: made.service.id }),
    [WorkJobsAction.ManageProperties]: () => saveProperty({ clientId: NORTHWIND.id, name: "Yard", addressLine1: "2 Quay Street" }),
    [WorkJobsAction.ManageServices]: () => saveService({ name: unique("Aeration"), durationMinutes: 60 }),
    [WorkJobsAction.ManageCrews]: () => saveCrew({ name: unique("West") }),
    [WorkJobsAction.ManagePlans]: () => setPlanStatus(made.plan.id, PlanStatus.Paused),
    [WorkJobsAction.Bill]: () => createInvoiceFor(HARBOR.id),
  };
}

/* The hook an app would pass: it marks the job of every line invoiced. */
function createInvoice(clientId: string, lines: UninvoicedLine[]): string {
  for (const line of lines) {
    markInvoiced([line.jobId], LINE_ONE);
  }

  return "INV-0001";
}

/* Checks that a hook which refuses one action refuses every function of
   that action, and no function of another action. The calls are held as
   values, so they are awaited here by hand. */
async function refusesOnly(refused: WorkJobsAction): Promise<void> {
  allowOnly(ACTIONS.filter((action) => action !== refused), { createInvoice });

  const made = rows();
  const before = counts();

  for (const [name, call] of Object.entries(guarded(made)[refused])) {
    const err = throws(call);

    assert(err instanceof ForbiddenError, `${name} threw ${err}`);
    equal(err.message, `refused ${WorkJobsAction[refused]}`);
  }

  equal(counts(), before, "nothing was written");

  const calls = allowedCalls(made);

  for (const action of ACTIONS) {
    if (action !== refused) {
      await calls[action]();
    }
  }
}

/* The names of the `@rpc` functions in the package's source, read from the
   files, and of the functions that open a view, so a function added later
   and left out of guarded() fails the test that compares the two. */
function browserReachable(): string[] {
  const src = `${process.cwd()}/src`;
  const names: string[] = [...VIEW_FUNCTIONS];

  for (const file of readdirSync(src)) {
    if (!file.endsWith(".ts") || file.endsWith(".test.ts")) {
      continue;
    }

    const text = readFileSync(`${src}/${file}`, "utf8");

    for (const found of text.matchAll(/@rpc\b[^/]*\*\/\s*export (?:async )?function (\w+)/g)) {
      names.push(found[1]);
    }
  }

  return names.sort();
}

/* Every guarded call of every action, by name. */
function everyCall(made: Rows): Calls {
  const calls: Calls = {};

  for (const group of Object.values(guarded(made))) {
    Object.assign(calls, group);
  }

  return calls;
}

test("authorize", () => {
  test("guarded() names every @rpc function and every function that opens a view", () => {
    setUp();

    const named = new Set<string>();

    for (const name of Object.keys(everyCall(rows()))) {
      if (!name.startsWith("a view")) {
        named.add(name.split(" ")[0]);
      }
    }

    equal([...named].sort(), browserReachable());
    equal(browserReachable().length, 21, "the 17 @rpc functions and the 4 that open a view");
  });

  test("signed out, every function and every handler of a view refuses before the hook is asked and writes nothing", () => {
    setUp({ createInvoice });

    const made = rows();
    const before = counts();
    let asked = 0;

    configure({}, {
      currentUserId: () => null,
      createInvoice,

      authorize: () => {
        asked += 1;

        return true;
      },
    });

    const calls: Calls = {
      ...everyCall(made),
      "a view's insert": () => made.view.insert({ ...made.row, id: uuidv7() }),
      "a view's delete": () => made.view.delete(made.row),

      // An id no row has is refused like one a row has, so nobody learns which ids exist.
      "jobView of no job": () => jobView(uuidv7()),
      "saveJob of no job": () => saveJob({ id: uuidv7() }),
      "scheduleJob of no job": () => scheduleJob(uuidv7(), { scheduledOn: DAY }),
      "startJob of no job": () => startJob(uuidv7()),
      "archiveProperty of no property": () => archiveProperty(uuidv7()),
      "setPlanStatus of no plan": () => setPlanStatus(uuidv7(), PlanStatus.Paused),
    };

    // Nobody is refused with the error of a missing sign-in, a 401.
    for (const [name, call] of Object.entries(calls)) {
      const err = throws(call);

      assert(err instanceof AuthError, `${name} threw ${err}`);
      equal(err.message, new AuthError().message, name);
    }

    assert(throws(() => allowed(WorkJobsAction.Read)) instanceof AuthError);
    equal(asked, 0, "the hook is not asked about nobody");
    equal(counts(), before, "nothing was written");

    const answers: unknown[] = [undefined, "", 0, false];

    for (const answer of answers) {
      configure({}, { currentUserId: (() => answer) as never, authorize: () => true });
      assert(throws(() => boardDayView(DAY)) instanceof AuthError, `${String(answer)} is nobody`);
    }

    configure({}, { authorize: () => true });
    assert(throws(() => boardDayView(DAY)) instanceof AuthError, "no currentUserId hook is nobody");
  });

  for (const refused of ACTIONS) {
    test(`a hook that refuses ${WorkJobsAction[refused]} refuses every function of that action and nothing else`, async () => {
      await refusesOnly(refused);
    });
  }

  test("with no hook, every function of every action refuses", () => {
    configure({}, { currentUserId: () => ADA.id });

    const made = rows();
    const before = counts();

    for (const [name, call] of Object.entries(everyCall(made))) {
      const err = throws(call);

      assert(err instanceof ForbiddenError, `${name} threw ${err}`);
    }

    equal(counts(), before);
  });

  test("no job is added or deleted through a view, whatever the hook allows", () => {
    setUp();

    const made = rows();
    const before = counts();

    assert(throws(() => made.view.insert({ ...made.row, id: uuidv7() })) instanceof ForbiddenError, "insert");
    assert(throws(() => made.view.delete(made.row)) instanceof ForbiddenError, "delete");
    equal(counts(), before);
  });

  test("an authorize hook that reads the database is awaited, so its refusal stops the call", () => {
    setUp();

    const made = rows();
    const jobs = listJobs({ propertyId: made.property.id }).length;

    configure({}, {
      currentUserId: () => ADA.id,
      authorize: () => {
        const none = db.query`select 1 from workJobs.jobs where id = ${uuidv7()}`.length;

        if (none === 0) {
          throw new ForbiddenError("refused after a query");
        }

        return true;
      },
    });

    const err = throws(() => saveJob({ propertyId: made.property.id, serviceId: made.service.id }));

    assert(err instanceof ForbiddenError, `threw ${err}`);
    equal(err.message, "refused after a query");
    equal(listJobs({ propertyId: made.property.id }).length, jobs);
  });

  test("an async authorize hook that refuses after a wait stops every function before it reads or writes", () => {
    for (const refused of ACTIONS) {
      configure({}, {
        currentUserId: async () => ADA.id,
        createInvoice,
        authorize: async (action) => {
          await new Promise((resolve) => setTimeout(resolve, 2));

          if (action === refused) {
            throw new ForbiddenError(`refused ${WorkJobsAction[action]}`);
          }

          return true;
        },
      });

      const made = rows();
      const before = counts();

      for (const [name, call] of Object.entries(guarded(made)[refused])) {
        const err = throws(call);

        assert(err instanceof ForbiddenError, `${name} threw ${err}`);
        equal(err.message, `refused ${WorkJobsAction[refused]}`);
      }

      equal(counts(), before);
    }
  });

  test("a hook that returns nothing is refused by every function of every action, and nothing is written", () => {
    // An app whose hook checks and forgets to return true.
    configure({}, {
      currentUserId: () => ADA.id,
      createInvoice,
      authorize: (() => {}) as unknown as () => boolean,
    });

    const made = rows();
    const before = counts();

    for (const [name, call] of Object.entries(everyCall(made))) {
      const err = throws(call);

      assert(err instanceof ForbiddenError, `${name} threw ${err}`);
    }

    equal(counts(), before);
  });

  test("an async hook that returns true is allowed", async () => {
    configure({}, {
      currentUserId: async () => ADA.id,
      createInvoice,
      authorize: async () => true,
    });

    const made = rows();
    const calls = allowedCalls(made);

    for (const action of ACTIONS) {
      await calls[action]();
    }

    equal(findJob(made.scheduled.id).status, JobStatus.InProgress, "the Work call started the job");
    equal(findJob(made.done.id).invoiceLineId, LINE_ONE, "the Bill call invoiced the finished job");
  });

  test("an async hook that returns false is refused, and nothing is written", () => {
    configure({}, {
      currentUserId: async () => ADA.id,
      createInvoice,
      authorize: async () => false,
    });

    const made = rows();
    const before = counts();

    for (const [name, call] of Object.entries(everyCall(made))) {
      const err = throws(call);

      assert(err instanceof ForbiddenError, `${name} threw ${err}`);
    }

    equal(counts(), before);
    equal(allowed(WorkJobsAction.Bill), false);
  });

  test("the hook is given the current user, that user's crew and the stored job's facts", () => {
    const asked: [WorkJobsAction, WorkJobsRequest][] = [];
    const me = person();

    setUp({
      currentUserId: () => me,
      authorize: (action, about) => {
        asked.push([action, about]);

        return true;
      },
    });

    const made = rows();

    recordCrewMembers(made.south.id, [me]);
    asked.length = 0;

    startJob(made.scheduled.id);

    equal(asked[0], [WorkJobsAction.Work, {
      userId: me,
      userCrewId: made.south.id,
      clientId: HARBOR.id,
      propertyId: made.property.id,
      crewId: made.crew.id,
      status: JobStatus.Scheduled,
      change: JobChange.Start,
    }]);

    asked.length = 0;
    scheduleJob(made.queued.id, { scheduledOn: DAY, crewId: made.south.id });

    // The stored job first, then the same job with the crew it is moved to.
    equal(asked.slice(0, 2).map(([action, about]) => [action, about.crewId, about.status, about.change]), [
      [WorkJobsAction.Schedule, null, JobStatus.Unscheduled, JobChange.Schedule],
      [WorkJobsAction.Schedule, made.south.id, JobStatus.Unscheduled, JobChange.Schedule],
    ]);

    const other = job(made, { scheduledOn: DAY, crewId: made.crew.id });
    const row = liveJobs.view({ boardDay: DAY }).get(other.id) as LiveJob;

    asked.length = 0;
    made.view.update({ ...row, clientId: NORTHWIND.id, crewId: made.south.id, boardRank: 3 });

    // A view's handler asks about the stored job, never about the row sent.
    equal(asked.slice(0, 2).map(([action, about]) => [action, about.clientId, about.crewId]), [
      [WorkJobsAction.Schedule, HARBOR.id, made.crew.id],
      [WorkJobsAction.Schedule, HARBOR.id, made.south.id],
    ]);

    const depot = property(NORTHWIND.id, "Depot");

    asked.length = 0;
    saveJob({ id: made.queued.id, propertyId: depot.id });

    // A change that moves a job is asked about the stored job, then about
    // the property it moves to and that property's client.
    equal(asked.slice(0, 2).map(([action, about]) => [action, about.clientId, about.propertyId, about.change]), [
      [WorkJobsAction.ManageJobs, HARBOR.id, made.property.id, JobChange.Edit],
      [WorkJobsAction.ManageJobs, NORTHWIND.id, depot.id, JobChange.Edit],
    ]);

    asked.length = 0;
    requestJob({ propertyId: depot.id, serviceId: made.service.id });

    equal(asked[0], [WorkJobsAction.Request, {
      userId: me,
      userCrewId: made.south.id,
      clientId: NORTHWIND.id,
      propertyId: depot.id,
      crewId: null,
      status: null,
      change: JobChange.Request,
    }]);

    asked.length = 0;
    crewDayView(DAY);

    equal([asked[0][0], asked[0][1].crewId], [WorkJobsAction.Read, made.south.id]);
  });

  test("a hook that allows Work to a job's own crew refuses a member of another crew, and a customer asks only for their own property", () => {
    setUp();

    const made = rows();
    const theirs = job(made, { scheduledOn: DAY, crewId: made.south.id });
    const depot = property(NORTHWIND.id, "Depot");

    const me = person();

    recordCrewMembers(made.crew.id, [me]);
    recordCrewMembers(made.south.id, [person()]);

    // The hook an app writes: a crew member works the jobs of their own
    // crew, and a customer of Harbor Dental asks for visits at its
    // properties. Neither compares two values that can both be null.
    setUp({
      currentUserId: () => me,
      authorize: (action, about) => {
        if (action === WorkJobsAction.Work) {
          return about.userCrewId !== null && about.crewId === about.userCrewId;
        }

        if (action === WorkJobsAction.Request) {
          return about.clientId === HARBOR.id;
        }

        return false;
      },
    });

    assert(throws(() => startJob(theirs.id)) instanceof ForbiddenError, "another crew's job");
    assert(throws(() => addJobNote(theirs.id, "Not mine")) instanceof ForbiddenError, "a note on another crew's job");
    assert(throws(() => startJob(made.queued.id)) instanceof ForbiddenError, "a job of no crew");
    equal(findJob(theirs.id).status, JobStatus.Scheduled);
    equal(startJob(made.scheduled.id).status, JobStatus.InProgress);
    equal(finishJob(made.scheduled.id).status, JobStatus.Done);

    assert(throws(() => requestJob({ propertyId: depot.id, serviceId: made.service.id })) instanceof ForbiddenError, "another client's property");
    equal(requestJob({ propertyId: made.property.id, serviceId: made.service.id }).clientId, HARBOR.id);
    equal(listJobs({ propertyId: depot.id }), []);
  });

  test("the acting user is the hook's, whatever the browser sends", () => {
    setUp({ currentUserId: () => BEN.id });

    const made = rows();
    const note = addJobNote(made.scheduled.id, "Left the gate latched.");
    const sent = { propertyId: made.property.id, serviceId: made.service.id, note: "Soon, please.", userId: ADA.id };
    const asked = requestJob(sent);

    equal(note.userId, BEN.id);

    equal(db.query<{ userId: string }>`
      select n.userId
      from workJobs.jobNotes n
      where n.jobId = ${asked.id}
    `.all(), [{ userId: BEN.id }]);
  });

  test("a price is left out of every answer for a person without Bill, and stays as stored", () => {
    setUp();

    const made = rows();
    const priced = service("Aeration", 12500);

    allowOnly(ACTIONS.filter((action) => action !== WorkJobsAction.Bill));

    const added = saveJob({ propertyId: made.property.id, serviceId: priced.id });

    equal(added.priceCents, null);
    equal(findJob(added.id).priceCents, 12500, "a new job takes the service's price");

    const answers = [
      saveJob({ id: made.queued.id, instructions: "Mind the roses" }),
      scheduleJob(made.queued.id, { scheduledOn: DAY, crewId: made.crew.id }),
      startJob(made.queued.id),
      finishJob(made.queued.id),
      cancelJob(made.scheduled.id),
      requestJob({ propertyId: made.property.id, serviceId: priced.id }),
      saveService({ id: priced.id, name: priced.name }),
      archiveService(priced.id),
      savePlan({ id: made.plan.id, everyWeeks: 2 }),
      setPlanStatus(made.plan.id, PlanStatus.Paused),
    ];

    equal(answers.map((answer) => answer.priceCents), answers.map(() => null));
    equal(findService(priced.id).priceCents, 12500);
    equal(findPlan(made.plan.id).priceCents, 6000);
    assert(!("priceCents" in made.row), "a live row has no price");

    // A price sent without Bill is refused, not dropped.
    assert(throws(() => saveJob({ id: added.id, priceCents: 1 })) instanceof ForbiddenError, "saveJob");
    assert(throws(() => saveJob({ propertyId: made.property.id, serviceId: priced.id, priceCents: 1 })) instanceof ForbiddenError, "a new job");
    equal(findJob(added.id).priceCents, 12500);

    setUp();

    equal(saveJob({ id: added.id, priceCents: 9900 }).priceCents, 9900);
    equal(saveService({ id: priced.id, name: priced.name, priceCents: 13000 }).priceCents, 13000);
    equal(savePlan({ id: made.plan.id, priceCents: 7000 }).priceCents, 7000);
  });

  test("without Bill a sent price is refused whatever it is, and a stored job or plan keeps its service and its price", () => {
    setUp();

    const made = rows();
    const hedges = service("Hedges", 12000);

    // A person with Bill gave the job, the plan and the service prices of their own.
    saveJob({ id: made.queued.id, priceCents: 4321 });
    savePlan({ id: made.plan.id, priceCents: 8765 });
    saveService({ id: made.service.id, name: made.service.name, priceCents: 6100 });

    allowOnly(ACTIONS.filter((action) => action !== WorkJobsAction.Bill));

    const refusal = (call: () => unknown): string => {
      const err = throws(call);

      assert(err instanceof ForbiddenError, `got ${err}`);

      return String(err.message);
    };

    // The stored price is refused as a wrong price is, so a guess learns nothing.
    equal(refusal(() => saveJob({ id: made.queued.id, priceCents: 4321 })), refusal(() => saveJob({ id: made.queued.id, priceCents: 1 })));
    equal(refusal(() => savePlan({ id: made.plan.id, priceCents: 8765 })), refusal(() => savePlan({ id: made.plan.id, priceCents: 1 })));

    equal(
      refusal(() => saveService({ id: made.service.id, name: made.service.name, priceCents: 6100 })),
      refusal(() => saveService({ id: made.service.id, name: made.service.name, priceCents: 1 })),
    );

    // A change of service would bring the new service's price, so it is refused.
    refusal(() => saveJob({ id: made.queued.id, serviceId: hedges.id }));
    refusal(() => savePlan({ id: made.plan.id, serviceId: hedges.id }));

    equal([findJob(made.queued.id).serviceId, findJob(made.queued.id).priceCents], [made.service.id, 4321]);
    equal([findPlan(made.plan.id).serviceId, findPlan(made.plan.id).priceCents], [made.service.id, 8765]);
    equal(findService(made.service.id).priceCents, 6100);

    // The stored service sent again is no change, and the price stays.
    saveJob({ id: made.queued.id, serviceId: made.service.id, instructions: "Mind the roses" });
    savePlan({ id: made.plan.id, serviceId: made.service.id, everyWeeks: 2 });

    equal([findJob(made.queued.id).instructions, findJob(made.queued.id).priceCents], ["Mind the roses", 4321]);
    equal([findPlan(made.plan.id).everyWeeks, findPlan(made.plan.id).priceCents], [2, 8765]);

    // A new job and a new plan take the service's price.
    const added = saveJob({ propertyId: made.property.id, serviceId: hedges.id });
    const planned = savePlan({ propertyId: made.property.id, serviceId: hedges.id, startsOn: DAY });

    equal([added.priceCents, findJob(added.id).priceCents], [null, 12000]);
    equal([planned.priceCents, findPlan(planned.id).priceCents], [null, 12000]);

    // With Bill the same calls are taken.
    setUp();

    equal(saveJob({ id: made.queued.id, priceCents: 4321 }).priceCents, 4321);
    equal(saveJob({ id: made.queued.id, serviceId: hedges.id }).priceCents, 12000);
    equal(savePlan({ id: made.plan.id, priceCents: 8765 }).priceCents, 8765);
    equal(savePlan({ id: made.plan.id, serviceId: hedges.id }).priceCents, 12000);
    equal(saveService({ id: made.service.id, name: made.service.name, priceCents: 6100 }).priceCents, 6100);
  });

  test("the functions an app calls from its own code ask no hook", () => {
    configure();

    const made = ground();
    const visit = recordJob({ propertyId: made.property.id, serviceId: made.service.id, scheduledOn: DAY, crewId: made.crew.id });

    equal(recordFinish(recordStart(visit.id).id).status, JobStatus.Done);
    equal(markInvoiced([visit.id], LINE_ONE), 1);
    equal(listJobs({ propertyId: made.property.id }).map((each) => each.id), [visit.id]);
  });
});
