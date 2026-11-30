import { revalidateTag } from 'next/cache'

/**
 * Drops every cached API response, so the next visit to any page refetches.
 *
 * Called by the API after each write (api/src/lib/purge.ts). Without it an
 * edit in the dashboard reached the site only when its cache was next
 * refreshed - and that cache is stale-while-revalidate, so the first visitor
 * after the five minutes still got the old page. On a quiet site that meant a
 * deleted place stayed listed for as long as nobody happened to look.
 *
 * The site's one route handler, and not a gap in the API: it is the cache's
 * off switch, which only the site itself can hold.
 *
 * Every fetch in lib/api.ts is tagged 'api'. Revalidating the tag marks the
 * entries stale rather than serving them on: the next request waits for fresh
 * data.
 *
 * REVALIDATE_SECRET must match the API's SITE_REVALIDATE_SECRET. Unset, the
 * endpoint is closed (404) - an open one would let anyone empty the cache and
 * send every visit straight to the API.
 */
export async function POST(request: Request): Promise<Response> {
  const secret = process.env.REVALIDATE_SECRET
  if (!secret || request.headers.get('Authorization') !== `Bearer ${secret}`) {
    return new Response('Not found', { status: 404 })
  }

  revalidateTag('api')
  return Response.json({ revalidated: true })
}
