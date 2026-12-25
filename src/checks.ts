import { ValidationError } from "@elements/app";
import { isDay } from "./models";

/* The shape of a row id, as the database writes one: lower case, with
   nothing around it. */
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/* The longest note a job takes, in characters. */
export const NOTE_LIMIT = 4000;

/* The longest name of a service, a property or a crew, in characters. */
export const NAME_LIMIT = 200;

/* The longest part of an address, in characters: a street line, a city, a
   region, a postal code or a country. */
export const ADDRESS_LIMIT = 200;

/* The longest instructions, access note or description, in characters. */
export const TEXT_LIMIT = 4000;

/* The most rows one page of a list holds. */
export const PAGE_LIMIT = 200;

/**
 * How many rows a query returns at most: the number given when it is a
 * whole number from 1 to `most`, and `most` for any other value.
 */
export function rowLimit(given: unknown, most: number): number {
  if (typeof given !== "number" || !Number.isInteger(given) || given < 1 || given > most) {
    return most;
  }

  return given;
}

/**
 * How many rows a page of a list skips. `page` counts from 1, and a value
 * that is not a whole number of 1 or more is the first page. `rows` is the
 * page's size, already checked with rowLimit.
 */
export function pageOffset(page: unknown, rows: number): number {
  if (typeof page !== "number" || !Number.isSafeInteger(page) || page < 1) {
    return 0;
  }

  return Math.min((page - 1) * rows, Number.MAX_SAFE_INTEGER);
}

/* How many characters the text of a row id has. */
const ID_LENGTH = 36;

/**
 * Whether a value is the text of a row id. Any other value names no row,
 * and is refused before it reaches the database as a malformed id. The
 * value is not converted: an array, a number, an object and a text with
 * spaces or capitals are not ids. The length is checked first, so the
 * expression reads 36 characters at most.
 */
export function isId(text: unknown): text is string {
  return typeof text === "string" && text.length === ID_LENGTH && ID.test(text);
}

/** The id, or a ValidationError that says what the id was for. */
export function checkedId(text: unknown, what: string): string {
  if (!isId(text)) {
    throw new ValidationError(`${what} needs an id, a UUID.`);
  }

  return text;
}

/**
 * An id that may be left out: undefined when nothing was given, null for
 * null or empty text, which is none, or the checked id.
 */
export function optionalId(text: unknown, what: string): string | null | undefined {
  if (text === undefined) {
    return undefined;
  }

  if (text === null || text === "") {
    return null;
  }

  return checkedId(text, what);
}

/** The day, or a ValidationError that names the field. */
export function checkedDay(text: unknown, what: string): string {
  if (!isDay(text)) {
    throw new ValidationError(`${what} must be a day such as 2026-12-21.`);
  }

  return text;
}

/**
 * A day that may be left out: undefined when nothing was given, null for
 * null or empty text, which is none, or the checked day.
 */
export function optionalDay(text: unknown, what: string): string | null | undefined {
  if (text === undefined) {
    return undefined;
  }

  if (text === null || text === "") {
    return null;
  }

  return checkedDay(text, what);
}

/**
 * What a person typed in an optional text field, or null when it was left
 * empty.
 */
export function typed(text: unknown): string | null {
  const trimmed = typeof text === "string" ? text.trim() : "";

  return trimmed === "" ? null : trimmed;
}

/**
 * What a person typed in an optional text field, or null when it was left
 * empty. Text longer than `limit` characters is refused with `sentence`, so
 * no text a browser sends is stored at any length.
 */
export function capped(text: unknown, limit: number, sentence: string): string | null {
  const trimmed = typed(text);

  if (trimmed !== null && trimmed.length > limit) {
    throw new ValidationError(sentence);
  }

  return trimmed;
}

/** A part of an address as it is stored: ADDRESS_LIMIT characters at most, or null. */
export function addressPart(text: unknown): string | null {
  const sentence = `A part of an address is at most ${ADDRESS_LIMIT} characters.`;

  return capped(text, ADDRESS_LIMIT, sentence);
}

/**
 * What a person typed in a field that must be filled in, NAME_LIMIT
 * characters at most, or a ValidationError that names the thing.
 */
export function checkedName(text: unknown, what: string): string {
  const name = capped(text, NAME_LIMIT, `A name is at most ${NAME_LIMIT} characters.`);

  if (name === null) {
    throw new ValidationError(`${what} needs a name.`);
  }

  return name;
}

/** A price in whole cents, zero or more. */
export function checkedPrice(cents: unknown): number {
  if (typeof cents !== "number" || !Number.isSafeInteger(cents) || cents < 0) {
    throw new ValidationError("A price must be a whole number of cents, zero or more.");
  }

  return cents;
}

/** How long a visit takes, in whole minutes above zero and at most a day. */
export function checkedDuration(minutes: unknown): number {
  if (typeof minutes !== "number" || !Number.isInteger(minutes) || minutes < 1 || minutes > 1440) {
    throw new ValidationError("A visit takes from 1 minute to 24 hours.");
  }

  return minutes;
}

/* A time window, or none. */
export interface Window {
  startMinute: number | null;
  endMinute: number | null;
}

/**
 * A time window in minutes after midnight: both null, or a start from 0 and
 * a later end up to 1440. Anything else is a ValidationError.
 */
export function checkedWindow(startMinute: unknown, endMinute: unknown): Window {
  const start = startMinute ?? null;
  const end = endMinute ?? null;

  if (start === null && end === null) {
    return { startMinute: null, endMinute: null };
  }

  if (
    typeof start !== "number"
    || typeof end !== "number"
    || !Number.isInteger(start)
    || !Number.isInteger(end)
    || start < 0
    || end > 1440
    || end <= start
  ) {
    throw new ValidationError("A job's window ends after it starts.");
  }

  return { startMinute: start, endMinute: end };
}

/** The text of a note: trimmed, not empty and at most NOTE_LIMIT characters. */
export function checkedNote(text: unknown): string {
  const body = typed(text);

  if (body === null) {
    throw new ValidationError("A note needs text.");
  }

  if (body.length > NOTE_LIMIT) {
    throw new ValidationError(`A note is at most ${NOTE_LIMIT} characters.`);
  }

  return body;
}
