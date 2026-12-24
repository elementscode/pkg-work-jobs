import { ForbiddenError, Request, Response, uuidv7 } from "@elements/app";
import { WorkJobsHooks, WorkJobsOptions, configure } from "./configure";
import { recordCrew, recordCrewMembers } from "./crews";
import { recordJob } from "./jobs";
import {
  ClientOption,
  Crew,
  Job,
  Property,
  RecordedJob,
  Service,
  UserOption,
  WorkJobsAction,
} from "./models";
import { recordService } from "./price-list";
import { recordProperty } from "./properties";

/* Invented clients and people for the tests. The ids are fixed so a test
   can name them. */
export const HARBOR: ClientOption = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Harbor Dental",
};

export const NORTHWIND: ClientOption = {
  id: "22222222-2222-4222-8222-222222222222",
  name: "Northwind Supply",
};

/* A response nothing reads. */
export const RESPONSE = {} as unknown as Response;

/** A request with route params and a query, as a page's load function reads it. */
export function request(
  params: Record<string, string> = {},
  query: Record<string, string> = {},
): Request {
  return { params, query } as unknown as Request;
}

export const ADA: UserOption = { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", name: "Ada Park" };

export const BEN: UserOption = { id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", name: "Ben Ortiz" };

export const CAL: UserOption = { id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", name: "Cal Reyes" };

export const NO_ID = "00000000-0000-4000-8000-000000000000";

export const LINE_ONE = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

export const LINE_TWO = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

/** Every action, in the order of the enum. */
export const ACTIONS: WorkJobsAction[] = [
  WorkJobsAction.Read,
  WorkJobsAction.ManageJobs,
  WorkJobsAction.Schedule,
  WorkJobsAction.Work,
  WorkJobsAction.Request,
  WorkJobsAction.ManageProperties,
  WorkJobsAction.ManageServices,
  WorkJobsAction.ManageCrews,
  WorkJobsAction.ManagePlans,
  WorkJobsAction.Bill,
];

/**
 * Configures the package as an app would: every action allowed, two
 * clients, three people, and Ada signed in. `fns` replaces hooks.
 */
export function setUp(fns: WorkJobsHooks = {}, opts: WorkJobsOptions = {}): void {
  configure(opts, {
    authorize: () => true,
    currentUserId: () => ADA.id,
    clients: () => [HARBOR, NORTHWIND],
    users: () => [ADA, BEN, CAL],
    ...fns,
  });
}

/** Configures the package with a hook that allows only the actions named. */
export function allowOnly(actions: WorkJobsAction[], fns: WorkJobsHooks = {}): void {
  setUp({
    authorize: (action) => {
      if (!actions.includes(action)) {
        throw new ForbiddenError(`refused ${WorkJobsAction[action]}`);
      }

      return true;
    },
    ...fns,
  });
}

/**
 * The id of a user no other call returns. A person is in one crew, so a
 * test that puts a person in a crew uses one of its own: two test files
 * that put the same person in a crew at once would wait on each other.
 */
export function person(): string {
  return uuidv7();
}

/** Text no other call returns, for a column that holds one row of a value. */
export function unique(word: string): string {
  return `${word} ${uuidv7().slice(-12)}`;
}

/** A service of the price list: 45 minutes for 60 dollars. */
export function service(name: string = "Mowing", priceCents: number = 6000): Service {
  return recordService({ name: unique(name), priceCents, durationMinutes: 45 });
}

/** A property of Harbor Dental. */
export function property(clientId: string = HARBOR.id, name: string = "Office"): Property {
  return recordProperty({
    clientId,
    name,
    addressLine1: "12 Quay Street",
    city: "Port Haven",
    accessNote: "Gate code 4411",
  });
}

/** A crew with the people named as its members. */
export function crew(name: string = "North", userIds: string[] = []): Crew {
  const made = recordCrew({ name: unique(name) });

  return userIds.length === 0 ? made : recordCrewMembers(made.id, userIds);
}

/** A property, a service and a crew, each new. */
export interface Ground {
  property: Property;
  service: Service;
  crew: Crew;
}

export function ground(): Ground {
  return { property: property(), service: service(), crew: crew() };
}

/** A job at a ground's property for its service. With no day it is unscheduled. */
export function job(made: Ground, fields: RecordedJob = {}): Job {
  return recordJob({ propertyId: made.property.id, serviceId: made.service.id, ...fields });
}
