import { randomUUID } from 'node:crypto'
import type { GenerateOutreachInput, GeneratedOutreach } from '../contracts/aiOutreach.js'
import { buildOpenClawOutreachPrompt, OpenClawOutreachResponseError, validateOpenClawOutreachAnswer } from './generateOpenClawOutreach.js'
import { getOpenClawGatewayHookConfig, isOpenClawGatewayReady } from '../config/supabase.js'

export type OpenClawOutreachJobStatus = 'processing' | 'completed' | 'failed'
export type OpenClawOutreachJobResult = {
  id: string
  status: OpenClawOutreachJobStatus
  result?: GeneratedOutreach
  error?: string
}

type OpenClawOutreachJob = OpenClawOutreachJobResult & {
  ownerId: string
  input: GenerateOutreachInput
  createdAt: number
}

const jobTtlMs = 10 * 60_000
const maxJobs = 300
const jobs = new Map<string, OpenClawOutreachJob>()

function pruneExpiredJobs(now = Date.now()) {
  for (const [id, job] of jobs) {
    if (now - job.createdAt > jobTtlMs) jobs.delete(id)
  }
  while (jobs.size >= maxJobs) {
    const oldestId = jobs.keys().next().value as string | undefined
    if (!oldestId) break
    jobs.delete(oldestId)
  }
}

export class OpenClawOutreachUnavailableError extends Error {
  constructor(message: string, readonly status = 503) {
    super(message)
  }
}

export async function startOpenClawOutreach(ownerId: string, input: GenerateOutreachInput): Promise<OpenClawOutreachJobResult> {
  const hook = getOpenClawGatewayHookConfig()
  if (!hook || !await isOpenClawGatewayReady()) {
    throw new OpenClawOutreachUnavailableError('O OpenClaw está indisponível agora. Tente novamente em instantes.')
  }

  pruneExpiredJobs()
  const id = randomUUID()
  const job: OpenClawOutreachJob = { id, ownerId, input, createdAt: Date.now(), status: 'processing' }
  jobs.set(id, job)

  let response: Response
  try {
    response = await fetch(hook.url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${hook.token}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': id,
      },
      body: JSON.stringify({
        message: buildOpenClawOutreachPrompt(input),
        name: 'DigiBusca CRM',
        agentId: hook.agentId,
        sessionKey: `digibusca-outreach:${id}`,
        sessionMode: 'isolated',
        deliver: false,
        timeoutSeconds: 90,
      }),
      signal: AbortSignal.timeout(12_000),
    })
  } catch {
    // Keep the task pending when admission is ambiguous; a delayed agent_end callback can still complete it.
    return { id, status: 'processing' }
  }

  const payload = await response.json().catch(() => null) as { ok?: unknown } | null
  if (!response.ok || payload?.ok !== true) {
    jobs.delete(id)
    throw new OpenClawOutreachUnavailableError('O OpenClaw não aceitou o pedido de rascunho. Tente novamente.', response.status >= 500 ? 503 : 502)
  }

  return { id, status: 'processing' }
}

export function getOpenClawOutreachJob(ownerId: string, id: string): OpenClawOutreachJobResult | undefined {
  pruneExpiredJobs()
  const job = jobs.get(id)
  if (!job || job.ownerId !== ownerId) return undefined
  const { id: jobId, status, result, error } = job
  return { id: jobId, status, ...(result ? { result } : {}), ...(error ? { error } : {}) }
}

export function completeOpenClawOutreachJob(id: string, success: boolean, answer: string | undefined) {
  pruneExpiredJobs()
  const job = jobs.get(id)
  if (!job || job.status !== 'processing') return false

  if (!success || !answer?.trim() || answer.length > 8_000) {
    job.status = 'failed'
    job.error = 'O OpenClaw não conseguiu concluir o rascunho. Tente novamente ou use o modelo seguro.'
    return true
  }

  try {
    job.result = validateOpenClawOutreachAnswer(answer, job.input)
    job.status = 'completed'
    return true
  } catch (error) {
    job.status = 'failed'
    job.error = error instanceof OpenClawOutreachResponseError
      ? error.message
      : 'O rascunho não passou pelas validações. Tente novamente ou use o modelo seguro.'
    return true
  }
}
