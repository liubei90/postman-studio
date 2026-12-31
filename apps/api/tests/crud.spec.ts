import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Collection, Environment, Folder, SavedRequest, Workspace, AppSnapshot } from '@postman-studio/shared'
import { apiOk, apiRaw, createHarness, type TestHarness } from './harness.js'

describe('workspace, collection and request CRUD', () => {
  let harness: TestHarness

  beforeEach(async () => {
    harness = await createHarness()
  })

  afterEach(async () => {
    await harness.close()
  })

  it('creates, updates, duplicates and deletes collections and folders', async () => {
    const state = await apiOk<AppSnapshot>(harness, 'GET', '/api/state')
    expect(state.workspaces).toHaveLength(1)
    expect(state.environments.filter(environment => environment.kind === 'global')).toHaveLength(1)

    const workspace = await apiOk<Workspace>(harness, 'POST', '/api/workspaces', { name: 'Second' })
    expect(workspace.name).toBe('Second')
    await apiOk(harness, 'POST', `/api/workspaces/${workspace.id}/activate`)

    const collection = await apiOk<Collection>(harness, 'POST', '/api/collections', {
      workspaceId: workspace.id,
      name: 'Payments',
      description: 'Payment APIs',
    })
    const folder = await apiOk<Folder>(harness, 'POST', '/api/folders', {
      collectionId: collection.id,
      name: 'Invoices',
      parentFolderId: null,
    })
    const childFolder = await apiOk<Folder>(harness, 'POST', '/api/folders', {
      collectionId: collection.id,
      name: 'Refunds',
      parentFolderId: folder.id,
    })
    const request = await apiOk<SavedRequest>(harness, 'POST', '/api/requests', {
      collectionId: collection.id,
      folderId: folder.id,
      name: 'List invoices',
      method: 'GET',
      url: 'https://example.test/invoices',
      params: [{ key: 'page', value: '1', enabled: true }],
      headers: [{ key: 'Accept', value: 'application/json', enabled: true }],
    })
    expect(request.name).toBe('List invoices')
    expect(request.params[0]?.key).toBe('page')

    await apiOk(harness, 'PATCH', `/api/collections/${collection.id}`, { description: 'Updated' })
    const renamed = await apiOk<SavedRequest>(harness, 'PATCH', `/api/requests/${request.id}`, {
      definition: { ...request, name: 'Invoices list', method: 'POST' },
      folderId: childFolder.id,
    })
    expect(renamed.name).toBe('Invoices list')
    expect(renamed.method).toBe('POST')
    expect(renamed.folderId).toBe(childFolder.id)

    const duplicateCollection = await apiOk<Collection>(harness, 'POST', `/api/collections/${collection.id}/duplicate`)
    expect(duplicateCollection.name).toBe('Payments 副本')
    const duplicateState = await apiOk<AppSnapshot>(harness, 'GET', '/api/state')
    const duplicateRequests = duplicateState.requests.filter(item => item.collectionId === duplicateCollection.id)
    expect(duplicateRequests).toHaveLength(1)
    expect(duplicateRequests[0]?.name).toBe('Invoices list')

    await apiOk(harness, 'DELETE', `/api/folders/${folder.id}`)
    const afterDelete = await apiOk<AppSnapshot>(harness, 'GET', '/api/state')
    expect(afterDelete.requests.some(item => item.collectionId === collection.id)).toBe(false)
    expect(afterDelete.collections.some(item => item.id === collection.id)).toBe(true)
    expect(afterDelete.collections.some(item => item.id === duplicateCollection.id)).toBe(true)

    await apiOk(harness, 'DELETE', `/api/collections/${duplicateCollection.id}`)
    const finalState = await apiOk<AppSnapshot>(harness, 'GET', '/api/state')
    expect(finalState.collections.some(item => item.id === duplicateCollection.id)).toBe(false)
  })

  it('returns typed API errors for unknown ids, invalid bodies and wrong methods', async () => {
    const notFound = await apiRaw(harness, 'PATCH', '/api/collections/missing', { name: 'x' })
    expect(notFound.status).toBe(404)
    expect(notFound.envelope).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } })

    const invalid = await apiRaw(harness, 'POST', '/api/collections', { workspaceId: 'missing' })
    expect(invalid.status).toBe(400)
    expect(invalid.envelope).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } })

    const wrongMethod = await apiRaw(harness, 'PUT', '/api/collections')
    expect(wrongMethod.status).toBe(405)
    expect(wrongMethod.envelope).toMatchObject({ ok: false, error: { code: 'METHOD_NOT_ALLOWED' } })

    const env = await apiOk<Environment>(harness, 'POST', '/api/environments', {
      workspaceId: (await apiOk<AppSnapshot>(harness, 'GET', '/api/state')).activeWorkspaceId,
      name: 'Scratch',
    })
    await apiOk(harness, 'DELETE', `/api/environments/${env.id}`)
    const globals = (await apiOk<AppSnapshot>(harness, 'GET', '/api/state')).environments.find(item => item.kind === 'global')
    expect(globals).toBeDefined()
    const deleteGlobals = await apiRaw(harness, 'DELETE', `/api/environments/${globals?.id ?? ''}`)
    expect(deleteGlobals.status).toBe(400)
    expect(deleteGlobals.envelope).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } })
  })

  it('moves and reorders requests and HTTP files across collections and folders', async () => {
    const state = await apiOk<AppSnapshot>(harness, 'GET', '/api/state')
    const workspaceId = state.activeWorkspaceId
    const collectionA = await apiOk<Collection>(harness, 'POST', '/api/collections', { workspaceId, name: 'A', description: '' })
    const collectionB = await apiOk<Collection>(harness, 'POST', '/api/collections', { workspaceId, name: 'B', description: '' })
    const folder = await apiOk<Folder>(harness, 'POST', '/api/folders', { collectionId: collectionB.id, name: 'F', parentFolderId: null, description: '' })
    const first = await apiOk<SavedRequest>(harness, 'POST', '/api/requests', { collectionId: collectionA.id, name: 'First', method: 'GET', url: 'https://example.test/1' })
    const second = await apiOk<SavedRequest>(harness, 'POST', '/api/requests', { collectionId: collectionA.id, name: 'Second', method: 'GET', url: 'https://example.test/2' })
    const httpFile = await apiOk<SavedRequest>(harness, 'POST', '/api/requests', {
      collectionId: collectionA.id,
      name: 'file.http',
      kind: 'http',
      content: 'GET https://example.test/file',
    })
    const target = await apiOk<SavedRequest>(harness, 'POST', '/api/requests', {
      collectionId: collectionB.id,
      folderId: folder.id,
      name: 'Target',
      method: 'GET',
      url: 'https://example.test/target',
    })

    await apiOk(harness, 'POST', `/api/requests/${second.id}/move`, {
      collectionId: collectionA.id,
      folderId: null,
      beforeRequestId: first.id,
    })
    let snapshot = await apiOk<AppSnapshot>(harness, 'GET', '/api/state')
    const rootA = snapshot.requests
      .filter(request => request.collectionId === collectionA.id && request.folderId === null)
      .sort((left, right) => left.sortOrder - right.sortOrder || left.name.localeCompare(right.name))
    expect(rootA.map(request => request.name)).toEqual(['Second', 'First', 'file.http'])

    const movedFile = await apiOk<SavedRequest>(harness, 'POST', `/api/requests/${httpFile.id}/move`, {
      collectionId: collectionB.id,
      folderId: folder.id,
      afterRequestId: target.id,
    })
    expect(movedFile.collectionId).toBe(collectionB.id)
    expect(movedFile.folderId).toBe(folder.id)
    expect(movedFile.kind).toBe('http')
    expect(movedFile.content).toBe('GET https://example.test/file')
    snapshot = await apiOk<AppSnapshot>(harness, 'GET', '/api/state')
    const folderRequests = snapshot.requests
      .filter(request => request.collectionId === collectionB.id && request.folderId === folder.id)
      .sort((left, right) => left.sortOrder - right.sortOrder)
    expect(folderRequests.map(request => request.name)).toEqual(['Target', 'file.http'])

    const invalidFolder = await apiRaw(harness, 'POST', `/api/requests/${first.id}/move`, {
      collectionId: collectionA.id,
      folderId: folder.id,
    })
    expect(invalidFolder.status).toBe(400)
    const invalidMove = await apiRaw(harness, 'POST', `/api/requests/${first.id}/move`, {
      collectionId: collectionA.id,
      folderId: null,
      beforeRequestId: second.id,
      afterRequestId: second.id,
    })
    expect(invalidMove.status).toBe(400)
  })
})
