import type { Env } from '../types.js'

export const DEFAULT_TIME_ZONE = 'Asia/Yangon'

/** The places' own zone - what "open now" and "reopens on the 18th" are judged in. */
export const placesTimeZone = (env: Env): string => env.TIME_ZONE || DEFAULT_TIME_ZONE
