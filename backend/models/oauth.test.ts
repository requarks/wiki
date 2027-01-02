import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, it } from 'node:test'
import fastify from 'fastify'
import oauthRoutes from '../controllers/oauth.ts'
import { oauth } from './oauth.ts'
import type { FastifyInstance } from 'fastify'

const clientId = '0190a0a0-0000-4000-8000-000000000001'
const registered = 'https://client.example/callback'

describe('/_oauth/authorize', () => {
  const previous = (globalThis as any).WIKI
  let app: FastifyInstance

  beforeEach(async () => {
    const model = Object.create(oauth)
    model.isAvailable = () => true
    model.getClient = async (id: string) =>
      id === clientId ? { id, name: 'Client', redirectUris: [registered] } : null
    ;(globalThis as any).WIKI = { config: {}, models: { oauth: model } }
    app = fastify()
    await app.register(oauthRoutes)
  })

  afterEach(async () => {
    await app.close()
    ;(globalThis as any).WIKI = previous
  })

  const authorize = (params: Record<string, string>) =>
    app.inject({ url: `/_oauth/authorize?${new URLSearchParams(params)}` })

  const valid = {
    client_id: clientId,
    redirect_uri: registered,
    response_type: 'code',
    code_challenge: 'a'.repeat(43),
    code_challenge_method: 'S256'
  }

  it('sends every request of a known client to the consent screen, never to the client', async () => {
    for (const params of [
      valid,
      { ...valid, response_type: 'token' },
      { ...valid, code_challenge: '' },
      { ...valid, resource: 'https://other.example/_mcp' },
      { client_id: clientId }
    ]) {
      const res = await authorize(params)
      assert.equal(res.statusCode, 302)
      assert.equal(res.headers.location, `/_authorize?${new URLSearchParams(params)}`)
    }
  })

  it('answers an unknown client or redirect URI without redirecting', async () => {
    for (const params of [
      { ...valid, client_id: '0190a0a0-0000-4000-8000-000000000002' },
      { ...valid, redirect_uri: 'https://elsewhere.example/' }
    ]) {
      const res = await authorize(params)
      assert.equal(res.statusCode, 400)
      assert.equal(res.headers.location, undefined)
    }
  })

  it('says where the client may be told, when the request did not name it', async () => {
    await assert.rejects(
      (globalThis as any).WIKI.models.oauth.checkAuthorization(
        { client_id: clientId },
        'https://wiki.example'
      ),
      { error: 'unsupported_response_type', redirectUri: registered }
    )
  })
})
