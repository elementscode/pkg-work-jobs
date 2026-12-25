import { LiveView, Request, Response } from "@elements/app";
import { allowed, clientOptions, requireUser } from "../../configure";
import { crewOfUser } from "../../crews";
import { crewDayView } from "../../live";
import { ClientOption, LiveJob, WorkJobsAction } from "../../models";
import { shownDay } from "../../page-data";

/**
 * What an app's page or a test decides about a crew's day. day is the day
 * to show, such as "2026-06-01". The server's local day with none given.
 * Nothing here names the crew: it is always the current user's.
 */
export interface MyDayOptions {
  day?: string;
}

/**
 * What a crew's day shows. title is the page's title, for the app's
 * <title>.
 */
export interface MyDayData {
  title: string;

  /** The day shown. */
  day: string;

  /** The name of the current user's crew, or null for a person in no crew. */
  crewName: string | null;

  /** The customers from the app's clients hook, which a card names its customer from. */
  clients: ClientOption[];

  /**
   * The day's jobs of the current user's crew, kept current: a job the
   * office adds, moves or takes away changes on this page at once. null
   * for a person in no crew.
   */
  jobs: LiveView<LiveJob> | null;

  /** Whether the person has the Work action for a job of their own crew. */
  canWork: boolean;
}

/**
 * The addresses a crew's day links to. The app's page passes them to the
 * template as `links`.
 */
export interface MyDayLinks {
  /** The page of one job. */
  job: (id: string) => string;
}

/**
 * Loads the day of the current user's crew: today's jobs in the crew's
 * order. The crew is read on the server from the current user, and nothing
 * in the request names a crew or a day. It needs the Read action, asked
 * about that crew. A person in no crew gets a day with no jobs. It has a
 * route's signature, so an app's route passes its own req and res.
 *
 * @server
 */
export default function load(req: Request, res: Response, options: MyDayOptions = {}): MyDayData {
  const userId = requireUser();
  const day = shownDay(options.day);

  // crewDayView asks the authorize hook before it reads a job.
  const jobs = crewDayView(day);
  const crew = crewOfUser(userId);

  // A crew member is given the names of the day's customers and no other.
  // The template asks crewDayClients for the name of the customer of a job
  // that joins the day later.
  const served = new Set((jobs?.toArray() ?? []).map((job) => job.clientId));

  return {
    title: "My Day",
    day,
    crewName: crew?.name ?? null,
    clients: served.size === 0 ? [] : clientOptions().filter((client) => served.has(client.id)),
    jobs,
    canWork: crew !== null && allowed(WorkJobsAction.Work, { crewId: crew.id }),
  };
}
