import generated from './history.remote-schema.js'
import { createTypertRemoteInfo } from '@deepseek-ai/dsh-typert-protocol/remote-info'
import { z } from 'zod'

const method = generated.spec.methods['session/searchMessages']
if (method === undefined) throw new Error('The generated message search Client definition is missing')
export default createTypertRemoteInfo({
  package: '@atlas-next/dsh-atlas/history', methods: {
    'atlasHistory/searchMessages': { ...method, service: 'atlasHistory' },
  },
}, z)
