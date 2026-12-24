import { NotFoundError, ValidationError, test, assert, equal, throws } from "@elements/app";
import { crewOfUser, findCrew, listCrews, recordCrewMembers, saveCrew, setCrewMembers } from "./crews";
import { CrewStatus, PropertyStatus, ServiceStatus } from "./models";
import { archiveService, findService, listServices, saveService } from "./price-list";
import { archiveProperty, findProperty, listProperties, propertiesOfClient, saveProperty } from "./properties";
import { HARBOR, NORTHWIND, NO_ID, crew, person, service, setUp, unique } from "./test-data";

/* The sentence a call is refused with. */
function sentence(call: () => unknown): string {
  const err = throws(call);

  assert(err instanceof ValidationError, `got ${err}`);

  return String(err.message);
}

/* Three people of this test alone, offered by the app's users hook. A
   person is in one crew, so no two tests share one. */
function people(): string[] {
  const ids = [person(), person(), person()];

  setUp({ users: () => ids.map((id) => ({ id, name: "A person" })) });

  return ids;
}

test("the price list, the properties and the crews", () => {
  test("a service is saved with its price and duration, changed, and archived", () => {
    setUp();

    const name = unique("Aeration");
    const saved = saveService({ name: `  ${name}  `, description: " Core aeration ", priceCents: 14000, durationMinutes: 60 });

    equal([saved.name, saved.description, saved.priceCents, saved.durationMinutes], [name, "Core aeration", 14000, 60]);
    equal(saved.status, ServiceStatus.Active);

    const changed = saveService({ id: saved.id, name, durationMinutes: 75 });

    equal([changed.description, changed.priceCents, changed.durationMinutes], ["Core aeration", 14000, 75]);
    equal(saveService({ name: unique("No price"), durationMinutes: 30 }).priceCents, 0);
    equal(archiveService(saved.id).status, ServiceStatus.Archived);
    equal(saveService({ id: saved.id, name, status: ServiceStatus.Active }).status, ServiceStatus.Active);
    assert(listServices(ServiceStatus.Active).some((each) => each.id === saved.id), "the active services hold it");
    assert(throws(() => findService(NO_ID)) instanceof NotFoundError, "no service");
  });

  test("a service needs a name no other service has, a duration and a price that is a whole number of cents", () => {
    setUp();

    const mowing = service("Mowing");

    equal(sentence(() => saveService({ name: "  ", durationMinutes: 30 })), "A service needs a name.");
    equal(sentence(() => saveService({ name: mowing.name.toUpperCase(), durationMinutes: 30 })), "Another service has that name.");
    equal(sentence(() => saveService({ name: unique("Edging") })), "A visit takes from 1 minute to 24 hours.");
    equal(sentence(() => saveService({ name: unique("Edging"), durationMinutes: 30, priceCents: 10.5 })), "A price must be a whole number of cents, zero or more.");
    equal(sentence(() => saveService({ id: mowing.id, name: mowing.name, status: "gone" as ServiceStatus })), "A service is active or archived.");
    equal(saveService({ id: mowing.id, name: mowing.name.toUpperCase() }).name, mowing.name.toUpperCase());
  });

  test("a property is saved for a client the app offers, keeps its client, and is archived", () => {
    setUp();

    const saved = saveProperty({
      clientId: HARBOR.id,
      name: " Lake house ",
      addressLine1: " 4 Shore Road ",
      addressLine2: "",
      city: "Port Haven",
      accessNote: "Gate code 4411",
    });

    equal([saved.clientId, saved.name, saved.addressLine1, saved.addressLine2], [HARBOR.id, "Lake house", "4 Shore Road", null]);
    equal([saved.city, saved.accessNote, saved.status], ["Port Haven", "Gate code 4411", PropertyStatus.Active]);

    // A stored property keeps its client, whatever a change sends.
    const changed = saveProperty({ id: saved.id, clientId: NORTHWIND.id, name: "Lake house", addressLine1: "4 Shore Road", accessNote: null });

    equal([changed.clientId, changed.city, changed.accessNote], [HARBOR.id, "Port Haven", null]);
    equal(propertiesOfClient(HARBOR.id).filter((each) => each.id === saved.id).length, 1);
    equal(archiveProperty(saved.id).status, PropertyStatus.Archived);
    equal(propertiesOfClient(HARBOR.id).filter((each) => each.id === saved.id), []);
    equal(listProperties({ clientId: HARBOR.id, status: PropertyStatus.Archived }).map((each) => each.id), [saved.id]);
    equal(propertiesOfClient("harbor"), []);
    assert(throws(() => findProperty(NO_ID)) instanceof NotFoundError, "no property");
  });

  test("a property needs a name, an address and a client the app offers", () => {
    setUp();

    const place = { clientId: HARBOR.id, name: "Yard", addressLine1: "2 Quay Street" };

    equal(sentence(() => saveProperty({ ...place, name: "" })), "A property needs a name.");
    equal(sentence(() => saveProperty({ ...place, addressLine1: " " })), "A property needs an address.");
    equal(sentence(() => saveProperty({ ...place, clientId: NO_ID })), "No customer has that id.");
    equal(sentence(() => saveProperty({ name: "Yard", addressLine1: "2 Quay Street" })), "A property's customer needs an id, a UUID.");
    equal(sentence(() => saveProperty({ ...place, status: "sold" as PropertyStatus })), "A property is active or archived.");

    // With no clients hook every client id is taken as given.
    setUp({ clients: undefined });
    equal(saveProperty({ ...place, clientId: NO_ID }).clientId, NO_ID);
  });

  test("a crew is saved, renamed and archived, and a name is one crew's", () => {
    setUp();

    const north = saveCrew({ name: unique("North") });

    equal([north.status, north.members], [CrewStatus.Active, []]);
    equal(sentence(() => saveCrew({ name: north.name.toLowerCase() })), "Another crew has that name.");
    equal(sentence(() => saveCrew({ name: "" })), "A crew needs a name.");
    equal(sentence(() => saveCrew({ id: north.id, name: north.name, status: "away" as CrewStatus })), "A crew is active or archived.");

    const archived = saveCrew({ id: north.id, name: north.name, status: CrewStatus.Archived });

    equal(archived.status, CrewStatus.Archived);
    assert(listCrews(CrewStatus.Archived).some((each) => each.id === north.id), "the archived crews hold it");
    assert(!listCrews(CrewStatus.Active).some((each) => each.id === north.id), "the active crews do not");
    assert(throws(() => findCrew(NO_ID)) instanceof NotFoundError, "no crew");
  });

  test("a crew's members are the list sent, with its lead first", () => {
    const [ada, ben, cal] = people();
    const north = crew("North");
    const set = setCrewMembers(north.id, [ada, ben, ada], ben);

    equal(set.members, [{ userId: ben, isLead: true }, { userId: ada, isLead: false }]);
    equal(crewOfUser(ada)?.id, north.id);
    equal(crewOfUser(cal), null);
    equal(crewOfUser("ada"), null);

    // The people left out leave, the lead can change, and nobody leads.
    equal(setCrewMembers(north.id, [ada, cal], ada).members, [
      { userId: ada, isLead: true },
      { userId: cal, isLead: false },
    ]);

    equal(crewOfUser(ben), null);
    equal(setCrewMembers(north.id, [cal]).members, [{ userId: cal, isLead: false }]);
    equal(setCrewMembers(north.id, []).members, []);
  });

  test("a person is in one crew, a lead is a member, and a member is a person the app offers", () => {
    const [ada, ben, cal] = people();
    const stranger = person();
    const north = crew("North", [ada]);
    const south = crew("South", [ben]);

    equal(sentence(() => setCrewMembers(south.id, [ben, ada])), "This person is already in a crew.");
    equal(sentence(() => recordCrewMembers(south.id, [ada])), "This person is already in a crew.");
    equal(sentence(() => setCrewMembers(south.id, [ben], cal)), "A crew's lead is one of its members.");
    equal(sentence(() => setCrewMembers(south.id, [ben, stranger])), "No person who can be in a crew has that id.");
    equal(sentence(() => setCrewMembers(south.id, "everyone" as unknown as string[])), "A crew member needs an id, a UUID.");
    equal(findCrew(south.id).members.map((member) => member.userId), [ben]);
    equal(findCrew(north.id).members.map((member) => member.userId), [ada]);

    // Once the first person leaves North they can join South.
    setCrewMembers(north.id, []);
    equal(setCrewMembers(south.id, [ben, ada]).members.length, 2);

    // With no users hook every user id is taken as given.
    setUp({ users: undefined });
    equal(setCrewMembers(north.id, [stranger]).members.map((member) => member.userId), [stranger]);
  });
});
