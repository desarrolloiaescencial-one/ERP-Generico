// Demostración local SIN Supabase: compila la app apuntando al servidor de demostración (dist-demo) y lo levanta.
// Uso (desde app/): npm run demo   → tienda en http://localhost:4300 y sistema en http://localhost:4300/admin
import { spawnSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const APP = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const correr = (cmd, args, env = process.env) => spawnSync(cmd, args, { cwd: APP, stdio: 'inherit', shell: process.platform === 'win32', env })

const build = correr('npx', ['vite', 'build', '--outDir', 'dist-demo', '--emptyOutDir'], {
  ...process.env,
  VITE_SUPABASE_URL: 'http://localhost:4300',
  VITE_SUPABASE_ANON_KEY: 'clave-publica-de-demostracion',
})
if (build.status !== 0) process.exit(build.status ?? 1)
process.exit(correr('node', ['scripts/servidor-demo.mjs', ...process.argv.slice(2)]).status ?? 0)
