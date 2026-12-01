// `pnpm dev`: runs `wrangler dev` with ../.env, and ../.env.development on top
// of it when that file exists - so the API talks to the development database
// whenever one is set up, and to whatever .env names otherwise.
//
// A wrapper rather than two --env-file flags because wrangler stops on a
// missing file, and most checkouts have no .env.development. Says which
// database it is about to use, loudly: .env is the production database here,
// and a local test that writes to it writes to the live site.
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'

const here = import.meta.dirname
const files = ['../.env', '../.env.development'].map((file) => resolve(here, file)).filter(existsSync)
const development = files.some((file) => file.endsWith('.env.development'))

console.log(
  development
    ? '\n  Using the DEVELOPMENT database (.env.development overrides .env).\n'
    : '\n  Using .env only - the PRODUCTION database. Writes from here reach the live site.\n' +
        '  For a separate database, see "Development database" in the README.\n',
)

const wrangler = join(here, 'node_modules', 'wrangler', 'bin', 'wrangler.js')
const child = spawn(
  process.execPath,
  [wrangler, 'dev', ...files.flatMap((file) => ['--env-file', file]), ...process.argv.slice(2)],
  { stdio: 'inherit', cwd: here },
)

// Ctrl+C reaches the child through the shared console; pass on how it ended.
child.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal)
  else process.exit(code ?? 0)
})
