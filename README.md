![The schedule board for one day: a column of jobs not yet scheduled, and a column for each crew with its jobs in time order, each with the address, customer, service and state.](.github/work-jobs.png)

# @elements/work-jobs

Jobs at customers' properties for a field services company: a price list,
crews, recurring plans, a live schedule board, a crew's day on a phone, and
finished jobs turned into invoice lines. Money is an integer number of cents.

Install [Elements](https://elements.dev), then add this package to your app:

```bash Terminal
elements install @elements/work-jobs
```

Or tell your agent to add `@elements/work-jobs` to your app.

A customer is a row of another package: this package stores the customer's id
as `clientId`. A job is one visit to a property. A time window is two numbers
of minutes after midnight, so `480` and `600` are 8:00 am to 10:00 am.

## Integration

### Install

```bash Terminal
elements install @elements/work-jobs
```

### Config Keys

No key has to be set. Configuration lists the one optional key.

### Setup

```ts setup/packages.ts
import * as auth from "@elements/auth";
import * as workJobs from "@elements/work-jobs";
import { WorkJobsAction } from "@elements/work-jobs/models";

workJobs.configure({}, {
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

      default:
        return false;
    }
  },
  currentUserId: () => auth.currentUser()?.id ?? null,
  clients: () => [
    {
      id: "9a7c5e3b-1d2f-4a6b-8c0d-2e4f6a8b0c1d",
      name: "First Customer",
    },
  ],
});
```

These three hooks make the pages work, and this call takes the first two
from `@elements/auth`. Every page and function is for a signed-in user: with
nobody signed in the package throws an `AuthError` before it asks
`authorize`. `about.userCrewId` is the crew the signed-in user is a member
of, read from the package's own table, so a crew member starts and finishes
the jobs of their own crew and no other. Each id is a UUID.

### Routes

```ts index.ts
import board from "#app/pages/board";
import job from "#app/pages/job";

app.route("/board", board);
app.route("/jobs/:id", job);
```

```ts app/pages/board/index.ts
import { Request, Response } from "@elements/app";
import load from "@elements/work-jobs/pages/board";
import html from "./template";

export default function route(req: Request, res: Response) {
  return new html({ data: load(req, res) });
}
```

```ehtml app/pages/board/template.ehtml
import "./style.css";
import type { BoardData } from "@elements/work-jobs/pages/board";
import { Board } from "@elements/work-jobs/pages/board/template";

<html lang="en" (data: BoardData)>
  <head><title>{data.title}</title></head>
  <body>
    <Board
      {data}
      links={{
        job: (id) => `/jobs/${id}`,
      }}
    />
  </body>
</html>
```

```css app/pages/board/style.css
@import "#app/shared/styles/page.css";
```

Every page has the same three files, with the folder's name in the two import
paths, the tag and the data type: `pages/my-day`, `<MyDay>` and `MyDayData`.

| Folder | Route | Required `links` | `links` that accept `null` |
|---|---|---|---|
| `board` | `/board` | `job` | |
| `my-day` | `/myday` | `job` | |
| `jobs` | `/jobs` | `job`, `property` | `client` |
| `job` | `/jobs/:id` | `jobs` | `property`, `client`, `invoice`, `board` |
| `properties` | `/properties` | `property` | `client` |
| `property` | `/properties/:id` | `properties`, `job` | `client` |
| `plans` | `/plans` | `property` | |
| `services` | `/services` | | |
| `crews` | `/crews` | | |
| `uninvoiced` | `/uninvoiced` | `job` | `client`, `invoice` |

Each member is `(id: string) => string`, except `jobs` and `properties`,
which are a `string`, and `board`, which is `(day: string) => string` for the
board on a day such as `/board?day=2026-06-01`. `client` and `invoice` are the
app's own pages of one customer and one invoice. With `null` the template
shows no link. `<Services>` and `<Crews>` take `data` alone.

### Menu

| Path | Label | Icon |
|---|---|---|
| `/board` | Board | `calendar` |
| `/myday` | My Day | `smartphone` |
| `/jobs` | Jobs | `list-checks` |
| `/properties` | Properties | `home` |
| `/plans` | Plans | `refresh-cw` |
| `/services` | Services | `file-text` |
| `/crews` | Crews | `user` |
| `/uninvoiced` | Uninvoiced | `inbox` |

### Hooks

With `@elements/auth` and `@elements/work-clients`, the customers and the
people who can be in a crew come from those packages:

```ts setup/packages.ts
clients: () => workClients.clientOptions(),
users: () => auth.listUsers().map((user) => ({ id: user.id, name: user.name || user.email })),
```

A customer asks for a visit with `requestJob`, which needs the `Request`
action. This case allows it for a property of the customer the signed-in
user is linked to, and for no other:

```ts setup/packages.ts
case WorkJobsAction.Request: {
  const user = auth.requireRoles(["client"]);
  const client = workClients.findClientByUserId(user.id);

  return client !== null && about.clientId === client.id;
}
```

`requestJob` asks `Request` a second time inside its transaction, after it
takes a lock on the customer's requests, so a hook that counts a customer's
open requests counts every request written before this one.

`createInvoice` makes the invoice of a customer's finished jobs. This one
makes a draft with `@elements/accounting-invoices`. The app passes it as
`createInvoice: invoiceJobs`.

```ts app/shared/work/invoicing.ts
import * as accountingInvoices from "@elements/accounting-invoices";
import * as workClients from "@elements/work-clients";
import * as workJobs from "@elements/work-jobs";
import type { UninvoicedLine } from "@elements/work-jobs/models";

/** @server */
export function invoiceJobs(clientId: string, lines: UninvoicedLine[]): string {
  const client = workClients.findClient(clientId);

  const invoice = accountingInvoices.createInvoice({
    clientId,
    billTo: {
      name: client.name,
      email: client.billingEmail,
      line1: client.addressLine1,
      line2: client.addressLine2,
      city: client.city,
      region: client.region,
      postalCode: client.postalCode,
      country: client.country,
    },
    lines: lines.map((line) => {
      return {
        description: `${line.serviceName}, ${line.addressLine1}, ${line.scheduledOn}`,
        quantity: 1,
        unitPriceCents: line.amountCents,
        source: "job",
        sourceId: line.jobId,
      };
    }),
  });

  for (let index = 0; index < lines.length; index += 1) {
    workJobs.markInvoiced([lines[index].jobId], invoice.lines[index].id);
  }

  return invoice.id;
}
```

The app tells the package when an invoice is made void or loses a line, from
the invoices package's hooks:
`onLineRemoved: (line) => { workJobs.releaseInvoiced([line.id]); }`, and in
`onVoided`, `workJobs.releaseInvoiced(invoice.lines.map((line) => line.id))`.

A recurring plan's jobs are made 8 weeks ahead. The app runs the job that
makes them each morning:

```ts index.ts
app.cron("every day at 5am", "plan jobs", () => workJobs.scheduleGenerateJobs());
```

## Exports

Each function is exported from `@elements/work-jobs`. A day is a string such
as `"2026-06-01"`, and an id is a UUID. Every `@rpc` function and every
`...View` function throws an `AuthError` with nobody signed in. Each
`...Page` function takes a `pageSize` from 1 to 200.

| Function | What it does | Access |
|---|---|---|
| `saveJob(input: NewJob): Job` | `@rpc`. Adds a job with no day, or with an `id` changes it. A `NewJob` is `{ propertyId, serviceId }` with the optional `id`, `instructions`, `durationMinutes` and `priceCents`. The job's customer is its property's. Needs `ManageJobs`, and `Bill` for a `priceCents` of any amount and for a change of a stored job's service. | checks access |
| `scheduleJob(id, schedule: JobSchedule): Job` | `@rpc`. Sets any of `{ scheduledOn, startMinute, endMinute, crewId, boardRank }`. A null `scheduledOn` takes the day away. A job that has started is refused. Needs `Schedule`. | checks access |
| `cancelJob(id): Job` | `@rpc`. Cancels a job that is not done. Needs `ManageJobs`. | checks access |
| `startJob(id): Job`, `finishJob(id, note?): Job` | `@rpc`. A scheduled job with a crew becomes `inProgress`, then `done`. Two people who press Start at once write once. `finishJob` calls `onFinished`. Needs `Work`. | checks access |
| `addJobNote(jobId, body): JobNote` | `@rpc`. Adds a note of 1 to 4000 characters by the current user. A canceled job takes no note: a `ForbiddenError`. Needs `Work`. | checks access |
| `crewDayClients(): ClientOption[]` | `@rpc`. The `{ id, name }` of each customer of the jobs the current user's crew has today that are not canceled, and `[]` for a person in no crew. It takes no argument: the server reads the crew from the current user. The `my-day` page calls it to name the customer of a job that joins the day after the page loaded. Needs `Read`. | checks access |
| `requestJob(input: JobRequest): Job` | `@rpc`. A customer asks for a visit: `{ propertyId, serviceId }` with the optional `preferredOn` and `note`. Makes a job with no day at the service's price and calls `onRequested`. One customer's requests are written one at a time. Needs `Request`, asked twice. | checks access |
| `saveProperty(input: NewProperty): Property`, `archiveProperty(id): Property` | `@rpc`. A `NewProperty` is `{ clientId, name: "Home", addressLine1 }` with the optional `id`, `addressLine2`, `city`, `region`, `postalCode`, `country`, `accessNote` and `status`. Needs `ManageProperties`. | checks access |
| `saveService(input: NewService): Service`, `archiveService(id): Service` | `@rpc`. A `NewService` is `{ name, durationMinutes }` with the optional `id`, `description`, `priceCents` and `status`. Needs `ManageServices`, and `Bill` for a `priceCents`. | checks access |
| `saveCrew(input: NewCrew): Crew`, `setCrewMembers(crewId, userIds, leadUserId?): Crew` | `@rpc`. A person is in one crew. Needs `ManageCrews`. | checks access |
| `savePlan(input: NewPlan): Plan`, `setPlanStatus(id, status: PlanStatus): Plan` | `@rpc`. A `NewPlan` is `{ propertyId, serviceId, startsOn }` with the optional `id`, `crewId`, `everyWeeks`, `weekday` (1 is Monday), `startMinute`, `endMinute`, `endsOn` and `priceCents`. Saving makes the plan's jobs for 8 weeks from today, whatever its `startsOn`. A changed, paused or ended plan takes away its coming visits that are still scheduled and hold no note. Needs `ManagePlans`, and `Bill` for a `priceCents` of any amount and for a change of a stored plan's service. | checks access |
| `createInvoiceFor(clientId): string` | `@rpc`. Calls the `createInvoice` hook with `uninvoicedLines(clientId)` inside a `db.tx()` and returns the invoice id. It throws when the hook returns with a job of its lines still uninvoiced. Needs `Bill`. | checks access |
| `boardDayView(day)`, `boardWeekView(day)`, `crewDayView(day)`, `jobView(id)` | A `LiveView<LiveJob>` of one day (or `"unscheduled"`), one week, the current user's crew's day (null for a person in no crew) and one job. A row has no price. An `update` through a view moves a job as `scheduleJob` does and needs `Schedule`. Each needs `Read`. `jobView` asks `Read` again with a null `about.crewId`: for a person refused that second time, the view holds the job only while it is their crew's. | checks access |
| `recordJob`, `recordProperty`, `recordService`, `recordCrew`, `recordCrewMembers`, `recordPlan`, `recordPlanStatus` | The same writes as the `save...` and `set...` functions, for a seed or the app's own code. `recordJob` also takes `scheduledOn`, the window, `crewId`, `source` and `planId`. | no access check: authorize before calling |
| `findJob(id): JobRow`, `findProperty`, `findService`, `findCrew`, `findPlan` | One row, or a `NotFoundError`. | no access check: authorize before calling |
| `listJobs(filter?: JobFilter): JobRow[]`, `listJobsPage(filter, page, pageSize)` | Jobs with `propertyName`, `addressLine1`, `city`, `serviceName` and `crewName`, the jobs with no day first, then the latest day first. A `JobFilter` is any of `{ status, crewId, clientId, propertyId, planId, fromOn, toOn, uninvoiced }`. The second returns `{ rows, total }`. | no access check: authorize before calling |
| `jobsOfClient(clientId, filter?): JobRow[]` | One customer's jobs in the order of `listJobs`, for the customer's page or a portal: 200 at most. `filter` is any of `{ fromOn, toOn, statuses, limit }`, with a `limit` from 1 to 200. | no access check: authorize before calling |
| `listJobNotes(jobId): JobNote[]` | One job's latest 100 notes, the oldest of them first. | no access check: authorize before calling |
| `listProperties(filter?)`, `listPropertiesPage(search, clientIds, page, pageSize)`, `propertiesOfClient(clientId)` | Properties by name. The last returns the ones that take jobs. | no access check: authorize before calling |
| `listServices(status?)`, `listCrews(status?)`, `crewOfUser(userId): Crew \| null` | The price list, the crews with their members, and the crew a person is in. | no access check: authorize before calling |
| `listPlans(filter?, today?): PlanRow[]`, `listPlansPage(filter, page, pageSize, today?)` | Plans with the names of their property, service and crew and `nextOn`, the day of the next visit. | no access check: authorize before calling |
| `generateJobs(throughOn, today?): number`, `scheduleGenerateJobs(): string` | Makes each active plan's jobs from today up to a day, each day once. A `throughOn` later than 8 weeks after today is read as that day. The second schedules `GenerateJobsJob`, which does it for 8 weeks ahead. | no access check: authorize before calling |
| `recordPastVisits(planId, today?): number` | For sample data: makes a plan's visits on its days before today, from 52 weeks back at most. A seed calls it after `recordPlan`. | no access check: authorize before calling |
| `uninvoicedByClient()`, `uninvoicedLines(clientId, throughOn?)`, `uninvoicedLinesByClient()`, `uninvoicedTotals(olderThanOn?)` | The finished jobs no invoice has billed: for each customer, as invoice lines, and added up. | no access check: authorize before calling |
| `markInvoiced(jobIds, invoiceLineId): number`, `releaseInvoiced(invoiceLineIds): number` | Sets and clears the invoice line of jobs. `markInvoiced` throws and writes nothing when a job is missing, not done or invoiced already. | no access check: authorize before calling |
| `dayCounts(fromOn, toOn): DayCount[]` | `{ scheduledOn, jobs, done, minutes }` for each day that has a job, for 367 days from `fromOn` at most. | no access check: authorize before calling |
| `sample(options: SampleOptions): SampleCounts` | Writes a lawn and landscape business for development: a price list, two crews, a property and a plan for each of the first 200 `clientIds`, and the plans' visits around `today`. It refuses on a deploy machine. | no access check: authorize before calling |
| `withoutPrice(row)` | The row with a null `priceCents`. | reads no data |

`@elements/work-jobs/models` exports the types, the enums and functions that
also run in the browser: `formatWindow`, `formatMinute`, `formatDay`,
`formatCents`, `planRhythm`, `jobStatusName`, `weekStart`, `addDays`,
`localDay` and `planDays` among them.

| Template | Attributes | What it draws |
|---|---|---|
| `templates/job-list`, `<JobList>` | `jobs` (rows of `jobsOfClient` or `listJobs`), `today`, `links={{ job: (id) => string }}` or `{ job: null }`, optional `prices` and `currency` | The visits of one customer or one property: the ones to come, then the ones behind. It reads nothing and asks no hook, so the app's page decides whose visits it is given. A price is drawn only with `prices`. |
| `templates/job-card`, `<JobCard>` | `job: LiveJob`, `href`, optional `client`, `crew` and `detail` | One job as the board and a crew's day draw it. It shows no price. |
| `templates/property-form`, `<PropertyForm>` | `open`, `property` or null, `clients`, `onSaved` | The dialog that adds or changes a property. |

## Hooks

The package awaits each hook.

| Hook | Type | What the app supplies |
|---|---|---|
| `authorize` | `(action: WorkJobsAction, about: WorkJobsRequest) => boolean \| Promise<boolean>` | `true` to allow the action. Any other answer, and no hook, is a `ForbiddenError`. An error the hook throws is thrown on unchanged. It is asked only about a signed-in user. |
| `currentUserId` | `() => string \| null \| Promise<string \| null>` | The signed-in person's id: who starts a job, who writes a note, whose crew's day is shown. `null` is nobody, and every page and function then throws an `AuthError`. |
| `clients` | `() => ClientOption[] \| Promise<ClientOption[]>` | Every customer a property can belong to: `{ id, name }`. A new property's customer is checked against it. |
| `users` | `() => UserOption[] \| Promise<UserOption[]>` | The people who can be in a crew: `{ id, name }`. A crew's members are checked against it. |
| `createInvoice` | `(clientId: string, lines: UninvoicedLine[]) => string \| Promise<string>` | Creates an invoice from the lines, calls `markInvoiced` for each line's `jobId`, and returns the id of the invoice. A throw undoes the invoiced marks. With no hook the uninvoiced page has no Create invoice button. |
| `onFinished` | `(job: Job) => void \| Promise<void>` | Called when a crew finishes a job, inside the package's `db.tx()`. A throw undoes the finish. |
| `onRequested` | `(job: Job) => void \| Promise<void>` | Called when a customer asks for a visit, inside the package's `db.tx()`. A throw undoes the request. |

`about` is `{ userId, userCrewId, clientId, propertyId, crewId, status,
change }`. `about.userId` is the signed-in user and `about.userCrewId` that
user's crew, or `null`. For one job the next four are the stored job's
customer, property, crew and status. For a property they are its customer
and its id, and for a crew its id. `about.change` is what the request does
to a job: a `JobChange` of `add`, `edit`, `cancel`, `schedule`, `start`,
`finish`, `note` or `request`. A field is `null` when the request names no
such thing, as for the board of every crew. `crewDayView`, `crewDayClients`
and the `my-day` page ask `Read` with the user's own crew as `about.crewId`. An
`UninvoicedLine` has `jobId`, `number`, `serviceName`, `propertyName`,
`addressLine1`, `scheduledOn`, `finishedAt` and `amountCents`.

## Pages

`board` reads the queries `day` and `view=week`. Its day view has a column
for the jobs with no day, one for the day's unassigned jobs and one for each
crew, and its week view one column for each day. A card is moved by
pointer, touch, keyboard or its menu. The board holds two live views, so a
move by another person and a crew's Start and Finish appear with no reload.

`my-day` takes its crew from the current user on the server, and nothing in
the request names a crew. `jobs` reads `status`, `crew`, `client`, `from`,
`to`, `uninvoiced=1` and `page`. `properties` reads `q` and `page`, and
`plans` reads `status` and `page`. `job` and `property` throw
`NotFoundError` for an unknown `req.params.id`.

The `load` of `board` takes a third argument `{ today? }` and the `load` of
`my-day` takes `{ day? }`, each a day for a test. The `load` of `job` takes
`{ invoiceOfLine? }`, a function from the id of an invoice line to the id of
its invoice, or null. The page calls it for an invoiced job and links the
invoice with `links.invoice`. The page shows a job's latest 100 notes, the
oldest of them first, and its data has `noteTotal`, the count of all the
job's notes. For a person who reads a job only as a member of its crew, the
page's data has `ownCrewOnly: true`, and the page opens `links.jobs` when
the job goes to another crew.

`services` and `crews` show their forms to a person the hook allows
`ManageServices` and `ManageCrews`.

## Configuration

`configure(opts?: WorkJobsOptions, hooks?: WorkJobsHooks): void`. The app's
section is `workJobs: { currency: "USD" }`, passed as `config.workJobs`.

| Option | Default | What it sets |
|---|---|---|
| `currency` | `"USD"` | The ISO 4217 code the pages format money in. |

## Permissions

| `WorkJobsAction` | Functions it guards |
|---|---|
| `Read` | The `load` of every page but `uninvoiced`, the four `...View` functions and `crewDayClients`. |
| `ManageJobs` | `saveJob` and `cancelJob`. |
| `Schedule` | `scheduleJob`, and an `update` through a live view, which a drop on the board makes. |
| `Work` | `startJob`, `finishJob` and `addJobNote`. |
| `Request` | `requestJob`, before its transaction and again inside it. |
| `ManageProperties` | `saveProperty` and `archiveProperty`. |
| `ManageServices` | `saveService` and `archiveService`. |
| `ManageCrews` | `saveCrew` and `setCrewMembers`. |
| `ManagePlans` | `savePlan` and `setPlanStatus`. |
| `Bill` | The `load` of the uninvoiced page and `createInvoiceFor`. A `priceCents` sent to `saveJob`, `savePlan` or `saveService`, whatever the amount. A change of the service of a stored job or plan, which brings the new service's price. Seeing prices. |

For a person without `Bill`, each `load` and each `@rpc` function returns a
null `priceCents` on services, plans and jobs. A new job or plan they add
takes its service's price, and the form that changes a plan shows them the
plan's service disabled. A `LiveJob` has no price for anyone.

## Tables

Schema `workJobs`. Every table has `id`, `createdAt` and `updatedAt`. The id
of a customer, a user or an invoice line has no foreign key.

| Table | Columns |
|---|---|
| `services` | `name` (unique without regard to case), `description`, `priceCents`, `durationMinutes` (1 to 1440), `status`. |
| `properties` | `clientId`, `name`, `addressLine1`, `addressLine2`, `city`, `region`, `postalCode`, `country`, `accessNote`, `status`. |
| `crews` | `name` (unique without regard to case), `status`. |
| `crewMembers` | `crewId`, `userId` (unique: a person is in one crew), `isLead`. |
| `plans` | `propertyId`, `serviceId`, `crewId` (null is no usual crew), `everyWeeks` (1 to 52), `weekday` (1 is Monday, 7 is Sunday), `startMinute`, `endMinute`, `startsOn`, `endsOn`, `priceCents`, `status`, `generatedThroughOn`. |
| `jobs` | `number` (from 1001), `clientId` and `propertyId` (a property of that customer), `serviceId`, `planId`, `source`, `scheduledOn` (null is no day yet), `preferredOn`, `startMinute`, `endMinute`, `durationMinutes`, `crewId`, `boardRank`, `status`, `instructions`, `priceCents`, `startedAt`, `finishedAt`, `canceledAt`, `invoiceLineId`, and the generated `boardDay` and `boardWeek`. A plan has one job for a day. A status moves only forward, and an invoiced job keeps its customer and its price. |
| `jobNotes` | `jobId`, `userId`, `body` (1 to 4000 characters). |

Each function checks these rules first and throws a `ValidationError`. A name
is at most 200 characters, a part of an address 200, and a description, an
access note and instructions 4000.

## Values

| Column | TypeScript enum | Values |
|---|---|---|
| `services.status` | `ServiceStatus` | `active`, `archived` |
| `properties.status` | `PropertyStatus` | `active`, `archived` |
| `crews.status` | `CrewStatus` | `active`, `archived` |
| `plans.status` | `PlanStatus` | `active`, `paused`, `ended` |
| `jobs.status` | `JobStatus` | `unscheduled`, `scheduled`, `inProgress`, `done`, `canceled` |
| `jobs.source` | `JobSource` | `office`, `plan`, `request` |

## Tests

`elements test` runs the package's tests.
