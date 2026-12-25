import { Request } from "@elements/app";
import { listCrews } from "./crews";
import { CrewOption, Service, ServiceOption, isDay, localDay } from "./models";

/* What several pages of the package read before they draw. */

/**
 * Every crew as a page names it, by name, archived ones included, so a job
 * of an archived crew still names its crew.
 *
 * @server
 */
export function crewOptions(): CrewOption[] {
  return listCrews().map((crew) => ({ id: crew.id, name: crew.name, status: crew.status }));
}

/** A service as a form offers it, with its price only for a person who may see one. */
export function serviceOption(service: Service, canBill: boolean): ServiceOption {
  return {
    id: service.id,
    name: service.name,
    priceCents: canBill ? service.priceCents : null,
  };
}

/**
 * One value of a request's query string as text. A value that is not text,
 * such as a name the address gives twice, is "".
 */
export function queryText(req: Request, name: string): string {
  const value = (req.query ?? {})[name];

  return typeof value === "string" ? value : "";
}

/** A day of a request's query string, or "" when the value is no day. */
export function queryDay(req: Request, name: string): string {
  const value = queryText(req, name);

  return isDay(value) ? value : "";
}

/**
 * The day a page shows: the day an app's page or a test passed, when it is
 * a day, and the server's local day otherwise.
 */
export function shownDay(given: unknown): string {
  return isDay(given) ? given : localDay(new Date());
}
