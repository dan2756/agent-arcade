import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { liveTranscriptPlugin } from './server/live.mjs'
import { rotFinderPlugin } from './server/rot.mjs'

export default defineConfig({
  plugins: [react(), liveTranscriptPlugin(), rotFinderPlugin()],
})
