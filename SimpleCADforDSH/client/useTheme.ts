import { useEffect, useState } from 'react'
export function useTheme() {
  const read = () => document.body.hasAttribute('data-ds-dark-theme')
  const [dark, setDark] = useState(read)
  useEffect(() => {
    const observer = new MutationObserver(() => setDark(read()))
    observer.observe(document.body, {attributes:true, attributeFilter:['data-ds-dark-theme']})
    return () => observer.disconnect()
  }, [])
  return dark ? 'dark' : 'light'
}
