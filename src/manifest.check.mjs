// Validate a hand-written typert manifest against the loader's own checks.
// This is the trap that broke boot: validateTypertManifest is strict about
// fields a human reading the generator output would gloss over (`source`).
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const loaderPath = process.argv[2]   // extracted dsh-typert-loader/lib/index.js
const manifestPath = process.argv[3] // manifest file to validate
const pkgName = process.argv[4] ?? 'dsh-re-session'

const { validateTypertManifest } = await import(pathToFileURL(path.resolve(loaderPath)).href)

let mod
try {
  mod = await import(pathToFileURL(path.resolve(manifestPath)).href)
} catch (error) {
  console.log('IMPORT FAILED:', error.code ?? '', error.message.split('\n')[0])
  process.exit(1)
}

const manifest = mod.TYPERT ?? mod.TYPERT_REMOTE
if (manifest === undefined) {
  console.log('NO MANIFEST EXPORT; keys:', Object.keys(mod))
  process.exit(1)
}

console.log('exports:', Object.keys(mod).join(', '))
console.log('face:', JSON.stringify(manifest.face))
console.log('invocations:', manifest.invocations.length)

try {
  validateTypertManifest(pkgName, manifest)
  console.log('VALIDATE: PASS')
} catch (error) {
  console.log('VALIDATE: FAIL ->', error.message)
  process.exit(1)
}
