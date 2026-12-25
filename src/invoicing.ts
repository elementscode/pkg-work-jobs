import { ValidationError, db } from "@elements/app";
import { checkedDay, checkedId } from "./checks";
import { authorize, canCreateInvoice, createInvoice, requireUser } from "./configure";
import {
  JobStatus,
  UninvoicedClient,
  UninvoicedLine,
  UninvoicedTotals,
  WorkJobsAction,
} from "./models";

/* What markInvoiced reads of a job before it marks it. */
interface Markable {
  id: string;
  number: number;
  status: JobStatus;
  invoiceLineId: string | null;
}

/**
 * Each client's finished jobs that no invoice has billed: how many, their
 * amount and the day of the oldest. The client waiting longest comes first.
 *
 * @server
 */
export function uninvoicedByClient(): UninvoicedClient[] {
  return db.query<UninvoicedClient>`
    select
      j.clientId,
      count(*)::int as jobs,
      sum(j.priceCents)::float8 as amountCents,
      min(j.scheduledOn)::text as oldestOn
    from workJobs.jobs j
    where
      j.status = ${JobStatus.Done}
      and j.invoiceLineId is null
    group by j.clientId
    order by
      min(j.scheduledOn),
      j.clientId
  `.all();
}

/**
 * A client's finished jobs that no invoice has billed, as the lines of an
 * invoice: one line for each job, the oldest first, with the job's price as
 * its amount. throughOn keeps the jobs of that day and earlier.
 *
 * @server
 */
export function uninvoicedLines(clientId: string, throughOn?: string): UninvoicedLine[] {
  const through = throughOn === undefined ? "9999-12-31" : checkedDay(throughOn, "The last day");

  return db.query<UninvoicedLine>`
    select
      j.id as jobId,
      j.number::float8 as number,
      s.name as serviceName,
      p.name as propertyName,
      p.addressLine1,
      j.scheduledOn::text as scheduledOn,
      j.finishedAt,
      j.priceCents::float8 as amountCents
    from workJobs.jobs j
    join workJobs.properties p on p.id = j.propertyId
    join workJobs.services s on s.id = j.serviceId
    where
      j.clientId = ${checkedId(clientId, "A customer")}
      and j.status = ${JobStatus.Done}
      and j.invoiceLineId is null
      and j.scheduledOn <= ${through}::date
    order by
      j.scheduledOn,
      j.number,
      j.id
  `.all();
}

/**
 * Every client's finished jobs that no invoice has billed, as the lines of
 * an invoice, by the client's id: for each client the lines uninvoicedLines
 * gives, read with one query.
 *
 * @server
 */
export function uninvoicedLinesByClient(): Map<string, UninvoicedLine[]> {
  const rows = db.query<UninvoicedLine & { clientId: string }>`
    select
      j.clientId,
      j.id as jobId,
      j.number::float8 as number,
      s.name as serviceName,
      p.name as propertyName,
      p.addressLine1,
      j.scheduledOn::text as scheduledOn,
      j.finishedAt,
      j.priceCents::float8 as amountCents
    from workJobs.jobs j
    join workJobs.properties p on p.id = j.propertyId
    join workJobs.services s on s.id = j.serviceId
    where
      j.status = ${JobStatus.Done}
      and j.invoiceLineId is null
    order by
      j.scheduledOn,
      j.number,
      j.id
  `.all();

  const lines = new Map<string, UninvoicedLine[]>();

  for (const row of rows) {
    const { clientId, ...line } = row;

    lines.set(clientId, (lines.get(clientId) ?? []).concat([line]));
  }

  return lines;
}

/**
 * Every client's finished jobs that no invoice has billed, added up: their
 * amount, how many they are and how many clients they are for. olderThanOn
 * keeps the jobs before a day.
 *
 * @server
 */
export function uninvoicedTotals(olderThanOn?: string): UninvoicedTotals {
  const before = olderThanOn === undefined ? "9999-12-31" : checkedDay(olderThanOn, "The day");

  return db.query<UninvoicedTotals>`
    select
      coalesce(sum(j.priceCents), 0)::float8 as amountCents,
      count(*)::int as jobs,
      count(distinct j.clientId)::int as clients
    from workJobs.jobs j
    where
      j.status = ${JobStatus.Done}
      and j.invoiceLineId is null
      and j.scheduledOn < ${before}::date
  `.firstOrThrow();
}

/**
 * Marks jobs invoiced on an invoice line and returns how many. It throws
 * and writes nothing when any of them is missing, is not done or is already
 * invoiced, so the same job is never invoiced twice. Called inside the
 * caller's `db.tx()`, the write is part of it.
 *
 * @server
 */
export function markInvoiced(jobIds: string[], invoiceLineId: string): number {
  const lineId = checkedId(invoiceLineId, "An invoice line");
  const ids = [...new Set(jobIds.map((id) => checkedId(id, "A job")))];

  if (ids.length === 0) {
    return 0;
  }

  return db.tx(() => {
    const jobs = db.query<Markable>`
      select
        j.id,
        j.number::float8 as number,
        j.status,
        j.invoiceLineId
      from workJobs.jobs j
      where j.id = any(${ids}::uuid[])
      for update
    `.all();

    const missing = ids.find((id) => !jobs.some((job) => job.id === id));

    if (missing !== undefined) {
      throw new ValidationError(`No job has the id ${missing}.`);
    }

    for (const job of jobs) {
      if (job.invoiceLineId !== null) {
        throw new ValidationError(
          `Job ${job.number} is already invoiced on invoice line ${job.invoiceLineId}.`,
        );
      }

      if (job.status !== JobStatus.Done) {
        throw new ValidationError(`Job ${job.number} is not finished.`);
      }
    }

    return db.query<{ id: string }>`
      update workJobs.jobs j
      set invoiceLineId = ${lineId}
      where j.id = any(${ids}::uuid[])
      returning j.id
    `.length;
  });
}

/**
 * Sets the jobs invoiced on invoice lines back to uninvoiced and returns
 * how many jobs were released. An app calls it when an invoice is voided or
 * a draft line is removed.
 *
 * @server
 */
export function releaseInvoiced(invoiceLineIds: string[]): number {
  const ids = [...new Set(invoiceLineIds.map((id) => checkedId(id, "An invoice line")))];

  if (ids.length === 0) {
    return 0;
  }

  return db.query<{ id: string }>`
    update workJobs.jobs j
    set invoiceLineId = null
    where j.invoiceLineId = any(${ids}::uuid[])
    returning j.id
  `.length;
}

/**
 * Creates an invoice for a client's finished jobs and returns the id of the
 * invoice, which the app's createInvoice hook returned. It needs the Bill
 * action, asked about the client. It calls the hook with the client's
 * uninvoiced lines inside one transaction, so the invoice and the invoiced
 * marks commit together. The hook must mark every job it was given
 * invoiced with markInvoiced: when it leaves one out, this throws and
 * everything the hook wrote is undone.
 *
 * @rpc
 */
export function createInvoiceFor(clientId: string): string {
  requireUser();

  // The client's id is read once, here, and a value that is not an id is
  // refused before the hook is asked. The hook, the lines and the invoice
  // all take this one value.
  const client = checkedId(clientId, "A customer");

  authorize(WorkJobsAction.Bill, { clientId: client });

  if (!canCreateInvoice()) {
    throw new ValidationError(
      "This app has no createInvoice hook, so it cannot create an invoice from jobs.",
    );
  }

  return db.tx(() => {
    const lines = uninvoicedLines(client);

    if (lines.length === 0) {
      throw new ValidationError("This customer has no finished jobs to invoice.");
    }

    const invoiceId = createInvoice(client, lines);

    const left = db.query<{ id: string }>`
      select j.id
      from workJobs.jobs j
      where
        j.id = any(${lines.map((line) => line.jobId)}::uuid[])
        and j.invoiceLineId is null
      limit 1
    `;

    // A job left uninvoiced here would be invoiced again by the next call.
    if (!left.empty()) {
      throw new Error(
        "@elements/work-jobs: the createInvoice hook must mark every job of its lines "
          + "invoiced with markInvoiced().",
      );
    }

    return invoiceId;
  });
}
