// Child process for store.test.js: adds N drafts to the same PR as a second lazyhub process would.
import { add } from './store.js'

const [dir, tag, n] = process.argv.slice(2)
for (let i = 0; i < Number(n); i++) {
  await add({ host: 'github.com', repo: 'o/r', pr: 7, body: `${tag}${i}`, path: 'a.js', line: 1, side: 'RIGHT', label: '', headSha: 'abc' }, { dir })
}
