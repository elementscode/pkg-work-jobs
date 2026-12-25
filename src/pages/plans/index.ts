import { Request, Response } from "@elements/app";
import { allowed, authorize, workJobsOptions } from "../../configure";
import {
  PlanRow,
  PlanStatus,
  WorkJobsAction,
  lastPage,
  localDay,
  pageNumber,
} from "../../models";
import { queryText } from "../../page-data";
import { listPlansPage } from "../../plans";
import { withoutPrice } from "../../viewer";

/** How many plans one page of the table shows. */
export const PLANS_PAGE_SIZE = 50;

/**
 * What the plans page shows. title is the page's title, for the app's
 * <title>.
 */
export interface PlansData {
  title: string;
  currency: string;

  /** One page of the plans, by property name. priceCents is null without the Bill action. */
  plans: PlanRow[];

  /** The status the page is narrowed to, such as "active", or "" for every plan. */
  status: string;

  /** The page shown, counted from 1. */
  page: number;
  pageSize: number;

  /** How many plans pass the filter. */
  total: number;

  /** Whether the person has the Bill action, and so the price column. */
  canBill: boolean;
}

/**
 * The addresses the plans page links to. The app's page passes them to the
 * template as `links`.
 */
export interface PlansLinks {
  /** The page of one property, which holds the form that changes its plans. */
  property: (id: string) => string;
}

/**
 * Loads the plans page: one page of the recurring plans, each with its
 * property, its service, how often it repeats, its crew and the day of its
 * next visit. The query's `status` is `active`, `paused` or `ended`, and
 * `page` is the page. It needs the Read action. It has a route's signature,
 * so an app's route passes its own req and res.
 *
 * @server
 */
export default function load(req: Request, res: Response): PlansData {
  authorize(WorkJobsAction.Read);

  const sent = queryText(req, "status");
  const status = Object.values(PlanStatus).includes(sent as PlanStatus) ? sent : "";
  const filter = status === "" ? {} : { status: status as PlanStatus };
  const today = localDay(new Date());

  let page = pageNumber(req.query?.page);
  let list = listPlansPage(filter, page, PLANS_PAGE_SIZE, today);

  // A page past the last one, as an old link can ask for, shows the last.
  if (list.rows.length === 0 && list.total > 0) {
    page = lastPage(list.total, PLANS_PAGE_SIZE);
    list = listPlansPage(filter, page, PLANS_PAGE_SIZE, today);
  }

  const canBill = allowed(WorkJobsAction.Bill);

  return {
    title: "Plans",
    currency: workJobsOptions().currency,
    plans: canBill ? list.rows : list.rows.map(withoutPrice),
    status,
    page,
    pageSize: PLANS_PAGE_SIZE,
    total: list.total,
    canBill,
  };
}
