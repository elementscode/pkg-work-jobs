import { NotFoundError, ValidationError, db, sql } from "@elements/app";
import { TEXT_LIMIT, capped, checkedDuration, checkedName, checkedPrice, isId } from "./checks";
import { serviceColumns } from "./columns";
import { authorize, requireUser } from "./configure";
import { NewService, Service, ServiceStatus, WorkJobsAction } from "./models";
import { named, priced, sentId } from "./viewer";

/**
 * The price list: every service, or the services of one status, by name.
 * Each carries its price.
 *
 * @server
 */
export function listServices(status?: ServiceStatus): Service[] {
  const where = status === undefined ? sql`true` : sql`s.status = ${status}`;

  return db.query<Service>`
    select ${serviceColumns()}
    from workJobs.services s
    where ${where}
    order by
      lower(s.name),
      s.id
  `.all();
}

/**
 * The service with an id, or null when no service has the id.
 *
 * @server
 */
export function storedService(id: string): Service | null {
  if (!isId(id)) {
    return null;
  }

  return db.query<Service>`
    select ${serviceColumns()}
    from workJobs.services s
    where s.id = ${id}
  `.first() ?? null;
}

/**
 * The service with an id. It throws a NotFoundError when no service has
 * the id.
 *
 * @server
 */
export function findService(id: string): Service {
  const service = storedService(id);

  if (service === null) {
    throw new NotFoundError("No service has that id.");
  }

  return service;
}

/* What a service will hold: the input over the stored row, checked. */
function checkedService(
  input: NewService,
  stored: Service | null,
): Omit<Service, "id" | "createdAt" | "updatedAt"> {
  const status = input.status ?? stored?.status ?? ServiceStatus.Active;
  const priceCents = input.priceCents ?? stored?.priceCents ?? 0;
  const durationMinutes = input.durationMinutes ?? stored?.durationMinutes;

  if (!Object.values(ServiceStatus).includes(status)) {
    throw new ValidationError("A service is active or archived.");
  }

  const description = input.description === undefined
    ? stored?.description ?? null
    : capped(input.description, TEXT_LIMIT, `A description is at most ${TEXT_LIMIT} characters.`);

  return {
    name: checkedName(input.name, "A service"),
    description,
    priceCents: checkedPrice(priceCents),
    durationMinutes: checkedDuration(durationMinutes),
    status,
  };
}

/* Refuses a name another service has, whatever its capitals. The database
   holds the same rule with a unique index. */
function checkNameFree(name: string, id: string | null): void {
  const taken = db.query<{ id: string }>`
    select s.id
    from workJobs.services s
    where
      lower(s.name) = lower(${name})
      and s.id is distinct from ${id}::uuid
    limit 1
  `;

  if (!taken.empty()) {
    throw new ValidationError("Another service has that name.");
  }
}

/**
 * Adds a service to the price list, or with an id changes it, with no
 * access check. An app calls it from a seed or a job. In a change, a field
 * left out keeps its value. A new service needs a durationMinutes, and
 * costs 0 with no priceCents.
 *
 * @server
 */
export function recordService(input: NewService): Service {
  return db.tx(() => {
    const stored = input.id === undefined ? null : findService(input.id);
    const service = checkedService(input, stored);

    checkNameFree(service.name, stored?.id ?? null);

    if (stored === null) {
      return db.query<Service>`
        insert into workJobs.services as s (
          name,
          description,
          priceCents,
          durationMinutes,
          status
        ) values (
          ${service.name},
          ${service.description}::text,
          ${service.priceCents}::bigint,
          ${service.durationMinutes}::int,
          ${service.status}
        )
        returning ${serviceColumns()}
      `.firstOrThrow();
    }

    return db.query<Service>`
      update workJobs.services s
      set
        name = ${service.name},
        description = ${service.description}::text,
        priceCents = ${service.priceCents}::bigint,
        durationMinutes = ${service.durationMinutes}::int,
        status = ${service.status}
      where s.id = ${stored.id}
      returning ${serviceColumns()}
    `.firstOrThrow();
  });
}

/**
 * Adds a service to the price list, or with an id changes it. It needs the
 * ManageServices action. A priceCents also needs the Bill action, whatever
 * the amount, and a caller without it gets the service back with a null
 * priceCents. A new service with no priceCents costs 0.
 *
 * @rpc
 */
export function saveService(input: NewService): Service {
  requireUser();

  // The id is read once, here, and a value that is not an id is refused
  // before the hook is asked. Every line below uses this one value.
  const id = input.id === undefined ? undefined : sentId(input.id, "service");
  const stored = id === undefined
    ? null
    : named(storedService(id), WorkJobsAction.ManageServices, {}, "service");

  authorize(WorkJobsAction.ManageServices);

  const priceCents = input.priceCents ?? undefined;

  // A priceCents needs the Bill action whatever the amount is, the stored
  // price included, so the answer tells a caller without Bill nothing
  // about the stored price.
  if (priceCents !== undefined) {
    authorize(WorkJobsAction.Bill);
  }

  // Named fields of what the browser sent, and no other.
  const saved = recordService({
    id: stored?.id,
    name: input.name,
    description: input.description,
    priceCents,
    durationMinutes: input.durationMinutes ?? undefined,
    status: input.status ?? undefined,
  });

  return priced(saved);
}

/**
 * Archives a service: it stays on the jobs that have it and is given to no
 * new job. It needs the ManageServices action. A caller without the Bill
 * action gets the service back with a null priceCents.
 *
 * @rpc
 */
export function archiveService(id: string): Service {
  requireUser();

  const serviceId = sentId(id, "service");
  const stored = named(storedService(serviceId), WorkJobsAction.ManageServices, {}, "service");

  authorize(WorkJobsAction.ManageServices);

  const archived = db.query<Service>`
    update workJobs.services s
    set status = ${ServiceStatus.Archived}
    where s.id = ${stored.id}
    returning ${serviceColumns()}
  `.firstOrThrow();

  return priced(archived);
}
