import { AuthError, ForbiddenError, NotFoundError, test, assert, equal, throws, db, uuidv7 } from "@elements/app";
import { WorkJobsHooks } from "./configure";
import { recordCrew } from "./crews";
import { markInvoiced } from "./invoicing";
import { addJobNote, crewDayClients, listJobNotes, recordCancel, recordFinish, recordJob, recordNote, recordStart } from "./jobs";
import { liveJobs } from "./live";
import { Crew, JobStatus, PlanRow, Property, Service, WorkJobsAction, addDays, formatDateTime, localDay } from "./models";
import boardLoad from "./pages/board";
import { Board, boardQuery } from "./pages/board/template";
import crewsLoad from "./pages/crews";
import { Crews } from "./pages/crews/template";
import jobLoad from "./pages/job";
import { Job } from "./pages/job/template";
import jobsLoad from "./pages/jobs";
import { Jobs, jobsQuery } from "./pages/jobs/template";
import myDayLoad from "./pages/my-day";
import { MyDay } from "./pages/my-day/template";
import plansLoad from "./pages/plans";
import { Plans } from "./pages/plans/template";
import propertiesLoad from "./pages/properties";
import { Properties } from "./pages/properties/template";
import propertyLoad, { PropertyData } from "./pages/property";
import { Property as PropertyPage } from "./pages/property/template";
import servicesLoad from "./pages/services";
import { Services } from "./pages/services/template";
import uninvoicedLoad from "./pages/uninvoiced";
import { Uninvoiced } from "./pages/uninvoiced/template";
import { recordPlan } from "./plans";
import { recordProperty } from "./properties";
import {
  ADA,
  BEN,
  HARBOR,
  LINE_ONE,
  NORTHWIND,
  NO_ID,
  RESPONSE,
  allowOnly,
  crew,
  ground,
  person,
  property,
  request,
  service,
  setUp,
} from "./test-data";

/* The addresses an app's pages pass to the templates. Each has a start no
   template writes, so a link that did not come from them shows. */
const LINKS = {
  jobs: "/x-jobs",
  properties: "/x-properties",
  job: (id: string) => `/x-job/${id}`,
  property: (id: string) => `/x-property/${id}`,
  client: (id: string) => `/x-client/${id}`,
  invoice: (id: string) => `/x-invoice/${id}`,
  board: (day: string) => `/x-board/${day}`,
};

/* A Monday no other test file uses, and the Tuesday after it. */
const DAY = "2034-03-06";

const NEXT_DAY = "2034-03-07";

/* What each kind of person may do. Nobody is no signed-in user. */
const OFFICE = [
  WorkJobsAction.Read,
  WorkJobsAction.ManageJobs,
  WorkJobsAction.Schedule,
  WorkJobsAction.Work,
  WorkJobsAction.ManageProperties,
  WorkJobsAction.ManageServices,
  WorkJobsAction.ManageCrews,
  WorkJobsAction.ManagePlans,
];

const FINANCE = [WorkJobsAction.Read, WorkJobsAction.Bill];

function asOffice(fns: WorkJobsHooks = {}): void {
  allowOnly(OFFICE, fns);
}

function asFinance(fns: WorkJobsHooks = {}): void {
  allowOnly(FINANCE, fns);
}

/* A crew member reads, and works the jobs of their own crew. */
function asCrewMember(userId: string): void {
  setUp({
    currentUserId: () => userId,
    authorize: (action, about) => {
      if (action === WorkJobsAction.Read) {
        return true;
      }

      return action === WorkJobsAction.Work
        && about.crewId !== null
        && about.crewId === about.userCrewId;
    },
  });
}

function asNobody(): void {
  setUp({ currentUserId: () => null });
}

/* Every href of a page. */
function links(page: string): string[] {
  return [...page.matchAll(/href=['"]([^'"]*)['"]/g)].map((match) => match[1]);
}

/* A page without the comments the renderer leaves between pieces of text. */
function clean(page: string): string {
  return page.replace(/<!--.*?-->/g, "");
}

/* A page's select of a name, from its opening tag to its closing one. */
function selectOf(page: string, name: string): string {
  return page.match(new RegExp(`<select[^>]*name=['"]${name}['"][\\s\\S]*?</select>`))?.[0] ?? "";
}

/* What the property page keeps for itself once a plan's Edit is pressed,
   or with no plan once Add plan is. The page makes it on a click, which a
   render has none of, so the test hands the page the state the click
   leaves. */
function planOpen(plan: PlanRow | null): object {
  return {
    editing: false,
    plan: {
      open: true,
      id: plan?.id ?? "",
      serviceId: plan?.serviceId ?? "",
      everyWeeks: String(plan?.everyWeeks ?? 1),
      weekday: String(plan?.weekday ?? 1),
      from: "",
      to: "",
      crewId: plan?.crewId ?? "",
      startsOn: plan?.startsOn ?? DAY,
      endsOn: plan?.endsOn ?? "",
      price: "",
      saving: false,
      error: "",
      errorField: "",
    },
    asking: "",
    askOpen: false,
    askPlan: null,
    askError: "",
    askSaving: false,
    notice: "",
  };
}

/* A day of work: two crews, a property of each customer, and jobs on DAY
   for each crew, one unassigned, one on the next day and one with no day. */
interface Work {
  mowing: Service;
  home: Property;
  yard: Property;
  north: Crew;
  south: Crew;
  member: string;
  other: string;
  northJob: string;
  southJob: string;
  unassigned: string;
  tomorrow: string;
  waiting: string;
}

function work(): Work {
  const member = person();
  const other = person();
  const mowing = service("Mowing", 6500);
  const home = property(HARBOR.id, "Home");
  const yard = recordProperty({ clientId: NORTHWIND.id, name: "Yard", addressLine1: "9 Mill Lane" });
  const north = crew("North", [member]);
  const south = crew("South", [other]);
  const base = { serviceId: mowing.id, scheduledOn: DAY, startMinute: 480, endMinute: 600 };
  const northJob = recordJob({ ...base, propertyId: home.id, crewId: north.id, instructions: "Bag it." });
  const southJob = recordJob({ ...base, propertyId: yard.id, crewId: south.id });
  const unassigned = recordJob({ ...base, propertyId: yard.id });
  const tomorrow = recordJob({ ...base, propertyId: home.id, crewId: north.id, scheduledOn: NEXT_DAY });
  const waiting = recordJob({ propertyId: home.id, serviceId: mowing.id });

  return {
    mowing,
    home,
    yard,
    north,
    south,
    member,
    other,
    northJob: northJob.id,
    southJob: southJob.id,
    unassigned: unassigned.id,
    tomorrow: tomorrow.id,
    waiting: waiting.id,
  };
}

function ids(rows: Iterable<{ id: string }>): string[] {
  return [...rows].map((row) => row.id).sort();
}

test("pages", () => {
  test("the board holds the day's jobs and the jobs with no day, for the office and for a crew member", () => {
    asOffice();

    const made = work();
    const data = boardLoad(request({}, { day: DAY }), RESPONSE);

    equal([data.title, data.view, data.day, data.days], ["Board", "day", DAY, [DAY]]);
    equal(ids(data.jobs), [made.northJob, made.southJob, made.unassigned].sort());
    equal(ids(data.queue), [made.waiting]);
    equal(data.canSchedule, true);
    assert([...data.jobs].every((job) => !("priceCents" in job)), "a card's job has no price");

    const page = clean(new Board({ data, links: LINKS }).toHtml());

    for (const text of ["Not scheduled", "Unassigned", made.north.name, made.south.name]) {
      assert(page.includes(text), `the board has the column ${text}`);
    }

    assert(page.includes("8:00 am to 10:00 am"), "a card has its window");
    assert(page.includes("12 Quay Street") && page.includes("Harbor Dental · Home"), "a card names its place");
    assert(links(page).includes(`/x-job/${made.northJob}`), "a card links to its job");
    assert(!page.includes("$"), "the board shows no price");

    asCrewMember(made.member);

    const theirs = boardLoad(request({}, { day: DAY }), RESPONSE);

    equal(theirs.canSchedule, false);
    assert(clean(new Board({ data: theirs, links: LINKS }).toHtml()).includes("data-disabled"), "nothing drags");

    asNobody();
    assert(throws(() => boardLoad(request({}, { day: DAY }), RESPONSE)) instanceof AuthError, "nobody");

    allowOnly([]);
    assert(throws(() => boardLoad(request(), RESPONSE)) instanceof ForbiddenError, "a person with no action");
  });

  test("the board's week has a column for each day, and its day comes from the query or is today", () => {
    asOffice();

    const made = work();
    const week = boardLoad(request({}, { view: "week", day: NEXT_DAY }), RESPONSE);

    equal([week.view, week.day, week.days.length], ["week", NEXT_DAY, 7]);
    equal([week.days[0], week.days[6]], [DAY, "2034-03-12"]);
    equal(ids(week.jobs), [made.northJob, made.southJob, made.unassigned, made.tomorrow].sort());

    const page = clean(new Board({ data: week, links: LINKS }).toHtml());

    assert(page.includes("Mon, Mar 6") && page.includes("Sun, Mar 12"), "a column for each day");
    assert(page.includes(made.north.name), "a card names its crew");

    equal(boardLoad(request({}, { day: "soon" }), RESPONSE, { today: DAY }).day, DAY);
    equal(boardLoad(request({}, { view: "month" }), RESPONSE, { today: DAY }).view, "day");
    equal(boardQuery("day", DAY, DAY), "?");
    equal(boardQuery("week", NEXT_DAY, DAY), `?view=week&day=${NEXT_DAY}`);

    const empty = clean(new Board({ data: boardLoad(request({}, { day: "2034-03-20" }), RESPONSE), links: LINKS }).toHtml());

    assert(empty.includes("No jobs.") && empty.includes("Every job has a crew."), "an empty column says so");
  });

  test("a crew member's day is their own crew's jobs, whatever the request says, and has no price", () => {
    const made = (() => {
      asOffice();

      return work();
    })();

    asCrewMember(made.member);

    const data = myDayLoad(request(), RESPONSE, { day: DAY });

    equal([data.title, data.day, data.crewName, data.canWork], ["My Day", DAY, made.north.name, true]);
    equal(ids(data.jobs ?? []), [made.northJob]);
    equal(data.clients.map((client) => client.id), [HARBOR.id]);

    // Nothing a browser sends names the crew or the day.
    const forged = request(
      { crewId: made.south.id, id: made.southJob, day: NEXT_DAY },
      { crew: made.south.id, crewId: made.south.id, day: NEXT_DAY, userId: made.other },
    );

    equal(ids(myDayLoad(forged, RESPONSE, { day: DAY }).jobs ?? []), [made.northJob]);

    const page = clean(new MyDay({ data, links: LINKS }).toHtml());

    for (const text of ["8:00 am to 10:00 am", "12 Quay Street", "Port Haven", "Gate code 4411", "Bag it.", "Start", "Add note"]) {
      assert(page.includes(text), `the card has ${text}`);
    }

    assert(!page.includes("9 Mill Lane"), "no job of another crew");
    assert(!page.includes("$") && !("priceCents" in ([...(data.jobs ?? [])][0] ?? {})), "no price");
    assert(links(page).includes(`/x-job/${made.northJob}`), "the job's number links to its page");

    asCrewMember(made.other);
    equal(ids(myDayLoad(request(), RESPONSE, { day: DAY }).jobs ?? []), [made.southJob]);
  });

  test("crewDayClients names the customers of the jobs the current user's crew has today, and no other", () => {
    const today = localDay(new Date());
    const member = person();
    const other = person();
    const asked: (string | null)[] = [];

    // A third customer, and a field of the app's own on a customer.
    const third = { id: uuidv7(), name: "Third Street Bakery" };
    const clients = () => [{ ...HARBOR, rate: 95 }, NORTHWIND, third];

    const signIn = (userId: string) => setUp({
      currentUserId: () => userId,
      clients,

      authorize: (action, about) => {
        asked.push(about.crewId);

        return action === WorkJobsAction.Read;
      },
    });

    asOffice({ clients });

    const mowing = service("Mowing", 6500);
    const home = property(HARBOR.id, "Home");
    const yard = recordProperty({ clientId: NORTHWIND.id, name: "Yard", addressLine1: "9 Mill Lane" });
    const shop = recordProperty({ clientId: third.id, name: "Shop", addressLine1: "3 Third Street" });
    const north = crew("North", [member]);
    const south = crew("South", [other]);
    const base = { serviceId: mowing.id, scheduledOn: today };
    const moved = recordJob({ ...base, propertyId: yard.id, crewId: south.id });

    recordJob({ ...base, propertyId: home.id, crewId: north.id });
    recordJob({ ...base, propertyId: home.id, crewId: north.id });

    // A canceled job of today and a job of another day name no customer.
    recordCancel(recordJob({ ...base, propertyId: shop.id, crewId: north.id }).id);
    recordJob({ ...base, propertyId: shop.id, crewId: north.id, scheduledOn: addDays(today, 1) });

    signIn(member);

    // The id and the name, and no field of the app's own.
    equal(crewDayClients(), [{ id: HARBOR.id, name: HARBOR.name }]);
    equal(asked, [north.id], "Read is asked about the user's own crew");

    // The page's data holds the same customers and no other.
    equal(myDayLoad(request(), RESPONSE).clients.map((client) => client.id), [HARBOR.id]);

    // The office gives the crew a job of another customer after the load.
    recordJob({ id: moved.id, crewId: north.id });
    equal(crewDayClients(), [{ id: HARBOR.id, name: HARBOR.name }, NORTHWIND]);

    // A member of the other crew gets their own crew's customers.
    signIn(other);
    equal(crewDayClients(), []);

    recordJob({ ...base, propertyId: shop.id, crewId: south.id });
    equal(crewDayClients(), [third]);
  });

  test("crewDayClients gives a person in no crew none, and refuses nobody and a person without Read", () => {
    const today = localDay(new Date());

    asOffice();

    const made = ground();

    recordJob({ propertyId: made.property.id, serviceId: made.service.id, scheduledOn: today, crewId: made.crew.id });

    // A person in no crew, whom the hook allows Read.
    asCrewMember(person());
    equal(crewDayClients(), []);

    allowOnly([]);
    assert(throws(() => crewDayClients()) instanceof ForbiddenError, "a person with no action");

    let hookAsked = 0;

    setUp({
      currentUserId: () => null,

      authorize: () => {
        hookAsked += 1;

        return true;
      },
    });

    const err = throws(() => crewDayClients());

    assert(err instanceof AuthError, "nobody");
    equal([err.message, hookAsked], [new AuthError().message, 0], "a bare AuthError before the hook is asked");
  });

  test("a person in no crew sees an empty day, and nobody is refused", () => {
    asCrewMember(person());

    const data = myDayLoad(request(), RESPONSE, { day: DAY });

    equal([data.jobs, data.crewName, data.canWork, data.clients], [null, null, false, []]);
    assert(clean(new MyDay({ data, links: LINKS }).toHtml()).includes("No jobs today."), "the empty day");

    asNobody();
    assert(throws(() => myDayLoad(request(), RESPONSE)) instanceof AuthError, "nobody");
  });

  test("the jobs page reads its filters and its page from the query", () => {
    asOffice();

    const made = work();
    const of = (query: Record<string, string>) => ids(jobsLoad(request({}, query), RESPONSE).jobs);

    equal(of({}).length, 5);
    equal(of({ crew: made.south.id }), [made.southJob]);
    equal(of({ client: NORTHWIND.id }), [made.southJob, made.unassigned].sort());
    equal(of({ status: JobStatus.Unscheduled }), [made.waiting]);
    equal(of({ from: NEXT_DAY, to: NEXT_DAY }), [made.tomorrow]);
    equal(of({ status: "lost", crew: "north", from: "soon" }).length, 5);

    recordStart(made.northJob);
    recordFinish(made.northJob);
    equal(of({ uninvoiced: "1" }), [made.northJob]);

    const data = jobsLoad(request({}, { status: "done", page: "7" }), RESPONSE);

    equal([data.page, data.pageSize, data.total], [1, 50, 1]);
    equal(data.filter, { status: "done", crew: "", client: "", from: "", to: "", uninvoiced: "" });
    equal(jobsQuery(data.filter, 2), "?status=done&page=2");
  });

  test("the jobs page shows the price and takes one only with the Bill action", () => {
    const made = (() => {
      asOffice();

      return work();
    })();

    const office = jobsLoad(request(), RESPONSE);
    const officePage = clean(new Jobs({ data: office, links: LINKS }).toHtml());

    equal([office.canManage, office.canBill], [true, false]);
    equal(office.jobs.map((job) => job.priceCents), [null, null, null, null, null]);
    equal(office.services.map((each) => each.priceCents), [null]);
    assert(office.properties.length === 2, "the form offers the properties");
    assert(officePage.includes("New job") && !officePage.includes("$65.00"), "a form and no price");
    assert(!officePage.includes(">Price<"), "no price column and no price field");

    asFinance();

    const finance = jobsLoad(request(), RESPONSE);
    const financePage = clean(new Jobs({ data: finance, links: LINKS }).toHtml());

    equal([finance.canManage, finance.canBill], [false, true]);
    equal(finance.jobs.map((job) => job.priceCents), [6500, 6500, 6500, 6500, 6500]);
    equal([finance.services, finance.properties], [[], []]);
    assert(financePage.includes("$65.00") && !financePage.includes("New job"), "a price and no form");
    assert(links(financePage).includes(`/x-job/${made.waiting}`), "a row links to its job");
    assert(links(financePage).includes(`/x-property/${made.home.id}`), "and to its property");

    asNobody();
    assert(throws(() => jobsLoad(request(), RESPONSE)) instanceof AuthError, "nobody");
  });

  test("the page of a job has its facts, its notes and its plan, and the price only with Bill", () => {
    asOffice({ users: () => [ADA, BEN] });

    const made = work();
    const plan = recordPlan({ propertyId: made.home.id, serviceId: made.mowing.id, startsOn: DAY }, DAY);
    const visit = recordJob({ propertyId: made.home.id, serviceId: made.mowing.id, planId: plan.id });

    recordNote(visit.id, BEN.id, "Gate was open.");

    const data = jobLoad(request({ id: visit.id }), RESPONSE);

    equal([data.title, data.job.priceCents, data.clientName], [`Job ${data.job.number}`, null, "Harbor Dental"]);
    equal(data.notes.map((note) => [note.body, note.author]), [["Gate was open.", "Ben Ortiz"]]);
    equal([data.plan?.id, data.plan?.priceCents], [plan.id, null]);
    equal([data.canSchedule, data.canWork, data.canManage, data.canBill], [true, true, true, false]);
    equal(ids(data.live), [visit.id]);

    const page = clean(new Job({ data, links: LINKS }).toHtml());

    for (const text of ["Not scheduled", "Gate was open.", "Every week on Monday", "Save schedule", "Cancel job"]) {
      assert(page.includes(text), `the page has ${text}`);
    }

    assert(!page.includes("$") && !page.includes(">Price<"), "no price without Bill");

    asFinance();

    const priced = jobLoad(request({ id: made.northJob }), RESPONSE);
    const pricedPage = clean(new Job({ data: priced, links: LINKS }).toHtml());

    equal([priced.job.priceCents, priced.canSchedule, priced.canWork, priced.canManage], [6500, false, false, false]);
    assert(pricedPage.includes("$65.00"), "the price with Bill");
    assert(!pricedPage.includes("Save schedule") && !pricedPage.includes("Cancel job"), "and no button");
    assert(links(pricedPage).includes(`/x-board/${DAY}`), "the day links to the board");
  });

  test("a note written late in the evening is dated the day of the clock its time is read from", () => {
    asOffice({ users: () => [ADA, BEN] });

    const made = work();

    recordNote(made.northJob, BEN.id, "Locked up.");

    // The instant is built from local parts, so it is 11:04 pm on Dec 24
    // in the time zone the test runs in, whatever the day is in GMT.
    const late = new Date(2026, 11, 24, 23, 4);
    const early = new Date(2026, 11, 24, 0, 30);

    equal(formatDateTime(late), "Dec 24, 2026, 11:04 pm");
    equal(formatDateTime(early), "Dec 24, 2026, 12:30 am");
    equal(formatDateTime(late.toISOString()), "Dec 24, 2026, 11:04 pm");

    const data = jobLoad(request({ id: made.northJob }), RESPONSE);
    const notes = data.notes.map((note) => ({ ...note, createdAt: late }));
    const page = clean(new Job({ data: { ...data, notes }, links: LINKS }).toHtml());

    assert(page.includes("Ben Ortiz, Dec 24, 2026, 11:04 pm"), "the note's line has the local day");
  });

  test("the page of a job with 105 notes has the latest 100, the oldest of them first, and how many there are", () => {
    asOffice({ users: () => [ADA, BEN] });

    const made = work();

    // Each note is a minute after the one before, written in another order.
    for (let n = 105; n >= 1; n -= 1) {
      const note = recordNote(made.northJob, BEN.id, `Note ${n}`);

      db.query`
        update workJobs.jobNotes
        set createdAt = timestamptz '2034-03-01 08:00:00+00' + ${n} * interval '1 minute'
        where id = ${note.id}
      `;
    }

    const latest = Array.from({ length: 100 }, (each, at) => `Note ${at + 6}`);
    const data = jobLoad(request({ id: made.northJob }), RESPONSE);

    equal([data.notes.length, data.noteTotal], [100, 105]);
    equal(data.notes.map((note) => note.body), latest);
    equal(listJobNotes(made.northJob).map((note) => note.body), latest);

    const page = clean(new Job({ data, links: LINKS }).toHtml());

    assert(page.includes("The latest 100 of 105 notes."), "the page says how many it shows");
    assert(page.includes("Note 105") && !page.includes("Note 5<"), "the newest note and not the sixth from the oldest");

    // A job with few notes says nothing about how many.
    recordNote(made.southJob, BEN.id, "Only one.");

    const few = jobLoad(request({ id: made.southJob }), RESPONSE);

    equal([few.notes.length, few.noteTotal], [1, 1]);
    assert(!clean(new Job({ data: few, links: LINKS }).toHtml()).includes("The latest"), "no line for a job with few notes");
  });

  test("a note on a canceled job is refused and nothing is written", () => {
    asOffice({ users: () => [ADA, BEN] });

    const made = work();

    equal(addJobNote(made.northJob, "Before the cancel.").body, "Before the cancel.");
    recordCancel(made.northJob);

    const refused = throws(() => addJobNote(made.northJob, "After the cancel."));

    assert(refused instanceof ForbiddenError, `got ${refused}`);
    assert(!String(refused.message).includes("refused"), "the package refuses it, not the hook");
    equal(listJobNotes(made.northJob).map((note) => note.body), ["Before the cancel."]);
  });

  test("the page of a canceled job draws no note form for a person with Work, and of a scheduled job draws it", () => {
    asOffice({ users: () => [ADA, BEN] });

    const made = work();
    const noteForm = (page: string) => [page.includes("work-jobs-job-note-form"), page.includes(">Add note<")];

    const open = jobLoad(request({ id: made.southJob }), RESPONSE);

    equal([open.canWork, open.job.status], [true, JobStatus.Scheduled]);
    equal(noteForm(clean(new Job({ data: open, links: LINKS }).toHtml())), [true, true]);

    // The job is canceled while its page is open: the live view holds no row.
    const gone = clean(new Job({ data: { ...open, live: liveJobs.view({}) }, links: LINKS }).toHtml());

    equal(noteForm(gone), [false, false]);

    // The job was canceled before its page was read.
    recordCancel(made.northJob);

    const canceled = jobLoad(request({ id: made.northJob }), RESPONSE);

    equal([canceled.canWork, canceled.job.status], [true, JobStatus.Canceled]);
    equal(noteForm(clean(new Job({ data: canceled, links: LINKS }).toHtml())), [false, false]);
  });

  test("the page of a job a crew member may work has Start, and of another crew's job has none", () => {
    const made = (() => {
      asOffice();

      return work();
    })();

    asCrewMember(made.member);

    const own = jobLoad(request({ id: made.northJob }), RESPONSE);
    const others = jobLoad(request({ id: made.southJob }), RESPONSE);

    equal([own.canWork, own.canSchedule, own.canManage, own.job.priceCents], [true, false, false, null]);
    equal(others.canWork, false);
    assert(clean(new Job({ data: own, links: LINKS }).toHtml()).includes("Start"), "Start on their own");
    assert(!clean(new Job({ data: others, links: LINKS }).toHtml()).includes("Start"), "none on another crew's");
  });

  test("the page of a job a person reads only as its crew's member says so in its data, and draws no Canceled when the job leaves the view", () => {
    const made = (() => {
      asOffice();

      return work();
    })();

    const office = jobLoad(request({ id: made.northJob }), RESPONSE);

    // A crew member who reads and works the jobs of their own crew and no other.
    setUp({
      currentUserId: () => made.member,
      authorize: (action, about) => {
        return (action === WorkJobsAction.Read || action === WorkJobsAction.Work)
          && about.crewId !== null
          && about.crewId === about.userCrewId;
      },
    });

    const own = jobLoad(request({ id: made.northJob }), RESPONSE);

    equal([own.ownCrewOnly, office.ownCrewOnly], [true, false]);
    equal([own.live.partition, office.live.partition], [{ id: made.northJob, crewId: own.job.crewId }, { id: made.northJob }]);

    // The job went to another crew: the crew member's view holds no row.
    // The job was canceled: the office's view holds no row.
    const empty = liveJobs.view({});
    const left = clean(new Job({ data: { ...own, live: empty }, links: LINKS }).toHtml());
    const canceled = clean(new Job({ data: { ...office, live: empty }, links: LINKS }).toHtml());

    assert(!left.includes("Canceled"), "a job that left the crew is not drawn as canceled");
    assert(!left.includes(">Start<"), "and has no Start");
    assert(canceled.includes("Canceled"), "a job the office's view does not hold is canceled");
  });

  test("the page of an invoiced job links its invoice when the app names it", () => {
    asFinance();

    const made = (() => {
      asOffice();

      const all = work();

      recordStart(all.northJob);
      recordFinish(all.northJob);
      markInvoiced([all.northJob], LINE_ONE);

      return all;
    })();

    asFinance();

    const asked: string[] = [];

    const named = jobLoad(request({ id: made.northJob }), RESPONSE, {
      invoiceOfLine: (lineId) => {
        asked.push(lineId);

        return "inv-7";
      },
    });

    equal([named.invoiceId, asked], ["inv-7", [LINE_ONE]]);
    assert(links(clean(new Job({ data: named, links: LINKS }).toHtml())).includes("/x-invoice/inv-7"), "a link");

    // An app's function that reads its invoices answers with a promise.
    const later = jobLoad(request({ id: made.northJob }), RESPONSE, {
      invoiceOfLine: async () => {
        await Promise.resolve();

        return "inv-8";
      },
    });

    equal(later.invoiceId, "inv-8");
    assert(links(clean(new Job({ data: later, links: LINKS }).toHtml())).includes("/x-invoice/inv-8"), "a link");

    // An answer that is not the text of an id links nothing.
    const none = jobLoad(request({ id: made.northJob }), RESPONSE, { invoiceOfLine: async () => null });

    equal(none.invoiceId, null);

    const plain = jobLoad(request({ id: made.northJob }), RESPONSE);

    equal(plain.invoiceId, null);
    assert(clean(new Job({ data: plain, links: LINKS }).toHtml()).includes("Invoiced"), "and words with no link");

    asOffice();
    equal(jobLoad(request({ id: made.northJob }), RESPONSE, { invoiceOfLine: () => "inv-7" }).invoiceId, null);
  });

  test("an unknown id and a refused person get the answers the functions give", () => {
    asOffice();

    const made = work();

    for (const id of [NO_ID, "x", ""]) {
      assert(throws(() => jobLoad(request({ id }), RESPONSE)) instanceof NotFoundError, `job ${id}`);
      assert(throws(() => propertyLoad(request({ id }), RESPONSE)) instanceof NotFoundError, `property ${id}`);
    }

    assert(throws(() => jobLoad(request(), RESPONSE)) instanceof NotFoundError, "no id");

    // A person the hook refuses learns nothing from the answer.
    allowOnly([]);

    for (const id of [NO_ID, made.northJob]) {
      assert(throws(() => jobLoad(request({ id }), RESPONSE)) instanceof ForbiddenError, `job ${id}`);
    }

    for (const id of [NO_ID, made.home.id]) {
      assert(throws(() => propertyLoad(request({ id }), RESPONSE)) instanceof ForbiddenError, `property ${id}`);
    }

    asNobody();
    assert(throws(() => jobLoad(request({ id: made.northJob }), RESPONSE)) instanceof AuthError, "nobody, a job");
    assert(throws(() => propertyLoad(request({ id: made.home.id }), RESPONSE)) instanceof AuthError, "nobody");
  });

  test("the properties page searches by name, street, city and customer", () => {
    asOffice();

    const made = work();
    const of = (q: string) => ids(propertiesLoad(request({}, { q }), RESPONSE).properties);

    equal(of(""), [made.home.id, made.yard.id].sort());
    equal(of("yard"), [made.yard.id]);
    equal(of("QUAY"), [made.home.id]);
    equal(of("port haven"), [made.home.id]);
    equal(of("northwind"), [made.yard.id]);
    equal(of("%"), []);

    const data = propertiesLoad(request({}, { q: " mill ", page: "4" }), RESPONSE);

    equal([data.q, data.page, data.pageSize, data.total, data.canManage], ["mill", 1, 50, 1, true]);

    const page = clean(new Properties({ data, links: LINKS }).toHtml());

    assert(page.includes("New property") && page.includes("Northwind Supply"), "the form and the customer");
    assert(links(page).includes(`/x-property/${made.yard.id}`), "a row links to its property");

    asFinance();
    equal(propertiesLoad(request(), RESPONSE).canManage, false);

    asNobody();
    assert(throws(() => propertiesLoad(request(), RESPONSE)) instanceof AuthError, "nobody");
  });

  test("the page of a property has its plans and its visits, and prices only with Bill", () => {
    asOffice();

    const made = work();

    recordPlan({ propertyId: made.home.id, serviceId: made.mowing.id, crewId: made.north.id, startsOn: DAY }, DAY);

    const data = propertyLoad(request({ id: made.home.id }), RESPONSE);

    equal([data.title, data.clientName, data.plans.length], ["Home", "Harbor Dental", 1]);
    equal([data.plans[0].priceCents, data.canManage, data.canPlan, data.canBill], [null, true, true, false]);
    assert(data.jobs.length >= 3 && data.jobs.every((job) => job.priceCents === null), "visits with no price");
    assert(data.jobs.every((job) => job.propertyId === made.home.id), "only this property's visits");

    const page = clean(new PropertyPage({ data, links: LINKS }).toHtml());

    for (const text of ["Gate code 4411", "Every week on Monday", "Add plan", "Upcoming", "Past"]) {
      assert(page.includes(text), `the page has ${text}`);
    }

    assert(!page.includes("$"), "no price without Bill");

    asFinance();

    const priced = propertyLoad(request({ id: made.home.id }), RESPONSE);
    const pricedPage = clean(new PropertyPage({ data: priced, links: LINKS }).toHtml());

    equal([priced.plans[0].priceCents, priced.canManage, priced.canPlan], [6500, false, false]);
    assert(pricedPage.includes("$65.00") && !pricedPage.includes("Add plan"), "prices and no form");
  });

  test("the form of a stored plan draws its service disabled without Bill, and a new plan's service enabled", () => {
    asOffice();

    const made = work();

    service("Edging", 2000);
    recordPlan({ propertyId: made.home.id, serviceId: made.mowing.id, crewId: made.north.id, startsOn: DAY }, DAY);

    // Whether the form's service is disabled, how many services it offers
    // after "Choose a service", and the one it has chosen.
    const drawn = (data: PropertyData, plan: PlanRow | null) => {
      const attrs = { data, links: LINKS, ui: planOpen(plan) };
      const select = selectOf(clean(new PropertyPage(attrs as never).toHtml()), "serviceId");
      const tag = select.slice(0, select.indexOf(">") + 1);

      return [
        / disabled[ =>]/.test(tag),
        select.split("<option ").length - 2,
        select.match(/<option value='([^']*)' selected/)?.[1] ?? "",
      ];
    };

    const office = propertyLoad(request({ id: made.home.id }), RESPONSE);

    equal([office.canPlan, office.canBill, office.services.length], [true, false, 2]);
    equal(drawn(office, null), [false, 2, ""]);
    equal(drawn(office, office.plans[0]), [true, 2, made.mowing.id]);

    allowOnly([...OFFICE, WorkJobsAction.Bill]);

    const billing = propertyLoad(request({ id: made.home.id }), RESPONSE);

    equal([billing.canPlan, billing.canBill], [true, true]);
    equal(drawn(billing, null), [false, 2, ""]);
    equal(drawn(billing, billing.plans[0]), [false, 2, made.mowing.id]);
  });

  test("the plans page lists each plan with its next visit, by status", () => {
    asOffice();

    const made = work();
    const plan = recordPlan({ propertyId: made.home.id, serviceId: made.mowing.id, startsOn: DAY }, DAY);
    const data = plansLoad(request(), RESPONSE);

    assert(data.plans.some((each) => each.id === plan.id), "the plan is listed");
    equal([data.status, data.page, data.pageSize, data.canBill], ["", 1, 50, false]);
    equal(data.plans.map((each) => each.priceCents).filter((price) => price !== null), []);
    equal(plansLoad(request({}, { status: "paused" }), RESPONSE).plans, []);
    equal(plansLoad(request({}, { status: "gone" }), RESPONSE).status, "");

    const page = clean(new Plans({ data, links: LINKS }).toHtml());

    assert(page.includes("Every week on Monday") && !page.includes(">Price<"), "how often and no price");
    assert(links(page).includes(`/x-property/${made.home.id}`), "a plan links to its property");

    asFinance();
    assert(plansLoad(request(), RESPONSE).plans.some((each) => each.priceCents === 6500), "a price with Bill");
  });

  test("the price list and the crews show their forms only when the hook answers exactly true", () => {
    asOffice();

    const made = work();
    const services = servicesLoad(request(), RESPONSE);
    const crews = crewsLoad(request(), RESPONSE);

    equal([services.title, services.canManage, services.canBill], ["Services", true, false]);
    equal(services.services.map((each) => each.priceCents), [null]);
    equal([crews.title, crews.canManage], ["Crews", true]);
    assert(clean(new Services({ data: services }).toHtml()).includes("Add a Service"), "the service form");
    assert(clean(new Crews({ data: crews }).toHtml()).includes("Add a Crew"), "the crew form");
    assert(clean(new Crews({ data: crews }).toHtml()).includes(made.north.name), "a crew is listed");

    // An answer that is not true is no, also when it is not false.
    setUp({
      authorize: (action) => {
        return action === WorkJobsAction.Read ? true : "yes" as unknown as boolean;
      },
    });

    const read = servicesLoad(request(), RESPONSE);
    const readCrews = crewsLoad(request(), RESPONSE);

    equal([read.canManage, read.canBill, readCrews.canManage], [false, false, false]);
    assert(!clean(new Services({ data: read }).toHtml()).includes("Add a Service"), "no service form");
    assert(!clean(new Crews({ data: readCrews }).toHtml()).includes("Add a Crew"), "no crew form");
    assert(!clean(new Services({ data: read }).toHtml()).includes("Archive"), "no row button");

    asFinance();
    equal(servicesLoad(request(), RESPONSE).services.map((each) => each.priceCents), [6500]);

    asNobody();
    assert(throws(() => servicesLoad(request(), RESPONSE)) instanceof AuthError, "nobody, services");
    assert(throws(() => crewsLoad(request(), RESPONSE)) instanceof AuthError, "nobody, crews");
  });

  test("the crews page lists an archived crew after the crews in use", () => {
    asOffice({ users: () => [ADA, BEN] });

    const lead = recordCrew({ name: "Aa first" });
    const data = crewsLoad(request(), RESPONSE);

    assert(data.crews.some((each) => each.id === lead.id), "the crew is listed");
    equal(data.users, [ADA, BEN]);
    assert(clean(new Crews({ data }).toHtml()).includes("Ada Park"), "the form offers the people");
  });

  test("the uninvoiced page asks for the Bill action, and has Create invoice only with the hook", () => {
    asOffice();

    const made = work();

    recordStart(made.northJob);
    recordFinish(made.northJob);
    recordStart(made.southJob);
    recordFinish(made.southJob);

    assert(throws(() => uninvoicedLoad(request(), RESPONSE)) instanceof ForbiddenError, "the office does not bill");

    asFinance();

    const data = uninvoicedLoad(request(), RESPONSE);

    equal(data.rows.map((row) => [row.clientId, row.jobs, row.amountCents]).sort(), [
      [HARBOR.id, 1, 6500],
      [NORTHWIND.id, 1, 6500],
    ]);
    equal(data.rows.map((row) => row.lines.map((line) => line.jobId)).flat().sort(), [made.northJob, made.southJob].sort());
    equal([data.title, data.canCreateInvoice], ["Uninvoiced", false]);

    const page = clean(new Uninvoiced({ data, links: LINKS }).toHtml());

    assert(page.includes("$130.00 across 2 customers") && page.includes("Harbor Dental"), "the total");
    assert(!page.includes("Create invoice"), "no action without the hook");
    assert(links(page).includes(`/x-job/${made.northJob}`), "a line links to its job");

    asFinance({ createInvoice: () => "inv-1" });

    const withHook = uninvoicedLoad(request(), RESPONSE);

    equal(withHook.canCreateInvoice, true);
    assert(clean(new Uninvoiced({ data: withHook, links: LINKS }).toHtml()).includes("Create invoice"), "the action");

    asNobody();
    assert(throws(() => uninvoicedLoad(request(), RESPONSE)) instanceof AuthError, "nobody");
  });
});
