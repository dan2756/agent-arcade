import { useEngine } from '../engine/engine'

export function Toasts() {
  const e = useEngine()
  return (
    <div className="toasts" aria-live="polite">
      {e.toasts.map((t) => (
        <div key={t.id} className="toast card">
          <b>{t.title}</b>
          <span>{t.body}</span>
        </div>
      ))}
    </div>
  )
}
