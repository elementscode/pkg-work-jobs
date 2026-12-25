import { Request, Response } from "@elements/app";
import { allowed, authorize, userOptions } from "../../configure";
import { listCrews } from "../../crews";
import { Crew, UserOption, WorkJobsAction } from "../../models";

/**
 * What the crews page shows. title is the page's title, for the app's
 * <title>.
 */
export interface CrewsData {
  title: string;

  /** Every crew, by name, archived ones included, each with its members. */
  crews: Crew[];

  /** The people who can be in a crew, from the app's users hook. */
  users: UserOption[];

  /** Whether the person has the ManageCrews action, and so the form and the row buttons. */
  canManage: boolean;
}

/**
 * Loads the crews page: every crew with its members and its lead. It needs
 * the Read action. The form that adds and changes a crew is drawn only for
 * a person the authorize hook allows the ManageCrews action. It has a
 * route's signature, so an app's route passes its own req and res.
 *
 * @server
 */
export default function load(req: Request, res: Response): CrewsData {
  authorize(WorkJobsAction.Read);

  return {
    title: "Crews",
    crews: listCrews(),
    users: userOptions(),
    canManage: allowed(WorkJobsAction.ManageCrews),
  };
}
