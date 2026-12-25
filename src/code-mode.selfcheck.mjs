// Run: node src/code-mode.selfcheck.mjs
import assert from 'node:assert/strict'
import { runCode } from './code-mode.js'

const out = await runCode({ language: 'javascript', code: 'console.log(JSON.stringify({ total: 2 + 3 }))' })
assert.match(out, /^exit 0/)
assert.match(out, /\{"total":5\}/)

const fail = await runCode({ language: 'javascript', code: 'console.error("boom"); process.exit(3)' })
assert.match(fail, /exit 3/)
assert.match(fail, /boom/)
assert.match(fail, /error: process exited with code 3/)

const timed = await runCode({ language: 'javascript', code: 'while (true) {}', timeoutMs: 1000 }, { timeoutMs: 1000 })
assert.match(timed, /killed=timeout/)
assert.match(timed, /timed out after 1000 ms/)

await assert.rejects(() => runCode({ language: 'nope', code: 'x' }), /unsupported language/)
await assert.rejects(() => runCode({ language: 'javascript', code: '' }), /code is required/)

console.log('code-mode.selfcheck PASS')
