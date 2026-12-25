import { Request, Response } from "@elements/app";
import { isId } from "../../checks";
import { allowed, authorize, clientOptions, workJobsOptions } from "../../configure";
import { listJobsPage } from "../../jobs";
import {
  ClientOption,
  CrewOption,
  JOB_STATUSES,
  JobChange,
  JobFilter,
  JobRow,
  JobStatus,
  PropertyOption,
  PropertyStatus,
  ServiceOption,
  ServiceStatus,
  WorkJobsAction,
  lastPage,
  pageNumber,
} from "../../models";
import { crewOptions, queryDay, queryText, serviceOption } from "../../page-data";
import { listServices } from "../../price-list";
import { listProperties } from "../../properties";
import { withoutPrice } from "../../viewer";

/** How many jobs one page of the table shows. */
export const JOBS_PAGE_SIZE = 50;

/** The page's filters as the query string holds them. Empty is no filter. */
export interface JobsFilter {
  /** A job status, such as "scheduled". */
  status: string;

  /** A crew's id. */
  crew: string;

  /** A customer's id. */
  client: string;

  /** The first and the last day, each such as "2026-06-01". */
  from: string;
  to: string;

  /** "1" for the finished jobs no invoice has billed. */
  uninvoiced: string;
}

/**
 * What the jobs page shows. title is the page's title, for the app's
 * <title>.
 */
export interface JobsData {
  title: string;
  currency: string;
  clients: ClientOption[];
  crews: CrewOption[];

  /** The services and the properties the New job form offers. Empty without ManageJobs. */
  services: ServiceOption[];
  properties: PropertyOption[];

  /** One page of the jobs that pass the filter. priceCents is null without the Bill action. */
  jobs: JobRow[];
  filter: JobsFilter;

  /** The page shown, counted from 1. */
  page: number;
  pageSize: number;

  /** How many jobs pass the filter. */
  total: number;

  /** Whether the person has the ManageJobs action, and so the New job form. */
  canManage: boolean;

  /** Whether the person has the Bill action, and so the price column and the price field. */
  canBill: boolean;
}

/**
 * The addresses the jobs page links to. The app's page passes them to the
 * template as `links`.
 */
export interface JobsLinks {
  /** The page of one job. */
  job: (id: string) => string;

  /** The page of one property. */
  property: (id: string) => string;

  /**
   * The app's page of one customer. null when the app has no such page, and
   * a customer's name is then text with no link.
   */
  client: ((id: string) => string) | null;
}

function idOrNone(value: string): string {
  return isId(value) ? value : "";
}

/* What the New job form offers: the services and the properties in use. */
function formOptions(canBill: boolean): Pick<JobsData, "services" | "properties"> {
  return {
    services: listServices(ServiceStatus.Active).map((service) => serviceOption(service, canBill)),
    properties: listProperties({ status: PropertyStatus.Active }).map((property) => {
      return {
        id: property.id,
        clientId: property.clientId,
        name: property.name,
        addressLine1: property.addressLine1,
      };
    }),
  };
}

/**
 * Loads the jobs page: one page of the jobs, the jobs with no day first and
 * then the latest day first. The query narrows it: `status` is a job
 * status, `crew` and `client` are ids, `from` and `to` are days,
 * `uninvoiced=1` keeps the finished jobs no invoice has billed, and `page`
 * is the page. It needs the Read action. It has a route's signature, so an
 * app's route passes its own req and res.
 *
 * @server
 */
export default function load(req: Request, res: Response): JobsData {
  authorize(WorkJobsAction.Read);

  const status = queryText(req, "status");

  const filter: JobsFilter = {
    status: JOB_STATUSES.includes(status as JobStatus) ? status : "",
    crew: idOrNone(queryText(req, "crew")),
    client: idOrNone(queryText(req, "client")),
    from: queryDay(req, "from"),
    to: queryDay(req, "to"),
    uninvoiced: queryText(req, "uninvoiced") === "1" ? "1" : "",
  };

  const narrowed: JobFilter = {
    status: filter.status === "" ? undefined : filter.status as JobStatus,
    crewId: filter.crew || undefined,
    clientId: filter.client || undefined,
    fromOn: filter.from || undefined,
    toOn: filter.to || undefined,
    uninvoiced: filter.uninvoiced === "1" ? true : undefined,
  };

  let page = pageNumber(req.query?.page);
  let list = listJobsPage(narrowed, page, JOBS_PAGE_SIZE);

  // A page past the last one, as an old link can ask for, shows the last.
  if (list.rows.length === 0 && list.total > 0) {
    page = lastPage(list.total, JOBS_PAGE_SIZE);
    list = listJobsPage(narrowed, page, JOBS_PAGE_SIZE);
  }

  const canBill = allowed(WorkJobsAction.Bill);
  const canManage = allowed(WorkJobsAction.ManageJobs, { change: JobChange.Add });
  const offered = canManage ? formOptions(canBill) : { services: [], properties: [] };

  return {
    title: "Jobs",
    currency: workJobsOptions().currency,
    clients: clientOptions(),
    crews: crewOptions(),
    services: offered.services,
    properties: offered.properties,
    jobs: canBill ? list.rows : list.rows.map(withoutPrice),
    filter,
    page,
    pageSize: JOBS_PAGE_SIZE,
    total: list.total,
    canManage,
    canBill,
  };
}
