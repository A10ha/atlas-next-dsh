/** 可用集合排除候选、停用及时间无效的记录，不修改保存状态。 */
import { expect, it } from 'vitest'
import type { MemoryMaterialsOwnerProps } from '@deepseek-ai/dsh-client-ui-atlas-memory/client'
import type { AtlasMemoryId } from '@deepseek-ai/dsh-atlas-memory/types'
import { collectionStatus } from '../src/client/collection-status.ts'

it('derives availability independently from confirmation', () => {
  const entry: MemoryMaterialsOwnerProps['memories'][number] = { id: 'memory' as AtlasMemoryId, kind: 'fact', title: 'Title', text: 'Fact',
    searchText: 'Fact', label: 'Fact', scope: { kind: 'personal' }, status: 'confirmed', enabled: true, updatedAt: 1 }
  expect(collectionStatus(entry, 100)).toBe('available')
  expect(collectionStatus({ ...entry, enabled: false }, 100)).toBe('disabled')
  expect(collectionStatus({ ...entry, status: 'candidate' }, 100)).toBe('candidate')
  expect(collectionStatus({ ...entry, status: 'withdrawn' }, 100)).toBe('withdrawn')
  expect(collectionStatus({ ...entry, validFrom: 101 }, 100)).toBe('future')
  expect(collectionStatus({ ...entry, validUntil: 100 }, 100)).toBe('expired')
  expect(collectionStatus({ ...entry, validFrom: 100, validUntil: 101 }, 100)).toBe('available')
})
