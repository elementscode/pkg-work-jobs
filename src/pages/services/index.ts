import { Request, Response } from "@elements/app";
import { allowed, authorize, workJobsOptions } from "../../configure";
import { Service, WorkJobsAction } from "../../models";
import { listServices } from "../../price-list";
import { withoutPrice } from "../../viewer";

/**
 * What the price list shows. title is the page's title, for the app's
 * <title>.
 */
export interface ServicesData {
  title: string;
  currency: string;

  /** Every service, by name, archived ones included. priceCents is null without the Bill action. */
  services: Service[];

  /** Whether the person has the ManageServices action, and so the form and the row buttons. */
  canManage: boolean;

  /** Whether the person has the Bill action, and so the prices and the price field. */
  canBill: boolean;
}

/**
 * Loads the price list: every service with its description, how long a
 * visit takes and what it costs. It needs the Read action. The form that
 * adds and changes a service is drawn only for a person the authorize hook
 * allows the ManageServices action. It has a route's signature, so an app's
 * route passes its own req and res.
 *
 * @server
 */
export default function load(req: Request, res: Response): ServicesData {
  authorize(WorkJobsAction.Read);

  const canBill = allowed(WorkJobsAction.Bill);
  const services = listServices();

  return {
    title: "Services",
    currency: workJobsOptions().currency,
    services: canBill ? services : services.map(withoutPrice),
    canManage: allowed(WorkJobsAction.ManageServices),
    canBill,
  };
}
