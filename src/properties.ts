import { NotFoundError, Sql, ValidationError, db, sql } from "@elements/app";
import {
  PAGE_LIMIT,
  TEXT_LIMIT,
  addressPart,
  capped,
  checkedId,
  checkedName,
  isId,
  optionalId,
  pageOffset,
  rowLimit,
} from "./checks";
import { propertyColumns } from "./columns";
import { authorize, clientOptions, hasClients, requireUser } from "./configure";
import {
  NewProperty,
  Paged,
  Property,
  PropertyFilter,
  PropertyStatus,
  WorkJobsAction,
} from "./models";
import { named, sentId } from "./viewer";

/* The where clause of a property filter. */
function propertyFilter(filter: PropertyFilter): Sql {
  const filters: Sql[] = [sql`true`];

  if (filter.clientId !== undefined) {
    filters.push(sql`p.clientId = ${checkedId(filter.clientId, "A customer")}`);
  }

  if (filter.status !== undefined) {
    filters.push(sql`p.status = ${filter.status}`);
  }

  return sql.join(filters, sql` and `);
}

/**
 * The properties that pass a filter, by name.
 *
 * @server
 */
export function listProperties(filter: PropertyFilter = {}): Property[] {
  return db.query<Property>`
    select ${propertyColumns()}
    from workJobs.properties p
    where ${propertyFilter(filter)}
    order by
      lower(p.name),
      p.id
  `.all();
}

/* The most characters of a search of properties. A longer search is cut. */
const SEARCH_LIMIT = 100;

/**
 * One page of the properties a search finds, by name, and how many it
 * finds. The search is text of the property's name, its street or its
 * city, without regard to case, and empty text finds every property.
 * clientIds are the clients whose own name matched the search, from the
 * app's clients hook: their properties are found too. page counts from 1,
 * and a page holds 200 properties at most.
 *
 * @server
 */
export function listPropertiesPage(
  search: string,
  clientIds: string[],
  page: number,
  pageSize: number,
): Paged<Property> {
  const text = search.trim().slice(0, SEARCH_LIMIT);
  const owners = clientIds.filter(isId);
  const size = rowLimit(pageSize, PAGE_LIMIT);

  const where = text === "" ? sql`true` : sql`
    (
      position(
        lower(${text})
        in lower(p.name || ' ' || p.addressLine1 || ' ' || coalesce(p.city, ''))
      ) > 0
      or p.clientId = any(${owners}::uuid[])
    )
  `;

  const counted = db.query<{ total: number }>`
    select count(*)::int as total
    from workJobs.properties p
    where ${where}
  `.firstOrThrow();

  const rows = db.query<Property>`
    select ${propertyColumns()}
    from workJobs.properties p
    where ${where}
    order by
      lower(p.name),
      lower(p.addressLine1),
      p.id
    limit ${size}::int
    offset ${pageOffset(page, size)}::bigint
  `.all();

  return { rows, total: counted.total };
}

/**
 * The properties of one client that take jobs, by name. A client id that
 * is not the text of an id has none.
 *
 * @server
 */
export function propertiesOfClient(clientId: string): Property[] {
  if (!isId(clientId)) {
    return [];
  }

  return listProperties({ clientId, status: PropertyStatus.Active });
}

/**
 * The property with an id, or null when no property has the id.
 *
 * @server
 */
export function storedProperty(id: string): Property | null {
  if (!isId(id)) {
    return null;
  }

  return db.query<Property>`
    select ${propertyColumns()}
    from workJobs.properties p
    where p.id = ${id}
  `.first() ?? null;
}

/**
 * The property with an id. It throws a NotFoundError when no property has
 * the id.
 *
 * @server
 */
export function findProperty(id: string): Property {
  const property = storedProperty(id);

  if (property === null) {
    throw new NotFoundError("No property has that id.");
  }

  return property;
}

/* An optional field of a property as it is sent or stored. */
type Given = string | null | undefined;

/* What a property will hold: the input over the stored row, checked. A
   stored property keeps its client. */
function checkedProperty(
  input: NewProperty,
  stored: Property | null,
): Omit<Property, "id" | "createdAt" | "updatedAt"> {
  const status = input.status ?? stored?.status ?? PropertyStatus.Active;
  const kept = (given: Given, held: Given): string | null => {
    return given === undefined ? held ?? null : addressPart(given);
  };

  if (!Object.values(PropertyStatus).includes(status)) {
    throw new ValidationError("A property is active or archived.");
  }

  const addressLine1 = addressPart(input.addressLine1);

  if (addressLine1 === null) {
    throw new ValidationError("A property needs an address.");
  }

  const accessNote = input.accessNote === undefined
    ? stored?.accessNote ?? null
    : capped(input.accessNote, TEXT_LIMIT, `An access note is at most ${TEXT_LIMIT} characters.`);

  return {
    clientId: stored?.clientId ?? checkedId(input.clientId, "A property's customer"),
    name: checkedName(input.name, "A property"),
    addressLine1,
    addressLine2: kept(input.addressLine2, stored?.addressLine2),
    city: kept(input.city, stored?.city),
    region: kept(input.region, stored?.region),
    postalCode: kept(input.postalCode, stored?.postalCode),
    country: kept(input.country, stored?.country),
    accessNote,
    status,
  };
}

/**
 * Adds a property, or with an id changes it, with no access check. An app
 * calls it from a seed or a job. A stored property keeps its client, and in
 * a change a field left out keeps its value. newId is the id a new
 * property gets, and null lets the database give one.
 *
 * @server
 */
export function recordProperty(input: NewProperty, newId: string | null = null): Property {
  return db.tx(() => {
    const stored = input.id === undefined ? null : findProperty(input.id);
    const property = checkedProperty(input, stored);

    if (stored === null) {
      return db.query<Property>`
        insert into workJobs.properties as p (
          id,
          clientId,
          name,
          addressLine1,
          addressLine2,
          city,
          region,
          postalCode,
          country,
          accessNote,
          status
        ) values (
          coalesce(${newId}::uuid, uuidGenerateV7()),
          ${property.clientId},
          ${property.name},
          ${property.addressLine1},
          ${property.addressLine2}::text,
          ${property.city}::text,
          ${property.region}::text,
          ${property.postalCode}::text,
          ${property.country}::text,
          ${property.accessNote}::text,
          ${property.status}
        )
        returning ${propertyColumns()}
      `.firstOrThrow();
    }

    return db.query<Property>`
      update workJobs.properties p
      set
        name = ${property.name},
        addressLine1 = ${property.addressLine1},
        addressLine2 = ${property.addressLine2}::text,
        city = ${property.city}::text,
        region = ${property.region}::text,
        postalCode = ${property.postalCode}::text,
        country = ${property.country}::text,
        accessNote = ${property.accessNote}::text,
        status = ${property.status}
      where p.id = ${stored.id}
      returning ${propertyColumns()}
    `.firstOrThrow();
  });
}

/* Whether the client is one the app's clients hook offers. With no hook
   every client id is taken as given. */
function checkClientOffered(clientId: string): void {
  if (!hasClients()) {
    return;
  }

  if (!clientOptions().some((client) => client.id === clientId)) {
    throw new ValidationError("No customer has that id.");
  }
}

/**
 * Adds a property, or with an id changes it. It needs the ManageProperties
 * action: for a stored property the hook is asked about the stored
 * property's client, and for a new one about the client sent, which must
 * be one the app's clients hook offers. A stored property keeps its client.
 *
 * @rpc
 */
export function saveProperty(input: NewProperty): Property {
  requireUser();

  // Both ids are read once, here, and a value that is not an id is refused
  // before the hook is asked. Every line below uses these values.
  const id = input.id === undefined ? undefined : sentId(input.id, "property");
  const clientId = optionalId(input.clientId, "A property's customer") ?? undefined;
  const stored = id === undefined
    ? null
    : named(storedProperty(id), WorkJobsAction.ManageProperties, {}, "property");

  if (stored === null) {
    const client = checkedId(clientId, "A property's customer");

    authorize(WorkJobsAction.ManageProperties, { clientId: client });
    checkClientOffered(client);
  } else {
    authorize(WorkJobsAction.ManageProperties, {
      clientId: stored.clientId,
      propertyId: stored.id,
    });
  }

  // Named fields of what the browser sent, and no other.
  return recordProperty({
    id: stored?.id,
    clientId,
    name: input.name,
    addressLine1: input.addressLine1,
    addressLine2: input.addressLine2,
    city: input.city,
    region: input.region,
    postalCode: input.postalCode,
    country: input.country,
    accessNote: input.accessNote,
    status: input.status ?? undefined,
  });
}

/**
 * Archives a property: it stays on the jobs done there and takes no new
 * job. It needs the ManageProperties action, asked about the stored
 * property's client.
 *
 * @rpc
 */
export function archiveProperty(id: string): Property {
  requireUser();

  const propertyId = sentId(id, "property");
  const stored = named(storedProperty(propertyId), WorkJobsAction.ManageProperties, {}, "property");

  authorize(WorkJobsAction.ManageProperties, { clientId: stored.clientId, propertyId: stored.id });

  return db.query<Property>`
    update workJobs.properties p
    set status = ${PropertyStatus.Archived}
    where p.id = ${stored.id}
    returning ${propertyColumns()}
  `.firstOrThrow();
}
