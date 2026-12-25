/** What a person can do with the jobs. The app's authorize hook is given one. */
export enum WorkJobsAction {
  /** Open the board, a crew's day, jobs, properties, plans, the price list and the crews. */
  Read,

  /** Add a job, change a job and cancel a job. */
  ManageJobs,

  /** Give a job a crew, a day, a window and a place in its crew's day, as a board drop does. */
  Schedule,

  /** Start a job, finish a job and add a note to a job. */
  Work,

  /** Ask for a visit at a property, as a customer does. */
  Request,

  /** Add, change and archive a property. */
  ManageProperties,

  /** Add, change and archive a service of the price list. */
  ManageServices,

  /** Add and change a crew, and set its members. */
  ManageCrews,

  /** Add and change a recurring plan, and pause, resume or end one. */
  ManagePlans,

  /** See and set prices, open the uninvoiced jobs and create an invoice from them. */
  Bill,
}

/**
 * Whether a service is offered. The check constraint servicesStatusCheck of
 * workJobs.services holds the same list.
 */
export enum ServiceStatus {
  Active = "active",
  Archived = "archived",
}

/**
 * Whether a property takes jobs. The check constraint propertiesStatusCheck
 * of workJobs.properties holds the same list.
 */
export enum PropertyStatus {
  Active = "active",
  Archived = "archived",
}

/**
 * Whether a crew is given jobs. The check constraint crewsStatusCheck of
 * workJobs.crews holds the same list.
 */
export enum CrewStatus {
  Active = "active",
  Archived = "archived",
}

/**
 * Whether a plan makes jobs. The check constraint plansStatusCheck of
 * workJobs.plans holds the same list.
 */
export enum PlanStatus {
  Active = "active",
  Paused = "paused",
  Ended = "ended",
}

/**
 * Where a job stands. The check constraint jobsStatusCheck of workJobs.jobs
 * holds the same list. An unscheduled job has no day. A job moves from
 * unscheduled to scheduled to inProgress to done. A job that is not done
 * can be canceled, and a scheduled job can be unscheduled again.
 */
export enum JobStatus {
  Unscheduled = "unscheduled",
  Scheduled = "scheduled",
  InProgress = "inProgress",
  Done = "done",
  Canceled = "canceled",
}

/** Every job status, in the order a job moves through them. */
export const JOB_STATUSES: JobStatus[] = [
  JobStatus.Unscheduled,
  JobStatus.Scheduled,
  JobStatus.InProgress,
  JobStatus.Done,
  JobStatus.Canceled,
];

/**
 * Who made a job. The check constraint jobsSourceCheck of workJobs.jobs
 * holds the same list.
 */
export enum JobSource {
  /** A person of the business. */
  Office = "office",

  /** A recurring plan. */
  Plan = "plan",

  /** A customer who asked for a visit. */
  Request = "request",
}

/**
 * What a request does to a job. The package works it out, and nothing a
 * browser sends says which it is. An app's authorize hook reads it from
 * `about.change`.
 */
export enum JobChange {
  /** A new job. */
  Add = "add",

  /** A change to a stored job's property, service, instructions, duration or price. */
  Edit = "edit",

  /** A stored job is canceled. */
  Cancel = "cancel",

  /** A stored job gets a crew, a day, a window or a place in a crew's day. */
  Schedule = "schedule",

  /** A crew starts a job. */
  Start = "start",

  /** A crew finishes a job. */
  Finish = "finish",

  /** A note is added to a job. */
  Note = "note",

  /** A customer asks for a visit. */
  Request = "request",
}

/**
 * What the authorize hook is told a request is about. userId is the
 * signed-in user, always an id, and userCrewId is the crew that user is a
 * member of, read from workJobs.crewMembers, or null. The other fields are
 * the stored row's: for a job its client, property, crew and status, for a
 * property its client, for a crew its id. A field is null when the request
 * names no such thing, such as the board of every crew or a row that is not
 * stored. change is what a request does to a job, and null for every other
 * request.
 */
export interface WorkJobsRequest {
  userId: string;
  userCrewId: string | null;
  clientId: string | null;
  propertyId: string | null;
  crewId: string | null;
  status: JobStatus | null;
  change: JobChange | null;
}

/** A client a property can belong to, from the app's clients hook. */
export interface ClientOption {
  id: string;
  name: string;
}

/** A person who can be in a crew, from the app's users hook. */
export interface UserOption {
  id: string;
  name: string;
}

/**
 * One line of the price list. priceCents is what a visit costs, and null
 * for a reader without the Bill action.
 */
export interface Service {
  id: string;
  createdAt: Date;
  updatedAt: Date;
  name: string;
  description: string | null;
  priceCents: number | null;
  durationMinutes: number;
  status: ServiceStatus;
}

/**
 * A service to add, or with an id the changes to one. In a change a field
 * left out keeps its value. A new service with no priceCents costs 0.
 */
export interface NewService {
  id?: string;
  name: string;
  description?: string | null;
  priceCents?: number;
  durationMinutes?: number;
  status?: ServiceStatus;
}

/** A place of a client where work is done. */
export interface Property {
  id: string;
  createdAt: Date;
  updatedAt: Date;
  clientId: string;
  name: string;
  addressLine1: string;
  addressLine2: string | null;
  city: string | null;
  region: string | null;
  postalCode: string | null;
  country: string | null;
  accessNote: string | null;
  status: PropertyStatus;
}

/**
 * A property to add, or with an id the changes to one. A stored property
 * keeps its client, so clientId is read for a new property only. In a
 * change a field left out keeps its value.
 */
export interface NewProperty {
  id?: string;
  clientId?: string;
  name: string;
  addressLine1: string;
  addressLine2?: string | null;
  city?: string | null;
  region?: string | null;
  postalCode?: string | null;
  country?: string | null;
  accessNote?: string | null;
  status?: PropertyStatus;
}

/** Which properties a list holds. */
export interface PropertyFilter {
  clientId?: string;
  status?: PropertyStatus;
}

/** A person of a crew. */
export interface CrewMember {
  userId: string;
  isLead: boolean;
}

/** A group of people who do jobs together, with its members. */
export interface Crew {
  id: string;
  createdAt: Date;
  updatedAt: Date;
  name: string;
  status: CrewStatus;
  members: CrewMember[];
}

/** A crew to add, or with an id the changes to one. */
export interface NewCrew {
  id?: string;
  name: string;
  status?: CrewStatus;
}

/**
 * A visit that repeats: every `everyWeeks` weeks on a day of the week,
 * where Monday is 1 and Sunday is 7, counted from the first such day on or
 * after startsOn. startMinute and endMinute are the time window in minutes
 * after midnight, both null for any time of the day. priceCents is what
 * each visit costs, and null for a reader without the Bill action.
 * generatedThroughOn is the last day the plan's jobs were made through.
 */
export interface Plan {
  id: string;
  createdAt: Date;
  updatedAt: Date;
  propertyId: string;
  clientId: string;
  serviceId: string;
  crewId: string | null;
  everyWeeks: number;
  weekday: number;
  startMinute: number | null;
  endMinute: number | null;
  startsOn: string;
  endsOn: string | null;
  priceCents: number | null;
  status: PlanStatus;
  generatedThroughOn: string | null;
}

/** A plan with the names a list shows and the day of its next visit. */
export interface PlanRow extends Plan {
  propertyName: string;
  addressLine1: string;
  serviceName: string;
  crewName: string | null;

  /** The day of the plan's first job from today on that is not canceled, or null. */
  nextOn: string | null;
}

/**
 * A plan to add, or with an id the changes to one. A stored plan keeps its
 * property. In a change a field left out keeps its value. A new plan with
 * no priceCents takes its service's price.
 */
export interface NewPlan {
  id?: string;
  propertyId?: string;
  serviceId?: string;
  crewId?: string | null;
  everyWeeks?: number;
  weekday?: number;
  startMinute?: number | null;
  endMinute?: number | null;
  startsOn?: string;
  endsOn?: string | null;
  priceCents?: number;
}

/**
 * One visit. scheduledOn is its day, "2026-06-01", or null for no day yet.
 * startMinute and endMinute are its time window in minutes after midnight,
 * both null for any time of the day. boardRank is its place in its crew's
 * day, a lower number first. priceCents is null for a reader without the
 * Bill action.
 */
export interface Job {
  id: string;
  createdAt: Date;
  updatedAt: Date;
  number: number;
  clientId: string;
  propertyId: string;
  serviceId: string;
  planId: string | null;
  source: JobSource;
  scheduledOn: string | null;
  preferredOn: string | null;
  startMinute: number | null;
  endMinute: number | null;
  durationMinutes: number;
  crewId: string | null;
  boardRank: number;
  status: JobStatus;
  instructions: string | null;
  priceCents: number | null;
  startedAt: Date | null;
  finishedAt: Date | null;
  canceledAt: Date | null;
  invoiceLineId: string | null;
}

/** A job with the names a list shows. */
export interface JobRow extends Job {
  propertyName: string;
  addressLine1: string;
  city: string | null;
  serviceName: string;
  crewName: string | null;
}

/**
 * A job to add, or with an id the changes to one, as `saveJob` takes it. A
 * new job needs a propertyId and a serviceId. Its client is the property's
 * client. A clientId, when given, must be that client. In a change a field
 * left out keeps its value. A priceCents needs the Bill action. With none,
 * a new job, and a job whose service changes, takes the service's price.
 */
export interface NewJob {
  id?: string;
  clientId?: string;
  propertyId?: string;
  serviceId?: string;
  instructions?: string | null;
  durationMinutes?: number;
  priceCents?: number;
}

/**
 * A job as `recordJob` takes it, from an app's own code. Beyond what
 * `saveJob` takes it names the day, the window, the crew, who made the job
 * and the plan it is of.
 */
export interface RecordedJob extends NewJob {
  planId?: string | null;
  source?: JobSource;
  scheduledOn?: string | null;
  preferredOn?: string | null;
  startMinute?: number | null;
  endMinute?: number | null;
  crewId?: string | null;
}

/**
 * Where a job goes on the board. A field left out keeps its value. A null
 * scheduledOn takes the job's day away and makes it unscheduled, and a day
 * makes it scheduled. A null crewId is unassigned. boardRank is the job's
 * place in its crew's day. With none, a job that changes its day or its
 * crew goes last.
 */
export interface JobSchedule {
  scheduledOn?: string | null;
  startMinute?: number | null;
  endMinute?: number | null;
  crewId?: string | null;
  boardRank?: number;
}

/** What a customer sends to ask for a visit. */
export interface JobRequest {
  propertyId: string;
  serviceId: string;

  /** The day the customer would like, such as "2026-06-01". The office sets the job's day. */
  preferredOn?: string | null;

  /** What the customer wrote, at most 4000 characters. It is stored as a note of the job. */
  note?: string | null;
}

/** Which jobs a list holds. A day is "2026-06-01". */
export interface JobFilter {
  status?: JobStatus;
  crewId?: string;
  clientId?: string;
  propertyId?: string;
  planId?: string;

  /** Jobs on this day or later. */
  fromOn?: string;

  /** Jobs on this day or earlier. */
  toOn?: string;

  /** With true, the finished jobs no invoice has billed. */
  uninvoiced?: boolean;
}

/**
 * Which of a client's jobs `jobsOfClient` returns. A day is "2026-06-01".
 * With a fromOn or a toOn the jobs with no day are left out.
 */
export interface ClientJobsFilter {
  /** Jobs on this day or later. */
  fromOn?: string;

  /** Jobs on this day or earlier. */
  toOn?: string;

  /** Jobs in one of these statuses. With none, every status. */
  statuses?: JobStatus[];

  /** How many jobs at most, from 1 to 200. With none, 200. */
  limit?: number;
}

/** One page of rows, and how many rows there are in all. */
export interface Paged<T> {
  rows: T[];
  total: number;
}

/** What a person wrote on a job. */
export interface JobNote {
  id: string;
  createdAt: Date;
  jobId: string;
  userId: string;
  body: string;
}

/**
 * A job as a live view holds it: the job with its property's address and
 * its service's name, and no price. boardDay is the job's day as text, or
 * "unscheduled". boardWeek is the Monday of the job's week, or
 * "unscheduled". invoiced says whether an invoice billed the job, and notes
 * is how many notes it has.
 */
export interface LiveJob {
  id: string;
  updatedAt: Date;
  number: number;
  status: JobStatus;
  source: JobSource;
  scheduledOn: string | null;
  preferredOn: string | null;
  boardDay: string;
  boardWeek: string;
  startMinute: number | null;
  endMinute: number | null;
  durationMinutes: number;
  crewId: string | null;
  boardRank: number;
  clientId: string;
  propertyId: string;
  propertyName: string;
  addressLine1: string;
  addressLine2: string | null;
  city: string | null;
  region: string | null;
  postalCode: string | null;
  accessNote: string | null;
  serviceId: string;
  serviceName: string;
  planId: string | null;
  instructions: string | null;
  startedAt: Date | null;
  finishedAt: Date | null;
  invoiced: boolean;
  notes: number;
}

/** The value of boardDay and boardWeek for a job with no day. */
export const UNSCHEDULED = "unscheduled";

/**
 * A finished job no invoice has billed, as a line of an invoice. The app's
 * createInvoice hook writes one invoice line for it and calls
 * `markInvoiced([jobId], <the line's id>)`.
 */
export interface UninvoicedLine {
  jobId: string;
  number: number;
  serviceName: string;
  propertyName: string;
  addressLine1: string;
  scheduledOn: string;
  finishedAt: Date;
  amountCents: number;
}

/** One client's finished jobs that no invoice has billed. */
export interface UninvoicedClient {
  clientId: string;
  jobs: number;
  amountCents: number;

  /** The day of the oldest of them. */
  oldestOn: string;
}

/** Every client's finished jobs that no invoice has billed, added up. */
export interface UninvoicedTotals {
  amountCents: number;
  jobs: number;
  clients: number;
}

/** How many jobs a day has that are not canceled, how many of them are done, and their minutes. */
export interface DayCount {
  scheduledOn: string;
  jobs: number;
  done: number;
  minutes: number;
}

/** How many weeks ahead a plan's jobs are made. */
export const HORIZON_WEEKS = 8;

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Whether text is a calendar day that exists, written "2026-12-21". The
 * length is checked first, so the expression reads 10 characters at most.
 */
export function isDay(text: unknown): text is string {
  if (typeof text !== "string" || text.length !== 10 || !DAY.test(text)) {
    return false;
  }

  const date = new Date(`${text}T00:00:00Z`);

  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text;
}

/** The day a number of days after a day. A negative number goes back. */
export function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);

  date.setUTCDate(date.getUTCDate() + days);

  return date.toISOString().slice(0, 10);
}

/** The day of the week of a day, where Monday is 1 and Sunday is 7. */
export function weekdayOf(day: string): number {
  // getUTCDay counts from Sunday as 0.
  return ((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
}

/** The Monday of the week a day is in, as "2026-12-21". */
export function weekStart(day: string): string {
  return addDays(day, 1 - weekdayOf(day));
}

/** The calendar day of an instant where the code runs, as "2026-12-21". */
export function localDay(at: Date): string {
  const month = String(at.getMonth() + 1).padStart(2, "0");
  const day = String(at.getDate()).padStart(2, "0");

  return `${at.getFullYear()}-${month}-${day}`;
}

/** The most days one call of planDays returns. */
export const PLAN_DAYS_LIMIT = 366;

/* How many days a day is after another. */
function daysFrom(fromOn: string, toOn: string): number {
  return Math.round((Date.parse(`${toOn}T00:00:00Z`) - Date.parse(`${fromOn}T00:00:00Z`)) / 86400000);
}

/**
 * The days of a plan's visits from one day through another: every
 * `everyWeeks` weeks on `weekday`, counted from the first such day on or
 * after startsOn, and none after endsOn. It returns PLAN_DAYS_LIMIT days at
 * most, the earliest ones.
 */
export function planDays(
  plan: Pick<Plan, "everyWeeks" | "weekday" | "startsOn" | "endsOn">,
  fromOn: string,
  throughOn: string,
): string[] {
  const last = plan.endsOn !== null && plan.endsOn < throughOn ? plan.endsOn : throughOn;
  const step = 7 * plan.everyWeeks;
  const days: string[] = [];
  let day = addDays(plan.startsOn, (plan.weekday - weekdayOf(plan.startsOn) + 7) % 7);

  if (!Number.isInteger(step) || step < 7) {
    return days;
  }

  // The first visit on or after fromOn is worked out, not walked to, so a
  // plan that started long ago takes no longer than one that starts today.
  if (day < fromOn) {
    day = addDays(day, Math.ceil(daysFrom(day, fromOn) / step) * step);
  }

  while (day <= last && days.length < PLAN_DAYS_LIMIT) {
    days.push(day);
    day = addDays(day, step);
  }

  return days;
}

/** A crew as a page names it. */
export interface CrewOption {
  id: string;
  name: string;
  status: CrewStatus;
}

/** A service as a form offers it. priceCents is null for a reader without the Bill action. */
export interface ServiceOption {
  id: string;
  name: string;
  priceCents: number | null;
}

/** A property as a form offers it. */
export interface PropertyOption {
  id: string;
  clientId: string;
  name: string;
  addressLine1: string;
}

/**
 * A visit as `<JobList>` draws it: a row of `jobsOfClient`, `listJobs` or
 * `findJob` has every field. priceCents is drawn only when the list is told
 * to show prices.
 */
export type ListedJob = Pick<
  JobRow,
  | "id"
  | "number"
  | "status"
  | "scheduledOn"
  | "startMinute"
  | "endMinute"
  | "propertyName"
  | "addressLine1"
  | "serviceName"
  | "priceCents"
>;

/**
 * The addresses `<JobList>` links to. The page that shows the list passes
 * them as `links`.
 */
export interface JobListLinks {
  /**
   * The page of one job. null when the reader has no such page, as a
   * customer in a portal, and a visit is then text with no link.
   */
  job: ((id: string) => string) | null;
}

/** The page a query string names, counted from 1. Text that is no page is 1. */
export function pageNumber(value: unknown): number {
  const given = typeof value === "string" && value.length <= 9 ? Math.trunc(Number(value)) : 1;

  return Number.isSafeInteger(given) && given >= 1 ? given : 1;
}

/** The number of the last page of a list of total rows, at least 1. */
export function lastPage(total: number, pageSize: number): number {
  return Math.max(Math.ceil(total / pageSize), 1);
}

/**
 * The query string of a list with its filters and its page, as a link
 * relative to the page it is on: `?crew=...&page=2`. An empty filter and
 * page 1 are left out, so the first page with no filter is `?`, which a
 * browser reads as the page's own address with no query.
 */
export function listQuery(filters: Record<string, string>, page: number = 1): string {
  const query: string[] = [];

  for (const [name, value] of Object.entries(filters)) {
    if (value !== "") {
      query.push(`${name}=${encodeURIComponent(value)}`);
    }
  }

  if (page > 1) {
    query.push(`page=${page}`);
  }

  return `?${query.join("&")}`;
}

/** A time of day from minutes after midnight: 480 is "8:00 am" and 810 is "1:30 pm". */
export function formatMinute(minute: number): string {
  const hour = Math.floor(minute / 60) % 24;
  const past = String(minute % 60).padStart(2, "0");

  return `${hour % 12 === 0 ? 12 : hour % 12}:${past} ${hour < 12 ? "am" : "pm"}`;
}

/**
 * A time window: "8:00 am to 10:00 am". A job with no window is done at any
 * time of its day, and its window is "Any time".
 */
export function formatWindow(startMinute: number | null, endMinute: number | null): string {
  if (startMinute === null || endMinute === null) {
    return "Any time";
  }

  return `${formatMinute(startMinute)} to ${formatMinute(endMinute)}`;
}

/** Minutes after midnight as a time field holds them: 480 is "08:00". None is "". */
export function timeText(minute: number | null): string {
  if (minute === null) {
    return "";
  }

  const hour = String(Math.floor(minute / 60)).padStart(2, "0");

  return `${hour}:${String(minute % 60).padStart(2, "0")}`;
}

/** The minutes after midnight of a time field's text, "08:00", or null for text that is no time. */
export function minuteOf(text: string): number | null {
  if (text.length !== 5 || text[2] !== ":") {
    return null;
  }

  const hour = Number(text.slice(0, 2));
  const past = Number(text.slice(3));

  if (!Number.isInteger(hour) || !Number.isInteger(past) || hour > 23 || past > 59) {
    return null;
  }

  return hour * 60 + past;
}

/** How long a visit takes: 45 is "45 min", 60 is "1 h" and 90 is "1 h 30 min". */
export function formatDuration(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;

  if (hours === 0) {
    return `${rest} min`;
  }

  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

/** A day for a person to read: "Mon, Dec 21". */
export function formatDay(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

/** A day written out, for a page's heading: "Monday, December 21". */
export function formatLongDay(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
}

/** A day with its year: "Dec 21, 2026". */
export function formatDate(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** The time of an instant where the code runs: "2:15 pm". */
export function formatTime(at: Date | string): string {
  const instant = new Date(at);

  return formatMinute(instant.getHours() * 60 + instant.getMinutes());
}

/** The day and the time of an instant where the code runs: "Dec 21, 2026, 2:15 pm". */
export function formatDateTime(at: Date | string): string {
  const instant = new Date(at);

  // The day comes from the same clock as the time. The day in GMT is the
  // next day for an evening west of it.
  return `${formatDate(localDay(instant))}, ${formatTime(instant)}`;
}

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** The name of a day of the week, where 1 is "Monday" and 7 is "Sunday". */
export function weekdayName(weekday: number): string {
  return WEEKDAYS[weekday - 1] ?? "";
}

/** How often a plan's visit repeats: "Every week on Monday", "Every 2 weeks on Thursday". */
export function planRhythm(plan: Pick<Plan, "everyWeeks" | "weekday">): string {
  const every = plan.everyWeeks === 1 ? "Every week" : `Every ${plan.everyWeeks} weeks`;

  return `${every} on ${weekdayName(plan.weekday)}`;
}

/** Whole cents as money: "$1,234.50". */
export function formatCents(cents: number, currency: string): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(cents / 100);
}

/**
 * The whole cents a person typed as an amount: "150" and "150.00" are both
 * 15000. It is null for text that is not an amount of zero or more.
 */
export function parseDollars(text: string): number | null {
  const typed = text.trim().replace(",", "");
  const amount = typed.startsWith("$") ? typed.slice(1) : typed;

  if (amount === "" || amount.length > 12 || !/^\d+(\.\d{1,2})?$/.test(amount)) {
    return null;
  }

  return Math.round(Number(amount) * 100);
}

/** Whole cents as a field shows them: 15000 is "150", 15050 is "150.50". None is "". */
export function dollarsText(cents: number | null): string {
  if (cents === null) {
    return "";
  }

  return cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2);
}

/** What a job's number is called on a page: "Job 1042". */
export function jobName(number: number): string {
  return `Job ${number}`;
}

/** What a job status is called on a page. */
export function jobStatusName(status: JobStatus): string {
  switch (status) {
    case JobStatus.Unscheduled:
      return "Not scheduled";

    case JobStatus.Scheduled:
      return "Scheduled";

    case JobStatus.InProgress:
      return "In progress";

    case JobStatus.Done:
      return "Done";

    default:
      return "Canceled";
  }
}

/** The Badge variant a job status is drawn with. */
export function jobStatusVariant(status: JobStatus): "neutral" | "info" | "success" | "outline" {
  switch (status) {
    case JobStatus.InProgress:
      return "info";

    case JobStatus.Done:
      return "success";

    case JobStatus.Canceled:
      return "outline";

    default:
      return "neutral";
  }
}

/** What a plan status is called on a page. */
export function planStatusName(status: PlanStatus): string {
  switch (status) {
    case PlanStatus.Active:
      return "Active";

    case PlanStatus.Paused:
      return "Paused";

    default:
      return "Ended";
  }
}

/** A client's name, or "" when the app's clients hook does not name it. */
export function clientName(clients: ClientOption[], clientId: string): string {
  return clients.find((each) => each.id === clientId)?.name ?? "";
}

/** A person's name, or "" when the app's users hook does not name them. */
export function userName(users: UserOption[], userId: string): string {
  return users.find((each) => each.id === userId)?.name ?? "";
}

/** A crew's name, or "" for no crew and for a crew the page does not name. */
export function crewName(crews: CrewOption[], crewId: string | null): string {
  return crews.find((each) => each.id === crewId)?.name ?? "";
}

/** The parts of an address after its street lines on one line: "Riverbend, OR 97030". */
export function placeLine(place: {
  city: string | null;
  region: string | null;
  postalCode: string | null;
}): string {
  const end = [place.region, place.postalCode].filter((part) => part !== null).join(" ");

  return [place.city, end].filter((part) => part !== null && part !== "").join(", ");
}

/**
 * The boardRank of a card dropped between two cards of a column. before is
 * the rank of the card over it and after the rank of the card under it,
 * each null at an end of the column.
 */
export function rankBetween(before: number | null, after: number | null): number {
  if (before === null && after === null) {
    return 1;
  }

  if (before === null) {
    return (after as number) - 1;
  }

  if (after === null) {
    return before + 1;
  }

  return (before + after) / 2;
}
