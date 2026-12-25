import { AuthError, ForbiddenError, test, assert, equal, throws } from "@elements/app";
import { WorkJobsHooks, configure } from "./configure";
import { recordFinish, recordJob, recordStart, requestJob, saveJob, scheduleJob, startJob } from "./jobs";
import { createInvoiceFor, markInvoiced } from "./invoicing";
import { ClientOption, JobStatus, UninvoicedLine, WorkJobsAction, WorkJobsRequest } from "./models";
import boardLoad from "./pages/board";
import jobsLoad from "./pages/jobs";
import myDayLoad from "./pages/my-day";
import uninvoicedLoad from "./pages/uninvoiced";
import { saveService } from "./price-list";
import { saveProperty } from "./properties";
import { HARBOR, NORTHWIND, RESPONSE, crew, person, property, request, service } from "./test-data";

/* Who is signed in, with the roles the app's users table gives them. */
let me: { id: string; roles: string[] } | undefined;

/* The client each user is linked to, by user id. */
const linked: Record<string, ClientOption> = {};

/* The two functions of `@elements/auth` the README's hooks call, with the
   same signatures, over the user of this file. The package does not depend
   on `@elements/auth`, so the tests stand in for it. */
const auth = {
  currentUser: () => me,

  requireRoles: (roles: string[]) => {
    if (me === undefined) {
      throw new AuthError();
    }

    if (!roles.every((role) => me!.roles.includes(role))) {
      throw new ForbiddenError();
    }

    return me;
  },
};

/* The function of `@elements/work-clients` the README's Request case calls. */
const workClients = {
  findClientByUserId: (userId: string): ClientOption | null => linked[userId] ?? null,
};

/* The Request case of the README's Hooks section, as the README prints it. */
function requestCase(action: WorkJobsAction, about: WorkJobsRequest): boolean {
  switch (action) {
    case WorkJobsAction.Request: {
      const user = auth.requireRoles(["client"]);
      const client = workClients.findClientByUserId(user.id);

      return client !== null && about.clientId === client.id;
    }

    default:
      return false;
  }
}

/* The hooks of the README's Setup, as the README prints them, so the build
   type checks them and the tests run them. A Request is answered by the
   case of the Hooks section. */
const SETUP: WorkJobsHooks = {
  authorize: (action, about) => {
    switch (action) {
      case WorkJobsAction.Read:
        auth.requireRoles(["staff"]);

        return true;

      case WorkJobsAction.Work: {
        const user = auth.requireRoles(["staff"]);
        const ownCrew = about.crewId !== null && about.crewId === about.userCrewId;

        return ownCrew || user.roles.includes("office");
      }

      case WorkJobsAction.ManageJobs:
      case WorkJobsAction.Schedule:
      case WorkJobsAction.ManageProperties:
      case WorkJobsAction.ManageServices:
      case WorkJobsAction.ManageCrews:
      case WorkJobsAction.ManagePlans:
        auth.requireRoles(["office"]);

        return true;

      case WorkJobsAction.Bill:
        auth.requireRoles(["finance"]);

        return true;

      case WorkJobsAction.Request:
        return requestCase(action, about);

      default:
        return false;
    }
  },
  currentUserId: () => auth.currentUser()?.id ?? null,
  clients: () => [HARBOR, NORTHWIND],
};

/* The README's createInvoice, over an invoice of this file: one line for
   each job, and each job marked on its line. */
function invoiceJobs(clientId: string, lines: UninvoicedLine[]): string {
  const invoice = {
    id: person(),
    lines: lines.map((line) => {
      return {
        id: person(),
        description: `${line.serviceName}, ${line.addressLine1}, ${line.scheduledOn}`,
        quantity: 1,
        unitPriceCents: line.amountCents,
        source: "job",
        sourceId: line.jobId,
      };
    }),
  };

  for (let index = 0; index < lines.length; index += 1) {
    markInvoiced([lines[index].jobId], invoice.lines[index].id);
  }

  return invoice.id;
}

const DAY = "2036-03-03";

test("readme", () => {
  test("the setup's hook refuses nobody and a user with no role, and allows each role what it names", () => {
    const member = person();
    const stranger = person();
    const home = property(HARBOR.id, "Home");
    const mowing = service("Mowing", 6500);
    const north = crew("North", [member]);
    const south = crew("South", []);
    const base = { propertyId: home.id, serviceId: mowing.id, scheduledOn: DAY };
    const ours = recordJob({ ...base, crewId: north.id });
    const theirs = recordJob({ ...base, crewId: south.id });
    const unassigned = recordJob(base);

    configure({}, SETUP);

    // The calls a visitor and a user with no role are refused.
    const refused: Record<string, () => unknown> = {
      board: () => boardLoad(request({}, { day: DAY }), RESPONSE),
      "my-day": () => myDayLoad(request(), RESPONSE, { day: DAY }),
      jobs: () => jobsLoad(request(), RESPONSE),
      uninvoiced: () => uninvoicedLoad(request(), RESPONSE),
      saveJob: () => saveJob({ propertyId: home.id, serviceId: mowing.id }),
      scheduleJob: () => scheduleJob(ours.id, { crewId: south.id }),
      startJob: () => startJob(ours.id),
      "startJob of a job with no crew": () => startJob(unassigned.id),
      saveService: () => saveService({ name: "x", durationMinutes: 30 }),
      saveProperty: () => saveProperty({ clientId: HARBOR.id, name: "x", addressLine1: "x" }),
      requestJob: () => requestJob({ propertyId: home.id, serviceId: mowing.id }),
    };

    for (const visitor of [undefined, { id: stranger, roles: [] }]) {
      me = visitor;

      for (const [name, call] of Object.entries(refused)) {
        // A visitor is refused with a 401 and a user with no role with a 403.
        assert(
          throws(call) instanceof (visitor ? ForbiddenError : AuthError),
          `${name} for ${visitor ? "a user with no role" : "a visitor"}`,
        );
      }
    }

    // A crew member reads, and works the jobs of their own crew only.
    me = { id: member, roles: ["staff"] };
    equal(boardLoad(request({}, { day: DAY }), RESPONSE).canSchedule, false);
    assert(throws(() => startJob(theirs.id)) instanceof ForbiddenError, "another crew's job");
    assert(throws(() => startJob(unassigned.id)) instanceof ForbiddenError, "a job with no crew");
    assert(throws(() => scheduleJob(ours.id, { crewId: south.id })) instanceof ForbiddenError, "no move");
    assert(throws(() => uninvoicedLoad(request(), RESPONSE)) instanceof ForbiddenError, "no billing");
    equal(startJob(ours.id).status, JobStatus.InProgress);
    equal(startJob(ours.id).priceCents, null);

    // A staff user in no crew works no job, also one with no crew.
    me = { id: stranger, roles: ["staff"] };
    assert(throws(() => startJob(theirs.id)) instanceof ForbiddenError, "in no crew");
    assert(throws(() => startJob(unassigned.id)) instanceof ForbiddenError, "in no crew, a job with no crew");

    // The office schedules and works any job, and sees no price.
    me = { id: person(), roles: ["staff", "office"] };
    equal(scheduleJob(unassigned.id, { crewId: south.id }).crewId, south.id);
    equal(startJob(theirs.id).status, JobStatus.InProgress);
    equal(saveJob({ propertyId: home.id, serviceId: mowing.id }).priceCents, null);
    assert(throws(() => uninvoicedLoad(request(), RESPONSE)) instanceof ForbiddenError, "the office does not bill");

    // Finance bills.
    me = { id: person(), roles: ["staff", "finance"] };
    equal(uninvoicedLoad(request(), RESPONSE).title, "Uninvoiced");
    assert(throws(() => saveJob({ propertyId: home.id, serviceId: mowing.id })) instanceof ForbiddenError, "adds no job");
  });

  test("the Request case allows a customer their own property, and refuses a user linked to no client", () => {
    const customer = person();
    const unlinked = person();
    const home = property(HARBOR.id, "Home");
    const yard = property(NORTHWIND.id, "Yard");
    const mowing = service("Mowing", 6500);

    linked[customer] = HARBOR;
    configure({}, SETUP);

    me = { id: customer, roles: ["client"] };
    equal(requestJob({ propertyId: home.id, serviceId: mowing.id }).clientId, HARBOR.id);
    assert(
      throws(() => requestJob({ propertyId: yard.id, serviceId: mowing.id })) instanceof ForbiddenError,
      "another customer's property",
    );

    me = { id: unlinked, roles: ["client"] };
    assert(
      throws(() => requestJob({ propertyId: home.id, serviceId: mowing.id })) instanceof ForbiddenError,
      "a user linked to no client",
    );

    me = { id: customer, roles: [] };
    assert(
      throws(() => requestJob({ propertyId: home.id, serviceId: mowing.id })) instanceof ForbiddenError,
      "a user without the client role",
    );

    me = undefined;
    assert(
      throws(() => requestJob({ propertyId: home.id, serviceId: mowing.id })) instanceof AuthError,
      "a visitor",
    );
  });

  test("the createInvoice of the README marks every job of its lines", () => {
    const home = property(HARBOR.id, "Home");
    const mowing = service("Mowing", 6500);
    const north = crew("North", []);
    const job = recordJob({ propertyId: home.id, serviceId: mowing.id, scheduledOn: DAY, crewId: north.id });

    recordStart(job.id);
    recordFinish(job.id);
    configure({}, { ...SETUP, createInvoice: invoiceJobs });

    me = { id: person(), roles: ["staff", "finance"] };

    assert(createInvoiceFor(HARBOR.id) !== "", "an invoice id");
    equal(uninvoicedLoad(request(), RESPONSE).rows, []);
  });
});
