import { Lock } from 'lucide-react'
import { useEngine } from '../engine/engine'
import { LOCKED_MODES, MODES } from '../games'

export function ModeBar({ active, onSelect }: { active: string; onSelect: (id: string) => void }) {
  const e = useEngine()
  return (
    <div className="modebar">
      <div className="seg">
        {LOCKED_MODES.map((m) => {
          const locked = !!m.unlock && !e.isUnlocked(m.unlock)
          return (
            <button key={m.id} aria-pressed={active === m.id} aria-disabled={locked} onClick={() => onSelect(m.id)} title={locked ? 'Locked — keep watching to unlock' : m.label}>
              {locked && <Lock size={12} />} {m.label}
            </button>
          )
        })}
      </div>
      <div className="seg">
        {MODES.map((m, i) => (
          <button key={m.id} aria-pressed={active === m.id} onClick={() => onSelect(m.id)} title={`${m.label} (${i + 1})`}>
            {m.label}
          </button>
        ))}
      </div>
    </div>
  )
}
