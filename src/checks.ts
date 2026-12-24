import { ValidationError } from "@elements/app";
import { isDay } from "./models";

/* The shape of a row id, as the database writes one: lower case, with
   nothing around it. */
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/* The longest note a job takes, in characters. */
export const NOTE_LIMIT = 4000;

/**
 * Whether a value is the text of a row id. Any other value names no row,
 * and is refused before it reaches the database as a malformed id. The
 * value is not converted: an array, a number, an object and a text with
 * spaces or capitals are not ids.
 */
export function isId(text: unknown): text is string {
  return typeof text === "string" && ID.test(text);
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

/** What a person typed in an optional text field, or null when it was left empty. */
export function typed(text: unknown): string | null {
  const trimmed = typeof text === "string" ? text.trim() : "";

  return trimmed === "" ? null : trimmed;
}

/** What a person typed in a field that must be filled in, or a ValidationError that names the thing. */
export function checkedName(text: unknown, what: string): string {
  const name = typed(text);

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
