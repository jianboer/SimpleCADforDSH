// Keep only operation metadata in memory. Never retain prompts or Python source.
export function createActivity() {
  const events = []
  let sequence = 0
  function track(tool) {
    return { ...tool, async execute(args, context) {
      const item = { id: ++sequence, tool: tool.name, name: String(args.name || ''), state: 'running', time: Date.now() }
      events.unshift(item)
      events.length = Math.min(events.length, 40)
      try {
        const result = await tool.execute(args, context)
        item.state = result?.ok === false ? 'error' : 'done'
        item.pass = result?.qa?.pass
        return result
      } catch (error) {
        item.state = 'error'
        throw error
      } finally {
        item.duration = Date.now() - item.time
      }
    }}
  }
  return { track, events }
}
