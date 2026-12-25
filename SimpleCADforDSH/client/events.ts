export const toggleEvent = 'simplecadfordsh:toggle'
export const toggleWorkspace = () => window.dispatchEvent(new Event(toggleEvent))
export const event = 'simplecadfordsh:open'
export const open = (name = '') => window.dispatchEvent(new CustomEvent(event, { detail:name }))
