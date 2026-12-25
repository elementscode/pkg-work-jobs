import { Request, Response } from "@elements/app";
import { allowed, authorize, clientOptions } from "../../configure";
import { ClientOption, Property, WorkJobsAction, lastPage, pageNumber } from "../../models";
import { queryText } from "../../page-data";
import { listPropertiesPage } from "../../properties";

/** How many properties one page of the table shows. */
export const PROPERTIES_PAGE_SIZE = 50;

/**
 * What the properties page shows. title is the page's title, for the app's
 * <title>.
 */
export interface PropertiesData {
  title: string;

  /** The customers from the app's clients hook, for a property's customer and for the form. */
  clients: ClientOption[];

  /** One page of the properties the search finds, by name. */
  properties: Property[];

  /** What a person typed to find a property by its name, its street, its city or its customer. */
  q: string;

  /** The page shown, counted from 1. */
  page: number;
  pageSize: number;

  /** How many properties the search finds. */
  total: number;

  /** Whether the person has the ManageProperties action, and so the New property form. */
  canManage: boolean;
}

/**
 * The addresses the properties page links to. The app's page passes them
 * to the template as `links`.
 */
export interface PropertiesLinks {
  /** The page of one property. */
  property: (id: string) => string;

  /**
   * The app's page of one customer. null when the app has no such page, and
   * a customer's name is then text with no link.
   */
  client: ((id: string) => string) | null;
}

/**
 * Loads the properties page: one page of the properties, by name. The
 * query's `q` is a search of a property's name, street and city and of its
 * customer's name, and `page` is the page. It needs the Read action. It has
 * a route's signature, so an app's route passes its own req and res.
 *
 * @server
 */
export default function load(req: Request, res: Response): PropertiesData {
  authorize(WorkJobsAction.Read);

  const q = queryText(req, "q").trim().slice(0, 100);
  const clients = clientOptions();
  const search = q.toLowerCase();

  // A customer is a row of another package, so a search by a customer's
  // name is a search by the ids of the customers the app's hook names so.
  const matching = clients.filter((client) => client.name.toLowerCase().includes(search));
  const named = search === "" ? [] : matching.map((client) => client.id);

  let page = pageNumber(req.query?.page);
  let list = listPropertiesPage(q, named, page, PROPERTIES_PAGE_SIZE);

  // A page past the last one, as an old link can ask for, shows the last.
  if (list.rows.length === 0 && list.total > 0) {
    page = lastPage(list.total, PROPERTIES_PAGE_SIZE);
    list = listPropertiesPage(q, named, page, PROPERTIES_PAGE_SIZE);
  }

  return {
    title: "Properties",
    clients,
    properties: list.rows,
    q,
    page,
    pageSize: PROPERTIES_PAGE_SIZE,
    total: list.total,
    canManage: allowed(WorkJobsAction.ManageProperties),
  };
}
