import assert from 'node:assert/strict'
import test from 'node:test'
import type { GenerateOutreachInput } from '../contracts/aiOutreach.js'
import { configureRuntimeEnvironment } from '../config/supabase.js'
import { buildOutreachContext, createSafeOutreachTemplate } from '../domain/outreachPipeline.js'
import {
  completeOpenClawOutreachJobByRunId,
  getOpenClawOutreachJob,
  startOpenClawOutreach,
} from './openClawOutreachJobs.js'

const ownerId = '123e4567-e89b-42d3-a456-426614174000'
const input: GenerateOutreachInput = {
  businessName: 'Maia Barber Club',
  category: 'Barbearia',
  websiteStatus: 'not_listed',
  googleProfileStatus: 'complete',
  service: 'site institucional',
  tone: 'Profissional',
  stage: 'Abertura',
  senderName: 'Cristhian',
  greeting: 'Boa tarde',
}

function validAnswer() {
  return JSON.stringify(createSafeOutreachTemplate(buildOutreachContext(input)))
}

async function withMockGateway<T>(runId: string, beforeAdmission: () => void, run: () => Promise<T>) {
  const previousFetch = globalThis.fetch
  configureRuntimeEnvironment({
    WHATSAPP_INTEGRATION_ENABLED: 'true',
    WHATSAPP_OPENCLAW_RUNTIME_ENABLED: 'true',
    OPENCLAW_OWNER_USER_ID: ownerId,
    OPENCLAW_PHONE_NUMBER_ID: 'phone-number-id',
    OPENCLAW_OPERATOR_E164: '+5511999999999',
    OPENCLAW_MCP_TOKEN: 'a'.repeat(64),
    OPENCLAW_BRIDGE_TOKEN: 'b'.repeat(64),
    OPENCLAW_GATEWAY_HOOK_URL: 'http://openclaw-gateway:18789/hooks/agent',
    OPENCLAW_GATEWAY_HOOK_TOKEN: 'c'.repeat(64),
  })
  globalThis.fetch = async (request, init) => {
    const url = request instanceof Request ? new URL(request.url) : new URL(String(request))
    if (url.pathname === '/readyz') return new Response('ready', { status: 200 })
    if (url.pathname === '/hooks/agent') {
      const payload = JSON.parse(String(init?.body)) as { deliver?: boolean; message?: string; sessionMode?: string }
      assert.equal(payload.deliver, false)
      assert.equal(payload.sessionMode, 'isolated')
      assert.match(payload.message ?? '', /digibusca-request-id=[0-9a-f-]{36}/i)
      beforeAdmission()
      return new Response(JSON.stringify({ ok: true, runId }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    return new Response('not found', { status: 404 })
  }

  try {
    return await run()
  } finally {
    globalThis.fetch = previousFetch
    configureRuntimeEnvironment({})
  }
}

test('correlaciona a conclusão do CRM pelo runId do OpenClaw', async () => {
  await withMockGateway('hook-run-1', () => {}, async () => {
    const started = await startOpenClawOutreach(ownerId, input)

    assert.equal(started.status, 'processing')
    assert.equal(completeOpenClawOutreachJobByRunId('hook-run-1', true, validAnswer()), true)

    const completed = getOpenClawOutreachJob(ownerId, started.id)
    assert.equal(completed?.status, 'completed')
    assert.equal(completed?.result?.generationSource, 'openclaw')
  })
})

test('aceita a conclusão que chega antes da resposta de admissão do OpenClaw', async () => {
  await withMockGateway('hook-run-2', () => {
    assert.equal(completeOpenClawOutreachJobByRunId('hook-run-2', true, validAnswer()), true)
  }, async () => {
    const started = await startOpenClawOutreach(ownerId, input)
    const completed = getOpenClawOutreachJob(ownerId, started.id)

    assert.equal(completed?.status, 'completed')
    assert.equal(completed?.result?.generationSource, 'openclaw')
  })
})
