import { Request, Response } from "@elements/app";
import { authorize, canCreateInvoice, clientOptions, workJobsOptions } from "../../configure";
import { uninvoicedByClient, uninvoicedLinesByClient } from "../../invoicing";
import {
  ClientOption,
  UninvoicedClient,
  UninvoicedLine,
  WorkJobsAction,
  localDay,
} from "../../models";

/** One customer's finished jobs that no invoice has billed, as the lines of an invoice. */
export interface UninvoicedRow extends UninvoicedClient {
  lines: UninvoicedLine[];
}

/**
 * What the uninvoiced page shows. title is the page's title, for the app's
 * <title>.
 */
export interface UninvoicedData {
  title: string;
  currency: string;
  today: string;
  clients: ClientOption[];

  /** Each customer with finished jobs to invoice, the one waiting longest first. */
  rows: UninvoicedRow[];

  /** Whether the app passed a createInvoice hook, and so the page has Create invoice. */
  canCreateInvoice: boolean;
}

/**
 * The addresses the uninvoiced page links to. The app's page passes them
 * to the template as `links`.
 */
export interface UninvoicedLinks {
  /** The page of one job. */
  job: (id: string) => string;

  /**
   * The app's page of one customer. null when the app has no such page, and
   * a customer's name is then text with no link.
   */
  client: ((id: string) => string) | null;

  /**
   * The app's page of one invoice. The page opens it with the id the app's
   * createInvoice hook returned, after Create invoice. null when the app
   * has no such page, and the browser then stays on this page and reads it
   * again, without the jobs the invoice billed.
   */
  invoice: ((id: string) => string) | null;
}

/**
 * Loads the uninvoiced page: every customer's finished jobs that no
 * invoice has billed. It needs the Bill action. It has a route's signature,
 * so an app's route passes its own req and res.
 *
 * @server
 */
export default function load(req: Request, res: Response): UninvoicedData {
  authorize(WorkJobsAction.Bill);

  const lines = uninvoicedLinesByClient();

  const rows = uninvoicedByClient().map((client): UninvoicedRow => {
    return { ...client, lines: lines.get(client.clientId) ?? [] };
  });

  return {
    title: "Uninvoiced",
    currency: workJobsOptions().currency,
    today: localDay(new Date()),
    clients: clientOptions(),
    rows,
    canCreateInvoice: canCreateInvoice(),
  };
}
