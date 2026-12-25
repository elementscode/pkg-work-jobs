import { LiveView, NotFoundError, Request, Response } from "@elements/app";
import {
  aboutJob,
  allowed,
  clientOptions,
  requireUser,
  userOptions,
  workJobsOptions,
} from "../../configure";
import { countJobNotes, listJobNotes, storedJob } from "../../jobs";
import { openJobView } from "../../live";
import {
  CrewOption,
  JobChange,
  JobNote,
  JobRow,
  LiveJob,
  Plan,
  WorkJobsAction,
  clientName,
  jobName,
  localDay,
  userName,
} from "../../models";
import { crewOptions } from "../../page-data";
import { storedPlan } from "../../plans";
import { withoutPrice } from "../../viewer";

/**
 * What an app's page decides about the page of one job. invoiceOfLine
 * answers the id of the invoice an invoice line is on, or null, from the
 * app's invoices. The page asks it about an invoiced job, for a person with
 * the Bill action, and links the invoice with `links.invoice`. With none
 * the page says the job is invoiced and links nothing.
 */
export interface JobOptions {
  invoiceOfLine?: (invoiceLineId: string) => string | null | Promise<string | null>;
}

/**
 * The id of the invoice an invoice line is on, from the app's
 * invoiceOfLine, or null with none. The app's function reads its invoices,
 * so it may answer with a promise, and this function awaits it.
 *
 * @server
 * @redirect to=invoiceOfAsync
 */
export function invoiceOf(options: JobOptions, invoiceLineId: string): string | null {
  throw new Error("@elements/work-jobs: invoiceOf() is called through invoiceOfAsync().");
}

/** @server */
export async function invoiceOfAsync(options: JobOptions, invoiceLineId: string): Promise<string | null> {
  if (!options.invoiceOfLine) {
    return null;
  }

  const invoiceId = await options.invoiceOfLine(invoiceLineId);

  // Only the text of an id is an answer. Anything else links nothing.
  return typeof invoiceId === "string" && invoiceId !== "" ? invoiceId : null;
}

/** A note of the job with its author's name, or "" when the app's users hook does not name them. */
export interface JobNoteRow extends JobNote {
  author: string;
}

/**
 * What the page of one job shows. title is the page's title, for the app's
 * <title>.
 */
export interface JobData {
  title: string;
  currency: string;
  today: string;

  /** The job as it was read. priceCents is null without the Bill action. */
  job: JobRow;

  /**
   * The job, kept current: its status, day, window and crew change on this
   * page when a crew starts or finishes it or the office moves it. A
   * canceled job is not in it.
   */
  live: LiveView<LiveJob>;

  /**
   * Whether the person reads the job only as a member of its crew. The
   * live job then holds the job only while it is that crew's, and the page
   * opens the jobs page when the job goes to another crew.
   */
  ownCrewOnly: boolean;

  /** The customer's name from the app's clients hook, or "". */
  clientName: string;

  /** Every crew, for the crew's name and the schedule form. */
  crews: CrewOption[];

  /** The job's latest 100 notes, the oldest of them first. */
  notes: JobNoteRow[];

  /** How many notes the job has in all. */
  noteTotal: number;

  /** The plan the job is a visit of, or null. priceCents is null without the Bill action. */
  plan: Plan | null;

  /** The id of the job's invoice from the app's invoiceOfLine, or null. */
  invoiceId: string | null;

  /** Whether the person may set the job's day, window and crew. */
  canSchedule: boolean;

  /** Whether the person may start and finish the job and add a note. */
  canWork: boolean;

  /** Whether the person may cancel the job. */
  canManage: boolean;

  /** Whether the person has the Bill action, and so the price. */
  canBill: boolean;
}

/**
 * The addresses the page of one job links to. The app's page passes them
 * to the template as `links`.
 */
export interface JobLinks {
  /** The jobs page, which the back link opens. */
  jobs: string;

  /**
   * The page of one property. null when the reader has no such page, and
   * the property's name and address are then text with no link.
   */
  property: ((id: string) => string) | null;

  /**
   * The app's page of one customer. null when the app has no such page, and
   * the customer's name is then text with no link.
   */
  client: ((id: string) => string) | null;

  /**
   * The app's page of one invoice, by the invoice's id. null when the app
   * has no such page.
   */
  invoice: ((id: string) => string) | null;

  /**
   * The board on a day, such as "2026-06-01". null when the app has no
   * board, and the job's day is then text with no link.
   */
  board: ((day: string) => string) | null;
}

/**
 * Loads the page of the job whose id is `req.params.id`, so an app routes
 * it at an address that ends in `:id`. It needs the Read action, asked
 * about the stored job. It throws a NotFoundError when no job has the id,
 * and a ForbiddenError instead for a person the hook refuses the Read
 * action with no job. It has a route's signature, so an app's route passes
 * its own req and res.
 *
 * @server
 */
export default function load(req: Request, res: Response, options: JobOptions = {}): JobData {
  requireUser();

  // openJobView checks the id, reads the stored job and asks the authorize
  // hook about it before anything else is read.
  // The route's id is not converted: a value that is not the text of an id
  // names no job.
  const opened = openJobView(req.params?.id as string);
  const job = storedJob(req.params?.id as string);

  if (job === null) {
    throw new NotFoundError("No job has that id.");
  }

  const about = aboutJob(job);
  const canBill = allowed(WorkJobsAction.Bill, about);
  const users = userOptions();
  const plan = job.planId === null ? null : storedPlan(job.planId);
  let invoiceId: string | null = null;

  if (canBill && job.invoiceLineId !== null) {
    invoiceId = invoiceOf(options, job.invoiceLineId);
  }

  return {
    title: jobName(job.number),
    currency: workJobsOptions().currency,
    today: localDay(new Date()),
    job: canBill ? job : withoutPrice(job),
    live: opened.view,
    ownCrewOnly: opened.ownCrewOnly,
    clientName: clientName(clientOptions(), job.clientId),
    crews: crewOptions(),
    notes: listJobNotes(job.id).map((note) => ({ ...note, author: userName(users, note.userId) })),
    noteTotal: countJobNotes(job.id),
    plan: plan === null || canBill ? plan : withoutPrice(plan),
    invoiceId,
    canSchedule: allowed(WorkJobsAction.Schedule, { ...about, change: JobChange.Schedule }),
    canWork: allowed(WorkJobsAction.Work, { ...about, change: JobChange.Start }),
    canManage: allowed(WorkJobsAction.ManageJobs, { ...about, change: JobChange.Cancel }),
    canBill,
  };
}
