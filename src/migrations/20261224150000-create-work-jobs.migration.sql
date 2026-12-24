-- create work jobs
--
-- The visits of a field service business in its own schema.
-- workJobs.services is the price list. workJobs.properties is the places of
-- a client where work is done. workJobs.crews and workJobs.crewMembers are
-- the people who do it. workJobs.plans is a visit that repeats, and
-- workJobs.jobs is one visit. workJobs.jobNotes is what people wrote on a
-- job. Money is whole cents. A column that ends in On is a calendar day, a
-- column that ends in At is an instant, and a column that ends in Minute is
-- minutes after midnight, so a time window is two integers and no time zone
-- is stored.
--
-- Every statement can run twice without error, and names only the workJobs
-- schema.

create schema if not exists workJobs;

create or replace function workJobs.touchUpdatedAt()
returns trigger
language plpgsql
as $$
begin
  new.updatedAt = now();
  return new;
end;
$$;

-- A day as text, 2026-06-01. It is built from the parts of the day, because
-- a cast of a date to text depends on a setting and a generated column takes
-- only an expression that never does.
create or replace function workJobs.dayText(given date)
returns text
language sql
immutable
as $$
  select
    lpad(extract(year from given)::int::text, 4, '0')
    || '-' || lpad(extract(month from given)::int::text, 2, '0')
    || '-' || lpad(extract(day from given)::int::text, 2, '0');
$$;

create table if not exists workJobs.services (
  id uuid primary key default uuidGenerateV7(),
  createdAt timestamptz not null default now(),
  updatedAt timestamptz not null default now(),
  name text not null,

  -- What the service is, for the price list. Null is no description.
  description text,

  -- What one visit costs. A job copies it when the job is made.
  priceCents bigint not null default 0,

  -- How long one visit takes.
  durationMinutes integer not null,

  -- active is offered. archived is kept for the jobs that have it and is
  -- given to no new job. The list is the values of ServiceStatus in
  -- src/models.ts.
  status text not null default 'active' constraint servicesStatusCheck check (
    status in ('active', 'archived')
  ),

  constraint servicesNameGiven check (btrim(name) <> ''),
  constraint servicesDescriptionGiven check (description <> ''),
  constraint servicesPrice check (priceCents >= 0),
  constraint servicesDuration check (durationMinutes > 0)
);

-- The price list has one service of a name, whatever its capitals.
create unique index if not exists servicesName on workJobs.services (lower(name));

create index if not exists servicesStatus on workJobs.services (status);

create or replace trigger servicesTouchUpdatedAt
  before update on workJobs.services
  for each row execute function workJobs.touchUpdatedAt();

create table if not exists workJobs.properties (
  id uuid primary key default uuidGenerateV7(),
  createdAt timestamptz not null default now(),
  updatedAt timestamptz not null default now(),

  -- The client the property belongs to, a row of workClients.clients. The
  -- clients are another package, so this is a plain id the app fills and not
  -- a foreign key.
  clientId uuid not null,

  -- What the client and the office call the place: Home, Lake house.
  name text not null,
  addressLine1 text not null,
  addressLine2 text,
  city text,
  region text,
  postalCode text,
  country text,

  -- What a crew needs to get in: a gate code, a dog. Null is nothing.
  accessNote text,

  -- active takes jobs. archived is kept for the jobs done there and takes
  -- no new job. The list is the values of PropertyStatus in src/models.ts.
  status text not null default 'active' constraint propertiesStatusCheck check (
    status in ('active', 'archived')
  ),

  constraint propertiesNameGiven check (btrim(name) <> ''),
  constraint propertiesAddressGiven check (btrim(addressLine1) <> ''),
  constraint propertiesAddressLine2Given check (addressLine2 <> ''),
  constraint propertiesCityGiven check (city <> ''),
  constraint propertiesRegionGiven check (region <> ''),
  constraint propertiesPostalCodeGiven check (postalCode <> ''),
  constraint propertiesCountryGiven check (country <> ''),
  constraint propertiesAccessNoteGiven check (accessNote <> ''),

  -- The pair a job references, so the database holds that a job's
  -- property is a property of the job's client.
  constraint propertiesIdClient unique (id, clientId)
);

create index if not exists propertiesClientId on workJobs.properties (clientId);

create index if not exists propertiesStatus on workJobs.properties (status);

create or replace trigger propertiesTouchUpdatedAt
  before update on workJobs.properties
  for each row execute function workJobs.touchUpdatedAt();

create table if not exists workJobs.crews (
  id uuid primary key default uuidGenerateV7(),
  createdAt timestamptz not null default now(),
  updatedAt timestamptz not null default now(),
  name text not null,

  -- active is given jobs. archived is kept for the jobs it did and is given
  -- no new job. The list is the values of CrewStatus in src/models.ts.
  status text not null default 'active' constraint crewsStatusCheck check (
    status in ('active', 'archived')
  ),

  constraint crewsNameGiven check (btrim(name) <> '')
);

-- A business has one crew of a name, whatever its capitals.
create unique index if not exists crewsName on workJobs.crews (lower(name));

create or replace trigger crewsTouchUpdatedAt
  before update on workJobs.crews
  for each row execute function workJobs.touchUpdatedAt();

create table if not exists workJobs.crewMembers (
  id uuid primary key default uuidGenerateV7(),
  createdAt timestamptz not null default now(),
  updatedAt timestamptz not null default now(),

  -- A member is part of the crew.
  crewId uuid not null references workJobs.crews (id) on delete cascade,

  -- The person, a row of auth.users. A plain id the app fills and not a
  -- foreign key.
  userId uuid not null,

  -- Whether the person leads the crew.
  isLead boolean not null default false,

  -- A person is in one crew.
  constraint crewMembersUserId unique (userId)
);

create index if not exists crewMembersCrewId on workJobs.crewMembers (crewId);

create or replace trigger crewMembersTouchUpdatedAt
  before update on workJobs.crewMembers
  for each row execute function workJobs.touchUpdatedAt();

create table if not exists workJobs.plans (
  id uuid primary key default uuidGenerateV7(),
  createdAt timestamptz not null default now(),
  updatedAt timestamptz not null default now(),

  -- The property the visits are at. A job of the plan is for the property's
  -- client.
  propertyId uuid not null references workJobs.properties (id) on delete restrict,
  serviceId uuid not null references workJobs.services (id) on delete restrict,

  -- The crew that usually does the visits. Null is no usual crew.
  crewId uuid references workJobs.crews (id) on delete restrict,

  -- A visit every so many weeks, on a day of the week. Monday is 1 and
  -- Sunday is 7.
  everyWeeks integer not null default 1,
  weekday integer not null,

  -- The time window of each visit, in minutes after midnight. Both are null
  -- for a visit at any time of the day.
  startMinute integer,
  endMinute integer,

  -- The first day a visit can be on, and the last. A null endsOn is no end.
  startsOn date not null,
  endsOn date,

  -- What each visit costs. A job of the plan copies it.
  priceCents bigint not null,

  -- active makes jobs. paused makes none until it is active again. ended
  -- makes no more. The list is the values of PlanStatus in src/models.ts.
  status text not null default 'active' constraint plansStatusCheck check (
    status in ('active', 'paused', 'ended')
  ),

  -- The last day the plan's jobs were made through. Null is never.
  generatedThroughOn date,

  constraint plansEveryWeeks check (everyWeeks between 1 and 52),
  constraint plansWeekday check (weekday between 1 and 7),
  constraint plansWindowWhole check ((startMinute is null) = (endMinute is null)),
  constraint plansWindow check (startMinute >= 0 and endMinute <= 1440 and endMinute > startMinute),
  constraint plansDays check (endsOn >= startsOn),
  constraint plansPrice check (priceCents >= 0)
);

create index if not exists plansPropertyId on workJobs.plans (propertyId);

create index if not exists plansServiceId on workJobs.plans (serviceId);

create index if not exists plansCrewId on workJobs.plans (crewId);

create index if not exists plansStatus on workJobs.plans (status);

create or replace trigger plansTouchUpdatedAt
  before update on workJobs.plans
  for each row execute function workJobs.touchUpdatedAt();

-- The number a customer and the office say aloud, from 1001: Job 1042.
create sequence if not exists workJobs.jobNumbers start with 1001;

create table if not exists workJobs.jobs (
  id uuid primary key default uuidGenerateV7(),
  createdAt timestamptz not null default now(),
  updatedAt timestamptz not null default now(),
  number bigint not null default nextval('workJobs.jobNumbers'),

  -- The client the job is for, a row of workClients.clients. A plain id and
  -- not a foreign key, because the clients are another package.
  clientId uuid not null,
  propertyId uuid not null,
  serviceId uuid not null references workJobs.services (id) on delete restrict,

  -- The plan that made the job. Null is a single job.
  planId uuid references workJobs.plans (id) on delete restrict,

  -- Who made the job. office: a person of the business. plan: a recurring
  -- plan. request: a customer who asked for a visit. The list is the values
  -- of JobSource in src/models.ts.
  source text not null default 'office' constraint jobsSourceCheck check (
    source in ('office', 'plan', 'request')
  ),

  -- The day of the visit. Null is no day yet.
  scheduledOn date,

  -- The day a customer asked for. The office reads it and sets scheduledOn.
  preferredOn date,

  -- The time window of the visit, in minutes after midnight. Both are null
  -- for a visit at any time of the day.
  startMinute integer,
  endMinute integer,

  -- How long the visit takes.
  durationMinutes integer not null,

  -- The crew that does the visit. Null is unassigned.
  crewId uuid references workJobs.crews (id) on delete restrict,

  -- The job's place in its crew's day. A lower number is earlier.
  boardRank double precision not null default 0,

  -- unscheduled has no day yet. scheduled has a day. inProgress was started
  -- by its crew. done was finished. canceled will not happen. The list is
  -- the values of JobStatus in src/models.ts.
  status text not null default 'unscheduled' constraint jobsStatusCheck check (
    status in ('unscheduled', 'scheduled', 'inProgress', 'done', 'canceled')
  ),

  -- What the office tells the crew. Null is nothing.
  instructions text,

  -- What the visit costs. It is copied from the service or the plan when
  -- the job is made, and is then a fact of the job: a price list that
  -- changes later does not change it.
  priceCents bigint not null,
  startedAt timestamptz,
  finishedAt timestamptz,
  canceledAt timestamptz,

  -- The line of the invoice that billed the job, a row of
  -- accountingInvoices.lines. A plain id the app fills and not a foreign
  -- key. Null until the job is invoiced.
  invoiceLineId uuid,

  -- The day as text, or unscheduled, and the Monday of the day's week as
  -- text, or unscheduled. A live view is opened on one value of a column,
  -- and a null day cannot be one, so the board opens its views on these.
  boardDay text not null generated always as (
    case
      when scheduledOn is null then 'unscheduled'
      else workJobs.dayText(scheduledOn)
    end
  ) stored,
  boardWeek text not null generated always as (
    case
      when scheduledOn is null then 'unscheduled'
      else workJobs.dayText(scheduledOn - (extract(isodow from scheduledOn)::int - 1))
    end
  ) stored,

  -- The property and the client are referenced together, so a job's
  -- property is always a property of the job's client.
  constraint jobsProperty foreign key (propertyId, clientId)
    references workJobs.properties (id, clientId) on delete restrict,
  constraint jobsNumber unique (number),
  constraint jobsWindowWhole check ((startMinute is null) = (endMinute is null)),
  constraint jobsWindow check (startMinute >= 0 and endMinute <= 1440 and endMinute > startMinute),
  constraint jobsDuration check (durationMinutes > 0),
  constraint jobsInstructionsGiven check (instructions <> ''),
  constraint jobsPrice check (priceCents >= 0),

  -- An unscheduled job has no day. A scheduled, started or finished one has.
  constraint jobsUnscheduledNoDay check (status <> 'unscheduled' or scheduledOn is null),
  constraint jobsScheduledDay check (
    status not in ('scheduled', 'inProgress', 'done') or scheduledOn is not null
  ),

  -- A started or finished job has the crew that did it and when it started.
  constraint jobsStartedCrew check (
    status not in ('inProgress', 'done') or (crewId is not null and startedAt is not null)
  ),

  -- A job has a finishedAt exactly when it is done, and a canceledAt exactly
  -- when it is canceled.
  constraint jobsFinished check ((status = 'done') = (finishedAt is not null)),
  constraint jobsCanceled check ((status = 'canceled') = (canceledAt is not null)),

  -- Only a finished job is invoiced.
  constraint jobsInvoicedDone check (invoiceLineId is null or status = 'done')
);

-- The columns of the jobsProperty foreign key, in its order. The index also
-- serves every query that reads the jobs of one property.
create index if not exists jobsPropertyIdClientId on workJobs.jobs (propertyId, clientId);

create index if not exists jobsClientId on workJobs.jobs (clientId);

create index if not exists jobsServiceId on workJobs.jobs (serviceId);

create index if not exists jobsPlanId on workJobs.jobs (planId);

-- A plan makes one job for a day.
create unique index if not exists jobsPlanIdScheduledOn
  on workJobs.jobs (planId, scheduledOn)
  where planId is not null;

create index if not exists jobsCrewId on workJobs.jobs (crewId);

create index if not exists jobsStatus on workJobs.jobs (status);

create index if not exists jobsScheduledOn on workJobs.jobs (scheduledOn);

-- The rows of one column of the board: a day, then a crew, in order.
create index if not exists jobsBoardDay on workJobs.jobs (boardDay, crewId, boardRank);

create index if not exists jobsBoardWeek on workJobs.jobs (boardWeek);

create index if not exists jobsInvoiceLineId on workJobs.jobs (invoiceLineId);

create or replace trigger jobsTouchUpdatedAt
  before update on workJobs.jobs
  for each row execute function workJobs.touchUpdatedAt();

-- A job's status moves only forward: unscheduled to scheduled to inProgress
-- to done. A job that is not done can be canceled, and a scheduled job can
-- lose its day and be unscheduled again. Nothing else is a move a job makes.
create or replace function workJobs.guardJobStatus()
returns trigger
language plpgsql
as $$
begin
  if (old.status = 'unscheduled' and new.status in ('scheduled', 'canceled'))
    or (old.status = 'scheduled' and new.status in ('unscheduled', 'inProgress', 'canceled'))
    or (old.status = 'inProgress' and new.status in ('done', 'canceled'))
  then
    return new;
  end if;

  raise exception 'A job cannot go from % to %.', old.status, new.status
    using errcode = 'check_violation';
end;
$$;

create or replace trigger jobsGuardStatus
  before update of status on workJobs.jobs
  for each row
  when (new.status <> old.status)
  execute function workJobs.guardJobStatus();

-- Keeps an invoiced job as the invoice billed it. A job with an invoice
-- line keeps its client and its price, and cannot move to another invoice
-- line, so a job is never billed twice or altered after the fact. Setting
-- invoiceLineId back to null is allowed: a voided invoice or a removed draft
-- line releases its job.
create or replace function workJobs.guardInvoicedJob()
returns trigger
language plpgsql
as $$
begin
  if new.invoiceLineId is not null and new.invoiceLineId <> old.invoiceLineId then
    raise exception 'A job billed on invoice line % cannot move to another invoice line.', old.invoiceLineId
      using errcode = 'check_violation';
  end if;

  if new.clientId <> old.clientId or new.priceCents <> old.priceCents then
    raise exception 'A job billed on invoice line % keeps its client and its price.', old.invoiceLineId
      using errcode = 'check_violation';
  end if;

  return new;
end;
$$;

create or replace trigger jobsGuardInvoiced
  before update on workJobs.jobs
  for each row
  when (old.invoiceLineId is not null)
  execute function workJobs.guardInvoicedJob();

-- Tells every open board, crew day and job page that a job was written. Each
-- is a live view of workJobs.jobs, and each app server listens on the
-- channel named below. The message is the id of the job, and the app server
-- reads the row before a browser is sent it. With this trigger a write from
-- any place is live: a page, a phone, the job that makes a plan's visits, or
-- SQL typed by hand.
create or replace function workJobs.notifyJob()
returns trigger
language plpgsql
as $$
declare
  written record;
begin
  written := coalesce(new, old);

  perform pg_notify(
    channel_name('workJobs.jobs'),
    json_build_object('op', lower(tg_op), 'id', written.id)::text
  );

  return null;
end;
$$;

create or replace trigger jobsNotifyWrite
  after insert or update or delete on workJobs.jobs
  for each row execute function workJobs.notifyJob();

create table if not exists workJobs.jobNotes (
  id uuid primary key default uuidGenerateV7(),
  createdAt timestamptz not null default now(),
  updatedAt timestamptz not null default now(),

  -- A note is part of its job.
  jobId uuid not null references workJobs.jobs (id) on delete cascade,

  -- The person who wrote the note, a row of auth.users. A plain id the app
  -- fills and not a foreign key.
  userId uuid not null,
  body text not null,

  constraint jobNotesBody check (btrim(body) <> '' and char_length(body) <= 4000)
);

create index if not exists jobNotesJobId on workJobs.jobNotes (jobId, createdAt);

create or replace trigger jobNotesTouchUpdatedAt
  before update on workJobs.jobNotes
  for each row execute function workJobs.touchUpdatedAt();

-- A live row of a job counts its notes, so a note tells the open views of
-- its job that the job's row changed.
create or replace function workJobs.notifyJobNote()
returns trigger
language plpgsql
as $$
declare
  written record;
begin
  written := coalesce(new, old);

  perform pg_notify(
    channel_name('workJobs.jobs'),
    json_build_object('op', 'update', 'id', written.jobId)::text
  );

  return null;
end;
$$;

create or replace trigger jobNotesNotifyWrite
  after insert or delete on workJobs.jobNotes
  for each row execute function workJobs.notifyJobNote();
