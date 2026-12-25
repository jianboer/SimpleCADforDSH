// Minimal newline-JSON worker stand-in for tests: echoes each job after
// `delay` ms; a job with `crash: true` exits abruptly.
let chain = Promise.resolve()
let buf = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => {
  buf += chunk
  let nl
  while ((nl = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, nl).trim()
    buf = buf.slice(nl + 1)
    if (!line) continue
    const job = JSON.parse(line)
    chain = chain.then(() => new Promise((resolve) => {
      if (job.crash) process.exit(1)
      setTimeout(() => {
        process.stdout.write(JSON.stringify({ ok: true, echo: job, pid: process.pid }) + '\n')
        resolve()
      }, job.delay || 0)
    }))
  }
})
