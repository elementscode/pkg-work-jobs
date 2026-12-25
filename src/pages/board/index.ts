import { LiveView, Request, Response } from "@elements/app";
import { allowed, authorize, clientOptions } from "../../configure";
import { boardDayView, boardWeekView } from "../../live";
import {
  ClientOption,
  CrewOption,
  LiveJob,
  UNSCHEDULED,
  WorkJobsAction,
  addDays,
  weekStart,
} from "../../models";
import { crewOptions, queryDay, shownDay } from "../../page-data";

/** How the board is drawn: the crews of one day, or the days of one week. */
export type BoardView = "day" | "week";

/**
 * What an app's page or a test decides about the board. today is the day
 * the board opens on when its address names none, such as "2026-06-01". The
 * server's local day with none given.
 */
export interface BoardOptions {
  today?: string;
}

/**
 * What the board shows. title is the page's title, for the app's <title>.
 */
export interface BoardData {
  title: string;
  today: string;
  view: BoardView;

  /** The day the board shows, or a day of the week it shows. */
  day: string;

  /** The days of the week view's columns, Monday to Sunday. One day in the day view. */
  days: string[];

  /** Every crew. A crew that is given jobs has a column in the day view. */
  crews: CrewOption[];

  /** The customers from the app's clients hook, which a card names its customer from. */
  clients: ClientOption[];

  /**
   * The jobs with no day, kept current: a job another person adds or gives
   * a day changes on this page at once.
   */
  queue: LiveView<LiveJob>;

  /** The jobs of the day, or of the week, kept current in the same way. */
  jobs: LiveView<LiveJob>;

  /** Whether the person has the Schedule action. Without it no card moves. */
  canSchedule: boolean;
}

/**
 * The addresses the board links to. The app's page passes them to the
 * template as `links`.
 */
export interface BoardLinks {
  /** The page of one job. */
  job: (id: string) => string;
}

/**
 * Loads the board. The query's `day` is the day to show, such as
 * `2026-06-01`, and today with none. `view=week` shows the week that day is
 * in, one column for each day. It needs the Read action, asked with no
 * crew. It has a route's signature, so an app's route passes its own req
 * and res.
 *
 * @server
 */
export default function load(req: Request, res: Response, options: BoardOptions = {}): BoardData {
  authorize(WorkJobsAction.Read);

  const today = shownDay(options.today);
  const day = queryDay(req, "day") || today;
  const view: BoardView = req.query?.view === "week" ? "week" : "day";
  const monday = weekStart(day);

  return {
    title: "Board",
    today,
    view,
    day,
    days: view === "week" ? [0, 1, 2, 3, 4, 5, 6].map((n) => addDays(monday, n)) : [day],
    crews: crewOptions(),
    clients: clientOptions(),
    queue: boardDayView(UNSCHEDULED),
    jobs: view === "week" ? boardWeekView(day) : boardDayView(day),
    canSchedule: allowed(WorkJobsAction.Schedule),
  };
}
