import { ValidationError, test, assert, equal, throws } from "@elements/app";
import { isId } from "./checks";
import { recordCrew, saveCrew } from "./crews";
import { recordJob, saveJob } from "./jobs";
import { isDay } from "./models";
import { recordService, saveService } from "./price-list";
import { recordProperty, saveProperty } from "./properties";
import { HARBOR, ground, setUp, unique } from "./test-data";

/* Text of a number of characters. */
function long(length: number): string {
  return "x".repeat(length);
}

/* The sentence a call is refused with, or "" when it is not refused with a
   ValidationError. */
function refusal(call: () => unknown): string {
  const err = throws(call);

  return err instanceof ValidationError ? err.message : "";
}

const HOME = { clientId: HARBOR.id, name: "Home", addressLine1: "12 Quay Street" };

test("length caps", () => {
  test("a name takes 200 characters and no more", () => {
    setUp();

    const tail = unique("");
    const fits = long(200 - tail.length) + tail;

    equal(recordService({ name: fits, durationMinutes: 30 }).name.length, 200);
    equal(recordCrew({ name: fits }).name.length, 200);
    equal(recordProperty({ ...HOME, name: long(200) }).name.length, 200);

    const sentence = "A name is at most 200 characters.";

    equal(refusal(() => saveService({ name: long(201), durationMinutes: 30 })), sentence);
    equal(refusal(() => saveCrew({ name: long(201) })), sentence);
    equal(refusal(() => saveProperty({ ...HOME, name: long(201) })), sentence);
  });

  test("a description, an access note and instructions take 4000 characters and no more", () => {
    setUp();

    const made = ground();

    equal(recordService({ name: unique("Edging"), durationMinutes: 30, description: long(4000) }).description?.length, 4000);
    equal(recordProperty({ ...HOME, accessNote: long(4000) }).accessNote?.length, 4000);
    equal(
      recordJob({ propertyId: made.property.id, serviceId: made.service.id, instructions: long(4000) }).instructions?.length,
      4000,
    );

    equal(
      refusal(() => saveService({ name: unique("Edging"), durationMinutes: 30, description: long(4001) })),
      "A description is at most 4000 characters.",
    );
    equal(
      refusal(() => saveProperty({ ...HOME, accessNote: long(4001) })),
      "An access note is at most 4000 characters.",
    );
    equal(
      refusal(() => saveJob({ propertyId: made.property.id, serviceId: made.service.id, instructions: long(4001) })),
      "Instructions are at most 4000 characters.",
    );
  });

  test("each part of an address takes 200 characters and no more", () => {
    setUp();

    const sentence = "A part of an address is at most 200 characters.";
    const parts = ["addressLine1", "addressLine2", "city", "region", "postalCode", "country"];

    for (const part of parts) {
      equal(refusal(() => saveProperty({ ...HOME, [part]: long(201) })), sentence, part);
    }

    const stored = recordProperty({ ...HOME, city: long(200), postalCode: long(200) });

    equal([stored.city?.length, stored.postalCode?.length], [200, 200]);
  });

  test("a change is capped as a new row is", () => {
    setUp();

    const made = ground();
    const job = recordJob({ propertyId: made.property.id, serviceId: made.service.id });

    equal(
      refusal(() => saveJob({ id: job.id, instructions: long(4001) })),
      "Instructions are at most 4000 characters.",
    );
    equal(
      refusal(() => saveProperty({ id: made.property.id, name: "Office", addressLine1: long(201) })),
      "A part of an address is at most 200 characters.",
    );
  });

  test("an id and a day of the wrong length are refused before their expression reads them", () => {
    const id = "11111111-1111-4111-8111-111111111111";

    assert(isId(id), "an id is an id");
    assert(!isId(`${id}\n`), "an id with a line end is not");
    assert(!isId(id + long(100000)), "a long text is not an id");
    assert(isDay("2026-12-24"), "a day is a day");
    assert(!isDay(`2026-12-24\n`), "a day with a line end is not");
    assert(!isDay("2026-12-24" + long(100000)), "a long text is not a day");
  });
});
