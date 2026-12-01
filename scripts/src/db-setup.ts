import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import pg from 'pg'

/**
 * Builds the DEVELOPMENT database from nothing: every migration in order, then
 * the sample data, then db/check.sql to show it all landed.
 *
 *   pnpm --filter @place-map/scripts db:setup
 *   pnpm --filter @place-map/scripts db:setup -- --dry-run
 *
 * It reads .env.development and nothing else - and refuses to run if that file
 * names the same Supabase project as .env, which is the production database.
 * That refusal is the point of the script: a migration or a seed run against
 * the wrong project changes the live site, and there is no undo.
 *
 * Safe to run again. Every migration is written to be re-run (if not exists,
 * drop-and-add for the generated column), and the seed uses on conflict.
 */

const { values } = parseArgs({
  args: process.argv.slice(2).filter((arg) => arg !== '--'),
  options: { 'dry-run': { type: 'boolean', default: false } },
})

const root = resolve(import.meta.dirname, '..', '..')

function readEnv(file: string): Record<string, string> {
  const path = join(root, file)
  if (!existsSync(path)) return {}
  return Object.fromEntries(
    readFileSync(path, 'utf8')
      .split(/\r?\n/)
      .filter((line) => /^[A-Z_][A-Z0-9_]*=/.test(line))
      .map((line) => {
        const at = line.indexOf('=')
        return [line.slice(0, at), line.slice(at + 1).trim().replace(/^["']|["']$/g, '')]
      }),
  )
}

/** Supabase project refs are 20 lowercase letters and digits; they appear in both URLs. */
const refs = (value: string | undefined) => new Set(value?.match(/[a-z0-9]{20}/g) ?? [])

function fail(message: string): never {
  console.error(`\n  ${message}\n`)
  process.exit(1)
}

const dev = readEnv('.env.development')
const prod = readEnv('.env')

if (Object.keys(dev).length === 0) {
  fail('No .env.development. Copy .env.development.example to .env.development and fill in the new project’s values.')
}
if (!dev.DATABASE_URL) fail('.env.development has no DATABASE_URL - the development project’s connection string.')
if (!dev.SUPABASE_URL) fail('.env.development has no SUPABASE_URL - without it the API would fall back to .env, the production project.')

// The guard. Every ref the production settings mention must be absent from
// the development ones.
const prodRefs = new Set([...refs(prod.SUPABASE_URL), ...refs(prod.DATABASE_URL)])
const devRefs = new Set([...refs(dev.SUPABASE_URL), ...refs(dev.DATABASE_URL)])
const shared = [...devRefs].filter((ref) => prodRefs.has(ref))
if (shared.length > 0 || (prod.DATABASE_URL && prod.DATABASE_URL === dev.DATABASE_URL)) {
  fail('.env.development points at the same Supabase project as .env (production). Refusing to touch it.')
}

// Both development URLs should name the same project, or the API and this
// script would be looking at two different databases.
const urlRef = [...refs(dev.SUPABASE_URL)][0]
if (urlRef && !refs(dev.DATABASE_URL).has(urlRef)) {
  fail('SUPABASE_URL and DATABASE_URL in .env.development name different projects. Copy both from the same project.')
}

const migrations = readdirSync(join(root, 'db', 'migrations'))
  .filter((file) => /^\d{4}_.+\.sql$/.test(file))
  .sort()
const files = [...migrations.map((file) => join('db', 'migrations', file)), join('db', 'seed.sql')]

console.log(`\n  Development project: ${urlRef ?? '(ref not found in SUPABASE_URL)'}`)
console.log(`  ${files.length} files: ${migrations.length} migrations, then the seed.\n`)

if (values['dry-run']) {
  for (const file of files) console.log(`  would run ${file}`)
  process.exit(0)
}

const client = new pg.Client({ connectionString: dev.DATABASE_URL, ssl: { rejectUnauthorized: false } })
await client.connect()

try {
  for (const file of files) {
    // One file is one query: Postgres runs a multi-statement query in a single
    // implicit transaction, so a file that fails halfway leaves nothing behind.
    await client.query(readFileSync(join(root, file), 'utf8'))
    console.log(`  ran ${file}`)
  }

  const check = await client.query(readFileSync(join(root, 'db', 'check.sql'), 'utf8'))
  const result = Array.isArray(check) ? check.at(-1) : check
  console.log('')
  console.table(result?.rows ?? [])
} finally {
  await client.end()
}
