import { test, assert, equal } from "@elements/app";
import { markInvoiced } from "./invoicing";
import { jobsOfClient, recordFinish, recordJob, recordStart } from "./jobs";
import boardLoad from "./pages/board";
import { Board } from "./pages/board/template";
import jobLoad from "./pages/job";
import { Job } from "./pages/job/template";
import jobsLoad from "./pages/jobs";
import { Jobs } from "./pages/jobs/template";
import myDayLoad from "./pages/my-day";
import { MyDay } from "./pages/my-day/template";
import plansLoad from "./pages/plans";
import { Plans } from "./pages/plans/template";
import propertiesLoad from "./pages/properties";
import { Properties } from "./pages/properties/template";
import propertyLoad from "./pages/property";
import { Property as PropertyPage } from "./pages/property/template";
import uninvoicedLoad from "./pages/uninvoiced";
import { Uninvoiced } from "./pages/uninvoiced/template";
import { recordPlan } from "./plans";
import { JobList } from "./templates/job-list";
import { HARBOR, LINE_ONE, RESPONSE, crew, person, property, request, service, setUp } from "./test-data";

/* The addresses an app's pages pass to the templates. No other code would
   produce one of them, so a link that did not come from them shows. */
const LINKS = {
  jobs: "/q7/every-job",
  properties: "/q7/every-place",
  job: (id: string) => `/q7/one-job~${id}`,
  property: (id: string) => `/q7/one-place~${id}`,
  client: (id: string) => `/q7/who~${id}`,
  invoice: (id: string) => `/q7/bill~${id}`,
  board: (day: string) => `/q7/wall~${day}`,
};

/* A Monday no other test file uses. */
const DAY = "2035-03-05";

/* Every href and every form action of a page. */
function targets(page: string): string[] {
  return [...page.matchAll(/(?:href|action)=['"]([^'"]*)['"]/g)].map((match) => match[1]);
}

/* A page without the comments the renderer leaves between pieces of text. */
function clean(page: string): string {
  return page.replace(/<!--.*?-->/g, "");
}

/* Checks that every link and every form action of a page is one the app
   passed in LINKS, or is relative to the page: a query that starts with ?
   or a fragment that starts with #. */
function onlyFromLinks(name: string, page: string, wanted: string[]): void {
  const all = targets(page);

  for (const target of all) {
    assert(
      target.startsWith("/q7/") || target.startsWith("?") || target.startsWith("#"),
      `${name}: ${target} comes from links or is relative to the page`,
    );
  }

  for (const target of wanted) {
    assert(all.includes(target), `${name} links to ${target}`);
  }

  assert(!all.includes(""), `${name} has no empty link`);
}

/* A customer's property with a plan, a job of the day for the current
   user's crew, a job with no day, and a finished job on an invoice line. */
function work(me: string = person()) {
  const mowing = service("Mowing", 6500);
  const home = property(HARBOR.id, "Home");
  const north = crew("North", [me]);
  const base = { propertyId: home.id, serviceId: mowing.id };
  const today = recordJob({ ...base, scheduledOn: DAY, crewId: north.id });
  const waiting = recordJob(base);
  const billed = recordJob({ ...base, scheduledOn: DAY, crewId: north.id });
  const finished = recordJob({ ...base, scheduledOn: DAY, crewId: north.id });

  recordPlan({ ...base, startsOn: DAY }, DAY);

  for (const job of [billed, finished]) {
    recordStart(job.id);
    recordFinish(job.id);
  }

  markInvoiced([billed.id], LINE_ONE);

  return { me, home, today, waiting, billed, finished };
}

test("links", () => {
  test("every link of every page comes from the page's links, or is relative to the page", () => {
    const me = person();

    setUp({ currentUserId: () => me, createInvoice: () => "inv-1" });

    const made = work(me);
    const job = `/q7/one-job~${made.today.id}`;
    const place = `/q7/one-place~${made.home.id}`;
    const who = `/q7/who~${HARBOR.id}`;
    const day = request({}, { day: DAY });
    const week = request({}, { day: DAY, view: "week" });

    const pages: [string, string, string[]][] = [
      ["board", new Board({ data: boardLoad(day, RESPONSE), links: LINKS }).toHtml(), [job, `/q7/one-job~${made.waiting.id}`]],
      ["board week", new Board({ data: boardLoad(week, RESPONSE), links: LINKS }).toHtml(), [job]],
      ["my-day", new MyDay({ data: myDayLoad(request(), RESPONSE, { day: DAY }), links: LINKS }).toHtml(), [job]],
      ["jobs", new Jobs({ data: jobsLoad(request(), RESPONSE), links: LINKS }).toHtml(), [job, place, who]],
      [
        "job",
        new Job({
          data: jobLoad(request({ id: made.billed.id }), RESPONSE, { invoiceOfLine: () => "inv-9" }),
          links: LINKS,
        }).toHtml(),
        ["/q7/every-job", place, who, "/q7/bill~inv-9", `/q7/wall~${DAY}`],
      ],
      ["properties", new Properties({ data: propertiesLoad(request(), RESPONSE), links: LINKS }).toHtml(), [place, who]],
      [
        "property",
        new PropertyPage({ data: propertyLoad(request({ id: made.home.id }), RESPONSE), links: LINKS }).toHtml(),
        ["/q7/every-place", who, job],
      ],
      ["plans", new Plans({ data: plansLoad(request(), RESPONSE), links: LINKS }).toHtml(), [place]],
      [
        "uninvoiced",
        new Uninvoiced({ data: uninvoicedLoad(request(), RESPONSE), links: LINKS }).toHtml(),
        [`/q7/one-job~${made.finished.id}`, who],
      ],
    ];

    for (const [name, page, wanted] of pages) {
      onlyFromLinks(name, clean(page), wanted);
    }
  });

  test("a link member that is null draws the name as text and no link", () => {
    const me = person();

    setUp({ currentUserId: () => me, createInvoice: () => "inv-1" });

    const made = work();
    const none = { ...LINKS, client: null, invoice: null, board: null };
    const started = (page: string, start: string) => targets(page).filter((target) => target.startsWith(start));

    const pages: [string, string][] = [
      ["jobs", new Jobs({ data: jobsLoad(request(), RESPONSE), links: none }).toHtml()],
      [
        "job",
        new Job({
          data: jobLoad(request({ id: made.billed.id }), RESPONSE, { invoiceOfLine: () => "inv-9" }),
          links: none,
        }).toHtml(),
      ],
      ["properties", new Properties({ data: propertiesLoad(request(), RESPONSE), links: none }).toHtml()],
      [
        "property",
        new PropertyPage({ data: propertyLoad(request({ id: made.home.id }), RESPONSE), links: none }).toHtml(),
      ],
      ["uninvoiced", new Uninvoiced({ data: uninvoicedLoad(request(), RESPONSE), links: none }).toHtml()],
    ];

    for (const [name, html] of pages) {
      const page = clean(html);

      assert(page.includes("Harbor Dental"), `${name} still names the customer`);
      equal(started(page, "/q7/who~"), [], `${name} links no customer`);
      equal(started(page, "/q7/bill~"), [], `${name} links no invoice`);
      equal(started(page, "/q7/wall~"), [], `${name} links no board`);
      onlyFromLinks(name, page, []);
    }
  });

  test("the page of a job with a null property link draws the property's name and address as text", () => {
    const me = person();

    setUp({ currentUserId: () => me, createInvoice: () => "inv-1" });

    const made = work();
    const data = jobLoad(request({ id: made.today.id }), RESPONSE);
    const linked = clean(new Job({ data, links: LINKS }).toHtml());
    const plain = clean(new Job({ data, links: { ...LINKS, property: null } }).toHtml());
    const places = (page: string) => targets(page).filter((target) => target.startsWith("/q7/one-place~"));

    equal(places(linked), [`/q7/one-place~${made.home.id}`]);
    equal(places(plain), [], "no property href");
    assert(plain.includes("Home, 12 Quay Street"), "the property's name and address are still drawn");
    onlyFromLinks("job", plain, ["/q7/every-job", `/q7/who~${HARBOR.id}`]);
  });

  test("the job list links each visit with the link it is given, and draws text with null", () => {
    setUp();

    const made = work();
    const jobs = jobsOfClient(HARBOR.id);
    const linked = clean(new JobList({ jobs, today: DAY, links: { job: LINKS.job } }).toHtml());
    const plain = clean(new JobList({ jobs, today: DAY, links: { job: null }, prices: true }).toHtml());

    onlyFromLinks("job list", linked, [`/q7/one-job~${made.today.id}`]);
    equal(targets(plain), []);
    assert(linked.includes("Upcoming") && linked.includes("Past"), "both groups");
    assert(!linked.includes("$"), "no price unless told");
    assert(plain.includes("$65.00"), "a price when told");
  });
});
