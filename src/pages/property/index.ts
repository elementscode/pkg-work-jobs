import { Request, Response } from "@elements/app";
import { allowed, authorize, clientOptions, requireUser, workJobsOptions } from "../../configure";
import { listJobsPage } from "../../jobs";
import {
  CrewOption,
  JobRow,
  PlanRow,
  Property,
  ServiceOption,
  ServiceStatus,
  WorkJobsAction,
  clientName,
  localDay,
} from "../../models";
import { crewOptions, serviceOption } from "../../page-data";
import { listPlans } from "../../plans";
import { listServices } from "../../price-list";
import { storedProperty } from "../../properties";
import { named, sentId, withoutPrice } from "../../viewer";

/** How many of a property's visits its page shows: the latest ones, with the ones to come. */
export const PROPERTY_VISITS = 50;

/**
 * What the page of one property shows. title is the page's title, for the
 * app's <title>.
 */
export interface PropertyData {
  title: string;
  currency: string;
  today: string;
  property: Property;

  /** The customer's name from the app's clients hook, or "". */
  clientName: string;

  /** The property's recurring plans. priceCents is null without the Bill action. */
  plans: PlanRow[];

  /** The services in use and every crew, for the plan form. */
  services: ServiceOption[];
  crews: CrewOption[];

  /** The property's latest visits and the ones to come. priceCents is null without Bill. */
  jobs: JobRow[];

  /** How many visits the property has in all. */
  jobTotal: number;

  /** Whether the person may change and archive the property. */
  canManage: boolean;

  /** Whether the person may add, change, pause and end a plan. */
  canPlan: boolean;

  /** Whether the person has the Bill action, and so the prices. */
  canBill: boolean;
}

/**
 * The addresses the page of one property links to. The app's page passes
 * them to the template as `links`.
 */
export interface PropertyLinks {
  /** The properties page, which the back link opens. */
  properties: string;

  /** The page of one job. */
  job: (id: string) => string;

  /**
   * The app's page of one customer. null when the app has no such page, and
   * the customer's name is then text with no link.
   */
  client: ((id: string) => string) | null;
}

/**
 * Loads the page of the property whose id is `req.params.id`, so an app
 * routes it at an address that ends in `:id`. It needs the Read action,
 * asked about the stored property and its customer. It throws a
 * NotFoundError when no property has the id, and a ForbiddenError instead
 * for a person the hook refuses the Read action with no property. It has a
 * route's signature, so an app's route passes its own req and res.
 *
 * @server
 */
export default function load(req: Request, res: Response): PropertyData {
  requireUser();

  // The route's id is not converted: a value that is not the text of an id
  // names no property, and the hook is not asked about it.
  const id = sentId(req.params?.id, "property");
  const property = named(storedProperty(id), WorkJobsAction.Read, {}, "property");
  const about = { clientId: property.clientId, propertyId: property.id };

  authorize(WorkJobsAction.Read, about);

  const canBill = allowed(WorkJobsAction.Bill, about);
  const today = localDay(new Date());
  const plans = listPlans({ propertyId: property.id }, today);
  const visits = listJobsPage({ propertyId: property.id }, 1, PROPERTY_VISITS);

  return {
    title: property.name,
    currency: workJobsOptions().currency,
    today,
    property,
    clientName: clientName(clientOptions(), property.clientId),
    plans: canBill ? plans : plans.map(withoutPrice),
    services: listServices(ServiceStatus.Active).map((service) => serviceOption(service, canBill)),
    crews: crewOptions(),
    jobs: canBill ? visits.rows : visits.rows.map(withoutPrice),
    jobTotal: visits.total,
    canManage: allowed(WorkJobsAction.ManageProperties, about),
    canPlan: allowed(WorkJobsAction.ManagePlans, about),
    canBill,
  };
}
