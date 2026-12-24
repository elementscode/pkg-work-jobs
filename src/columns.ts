import { Sql, sql } from "@elements/app";

/**
 * The columns of a service, for a query that reads workJobs.services as `s`.
 *
 * @server
 */
export function serviceColumns(): Sql {
  return sql`
    s.id,
    s.createdAt,
    s.updatedAt,
    s.name,
    s.description,
    s.priceCents::float8 as priceCents,
    s.durationMinutes,
    s.status
  `;
}

/**
 * The columns of a property, for a query that reads workJobs.properties as
 * `p`.
 *
 * @server
 */
export function propertyColumns(): Sql {
  return sql`
    p.id,
    p.createdAt,
    p.updatedAt,
    p.clientId,
    p.name,
    p.addressLine1,
    p.addressLine2,
    p.city,
    p.region,
    p.postalCode,
    p.country,
    p.accessNote,
    p.status
  `;
}

/**
 * The columns of a plan, for a query that reads workJobs.plans as `pl`
 * joined to its property as `p`.
 *
 * @server
 */
export function planColumns(): Sql {
  return sql`
    pl.id,
    pl.createdAt,
    pl.updatedAt,
    pl.propertyId,
    p.clientId,
    pl.serviceId,
    pl.crewId,
    pl.everyWeeks,
    pl.weekday,
    pl.startMinute,
    pl.endMinute,
    pl.startsOn::text as startsOn,
    pl.endsOn::text as endsOn,
    pl.priceCents::float8 as priceCents,
    pl.status,
    pl.generatedThroughOn::text as generatedThroughOn
  `;
}

/**
 * The columns of a job, for a query that reads workJobs.jobs as `j`.
 *
 * @server
 */
export function jobColumns(): Sql {
  return sql`
    j.id,
    j.createdAt,
    j.updatedAt,
    j.number::float8 as number,
    j.clientId,
    j.propertyId,
    j.serviceId,
    j.planId,
    j.source,
    j.scheduledOn::text as scheduledOn,
    j.preferredOn::text as preferredOn,
    j.startMinute,
    j.endMinute,
    j.durationMinutes,
    j.crewId,
    j.boardRank,
    j.status,
    j.instructions,
    j.priceCents::float8 as priceCents,
    j.startedAt,
    j.finishedAt,
    j.canceledAt,
    j.invoiceLineId
  `;
}

/**
 * The place a job takes when it goes last in a crew's day: one past the
 * highest rank among the jobs of that day and that crew. `day` is a day as
 * text or null, and `crewId` an id or null.
 *
 * @server
 */
export function lastRank(day: string | null, crewId: string | null): Sql {
  return sql`
    (
      select coalesce(max(o.boardRank), 0) + 1
      from workJobs.jobs o
      where
        o.scheduledOn is not distinct from ${day}::date
        and o.crewId is not distinct from ${crewId}::uuid
    )
  `;
}
