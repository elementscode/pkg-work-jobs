import { NotFoundError } from "@elements/app";
import { isId } from "./checks";
import { About, allowed, authorize } from "./configure";
import { WorkJobsAction } from "./models";

/* What a caller without the Bill action is given. A price is for the Bill
   action only, so an `@rpc` function takes it out of a row before the row
   leaves the server. */

/**
 * A service, a plan or a job with no price: its priceCents is null.
 */
export function withoutPrice<T extends { priceCents: number | null }>(row: T): T {
  return { ...row, priceCents: null };
}

/**
 * The row as the current user may read it: with its price when the app's
 * authorize hook allows the Bill action about it, and with a null
 * priceCents otherwise.
 *
 * @server
 */
export function priced<T extends { priceCents: number | null }>(row: T, about: About = {}): T {
  return allowed(WorkJobsAction.Bill, about) ? row : withoutPrice(row);
}

/**
 * The stored row a browser named by id, for an action. For an id no row
 * has, the hook is asked about the action with `about`, which names no
 * stored row. A caller it refuses gets the ForbiddenError a stored row
 * would give, so the answer does not say whether the id names a row. Only a
 * caller it allows gets the NotFoundError. `what` is the thing in the
 * error's sentence, such as "job". The caller then asks the hook about the
 * row returned.
 *
 * @server
 */
export function named<T>(row: T | null, action: WorkJobsAction, about: About, what: string): T {
  if (row === null) {
    authorize(action, about);

    throw new NotFoundError(`No ${what} has that id.`);
  }

  return row;
}

/**
 * The id of a row as a browser sent it. A value that is not the text of a
 * row id names no row and throws the NotFoundError before the authorize
 * hook is asked. The value is not converted, so the id the hook is asked
 * about and the id written are this one value.
 */
export function sentId(id: unknown, what: string): string {
  if (!isId(id)) {
    throw new NotFoundError(`No ${what} has that id.`);
  }

  return id;
}
