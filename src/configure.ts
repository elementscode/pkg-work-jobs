import { AuthError, ForbiddenError, db } from "@elements/app";
import { isId } from "./checks";
import {
  ClientOption,
  Job,
  UninvoicedLine,
  UserOption,
  WorkJobsAction,
  WorkJobsRequest,
} from "./models";

/**
 * Plain values from the app's config.jsoc, passed as `config.workJobs`.
 */
export interface WorkJobsOptions {
  /** The ISO 4217 code the pages format money in. */
  currency?: string;
}

/**
 * Functions the app passes to the package. A plain verb or noun is a
 * function the app supplies, and a name that starts with `on` reports an
 * event. Each may return a promise, as a function that reads the app's
 * database does.
 */
export interface WorkJobsHooks {
  /**
   * Decides whether the signed-in user may take an action. It returns
   * true to allow it. Any other answer refuses: false, nothing, or no
   * `authorize` passed. It may also throw to refuse, and that error is
   * thrown on unchanged. Every `@rpc` function, every handler of the live
   * jobs and every function that opens a live view calls it first with the
   * action it performs. It may return a promise, which is awaited before
   * anything is read or written. With nobody signed in, which is a
   * `currentUserId` that answers null or is not passed, the package refuses
   * with an AuthError and does not call it.
   *
   * `about` is what the request reads or changes. `about.userId` is the
   * signed-in user, always an id, and `about.userCrewId` is the crew that
   * user is a member of, or null. For one job `about.clientId`,
   * `about.propertyId`, `about.crewId` and `about.status` are the stored
   * job's, read by its id, so `about.crewId === about.userCrewId` with both
   * set is "a job of their own crew". For a property they are its client
   * and its id, and for a crew its id. `about.change` is what the request
   * does to a job, a JobChange, and null for every other request. A field
   * is null when the request names no such thing. Compare no two fields
   * that can both be null without checking that one is set.
   */
  authorize?: (action: WorkJobsAction, about: WorkJobsRequest) => boolean | Promise<boolean>;

  /**
   * The id of the current user: who starts and finishes a job, who writes a
   * note, and whose crew's day is shown. Null, or no hook, is nobody, and
   * the package refuses every request of nobody. The acting user comes from
   * this hook alone, never from an argument.
   */
  currentUserId?: () => string | null | Promise<string | null>;

  /**
   * Every client a property can belong to. A new property's client is
   * checked against it. With no hook every client id is taken as given.
   */
  clients?: () => ClientOption[] | Promise<ClientOption[]>;

  /**
   * The people who can be in a crew. A crew's members are checked against
   * it. With no hook every user id is taken as given.
   */
  users?: () => UserOption[] | Promise<UserOption[]>;

  /**
   * Creates an invoice for a client from lines of finished jobs, marks the
   * job of each line invoiced with `markInvoiced`, and returns the id of
   * the invoice. The package calls it inside its own `db.tx()`, so the
   * hook's writes commit together and a throw rolls all of them back. With
   * no hook `createInvoiceFor` refuses.
   */
  createInvoice?: (clientId: string, lines: UninvoicedLine[]) => string | Promise<string>;

  /**
   * Called when a crew finishes a job, inside the package's `db.tx()`: a
   * throw undoes the finish. The job carries its price.
   */
  onFinished?: (job: Job) => void | Promise<void>;

  /**
   * Called when a customer asks for a visit, inside the package's
   * `db.tx()`: a throw undoes the request. The job carries its price.
   */
  onRequested?: (job: Job) => void | Promise<void>;
}

const DEFAULTS: Required<WorkJobsOptions> = {
  currency: "USD",
};

let options: Required<WorkJobsOptions> = DEFAULTS;

let hooks: WorkJobsHooks = {};

/**
 * Sets the options and hooks. Call it in the app's setup/packages.ts, which
 * the web server, the job worker and tests all run.
 *
 * @server
 */
export function configure(opts?: WorkJobsOptions, fns?: WorkJobsHooks): void {
  options = { ...DEFAULTS, ...opts };
  hooks = { ...fns };
}

/**
 * The options `configure` was given, with the default of each one left out.
 *
 * @server
 */
export function workJobsOptions(): Required<WorkJobsOptions> {
  return options;
}

/**
 * What a caller of `authorize` says its request is about. A field left out
 * is null in what the hook receives. The package fills in the user and the
 * user's crew.
 */
export type About = Partial<Omit<WorkJobsRequest, "userId" | "userCrewId">>;

/**
 * Throws unless the app's `authorize` hook returns true for the action.
 * The package decides: no hook, false, nothing or any other answer is a
 * ForbiddenError, and nobody signed in is an AuthError before the hook is
 * asked. An error the hook throws is thrown on unchanged.
 *
 * The build awaits the call, because the hook may read the app's database.
 *
 * @server
 * @redirect to=authorizeAsync
 */
export function authorize(action: WorkJobsAction, about: About = {}): void {
  throw new Error("@elements/work-jobs: authorize() is called through authorizeAsync().");
}

/** @server */
export async function authorizeAsync(action: WorkJobsAction, about: About = {}): Promise<void> {
  // Nobody is signed in. The package has no public action, so it refuses
  // here, with the error of a missing sign-in, and the hook is never asked
  // to decide for nobody.
  const userId = await requireUserAsync();

  if (!hooks.authorize) {
    throw new ForbiddenError();
  }

  const request: WorkJobsRequest = {
    userId,
    userCrewId: await crewIdOfUserAsync(userId),
    clientId: about.clientId ?? null,
    propertyId: about.propertyId ?? null,
    crewId: about.crewId ?? null,
    status: about.status ?? null,
    change: about.change ?? null,
  };

  if ((await hooks.authorize(action, request)) !== true) {
    throw new ForbiddenError();
  }
}

/**
 * The id of the crew a user is a member of, read from
 * workJobs.crewMembers, or null. A value that is not the text of an id is
 * in no crew.
 *
 * @server
 */
export async function crewIdOfUserAsync(userId: string): Promise<string | null> {
  if (!isId(userId)) {
    return null;
  }

  const member = await db.queryAsync<{ crewId: string }>`
    select m.crewId
    from workJobs.crewMembers m
    where m.userId = ${userId}
  `;

  return member.first()?.crewId ?? null;
}

/**
 * What a request for one stored job is about: its client, its property,
 * its crew and its status.
 */
export function aboutJob(job: Pick<Job, "clientId" | "propertyId" | "crewId" | "status">): About {
  return {
    clientId: job.clientId,
    propertyId: job.propertyId,
    crewId: job.crewId,
    status: job.status,
  };
}

/**
 * Whether the app's `authorize` hook returns true for the action. A
 * function asks it to decide what to show, such as a price for the Bill
 * action, after its own action was authorized. Only true is yes.
 *
 * A hook that throws a ForbiddenError also answers no, and any other error
 * it throws is thrown on unchanged.
 *
 * @server
 * @redirect to=allowedAsync
 */
export function allowed(action: WorkJobsAction, about: About = {}): boolean {
  throw new Error("@elements/work-jobs: allowed() is called through allowedAsync().");
}

/** @server */
export async function allowedAsync(action: WorkJobsAction, about: About = {}): Promise<boolean> {
  try {
    await authorizeAsync(action, about);

    return true;
  } catch (err) {
    if (err instanceof ForbiddenError) {
      return false;
    }

    throw err;
  }
}

/**
 * The clients from the app's hook, or none with no hook.
 *
 * @server
 * @redirect to=clientOptionsAsync
 */
export function clientOptions(): ClientOption[] {
  throw new Error("@elements/work-jobs: clientOptions() is called through clientOptionsAsync().");
}

/** @server */
export async function clientOptionsAsync(): Promise<ClientOption[]> {
  return hooks.clients ? await hooks.clients() : [];
}

/**
 * Whether the app passed a clients hook. Without one every client id is
 * taken as given.
 *
 * @server
 */
export function hasClients(): boolean {
  return hooks.clients !== undefined;
}

/**
 * The people from the app's hook, or none with no hook.
 *
 * @server
 * @redirect to=userOptionsAsync
 */
export function userOptions(): UserOption[] {
  throw new Error("@elements/work-jobs: userOptions() is called through userOptionsAsync().");
}

/** @server */
export async function userOptionsAsync(): Promise<UserOption[]> {
  return hooks.users ? await hooks.users() : [];
}

/**
 * Whether the app passed a users hook. Without one every user id is taken
 * as given.
 *
 * @server
 */
export function hasUsers(): boolean {
  return hooks.users !== undefined;
}

/**
 * The id of the current user from the app's hook, or null with no hook.
 *
 * @server
 * @redirect to=currentUserAsync
 */
export function currentUser(): string | null {
  throw new Error("@elements/work-jobs: currentUser() is called through currentUserAsync().");
}

/** @server */
export async function currentUserAsync(): Promise<string | null> {
  const userId = hooks.currentUserId ? await hooks.currentUserId() : null;

  return typeof userId === "string" && userId !== "" ? userId : null;
}

/**
 * The id of the current user, or an AuthError when nobody is signed in. A
 * function a browser reaches calls it before it reads a row by an id the
 * browser sent, so nobody learns whether an id names a row.
 *
 * @server
 * @redirect to=requireUserAsync
 */
export function requireUser(): string {
  throw new Error("@elements/work-jobs: requireUser() is called through requireUserAsync().");
}

/** @server */
export async function requireUserAsync(): Promise<string> {
  const userId = await currentUserAsync();

  if (userId === null) {
    throw new AuthError();
  }

  return userId;
}

/**
 * Whether the app passed a createInvoice hook.
 *
 * @server
 */
export function canCreateInvoice(): boolean {
  return hooks.createInvoice !== undefined;
}

/**
 * The id of the invoice the app's createInvoice hook creates from a
 * client's uninvoiced lines.
 *
 * @server
 * @redirect to=createInvoiceAsync
 */
export function createInvoice(clientId: string, lines: UninvoicedLine[]): string {
  throw new Error("@elements/work-jobs: createInvoice() is called through createInvoiceAsync().");
}

/** @server */
export async function createInvoiceAsync(
  clientId: string,
  lines: UninvoicedLine[],
): Promise<string> {
  if (!hooks.createInvoice) {
    throw new Error(
      "@elements/work-jobs: createInvoice() needs the createInvoice hook. "
        + "Check canCreateInvoice() first.",
    );
  }

  return await hooks.createInvoice(clientId, lines);
}

/**
 * Tells the app a crew finished a job. Call it inside the `db.tx()` that
 * finished the job.
 *
 * @server
 * @redirect to=reportFinishedAsync
 */
export function reportFinished(job: Job): void {
  throw new Error("@elements/work-jobs: reportFinished() is called through reportFinishedAsync().");
}

/** @server */
export async function reportFinishedAsync(job: Job): Promise<void> {
  if (hooks.onFinished) {
    await hooks.onFinished(job);
  }
}

/**
 * Tells the app a customer asked for a visit. Call it inside the `db.tx()`
 * that added the job.
 *
 * @server
 * @redirect to=reportRequestedAsync
 */
export function reportRequested(job: Job): void {
  throw new Error(
    "@elements/work-jobs: reportRequested() is called through reportRequestedAsync().",
  );
}

/** @server */
export async function reportRequestedAsync(job: Job): Promise<void> {
  if (hooks.onRequested) {
    await hooks.onRequested(job);
  }
}
