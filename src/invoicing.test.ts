import { ValidationError, test, assert, equal, throws, db, uuidv7 } from "@elements/app";
import {
  createInvoiceFor,
  markInvoiced,
  releaseInvoiced,
  uninvoicedByClient,
  uninvoicedLines,
  uninvoicedTotals,
} from "./invoicing";
import { findJob, finishJob, listJobNotes, listJobs, recordCancel, recordFinish, recordStart, requestJob } from "./jobs";
import { Job, JobStatus, UninvoicedLine } from "./models";
import { recordProperty } from "./properties";
import { Ground, LINE_ONE, LINE_TWO, NO_ID, crew, job, service, setUp } from "./test-data";

/* Days no other test file uses. */
const DAY = "2032-05-03";

const NEXT_DAY = "2032-05-04";

/* A property of a client no other test has, a service and a crew. The
   totals of uninvoiced jobs are read for every client, so each test counts
   the jobs of its own. */
function ownGround(): Ground & { clientId: string } {
  const clientId = uuidv7();

  return {
    clientId,
    property: recordProperty({ clientId, name: "Yard", addressLine1: "7 Quay Street" }),
    service: service("Mowing", 6000),
    crew: crew(),
  };
}

/* A finished job at a ground's property. */
function finished(made: Ground, day: string = DAY, priceCents: number = 6000): Job {
  const visit = job(made, { scheduledOn: day, crewId: made.crew.id, priceCents });

  return recordFinish(recordStart(visit.id).id);
}

/* The hook an app would pass: it marks the job of every line invoiced. */
function createInvoice(clientId: string, lines: UninvoicedLine[]): string {
  lines.forEach((line, at) => markInvoiced([line.jobId], at === 0 ? LINE_ONE : LINE_TWO));

  return "INV-0042";
}

/* The sentence a call is refused with. */
function sentence(call: () => unknown): string {
  const err = throws(call);

  assert(err instanceof ValidationError, `got ${err}`);

  return String(err.message);
}

test("invoicing", () => {
  test("a client's uninvoiced lines are its finished jobs with no invoice line, the oldest first, at the job's price", () => {
    setUp();

    const made = ownGround();
    const other = ownGround();
    const later = finished(made, NEXT_DAY, 7500);
    const first = finished(made, DAY);

    job(made, { scheduledOn: DAY, crewId: made.crew.id });
    recordStart(job(made, { scheduledOn: DAY, crewId: made.crew.id }).id);
    recordCancel(job(made, { scheduledOn: DAY }).id);
    finished(other);

    const lines = uninvoicedLines(made.clientId);

    equal(lines.map((line) => [line.jobId, line.number, line.scheduledOn, line.amountCents]), [
      [first.id, first.number, DAY, 6000],
      [later.id, later.number, NEXT_DAY, 7500],
    ]);

    equal([lines[0].serviceName, lines[0].propertyName, lines[0].addressLine1], [made.service.name, "Yard", "7 Quay Street"]);
    equal(lines[0].finishedAt, first.finishedAt);
    equal(uninvoicedLines(made.clientId, DAY).map((line) => line.jobId), [first.id]);
    equal(uninvoicedLines(NO_ID), []);
    assert(throws(() => uninvoicedLines("harbor")) instanceof ValidationError, "a client that is no id");
  });

  test("uninvoicedByClient and uninvoicedTotals add up the finished jobs no invoice has billed", () => {
    setUp();

    const before = uninvoicedTotals();
    const made = ownGround();
    const other = ownGround();

    finished(made, NEXT_DAY, 7500);
    finished(made, DAY);
    finished(other, NEXT_DAY, 100);

    const mine = uninvoicedByClient().filter((each) => [made.clientId, other.clientId].includes(each.clientId));

    // The client waiting longest comes first.
    equal(mine, [
      { clientId: made.clientId, jobs: 2, amountCents: 13500, oldestOn: DAY },
      { clientId: other.clientId, jobs: 1, amountCents: 100, oldestOn: NEXT_DAY },
    ]);

    const after = uninvoicedTotals();

    equal(
      [after.amountCents - before.amountCents, after.jobs - before.jobs, after.clients - before.clients],
      [13600, 3, 2],
    );

    const old = uninvoicedTotals(NEXT_DAY);
    const oldBefore = uninvoicedTotals(DAY);

    equal(old.amountCents - oldBefore.amountCents, 6000, "the jobs before a day");
  });

  test("markInvoiced marks finished jobs once, and writes nothing when one of them cannot be invoiced", () => {
    setUp();

    const made = ownGround();
    const one = finished(made);
    const two = finished(made);
    const open = job(made, { scheduledOn: DAY, crewId: made.crew.id });

    equal(markInvoiced([one.id, one.id], LINE_ONE), 1);
    equal(findJob(one.id).invoiceLineId, LINE_ONE);
    equal(markInvoiced([], LINE_ONE), 0);

    const errors = [
      throws(() => markInvoiced([two.id, one.id], LINE_TWO)),
      throws(() => markInvoiced([two.id, open.id], LINE_TWO)),
      throws(() => markInvoiced([two.id, NO_ID], LINE_TWO)),
      throws(() => markInvoiced([two.id], "line")),
      throws(() => markInvoiced(["job"], LINE_TWO)),
    ];

    for (const err of errors) {
      assert(err instanceof ValidationError, `got ${err}`);
    }

    assert(String(errors[0].message).includes(`Job ${one.number} is already invoiced`), `got ${errors[0]}`);
    equal(errors[1].message, `Job ${open.number} is not finished.`);
    equal(errors[2].message, `No job has the id ${NO_ID}.`);
    equal([findJob(two.id).invoiceLineId, findJob(open.id).invoiceLineId], [null, null]);
    equal(uninvoicedLines(made.clientId).map((line) => line.jobId), [two.id]);
  });

  test("releaseInvoiced sets the jobs of invoice lines back to uninvoiced", () => {
    setUp();

    const made = ownGround();
    const one = finished(made);
    const two = finished(made);
    const three = finished(made);

    markInvoiced([one.id, two.id], LINE_ONE);
    markInvoiced([three.id], LINE_TWO);

    equal(releaseInvoiced([LINE_ONE, LINE_ONE]), 2);
    equal(releaseInvoiced([]), 0);
    equal(uninvoicedLines(made.clientId).map((line) => line.jobId).sort(), [one.id, two.id].sort());
    equal(findJob(three.id).invoiceLineId, LINE_TWO);

    // A released job is invoiced again.
    equal(markInvoiced([one.id], LINE_TWO), 1);
    assert(throws(() => releaseInvoiced(["line"])) instanceof ValidationError, "a line that is no id");
  });

  test("createInvoiceFor gives the hook the client's lines and returns the hook's invoice id", () => {
    const given: [string, UninvoicedLine[]][] = [];

    setUp({
      createInvoice: (clientId, lines) => {
        given.push([clientId, lines]);

        return createInvoice(clientId, lines);
      },
    });

    const made = ownGround();
    const other = ownGround();
    const one = finished(made);
    const two = finished(made, NEXT_DAY);
    const theirs = finished(other);

    equal(createInvoiceFor(made.clientId), "INV-0042");
    equal(given.map(([clientId, lines]) => [clientId, lines.map((line) => line.jobId)]), [[made.clientId, [one.id, two.id]]]);
    equal([findJob(one.id).invoiceLineId, findJob(two.id).invoiceLineId], [LINE_ONE, LINE_TWO]);
    equal(findJob(theirs.id).invoiceLineId, null, "another client's job is not invoiced");
    equal(sentence(() => createInvoiceFor(made.clientId)), "This customer has no finished jobs to invoice.");
  });

  test("a createInvoice hook that leaves a job uninvoiced throws, and everything it wrote is undone", () => {
    const made = ownGround();

    setUp({
      createInvoice: (clientId, lines) => {
        // An app that marks the first line and forgets the others.
        markInvoiced([lines[0].jobId], LINE_ONE);

        return "INV-0043";
      },
    });

    const one = finished(made);
    const two = finished(made, NEXT_DAY);
    const err = throws(() => createInvoiceFor(made.clientId));

    assert(String(err.message).includes("must mark every job of its lines invoiced"), `got ${err}`);
    equal([findJob(one.id).invoiceLineId, findJob(two.id).invoiceLineId], [null, null]);
    equal(uninvoicedLines(made.clientId).length, 2);

    // A hook that throws undoes its own marks too.
    setUp({
      createInvoice: (clientId, lines) => {
        markInvoiced(lines.map((line) => line.jobId), LINE_ONE);

        throw new Error("the invoice was not saved");
      },
    });

    assert(String(throws(() => createInvoiceFor(made.clientId)).message).includes("the invoice was not saved"), "the hook's error");
    equal(uninvoicedLines(made.clientId).length, 2);
  });

  test("with no createInvoice hook an invoice cannot be created", () => {
    setUp();

    const made = ownGround();

    finished(made);

    equal(
      sentence(() => createInvoiceFor(made.clientId)),
      "This app has no createInvoice hook, so it cannot create an invoice from jobs.",
    );

    equal(uninvoicedLines(made.clientId).length, 1);
  });

  test("onFinished is given the finished job once, and a hook that throws undoes the finish and its note", () => {
    const reported: Job[] = [];
    const made = ownGround();

    setUp({ onFinished: (done) => void reported.push(done) });

    const visit = recordStart(job(made, { scheduledOn: DAY, crewId: made.crew.id }).id);

    finishJob(visit.id, "All done.");
    finishJob(visit.id, "Done again.");

    equal(reported.map((done) => [done.id, done.status, done.priceCents]), [[visit.id, JobStatus.Done, 6000]]);

    setUp({
      onFinished: () => {
        throw new Error("the books are closed");
      },
    });

    const other = recordStart(job(made, { scheduledOn: DAY, crewId: made.crew.id }).id);
    const err = throws(() => finishJob(other.id, "Left early."));

    assert(String(err.message).includes("the books are closed"), `got ${err}`);
    equal([findJob(other.id).status, findJob(other.id).finishedAt], [JobStatus.InProgress, null]);
    equal(listJobNotes(other.id), []);
  });

  test("onRequested is given the new job, and a hook that throws undoes the request and its note", () => {
    const reported: Job[] = [];
    const made = ownGround();

    setUp({ onRequested: (asked) => void reported.push(asked) });

    const asked = requestJob({ propertyId: made.property.id, serviceId: made.service.id, note: "Any morning." });

    equal(reported.map((each) => [each.id, each.status, each.priceCents]), [[asked.id, JobStatus.Unscheduled, 6000]]);

    setUp({
      onRequested: async () => {
        await new Promise((resolve) => setTimeout(resolve, 2));

        throw new Error("the office is closed");
      },
    });

    const err = throws(() => requestJob({ propertyId: made.property.id, serviceId: made.service.id, note: "Soon." }));

    assert(String(err.message).includes("the office is closed"), `got ${err}`);
    equal(listJobs({ clientId: made.clientId }).map((each) => each.id), [asked.id]);

    equal(db.query`
      select 1
      from workJobs.jobNotes n
      join workJobs.jobs j on j.id = n.jobId
      where
        j.clientId = ${made.clientId}
        and n.body = 'Soon.'
    `.length, 0);
  });
});
