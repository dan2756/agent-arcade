import { lazy, type ComponentType, type LazyExoticComponent } from 'react'

export interface GameMode {
  id: string
  label: string
  /** Achievement id that unlocks this mode (locked until then). */
  unlock?: string
  component: LazyExoticComponent<ComponentType>
}

// Each mode fills the stage and reacts to engine.onCall(). See src/games/README.md.
export const LOCKED_MODES: GameMode[] = [
  { id: 'brawl', label: 'AI Dev Brawl', unlock: 'unlock-brawl', component: lazy(() => import('./Brawl')) },
  { id: 'ladder', label: 'Ladder', unlock: 'unlock-ladder', component: lazy(() => import('./Ladder')) },
]

export const MODES: GameMode[] = [
  { id: 'westworld', label: 'Westworld', component: lazy(() => import('./Westworld')) },
  { id: 'loom', label: 'Loom', component: lazy(() => import('./Loom')) },
  { id: 'factory', label: 'Factory', component: lazy(() => import('./Factory')) },
  { id: 'chips', label: 'Chips', component: lazy(() => import('./Chips')) },
  { id: 'rhythm', label: 'Rhythm', component: lazy(() => import('./Rhythm')) },
]

export const ALL_MODES = [...LOCKED_MODES, ...MODES]
