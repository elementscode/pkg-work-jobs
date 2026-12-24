import { NotFoundError, Sql, ValidationError, db, sql } from "@elements/app";
import { checkedId, checkedName, isId, optionalId } from "./checks";
import { authorize, hasUsers, requireUser, userOptions } from "./configure";
import { Crew, CrewMember, CrewStatus, NewCrew, WorkJobsAction } from "./models";
import { named, sentId } from "./viewer";

/* A crew as a query reads it, before its members are added. */
type CrewRow = Omit<Crew, "members">;

/* The crews a where clause keeps, by name, each with its members: the lead
   first, then the others in the order they joined. */
function readCrews(where: Sql): Crew[] {
  const crews = db.query<CrewRow>`
    select
      c.id,
      c.createdAt,
      c.updatedAt,
      c.name,
      c.status
    from workJobs.crews c
    where ${where}
    order by
      lower(c.name),
      c.id
  `.all();

  const members = db.query<CrewMember & { crewId: string }>`
    select
      m.crewId,
      m.userId,
      m.isLead
    from workJobs.crewMembers m
    where m.crewId = any(${crews.map((crew) => crew.id)}::uuid[])
    order by
      m.isLead desc,
      m.createdAt,
      m.id
  `.all();

  return crews.map((crew) => {
    const own = members.filter((member) => member.crewId === crew.id);

    return {
      ...crew,
      members: own.map((member) => ({ userId: member.userId, isLead: member.isLead })),
    };
  });
}

/**
 * Every crew, or the crews of one status, by name, each with its members.
 *
 * @server
 */
export function listCrews(status?: CrewStatus): Crew[] {
  return readCrews(status === undefined ? sql`true` : sql`c.status = ${status}`);
}

/**
 * The crew with an id, with its members, or null when no crew has the id.
 *
 * @server
 */
export function storedCrew(id: string): Crew | null {
  if (!isId(id)) {
    return null;
  }

  return readCrews(sql`c.id = ${id}`)[0] ?? null;
}

/**
 * The crew with an id, with its members. It throws a NotFoundError when no
 * crew has the id.
 *
 * @server
 */
export function findCrew(id: string): Crew {
  const crew = storedCrew(id);

  if (crew === null) {
    throw new NotFoundError("No crew has that id.");
  }

  return crew;
}

/**
 * The crew a user is a member of, with its members, or null for a user in
 * no crew. A user id that is not the text of an id is in no crew.
 *
 * @server
 */
export function crewOfUser(userId: string): Crew | null {
  if (!isId(userId)) {
    return null;
  }

  const crews = readCrews(sql`
    c.id in (
      select m.crewId
      from workJobs.crewMembers m
      where m.userId = ${userId}
    )
  `);

  return crews[0] ?? null;
}

/* Refuses a name another crew has, whatever its capitals. The database
   holds the same rule with a unique index. */
function checkNameFree(name: string, id: string | null): void {
  const taken = db.query<{ id: string }>`
    select c.id
    from workJobs.crews c
    where
      lower(c.name) = lower(${name})
      and c.id is distinct from ${id}::uuid
    limit 1
  `;

  if (!taken.empty()) {
    throw new ValidationError("Another crew has that name.");
  }
}

/**
 * Adds a crew, or with an id changes its name and status, with no access
 * check. An app calls it from a seed or a job. In a change, a status left
 * out keeps its value.
 *
 * @server
 */
export function recordCrew(input: NewCrew): Crew {
  return db.tx(() => {
    const stored = input.id === undefined ? null : findCrew(input.id);
    const name = checkedName(input.name, "A crew");
    const status = input.status ?? stored?.status ?? CrewStatus.Active;

    if (!Object.values(CrewStatus).includes(status)) {
      throw new ValidationError("A crew is active or archived.");
    }

    checkNameFree(name, stored?.id ?? null);

    if (stored === null) {
      const added = db.query<{ id: string }>`
        insert into workJobs.crews (
          name,
          status
        ) values (
          ${name},
          ${status}
        )
        returning id
      `.firstOrThrow();

      return findCrew(added.id);
    }

    db.query`
      update workJobs.crews c
      set
        name = ${name},
        status = ${status}
      where c.id = ${stored.id}
    `;

    return findCrew(stored.id);
  });
}

/**
 * Makes a list of people the members of a crew, with no access check: the
 * people not in the list leave the crew and the others join it. leadUserId
 * is the one of them who leads the crew, or null for no lead. A person is
 * in one crew, so a person who is a member of another crew is refused with
 * a ValidationError and nothing is written.
 *
 * @server
 */
export function recordCrewMembers(
  crewId: string,
  userIds: string[],
  leadUserId: string | null = null,
): Crew {
  const ids = [...new Set(userIds.map((id) => checkedId(id, "A crew member")))];
  const lead = leadUserId === null ? null : checkedId(leadUserId, "A crew's lead");

  return db.tx(() => {
    const crew = findCrew(crewId);

    const elsewhere = db.query<{ userId: string }>`
      select m.userId
      from workJobs.crewMembers m
      where
        m.userId = any(${ids}::uuid[])
        and m.crewId <> ${crew.id}
      limit 1
    `;

    if (!elsewhere.empty()) {
      throw new ValidationError("This person is already in a crew.");
    }

    db.query`
      delete from workJobs.crewMembers m
      where
        m.crewId = ${crew.id}
        and m.userId <> all(${ids}::uuid[])
    `;

    db.query`
      insert into workJobs.crewMembers (
        crewId,
        userId
      )
      select
        ${crew.id}::uuid,
        added.userId
      from unnest(${ids}::uuid[]) with ordinality as added(userId, place)
      order by added.place
      on conflict (userId) do nothing
    `;

    db.query`
      update workJobs.crewMembers m
      set isLead = (m.userId is not distinct from ${lead}::uuid)
      where
        m.crewId = ${crew.id}
        and m.isLead <> (m.userId is not distinct from ${lead}::uuid)
    `;

    return findCrew(crew.id);
  });
}

/**
 * Adds a crew, or with an id changes its name and status. It needs the
 * ManageCrews action, asked about the stored crew for a change.
 *
 * @rpc
 */
export function saveCrew(input: NewCrew): Crew {
  requireUser();

  // The id is read once, here, and a value that is not an id is refused
  // before the hook is asked. Every line below uses this one value.
  const id = input.id === undefined ? undefined : sentId(input.id, "crew");
  const stored = id === undefined
    ? null
    : named(storedCrew(id), WorkJobsAction.ManageCrews, {}, "crew");

  authorize(WorkJobsAction.ManageCrews, { crewId: stored?.id ?? null });

  // Named fields of what the browser sent, and no other.
  return recordCrew({ id: stored?.id, name: input.name, status: input.status ?? undefined });
}

/**
 * Makes a list of people the members of a crew, as recordCrewMembers does.
 * It needs the ManageCrews action, asked about the stored crew. Each person
 * must be one the app's users hook offers. A person who is a member of
 * another crew is refused.
 *
 * @rpc
 */
export function setCrewMembers(
  crewId: string,
  userIds: string[],
  leadUserId: string | null = null,
): Crew {
  requireUser();

  // Every id is read once, here, and a value that is not an id is refused
  // before the hook is asked. Every line below uses these values.
  const id = sentId(crewId, "crew");
  const ids = checkedIds(userIds);
  const lead = optionalId(leadUserId, "A crew's lead") ?? null;
  const stored = named(storedCrew(id), WorkJobsAction.ManageCrews, {}, "crew");

  authorize(WorkJobsAction.ManageCrews, { crewId: stored.id });

  if (lead !== null && !ids.includes(lead)) {
    throw new ValidationError("A crew's lead is one of its members.");
  }

  if (hasUsers()) {
    const offered = new Set(userOptions().map((user) => user.id));

    if (ids.some((userId) => !offered.has(userId))) {
      throw new ValidationError("No person who can be in a crew has that id.");
    }
  }

  return recordCrewMembers(stored.id, ids, lead);
}

/* The user ids a browser sent as a crew's members, each checked. A value
   that is not a list is refused like an id that is not an id. */
function checkedIds(userIds: unknown): string[] {
  if (!Array.isArray(userIds)) {
    throw new ValidationError("A crew member needs an id, a UUID.");
  }

  return [...new Set(userIds.map((userId) => checkedId(userId, "A crew member")))];
}
