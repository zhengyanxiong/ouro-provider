import { lstat, readFile, realpath, symlink } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// Local development only. Never replace an existing package or change the profile.
const input = process.argv[2]
if (!input) throw new Error('Usage: node scripts/link-workloom.mjs <Workloom checkout>')
const root = await realpath(resolve(input))
const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
if (manifest.name !== 'dsh-workloom') throw new Error('Expected a dsh-workloom checkout')
const modules = fileURLToPath(new URL('../node_modules/', import.meta.url))
const dest = join(modules, 'dsh-workloom')
const existing = await lstat(dest).catch(error => { if (error.code !== 'ENOENT') throw error })
if (existing) {
  if (await realpath(dest) !== root) throw new Error(`Refusing to replace an existing dependency at ${dest}`)
} else {
  await realpath(dirname(dest)) // pnpm install must already have created node_modules
  await symlink(root, dest, process.platform === 'win32' ? 'junction' : 'dir')
}
console.log(`Using Workloom ${manifest.version} from ${root}`)
