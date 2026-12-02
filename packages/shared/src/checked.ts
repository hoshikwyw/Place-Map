/**
 * A place not confirmed by an editor for this many days is listed as one to
 * check (db/migrations/0016_checked_at.sql): phone numbers change, places
 * close, hours move. Six months is about how long a directory entry stays
 * trustworthy without anyone looking.
 */
export const STALE_DAYS = 180
