import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, expect, it } from 'vitest'
import {
  AGENT_SESSION_ATTACHMENTS_DIR_NAME,
  isCommittedAgentSessionAttachmentPath
} from '../../../shared/agent-session/agent-session-attachments'
import { AgentSessionAttachmentStore } from './agent-session-attachment-store'
import { agentSessionAttachmentStoreRoot } from './agent-session-attachment-references'
import {
  importAuthorizedPathIntoAgentSessionAttachmentStore,
  importLocalPathsIntoChatAttachmentStore
} from './import-local-chat-attachment'

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) {
    await rm(root, { recursive: true, force: true })
  }
})

it('copies an external image into the chat store so the source can disappear', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orca-import-attach-'))
  roots.push(root)
  await mkdir(join(root, 'WeChatTemp'), { recursive: true })
  const external = join(root, 'WeChatTemp', 'shot.png')
  await writeFile(external, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]), {
    flag: 'wx'
  })
  const store = new AgentSessionAttachmentStore(agentSessionAttachmentStoreRoot(root), {
    hasSession: () => true
  })

  const stored = await importAuthorizedPathIntoAgentSessionAttachmentStore(store, external)
  expect(isCommittedAgentSessionAttachmentPath(stored)).toBe(true)
  expect(stored.includes(AGENT_SESSION_ATTACHMENTS_DIR_NAME)).toBe(true)
  expect(await readFile(stored)).toEqual(await readFile(external))

  await rm(external, { force: true })
  expect(await readFile(stored)).toEqual(
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
  )
})

it('leaves an already-committed store path alone', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orca-import-attach-'))
  roots.push(root)
  const store = new AgentSessionAttachmentStore(agentSessionAttachmentStoreRoot(root), {
    hasSession: () => true
  })
  const stored = await store.storeFile('kept.png', Buffer.from('png-bytes'))
  const again = await importAuthorizedPathIntoAgentSessionAttachmentStore(store, stored)
  expect(again).toBe(stored)
})

it('maps a batch through resolvePath and reports a failed import', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orca-import-attach-'))
  roots.push(root)
  await mkdir(join(root, 'temp'), { recursive: true })
  const external = join(root, 'temp', 'ok.png')
  await writeFile(external, Buffer.from('ok'), { flag: 'wx' })
  const store = new AgentSessionAttachmentStore(agentSessionAttachmentStoreRoot(root), {
    hasSession: () => true
  })
  const result = await importLocalPathsIntoChatAttachmentStore(
    [external, join(root, 'temp', 'missing.png')],
    async (path) => path,
    store
  )
  expect(result.imported).toHaveLength(1)
  expect(isCommittedAgentSessionAttachmentPath(result.imported[0]!.path)).toBe(true)
  expect(result.failed).toHaveLength(1)
  expect(result.failed[0]!.sourcePath).toContain('missing.png')
})
