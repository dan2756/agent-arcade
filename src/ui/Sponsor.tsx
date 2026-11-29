import { useEffect, useState, type CSSProperties } from 'react'
import { DollarSign } from 'lucide-react'
import './sponsor.css'

// Sponsor slots, as in the reference app. Brands here are invented house ads.
const ADS = [
  { name: 'Sproutcell', line: 'Sproutcell — let ideas grow freely.', domain: 'sproutcell.app', bg: 'linear-gradient(120deg,#d9f3ea,#bfe6f0 60%,#e8f6f1)', poster: 'Grow ideas, not tabs.' },
  { name: 'Weftline', line: 'Weftline — Architecture diagrams', domain: 'weftline.dev', bg: 'linear-gradient(120deg,#e9defa,#d8c3f5 45%,#bfeee6)', poster: 'Diagrams that weave themselves.' },
  { name: 'Tracepath', line: 'Tracepath — find the path behind the traction.', domain: 'tracepath.io', bg: 'linear-gradient(135deg,#2f5d3f,#5c8f56 55%,#d7c48f)', poster: 'Find the path behind the traction.' },
  { name: 'PocketTune', line: 'PocketTune — your music in your hands.', domain: 'pockettune.fm', bg: 'linear-gradient(135deg,#fbf7f0,#f0e6d8)', poster: 'Your music in your hands.' },
]

export type SponsorVariant = 'tile' | 'poster'

export function Sponsor({
  variant = 'tile',
  start = 0,
  style,
  className = '',
}: {
  variant?: SponsorVariant
  /** Which ad to show first (slots rotate every 20 s). */
  start?: number
  style?: CSSProperties
  className?: string
}) {
  const [i, setI] = useState(start % ADS.length)
  const [hidden, setHidden] = useState(false)
  useEffect(() => {
    const t = setInterval(() => setI((x) => (x + 1) % ADS.length), 20_000)
    return () => clearInterval(t)
  }, [])
  const ad = ADS[i]
  const dark = ad.name === 'Tracepath'
  if (hidden)
    return (
      <div className={`sponsor sponsor-empty ${className}`} style={style}>
        <span>Sponsor slot hidden</span>
        <button onClick={() => setHidden(false)}>show</button>
      </div>
    )
  return (
    <div className={`sponsor sponsor-v-${variant} ${className}`} style={{ ...style, background: ad.bg }} key={ad.name}>
      {variant === 'tile' ? (
        <>
          <div className="sponsor-logo">{ad.name.slice(0, 1)}</div>
          <div className="sponsor-line">{ad.line}</div>
          <div className="sponsor-domain">{ad.domain}</div>
        </>
      ) : (
        <>
          <div className="sponsor-brand" style={{ color: dark ? '#fff' : '#333' }}>
            {ad.name}
          </div>
          <div className="sponsor-poster" style={{ color: dark ? '#fff' : '#1d1b17' }}>
            {ad.poster}
          </div>
          <div className="sponsor-figure" />
        </>
      )}
      <button className="sponsor-dollar" title="Hide this sponsor slot" aria-label="Hide sponsor slot" onClick={() => setHidden(true)}>
        <DollarSign size={13} strokeWidth={2.5} />
      </button>
    </div>
  )
}
