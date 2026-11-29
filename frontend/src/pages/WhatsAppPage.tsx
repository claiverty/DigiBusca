import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowUpRight, CalendarDays, Check, CircleDashed, Inbox, Link2, MessageCircle, Pause, Play, QrCode, RefreshCw, Search, ShieldCheck, Video } from 'lucide-react'
import {
  connectWhatsAppEvolution,
  registerOpenClawWhatsAppConnection,
  clearWhatsAppScheduleReview,
  disconnectGoogleCalendarConnection,
  getGoogleCalendarConnectionStatus,
  getWhatsAppEvolutionPairingStatus,
  getWhatsAppEvolutionSetupStatus,
  getWhatsAppConnections,
  getWhatsAppConversationMessages,
  getWhatsAppConversations,
  getWhatsAppHumanPendingCount,
  getWhatsAppHumanPendingConversations,
  linkWhatsAppConversationToLead,
  getWhatsAppAutomationProfile,
  saveWhatsAppAutomationProfile,
  saveGoogleCalendarOAuthClient,
  startGoogleCalendarConnection,
  setWhatsAppConversationAutomationPaused,
  type WhatsAppEvolutionSetupStatus,
  type WhatsAppAutomationProfileInput,
  type WhatsAppConnection,
  type WhatsAppConversation,
  type WhatsAppLinkedLeadContext,
  type WhatsAppMessage,
  type GoogleCalendarConnectionStatus,
} from '../services/whatsappService'
import { getSavedLeads, type SavedLeadState } from '../services/leadsService'
import { AppSelect, type AppSelectOption } from '../components/AppSelect'
import { toWhatsappPhone } from '../lib/phone'
import './WhatsAppPage.css'

type PageTab = 'inbox' | 'settings'
type LoadState = 'loading' | 'ready' | 'error'
type InboxFilter = 'all' | 'attention' | 'linked' | 'unlinked'
const inboxRefreshIntervalMs = 5_000

const inboxFilters: Array<{ id: InboxFilter; label: string }> = [
  { id: 'all', label: 'Todas' },
  { id: 'attention', label: 'Precisam de atenção' },
  { id: 'linked', label: 'Vinculadas ao CRM' },
  { id: 'unlinked', label: 'Sem lead' },
]

function conversationNeedsAttention(conversation: WhatsAppConversation) {
  return ['handoff', 'handoff_send_failed', 'schedule_review_required', 'provider_unavailable']
    .includes(conversation.automationPauseReason ?? '')
}

function normalizeInboxSearch(value: string) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR').trim()
}

function matchesInboxFilter(conversation: WhatsAppConversation, filter: InboxFilter) {
  if (filter === 'attention') return conversationNeedsAttention(conversation)
  if (filter === 'linked') return Boolean(conversation.linkedLeadId)
  if (filter === 'unlinked') return !conversation.linkedLeadId
  return true
}

function mergeInboxConversations(latest: WhatsAppConversation[], pending: WhatsAppConversation[]) {
  const byId = new Map<string, WhatsAppConversation>()
  for (const conversation of [...latest, ...pending]) {
    if (!byId.has(conversation.id)) byId.set(conversation.id, conversation)
  }
  return [...byId.values()].sort((left, right) => {
    const leftTimestamp = Date.parse(left.lastMessageAt ?? left.updatedAt)
    const rightTimestamp = Date.parse(right.lastMessageAt ?? right.updatedAt)
    const recentFirst = (Number.isFinite(rightTimestamp) ? rightTimestamp : 0)
      - (Number.isFinite(leftTimestamp) ? leftTimestamp : 0)
    if (recentFirst !== 0) return recentFirst

    const leftPending = left.automationPauseReason === 'handoff' || left.automationPauseReason === 'handoff_send_failed'
    const rightPending = right.automationPauseReason === 'handoff' || right.automationPauseReason === 'handoff_send_failed'
    if (leftPending !== rightPending) return leftPending ? -1 : 1
    const leftSchedule = left.automationPauseReason === 'schedule_review_required'
    const rightSchedule = right.automationPauseReason === 'schedule_review_required'
    if (leftSchedule !== rightSchedule) return leftSchedule ? -1 : 1
    return 0
  })
}

function newAutomationProfileDraft(phoneNumberId: string): WhatsAppAutomationProfileInput {
  return {
    phoneNumberId,
    businessName: 'DigiUP',
    senderIdentity: 'Cristhian, agente de atendimento da DigiUP.',
    serviceSummary: 'A DigiUP desenvolve sites profissionais e presença digital, sistemas e plataformas sob medida, integrações e APIs, automações com IA, além de manutenção e evolução de sites e sistemas. Atende empresas online em todo o Brasil. O primeiro contato é uma conversa de diagnóstico.',
    approvedFacts: [
      'A DigiUP cria sites profissionais e presença digital, sistemas e plataformas sob medida, soluções de IA e automação, integrações e APIs, além de manutenção, evolução e suporte.',
      'Atende empresas online em todo o Brasil.',
      'O primeiro contato começa com o desafio, o objetivo e o momento do negócio; a DigiUP organiza uma conversa de diagnóstico e indica o caminho adequado.',
      'Escopo, etapas, canais de acompanhamento e prazos dependem de cada projeto e são definidos em proposta. O site não publica preços.',
      'Os valores, prazos, escopo e condições comerciais são definidos conforme cada projeto e precisam ser confirmados antes de informar ao cliente.',
    ].join('\n'),
    escalationContact: 'este mesmo WhatsApp',
    responseMode: 'openclaw',
    automationEnabled: false,
    channelApproved: false,
    contentApproved: false,
  }
}

function SetupRow({ label, configured, pendingLabel = 'Pendente', readyLabel = 'Configurado' }: { label: string; configured: boolean; pendingLabel?: string; readyLabel?: string }) {
  return (
    <div className="whatsapp-setup-row">
      <span className={`whatsapp-setup-icon${configured ? ' is-ready' : ''}`} aria-hidden="true">
        {configured ? <Check size={15} /> : <CircleDashed size={15} />}
      </span>
      <span>{label}</span>
      <strong className={configured ? 'is-ready' : ''}>{configured ? readyLabel : pendingLabel}</strong>
    </div>
  )
}

function formatWhatsAppDate(value: string | undefined) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date)
}

function getMessageFallback(message: WhatsAppMessage) {
  if (message.body?.trim()) return message.body
  if (message.isPlaceholder) return 'Mensagem enviada. O conteúdo não está disponível no histórico recebido.'
  return `Mensagem ${message.messageType || 'sem texto'} recebida.`
}

type WhatsAppConversationLeadLinkProps = {
  conversation: WhatsAppConversation
  onLinked: (conversationId: string, result: { linkedLeadId: string; linkedLeadName: string; linkedLeadContactName?: string; linkedLeadContext?: WhatsAppLinkedLeadContext }) => void
  onOpenLead?: (leadId: string) => Promise<void>
}

function WhatsAppConversationLeadLink({ conversation, onLinked, onOpenLead }: WhatsAppConversationLeadLinkProps) {
  const [savedLeads, setSavedLeads] = useState<SavedLeadState[]>([])
  const [savedLeadsState, setSavedLeadsState] = useState<LoadState>('ready')
  const [savedLeadsLoaded, setSavedLeadsLoaded] = useState(false)
  const [isOpen, setIsOpen] = useState(false)
  const [leadId, setLeadId] = useState('')
  const [identityConfirmed, setIdentityConfirmed] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const suggestedLeads = useMemo(() => {
    const conversationPhone = toWhatsappPhone(conversation.contactWaId)
    if (!conversationPhone) return []
    return savedLeads.filter((savedLead) => (
      savedLead.lead?.phone && toWhatsappPhone(savedLead.lead.phone) === conversationPhone
    ))
  }, [conversation.contactWaId, savedLeads])

  async function loadSavedLeads() {
    setSavedLeadsState('loading')
    try {
      setSavedLeads(await getSavedLeads())
      setSavedLeadsLoaded(true)
      setSavedLeadsState('ready')
    } catch (loadError) {
      setSavedLeadsState('error')
      setError(loadError instanceof Error ? loadError.message : 'Não foi possível carregar os leads do CRM.')
    }
  }

  function openLinkForm() {
    setIsOpen(true)
    setError('')
    setLeadId('')
    setIdentityConfirmed(false)
    if (!savedLeadsLoaded && savedLeadsState !== 'loading') void loadSavedLeads()
  }

  async function saveLink() {
    if (!leadId || !identityConfirmed) return
    setIsSaving(true)
    setError('')
    setNotice('')
    try {
      const result = await linkWhatsAppConversationToLead(conversation.id, leadId)
      onLinked(conversation.id, result)
      setIsOpen(false)
      setLeadId('')
      setIdentityConfirmed(false)
      setNotice(`Conversa vinculada ao lead ${result.linkedLeadName}.`)
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Não foi possível vincular a conversa ao lead.')
    } finally {
      setIsSaving(false)
    }
  }

  async function openLead() {
    if (!conversation.linkedLeadId || !onOpenLead) return
    setError('')
    try {
      await onOpenLead(conversation.linkedLeadId)
    } catch (openError) {
      setError(openError instanceof Error ? openError.message : 'Não foi possível abrir a ficha do lead.')
    }
  }

  return (
    <div className="whatsapp-lead-link">
      {conversation.linkedLeadId ? (
        <>
          <div className="whatsapp-lead-link-current">
            <span>Lead no CRM · <strong>{conversation.linkedLeadName ?? conversation.linkedLeadId}</strong></span>
            {onOpenLead && <button className="text-button" type="button" onClick={() => void openLead()}><ArrowUpRight size={14} /> Abrir ficha</button>}
          </div>
          <div className="whatsapp-lead-context" aria-label="Contexto do lead no CRM">
            <div className="whatsapp-lead-context-item">
              <span>Status</span>
              <strong>{conversation.linkedLeadContext?.status ?? 'Não informado'}</strong>
            </div>
            <div className="whatsapp-lead-context-item">
              <span>Etapa da conversa</span>
              <strong>{conversation.linkedLeadContext?.conversationStage ?? 'Não definida'}</strong>
            </div>
            <div className="whatsapp-lead-context-item is-action">
              <span>Próxima ação</span>
              <strong>{conversation.linkedLeadContext?.nextAction ?? 'Nenhuma ação cadastrada'}</strong>
            </div>
          </div>
        </>
      ) : (
        <button className="text-button" type="button" onClick={openLinkForm}><Link2 size={14} /> Vincular a um lead do CRM</button>
      )}
      {notice && <p className="whatsapp-lead-link-notice" role="status">{notice}</p>}
      {error && <p className="whatsapp-lead-link-error" role="alert">{error}</p>}
      {isOpen && !conversation.linkedLeadId && (
        <div className="whatsapp-lead-link-form">
          {savedLeadsState === 'ready' && savedLeads.length > 0 && suggestedLeads.length > 0 && (
            <div className="whatsapp-lead-link-suggestions" aria-label="Sugestões por número de telefone">
              <div className="whatsapp-lead-link-suggestions-heading">
                <strong>{suggestedLeads.length === 1 ? 'Número igual encontrado' : `${suggestedLeads.length} leads com número igual`}</strong>
                <small>Confira a pessoa e a empresa. A sugestão não cria o vínculo.</small>
              </div>
              {suggestedLeads.slice(0, 3).map((savedLead) => (
                <button
                  className={`whatsapp-lead-link-suggestion${leadId === savedLead.leadId ? ' is-selected' : ''}`}
                  key={savedLead.leadId}
                  type="button"
                  aria-pressed={leadId === savedLead.leadId}
                  onClick={() => {
                    setLeadId(savedLead.leadId)
                    setIdentityConfirmed(false)
                    setError('')
                  }}
                >
                  <span>
                    <strong>{savedLead.contactName || savedLead.lead?.name || 'Lead sem dados recentes'}</strong>
                    <small>{savedLead.contactName ? `${savedLead.lead?.name ?? 'Empresa não identificada'} · ` : ''}{savedLead.lead?.phone ?? 'Telefone não informado'}</small>
                  </span>
                  <span>{leadId === savedLead.leadId ? 'Selecionado' : 'Selecionar'}</span>
                </button>
              ))}
              {suggestedLeads.length > 3 && <small>Há mais correspondências; confira todas na lista de leads.</small>}
            </div>
          )}
          {savedLeadsState === 'ready' && savedLeads.length > 0 && suggestedLeads.length === 0 && (
            <small>Nenhum lead com número igual. Escolha o lead manualmente na lista.</small>
          )}
          <label className="whatsapp-lead-link-field">
            <span>Lead salvo</span>
            <AppSelect
              value={leadId}
              onValueChange={(value) => {
                setLeadId(value)
                setIdentityConfirmed(false)
                setError('')
              }}
              ariaLabel="Lead do CRM para vincular à conversa"
              placeholder={savedLeadsState === 'loading' ? 'Carregando leads…' : 'Selecione um lead salvo'}
              disabled={savedLeadsState === 'loading' || savedLeads.length === 0}
              options={savedLeads.map((savedLead) => ({
                value: savedLead.leadId,
                label: `${savedLead.contactName ? `${savedLead.contactName} · ` : ''}${savedLead.lead?.name ?? 'Lead sem dados recentes'} · ${savedLead.lead?.phone ?? savedLead.leadId}`,
              }))}
            />
          </label>
          {savedLeadsState === 'error' && <button className="text-button" type="button" onClick={() => void loadSavedLeads()}>Tentar carregar leads novamente</button>}
          {savedLeadsState === 'ready' && savedLeads.length === 0 && <small>Salve um lead no CRM antes de fazer o vínculo.</small>}
          <label className="whatsapp-lead-link-confirm">
            <input type="checkbox" checked={identityConfirmed} onChange={(event) => setIdentityConfirmed(event.target.checked)} />
            <span>Conferi que esta conversa corresponde ao lead selecionado.</span>
          </label>
          <small>A correspondência considera o número após remover formatação e padronizar o código do Brasil. Confirme a identidade antes de salvar.</small>
          <div className="whatsapp-lead-link-actions">
            <button className="primary-button" type="button" onClick={() => void saveLink()} disabled={isSaving || !leadId || !identityConfirmed || savedLeadsState !== 'ready'}>
              {isSaving ? 'Vinculando…' : 'Confirmar vínculo'}
            </button>
            <button className="text-button" type="button" onClick={() => setIsOpen(false)} disabled={isSaving}>Cancelar</button>
          </div>
        </div>
      )}
    </div>
  )
}

export function WhatsAppPage({ initialTab = 'inbox', onOpenLead }: { initialTab?: PageTab; onOpenLead?: (leadId: string) => Promise<void> }) {
  const [activeTab, setActiveTab] = useState<PageTab>(initialTab)
  const [status, setStatus] = useState<WhatsAppEvolutionSetupStatus | null>(null)
  const [loadState, setLoadState] = useState<LoadState>('loading')
  const [conversations, setConversations] = useState<WhatsAppConversation[]>([])
  const [conversationSearch, setConversationSearch] = useState('')
  const [conversationFilter, setConversationFilter] = useState<InboxFilter>('all')
  const [nextConversationCursor, setNextConversationCursor] = useState<string>()
  const [hasLoadedOlderConversations, setHasLoadedOlderConversations] = useState(false)
  const [loadingOlderConversations, setLoadingOlderConversations] = useState(false)
  const [olderConversationsError, setOlderConversationsError] = useState('')
  const [humanPendingCount, setHumanPendingCount] = useState(0)
  const [selectedConversationId, setSelectedConversationId] = useState<string | null>(null)
  const [messages, setMessages] = useState<WhatsAppMessage[]>([])
  const threadMessagesRef = useRef<HTMLDivElement | null>(null)
  const loadedThreadConversationIdRef = useRef<string | null>(null)
  const lastScrolledConversationIdRef = useRef<string | null>(null)
  const inboxPageGenerationRef = useRef(0)
  const [inboxState, setInboxState] = useState<LoadState>('loading')
  const [messagesState, setMessagesState] = useState<LoadState>('ready')
  const [inboxError, setInboxError] = useState('')
  const [messagesError, setMessagesError] = useState('')
  const [refreshKey, setRefreshKey] = useState(0)
  const [connections, setConnections] = useState<WhatsAppConnection[]>([])
  const [connectionsState, setConnectionsState] = useState<LoadState>('loading')
  const [connectionsError, setConnectionsError] = useState('')
  const [connectBusy, setConnectBusy] = useState(false)
  const [openClawRegisterBusy, setOpenClawRegisterBusy] = useState(false)
  const [connectError, setConnectError] = useState('')
  const [connectNotice, setConnectNotice] = useState('')
  const [connectQrCode, setConnectQrCode] = useState('')
  const qrActive = Boolean(connectQrCode)
  const [openClawRegisterError, setOpenClawRegisterError] = useState('')
  const [openClawRegisterNotice, setOpenClawRegisterNotice] = useState('')
  const [openClawSessionManuallyConfirmed, setOpenClawSessionManuallyConfirmed] = useState(false)
  const [automationPhoneNumberId, setAutomationPhoneNumberId] = useState('')
  const [automationForm, setAutomationForm] = useState<WhatsAppAutomationProfileInput>(newAutomationProfileDraft(''))
  const [automationPersistedEnabled, setAutomationPersistedEnabled] = useState(false)
  const [automationPersistedResponseMode, setAutomationPersistedResponseMode] = useState<WhatsAppAutomationProfileInput['responseMode']>('handoff_only')
  const [automationProfileSaved, setAutomationProfileSaved] = useState(false)
  const [automationState, setAutomationState] = useState<LoadState>('ready')
  const [automationBusy, setAutomationBusy] = useState(false)
  const [automationError, setAutomationError] = useState('')
  const [automationNotice, setAutomationNotice] = useState('')
  const [googleCalendarStatus, setGoogleCalendarStatus] = useState<GoogleCalendarConnectionStatus | null>(null)
  const [googleCalendarState, setGoogleCalendarState] = useState<LoadState>('loading')
  const [googleCalendarBusy, setGoogleCalendarBusy] = useState(false)
  const [googleCalendarClientId, setGoogleCalendarClientId] = useState('')
  const [googleCalendarClientSecret, setGoogleCalendarClientSecret] = useState('')
  const [googleCalendarConfigBusy, setGoogleCalendarConfigBusy] = useState(false)
  const [googleCalendarConfigEditing, setGoogleCalendarConfigEditing] = useState(false)
  const [googleCalendarError, setGoogleCalendarError] = useState('')
  const [googleCalendarNotice, setGoogleCalendarNotice] = useState('')
  const [pauseBusy, setPauseBusy] = useState(false)
  const [pauseError, setPauseError] = useState('')
  const loadStatus = useCallback(async () => {
    setLoadState('loading')
    setOpenClawSessionManuallyConfirmed(false)

    try {
      setStatus(await getWhatsAppEvolutionSetupStatus())
      setLoadState('ready')
    } catch {
      setStatus(null)
      setLoadState('error')
    }
  }, [])

  useEffect(() => {
    void loadStatus()
  }, [loadStatus])

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const result = params.get('calendar')
    if (!result) return
    if (result === 'connected') setGoogleCalendarNotice('Google Agenda conectado. O Cristhian já pode conferir horários e registrar reuniões com link do Meet.')
    else if (result === 'cancelled') setGoogleCalendarNotice('A conexão não foi autorizada. Você pode tentar novamente quando quiser.')
    else setGoogleCalendarError('Não foi possível concluir a conexão com o Google. Confira a configuração OAuth e tente novamente.')
    params.delete('calendar')
    const nextUrl = `${window.location.pathname}${params.size ? `?${params.toString()}` : ''}${window.location.hash}`
    window.history.replaceState({}, '', nextUrl)
  }, [])

  useEffect(() => {
    if (activeTab !== 'settings') return
    let active = true
    setGoogleCalendarState('loading')
    setGoogleCalendarError('')
    void getGoogleCalendarConnectionStatus()
      .then((nextStatus) => {
        if (!active) return
        setGoogleCalendarStatus(nextStatus)
        setGoogleCalendarState('ready')
      })
      .catch((error: unknown) => {
        if (!active) return
        setGoogleCalendarStatus(null)
        setGoogleCalendarError(error instanceof Error ? error.message : 'Não foi possível carregar a conexão do Google Agenda.')
        setGoogleCalendarState('error')
      })
    return () => { active = false }
  }, [activeTab, refreshKey])

  useEffect(() => {
    let active = true
    setConnectionsState('loading')
    setConnectionsError('')
    void getWhatsAppConnections()
      .then((items) => {
        if (!active) return
        setConnections(items)
        if (items.some((connection) => connection.platformType === 'EVOLUTION_API' && connection.connectionState?.toLowerCase() === 'open')) {
          setConnectQrCode('')
          setConnectNotice('WhatsApp conectado à Evolution API.')
        }
        const selectableConnections = status?.evolutionIntegrationEnabled === false
          ? items.filter((connection) => connection.platformType === 'OPENCLAW_WEB')
          : items
        setAutomationPhoneNumberId((current) => (
          current && selectableConnections.some((connection) => connection.phoneNumberId === current)
            ? current
            : selectableConnections.find((connection) => connection.platformType === 'OPENCLAW_WEB')?.phoneNumberId
              ?? selectableConnections[0]?.phoneNumberId
              ?? ''
        ))
        setConnectionsState('ready')
      })
      .catch((error: unknown) => {
        if (!active) return
        setConnectionsError(error instanceof Error ? error.message : 'Não foi possível carregar as conexões.')
        setConnectionsState('error')
      })
    return () => { active = false }
  }, [refreshKey, status?.evolutionIntegrationEnabled])

  useEffect(() => {
    if (!qrActive) return
    let active = true
    let timer: number
    const refreshQr = async () => {
      try {
        const result = await getWhatsAppEvolutionPairingStatus()
        if (!active) return
        if (result.state.toLowerCase() === 'open') {
          setConnectQrCode('')
          setConnectNotice('WhatsApp conectado à Evolution API.')
          setRefreshKey((value) => value + 1)
          return
        }
        if (result.state.toLowerCase() !== 'connecting' || !result.qrCode) {
          setConnectQrCode('')
          setConnectNotice('O QR Code expirou. Gere um novo para tentar novamente.')
          return
        }
        setConnectQrCode(result.qrCode)
        timer = window.setTimeout(() => void refreshQr(), 3_000)
      } catch {
        if (!active) return
        setConnectQrCode('')
        setConnectError('Não foi possível atualizar o QR Code. Gere um novo para tentar novamente.')
      }
    }
    timer = window.setTimeout(() => void refreshQr(), 3_000)
    return () => { active = false; window.clearTimeout(timer) }
  }, [qrActive])

  useEffect(() => {
    let active = true
    if (!automationPhoneNumberId) {
      setAutomationForm(newAutomationProfileDraft(''))
      setAutomationPersistedEnabled(false)
      setAutomationPersistedResponseMode('handoff_only')
        setAutomationProfileSaved(false)
      setAutomationState('ready')
      return () => { active = false }
    }
    if (status?.automationStorageReady !== true) {
      setAutomationForm(newAutomationProfileDraft(automationPhoneNumberId))
      setAutomationPersistedEnabled(false)
      setAutomationPersistedResponseMode('handoff_only')
        setAutomationProfileSaved(false)
      setAutomationState('ready')
      return () => { active = false }
    }
    setAutomationState('loading')
    setAutomationProfileSaved(false)
    setAutomationError('')
    setAutomationNotice('')
    void getWhatsAppAutomationProfile(automationPhoneNumberId)
      .then((profile) => {
        if (!active) return
        setAutomationPersistedEnabled(profile?.automationEnabled === true)
        setAutomationPersistedResponseMode(profile?.responseMode ?? 'handoff_only')
            setAutomationProfileSaved(Boolean(profile))
        setAutomationForm(profile ? {
          phoneNumberId: profile.phoneNumberId,
          businessName: profile.businessName,
          senderIdentity: profile.senderIdentity,
          serviceSummary: profile.serviceSummary,
          approvedFacts: profile.approvedFacts,
          escalationContact: profile.escalationContact,
          responseMode: profile.responseMode,
          automationEnabled: profile.automationEnabled,
          channelApproved: Boolean(profile.channelApprovedAt),
          contentApproved: Boolean(profile.contentApprovedAt),
        } : newAutomationProfileDraft(automationPhoneNumberId))
        setAutomationState('ready')
      })
      .catch((error: unknown) => {
        if (!active) return
        setAutomationPersistedEnabled(false)
        setAutomationPersistedResponseMode('handoff_only')
            setAutomationProfileSaved(false)
        setAutomationError(error instanceof Error ? error.message : 'Não foi possível carregar as regras da automação.')
        setAutomationState('error')
      })
    return () => { active = false }
  }, [automationPhoneNumberId, status?.automationStorageReady])


  useEffect(() => {
    let active = true
    const pageGeneration = ++inboxPageGenerationRef.current
    setInboxState('loading')
    setInboxError('')
    setOlderConversationsError('')
    setHasLoadedOlderConversations(false)
    setLoadingOlderConversations(false)
    setNextConversationCursor(undefined)

    void Promise.all([
      getWhatsAppConversations(),
      getWhatsAppHumanPendingConversations().catch(() => []),
    ])
      .then(([page, pending]) => {
        if (!active) return
        const items = mergeInboxConversations(Array.isArray(page?.data) ? page.data : [], pending)
        setConversations(items)
        setNextConversationCursor(page?.nextCursor)
        setSelectedConversationId((current) => (
          current && items.some((conversation) => conversation.id === current)
            ? current
            : items[0]?.id ?? null
        ))
        setInboxState('ready')
      })
      .catch((error: unknown) => {
        if (!active) return
        setInboxError(error instanceof Error ? error.message : 'Não foi possível carregar as conversas.')
        setInboxState('error')
      })
    void getWhatsAppHumanPendingCount()
      .then((count) => {
        if (active) setHumanPendingCount(count)
      })
      .catch(() => undefined)

    return () => {
      active = false
      if (inboxPageGenerationRef.current === pageGeneration) inboxPageGenerationRef.current += 1
    }
  }, [refreshKey])

  useEffect(() => {
    let active = true
    if (!selectedConversationId) {
      setMessages([])
      setMessagesState('ready')
      setMessagesError('')
      return () => { active = false }
    }

    setMessagesState('loading')
    setMessagesError('')
    void getWhatsAppConversationMessages(selectedConversationId)
      .then((page) => {
        if (!active) return
        loadedThreadConversationIdRef.current = selectedConversationId
        setMessages([...page.data].reverse())
        setMessagesState('ready')
      })
      .catch((error: unknown) => {
        if (!active) return
        setMessagesError(error instanceof Error ? error.message : 'Não foi possível carregar as mensagens.')
        setMessagesState('error')
      })

    return () => { active = false }
  }, [selectedConversationId, refreshKey])


  useEffect(() => {
    if (activeTab !== 'inbox') return
    let active = true
    let refreshInProgress = false

    const refreshInbox = async () => {
      if (!active || refreshInProgress || document.visibilityState === 'hidden') return
      refreshInProgress = true
      try {
        await Promise.all([
          getWhatsAppConversations()
            .then(async (page) => {
              if (!active) return
              const pending = await getWhatsAppHumanPendingConversations().catch(() => [])
              const latest = Array.isArray(page?.data) ? page.data : []
              setConversations((current) => mergeInboxConversations([...latest, ...current], pending))
              if (!hasLoadedOlderConversations) setNextConversationCursor(page?.nextCursor)
              setInboxError('')
              setInboxState('ready')
            })
            .catch((error: unknown) => {
              if (!active) return
              setInboxError(error instanceof Error ? error.message : 'Não foi possível atualizar as conversas.')
              setInboxState('error')
            }),
          getWhatsAppHumanPendingCount()
            .then((count) => {
              if (active) setHumanPendingCount(count)
            })
            .catch(() => undefined),
          selectedConversationId
            ? getWhatsAppConversationMessages(selectedConversationId)
              .then((page) => {
                if (!active) return
                loadedThreadConversationIdRef.current = selectedConversationId
                setMessages([...page.data].reverse())
                setMessagesError('')
                setMessagesState('ready')
              })
              .catch((error: unknown) => {
                if (!active) return
                setMessagesError(error instanceof Error ? error.message : 'Não foi possível atualizar as mensagens.')
                setMessagesState('error')
              })
            : Promise.resolve(),
        ])
      } finally {
        refreshInProgress = false
      }
    }

    const interval = window.setInterval(() => { void refreshInbox() }, inboxRefreshIntervalMs)
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') void refreshInbox()
    }
    document.addEventListener('visibilitychange', handleVisibilityChange)

    return () => {
      active = false
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [activeTab, hasLoadedOlderConversations, selectedConversationId])

  // Keep the current Evolution UI while an older backend (without the flag) is still deployed.
  const evolutionIntegrationEnabled = status?.evolutionIntegrationEnabled !== false
  const sendReady = loadState === 'ready' && evolutionIntegrationEnabled && status?.evolutionConfigured === true
  const evolutionConnectionReady = evolutionIntegrationEnabled && connections.some((connection) => connection.platformType === 'EVOLUTION_API' && connection.connectionState?.toLowerCase() === 'open')
  const openClawConnectionRegistered = connections.some((connection) => connection.platformType === 'OPENCLAW_WEB' && ['registered', 'open'].includes(connection.connectionState?.toLowerCase() ?? ''))
  const openClawRuntimeReady = Boolean(
    status?.openClawRuntimeEnabled && status.openClawMcpConfigured && status.openClawBridgeConfigured &&
    status.openClawStorageReady && status.openClawGatewayReady && openClawConnectionRegistered,
  )
  const openClawSessionCanActivate = status?.openClawSessionLiveVerified === true || openClawSessionManuallyConfirmed
  const selectedAutomationRuntimeEnabled = status?.openClawRuntimeEnabled === true
  const visibleWhatsAppConnections = connections.filter((connection) => (
    connection.platformType === 'OPENCLAW_WEB' || evolutionIntegrationEnabled
  ))
  const selectedConversation = conversations.find((conversation) => conversation.id === selectedConversationId)
  const normalizedConversationSearch = normalizeInboxSearch(conversationSearch)
  const conversationFilterCounts = useMemo(() => ({
    all: conversations.length,
    attention: conversations.filter(conversationNeedsAttention).length,
    linked: conversations.filter((conversation) => Boolean(conversation.linkedLeadId)).length,
    unlinked: conversations.filter((conversation) => !conversation.linkedLeadId).length,
  }), [conversations])
  const filteredConversations = useMemo(() => conversations.filter((conversation) => {
    if (!matchesInboxFilter(conversation, conversationFilter)) return false
    if (!normalizedConversationSearch) return true
    const searchableText = normalizeInboxSearch([
      conversation.contactName,
      conversation.contactWaId,
      conversation.linkedLeadContactName,
      conversation.linkedLeadName,
      conversation.lastMessagePreview,
    ].filter(Boolean).join(' '))
    return searchableText.includes(normalizedConversationSearch)
  }), [conversationFilter, conversations, normalizedConversationSearch])

  useEffect(() => {
    if (inboxState !== 'ready') return
    if (selectedConversationId && filteredConversations.some((conversation) => conversation.id === selectedConversationId)) return
    setSelectedConversationId(filteredConversations[0]?.id ?? null)
  }, [filteredConversations, inboxState, selectedConversationId])

  useEffect(() => {
    if (status?.evolutionIntegrationEnabled !== false) return
    setAutomationForm((current) => current.responseMode === 'openclaw'
      ? current
      : { ...current, responseMode: 'openclaw', contentApproved: false, automationEnabled: false })
    const openClawConnection = connections.find((connection) => connection.platformType === 'OPENCLAW_WEB')
    setAutomationPhoneNumberId((current) => current === (openClawConnection?.phoneNumberId ?? '')
      ? current
      : openClawConnection?.phoneNumberId ?? '')
    setConnectQrCode('')
  }, [status?.evolutionIntegrationEnabled, automationForm.responseMode, connections])

  useLayoutEffect(() => {
    if (!selectedConversationId) {
      lastScrolledConversationIdRef.current = null
      return
    }
    const container = threadMessagesRef.current
    if (!container) return
    if (lastScrolledConversationIdRef.current !== selectedConversationId) {
      if (loadedThreadConversationIdRef.current !== selectedConversationId) return
      container.scrollTop = container.scrollHeight
      lastScrolledConversationIdRef.current = selectedConversationId
      return
    }
    const distanceFromBottom = container.scrollHeight - container.scrollTop - container.clientHeight
    if (distanceFromBottom < 96) container.scrollTo({ top: container.scrollHeight, behavior: 'smooth' })
  }, [messages.at(-1)?.id, messagesState, selectedConversationId])

  function updateAutomationContent(key: 'businessName' | 'senderIdentity' | 'serviceSummary' | 'approvedFacts' | 'escalationContact', value: string) {
    setAutomationForm((current) => ({ ...current, [key]: value, contentApproved: false, automationEnabled: false }))
  }

  async function saveAutomationSettings() {
    const responseModeChanged = automationProfileSaved && automationPersistedResponseMode !== automationForm.responseMode
    setAutomationBusy(true)
    setAutomationError('')
    setAutomationNotice('')
    try {
      const saved = await saveWhatsAppAutomationProfile(automationForm)
      setAutomationForm({
        ...automationForm,
        responseMode: saved.responseMode,
        automationEnabled: saved.automationEnabled,
        channelApproved: Boolean(saved.channelApprovedAt),
        contentApproved: Boolean(saved.contentApprovedAt),
      })
      setAutomationPersistedEnabled(saved.automationEnabled)
      setAutomationPersistedResponseMode(saved.responseMode)
      setAutomationProfileSaved(true)
      setAutomationNotice(saved.automationEnabled
        ? 'Regras salvas. A automação só responderá a novas mensagens recebidas dentro da janela permitida.'
        : responseModeChanged
          ? 'Modo atualizado. As respostas foram pausadas e a aprovação do conteúdo precisa ser feita novamente antes de ativar.'
          : 'Rascunho salvo. A automação continua desativada.')
    } catch (error) {
      setAutomationError(error instanceof Error ? error.message : 'Não foi possível salvar as regras da automação.')
    } finally {
      setAutomationBusy(false)
    }
  }

  async function toggleConversationAutomation() {
    if (!selectedConversation) return
    const nextPaused = !selectedConversation.automationPaused
    setPauseBusy(true)
    setPauseError('')
    try {
      await setWhatsAppConversationAutomationPaused(selectedConversation.id, nextPaused)
      setConversations((current) => current.map((conversation) => conversation.id === selectedConversation.id
        ? { ...conversation, automationPaused: nextPaused }
        : conversation))
    } catch (error) {
      setPauseError(error instanceof Error ? error.message : 'Não foi possível alterar a automação desta conversa.')
    } finally {
      setPauseBusy(false)
    }
  }

  async function loadOlderConversations() {
    const cursor = nextConversationCursor
    if (!cursor || loadingOlderConversations) return
    const pageGeneration = inboxPageGenerationRef.current
    setLoadingOlderConversations(true)
    setOlderConversationsError('')
    try {
      const page = await getWhatsAppConversations(cursor)
      if (pageGeneration !== inboxPageGenerationRef.current) return
      const olderConversations = Array.isArray(page?.data) ? page.data : []
      setConversations((current) => mergeInboxConversations([...current, ...olderConversations], []))
      setNextConversationCursor(page?.nextCursor)
      setHasLoadedOlderConversations(true)
    } catch (error) {
      if (pageGeneration !== inboxPageGenerationRef.current) return
      setOlderConversationsError(error instanceof Error ? error.message : 'Não foi possível carregar as conversas antigas.')
    } finally {
      if (pageGeneration === inboxPageGenerationRef.current) setLoadingOlderConversations(false)
    }
  }

  function updateConversationLeadLink(conversationId: string, result: { linkedLeadId: string; linkedLeadName: string; linkedLeadContactName?: string; linkedLeadContext?: WhatsAppLinkedLeadContext }) {
    setConversations((current) => current.map((conversation) => conversation.id === conversationId
      ? {
          ...conversation,
          linkedLeadId: result.linkedLeadId,
          linkedLeadContactName: result.linkedLeadContactName,
          linkedLeadName: result.linkedLeadName,
          linkedLeadContext: result.linkedLeadContext,
        }
      : conversation))
  }

  async function clearScheduleReview() {
    if (!selectedConversation) return
    setPauseBusy(true)
    setPauseError('')
    try {
      await clearWhatsAppScheduleReview(selectedConversation.id)
      setConversations((current) => current.map((conversation) => conversation.id === selectedConversation.id
        ? { ...conversation, automationPauseReason: undefined }
        : conversation))
    } catch (error) {
      setPauseError(error instanceof Error ? error.message : 'Não foi possível atualizar o aviso de agendamento.')
    } finally {
      setPauseBusy(false)
    }
  }

  async function connectWhatsAppAccount() {
    setConnectBusy(true)
    setConnectError('')
    setConnectNotice('')
    try {
      const result = await connectWhatsAppEvolution()
      setConnectQrCode(result.qrCode ?? '')
      setConnectNotice(result.qrCode
        ? 'Leia o QR Code no WhatsApp do celular: Aparelhos conectados → Conectar aparelho.'
        : result.state.toLowerCase() === 'open' ? 'WhatsApp conectado à Evolution API.' : 'Instância Evolution iniciada. Atualize o estado em alguns segundos.')
      setRefreshKey((value) => value + 1)
    } catch (error) {
      setConnectError(error instanceof Error ? error.message : 'Não foi possível concluir a conexão do WhatsApp.')
    } finally {
      setConnectBusy(false)
    }
  }

  async function registerOpenClawConnection() {
    setOpenClawRegisterBusy(true)
    setOpenClawSessionManuallyConfirmed(false)
    setOpenClawRegisterError('')
    setOpenClawRegisterNotice('')
    try {
      const registered = await registerOpenClawWhatsAppConnection()
      const items = await getWhatsAppConnections()
      setConnections(items)
      setConnectionsState('ready')
      setAutomationPhoneNumberId(registered.phoneNumberId)
      setOpenClawRegisterNotice('Pareamento registrado no DigiBusca. Confirme no terminal do OpenClaw que a sessão do WhatsApp permanece conectada.')
    } catch (error) {
      setOpenClawRegisterError(error instanceof Error ? error.message : 'Não foi possível registrar o pareamento do OpenClaw.')
    } finally {
      setOpenClawRegisterBusy(false)
    }
  }

  async function connectGoogleCalendar() {
    setGoogleCalendarBusy(true)
    setGoogleCalendarError('')
    setGoogleCalendarNotice('')
    try {
      const result = await startGoogleCalendarConnection()
      window.location.assign(result.authorizationUrl)
    } catch (error) {
      setGoogleCalendarError(error instanceof Error ? error.message : 'Não foi possível iniciar a conexão com o Google Agenda.')
      setGoogleCalendarBusy(false)
    }
  }

  async function saveGoogleCalendarClient() {
    setGoogleCalendarConfigBusy(true)
    setGoogleCalendarError('')
    setGoogleCalendarNotice('')
    try {
      await saveGoogleCalendarOAuthClient({ clientId: googleCalendarClientId, clientSecret: googleCalendarClientSecret })
      setGoogleCalendarClientId('')
      setGoogleCalendarClientSecret('')
      setGoogleCalendarConfigEditing(false)
      setGoogleCalendarStatus((current) => current ? { ...current, configured: true, oauthClientStored: true } : current)
      setGoogleCalendarNotice('Credenciais OAuth guardadas com segurança no Supabase Vault. Agora você pode conectar sua agenda.')
    } catch (error) {
      setGoogleCalendarError(error instanceof Error ? error.message : 'Não foi possível salvar as credenciais do Google Agenda.')
    } finally {
      setGoogleCalendarConfigBusy(false)
    }
  }

  async function disconnectGoogleCalendar() {
    setGoogleCalendarBusy(true)
    setGoogleCalendarError('')
    setGoogleCalendarNotice('')
    try {
      await disconnectGoogleCalendarConnection()
      setGoogleCalendarStatus((current) => current ? { ...current, connected: false, accountEmail: undefined, connectedAt: undefined } : current)
      setGoogleCalendarNotice('Google Agenda desconectado. Nenhum novo evento será criado pelo Cristhian.')
    } catch (error) {
      setGoogleCalendarError(error instanceof Error ? error.message : 'Não foi possível desconectar o Google Agenda.')
    } finally {
      setGoogleCalendarBusy(false)
    }
  }

  return (
    <section className="whatsapp-page">
      <header className="whatsapp-page-header">
        <div>
          <span className="eyebrow">ATENDIMENTO</span>
          <h1>WhatsApp Business</h1>
          <p>{evolutionIntegrationEnabled ? 'Conecte seu WhatsApp pela Evolution API ou pelo OpenClaw e acompanhe as conversas em um só lugar.' : 'O atendimento e a prospecção deste número usam exclusivamente o OpenClaw.'}</p>
        </div>
        <div className="whatsapp-header-actions">
          <span className={`whatsapp-connection-pill${evolutionConnectionReady ? ' is-ready' : ''}`}>
            <span aria-hidden="true" />
            {connectionsState === 'loading' ? 'Verificando conexão' : !evolutionIntegrationEnabled ? openClawRuntimeReady ? 'OpenClaw · sessão não verificada' : 'OpenClaw pendente' : evolutionConnectionReady ? 'Evolution conectada' : openClawRuntimeReady ? 'OpenClaw · sessão não verificada' : sendReady ? 'Evolution configurada' : 'Configuração pendente'}
          </span>
          <button className="icon-button whatsapp-refresh" type="button" onClick={() => { void loadStatus(); setRefreshKey((value) => value + 1) }} aria-label="Atualizar conexão e conversas" title="Atualizar conexão e conversas">
            <RefreshCw size={16} className={loadState === 'loading' ? 'is-spinning' : ''} />
          </button>
        </div>
      </header>

      {loadState === 'error' && (
        <div className="whatsapp-load-error" role="alert">
          Não foi possível consultar a conexão agora. Atualize para tentar novamente.
        </div>
      )}

      <nav className="whatsapp-tabs" role="tablist" aria-label="Seções do WhatsApp">
        <button type="button" role="tab" aria-selected={activeTab === 'inbox'} className={activeTab === 'inbox' ? 'active' : ''} onClick={() => setActiveTab('inbox')}>
          <Inbox size={16} /> Caixa de entrada
        </button>
        <button type="button" role="tab" aria-selected={activeTab === 'settings'} className={activeTab === 'settings' ? 'active' : ''} onClick={() => setActiveTab('settings')}>
          <ShieldCheck size={16} /> Conexão
        </button>
      </nav>

      {activeTab === 'inbox' ? (
        <div className="whatsapp-inbox-layout" role="tabpanel">
          <aside className="panel whatsapp-conversation-list" aria-label="Conversas">
            <div className="whatsapp-inbox-heading">
              <div>
                <span className="eyebrow">MENSAGENS</span>
                <h2>Conversas</h2>
              </div>
              <span className="whatsapp-message-count">{conversations.length}</span>
            </div>
            {humanPendingCount > 0 && (
              <p className="whatsapp-inbox-handoff-alert" role="status">
                {humanPendingCount === 1 ? '1 conversa precisa da sua resposta.' : `${humanPendingCount} conversas precisam da sua resposta.`}
              </p>
            )}
            {conversations.some((conversation) => conversation.automationPauseReason === 'schedule_review_required') && (
              <p className="whatsapp-inbox-scheduling-alert" role="status">
                {conversations.filter((conversation) => conversation.automationPauseReason === 'schedule_review_required').length === 1
                  ? '1 pedido de agenda precisa da sua conferência.'
                  : `${conversations.filter((conversation) => conversation.automationPauseReason === 'schedule_review_required').length} pedidos de agenda precisam da sua conferência.`}
              </p>
            )}
            <div className="whatsapp-inbox-controls">
              <label className="whatsapp-inbox-search">
                <Search size={15} aria-hidden="true" />
                <input
                  type="search"
                  aria-label="Buscar conversas"
                  value={conversationSearch}
                  onChange={(event) => setConversationSearch(event.target.value)}
                  placeholder="Nome, número ou mensagem"
                />
              </label>
              <div className="whatsapp-inbox-filters" role="group" aria-label="Filtrar conversas">
                {inboxFilters.map((filter) => (
                  <button
                    className={`whatsapp-inbox-filter${conversationFilter === filter.id ? ' is-active' : ''}`}
                    key={filter.id}
                    type="button"
                    aria-pressed={conversationFilter === filter.id}
                    onClick={() => setConversationFilter(filter.id)}
                  >
                    {filter.label}<span>{conversationFilterCounts[filter.id]}</span>
                  </button>
                ))}
              </div>
              {(normalizedConversationSearch || conversationFilter !== 'all') && nextConversationCursor && (
                <small className="whatsapp-inbox-search-note">Busca e filtros consideram as {conversations.length} conversas carregadas. Carregue mais para incluir as antigas.</small>
              )}
            </div>
            <div className="whatsapp-conversation-items" aria-live="polite">
              {inboxState === 'loading' && <p className="whatsapp-inline-state">Carregando conversas…</p>}
              {inboxState === 'error' && <p className="whatsapp-inline-state is-error" role="alert">{inboxError}</p>}
              {inboxState === 'ready' && conversations.length === 0 && (
                <div className="whatsapp-empty-list">
                  <Inbox size={21} />
                  <strong>Nenhuma conversa recebida</strong>
                  <span>As mensagens aparecerão aqui quando o webhook estiver conectado e chegar uma resposta.</span>
                </div>
              )}
              {inboxState === 'ready' && conversations.length > 0 && filteredConversations.length === 0 && (
                <div className="whatsapp-empty-list">
                  <Search size={21} />
                  <strong>Nenhuma conversa neste filtro</strong>
                  <span>Ajuste a busca ou escolha outro filtro para encontrar a conversa.</span>
                </div>
              )}
              {filteredConversations.map((conversation) => (
                <button
                  className={`whatsapp-conversation-item${conversation.id === selectedConversationId ? ' is-active' : ''}`}
                  key={conversation.id}
                  type="button"
                  onClick={() => setSelectedConversationId(conversation.id)}
                  aria-pressed={conversation.id === selectedConversationId}
                >
                  <span className="whatsapp-contact-avatar" aria-hidden="true">
                    {(conversation.linkedLeadContactName || conversation.contactName || conversation.contactWaId).slice(0, 1).toLocaleUpperCase('pt-BR')}
                  </span>
                  <span className="whatsapp-conversation-copy">
                    <span className="whatsapp-conversation-topline">
                      <strong>{conversation.linkedLeadContactName || conversation.contactName || conversation.contactWaId}</strong>
                      <time>{formatWhatsAppDate(conversation.lastMessageAt)}</time>
                    </span>
                    {conversation.linkedLeadId && <span className="whatsapp-conversation-crm">Empresa · {conversation.linkedLeadName || 'Lead vinculado'}</span>}
                    <span className="whatsapp-conversation-preview">{conversation.lastMessagePreview || 'Mensagem recebida'}</span>
                    {(conversation.automationPauseReason === 'handoff' || conversation.automationPauseReason === 'handoff_send_failed' || conversation.automationPauseReason === 'schedule_review_required') && (
                      <span className="whatsapp-conversation-handoff">
                        {conversation.automationPauseReason === 'schedule_review_required' ? 'Pedido de agenda' : conversation.automationPauseReason === 'handoff_send_failed' ? 'Falha de envio anterior' : 'Atendimento humano pendente'}
                      </span>
                    )}
                  </span>
                </button>
              ))}
              {olderConversationsError && <p className="whatsapp-inline-state is-error" role="alert">{olderConversationsError}</p>}
              {nextConversationCursor && (
                <button className="whatsapp-load-older" type="button" onClick={() => void loadOlderConversations()} disabled={loadingOlderConversations}>
                  {loadingOlderConversations ? 'Carregando conversas…' : 'Carregar conversas antigas'}
                </button>
              )}
            </div>
          </aside>

          <section className={`panel whatsapp-conversation-view${selectedConversation ? ' has-conversation' : ''}`} aria-label="Painel da conversa">
            {selectedConversation ? (
              <>
                <header className="whatsapp-thread-header">
                  <div className="whatsapp-contact-avatar" aria-hidden="true">
                    {(selectedConversation.linkedLeadContactName || selectedConversation.contactName || selectedConversation.contactWaId).slice(0, 1).toLocaleUpperCase('pt-BR')}
                  </div>
                  <div>
                    <h2>{selectedConversation.linkedLeadContactName || selectedConversation.contactName || selectedConversation.contactWaId}</h2>
                    <span>{selectedConversation.contactWaId}</span>
                    {selectedConversation.linkedLeadId && <small className="whatsapp-thread-crm">Empresa · {selectedConversation.linkedLeadName || 'Lead vinculado'}</small>}
                  </div>
                </header>
                <WhatsAppConversationLeadLink
                  key={selectedConversation.id}
                  conversation={selectedConversation}
                  onLinked={updateConversationLeadLink}
                  onOpenLead={onOpenLead}
                />
                <div className="whatsapp-thread-automation">
                  <span className={selectedConversation.automationPaused ? 'is-paused' : 'is-running'}>
                    {selectedConversation.automationOptedOut ? 'Pedido de parada registrado; automação bloqueada' : selectedConversation.automationPauseReason === 'schedule_review_required' ? 'Pedido de agenda para conferir; automação continua ativa' : selectedConversation.automationPauseReason === 'handoff_send_failed' ? 'Falha de envio anterior; automação pausada' : selectedConversation.automationPauseReason === 'handoff' ? 'Atendimento humano pendente; automação pausada' : selectedConversation.automationPaused ? 'Automação pausada nesta conversa' : 'Automação pode responder se estiver aprovada e ativa'}
                  </span>
                  {selectedConversation.automationPauseReason === 'schedule_review_required' && !selectedConversation.automationPaused ? (
                    <button className="secondary-button" type="button" onClick={() => void clearScheduleReview()} disabled={pauseBusy}>
                      <Check size={14} />
                      {pauseBusy ? 'Atualizando…' : 'Marcar como conferido'}
                    </button>
                  ) : (
                    <button className="secondary-button" type="button" onClick={() => void toggleConversationAutomation()} disabled={pauseBusy || selectedConversation.automationOptedOut === true}>
                      {selectedConversation.automationPaused ? <Play size={14} /> : <Pause size={14} />}
                      {pauseBusy ? 'Atualizando…' : selectedConversation.automationOptedOut ? 'Parada respeitada' : selectedConversation.automationPaused ? 'Retomar automação' : 'Assumir no WhatsApp'}
                    </button>
                  )}
                </div>
                {selectedConversation.automationPauseReason === 'schedule_review_required' && (
                  <p className="whatsapp-thread-note is-scheduling" role="status">O Cristhian continua atendendo e já pediu para conferir a agenda. Verifique a disponibilidade e confirme o horário no WhatsApp; depois marque este aviso como conferido.</p>
                )}
                {selectedConversation.automationPauseReason === 'handoff' && (
                  <p className="whatsapp-thread-note" role="status">A automação foi pausada para esta conversa. {selectedConversation.automationHandoffNote ? `Motivo: ${selectedConversation.automationHandoffNote}. ` : ''}Revise o histórico e responda manualmente pelo WhatsApp conectado; retome a automação quando estiver pronto.</p>
                )}
                {selectedConversation.automationPauseReason === 'handoff_send_failed' && (
                  <p className="whatsapp-thread-note" role="alert">Uma tentativa de envio anterior falhou. A automação permanece pausada; confira o WhatsApp conectado e responda por lá.</p>
                )}
                {pauseError && <p className="whatsapp-connect-state is-error" role="alert">{pauseError}</p>}
                <div className="whatsapp-thread-messages" aria-live="polite" ref={threadMessagesRef}>
                  {messagesState === 'loading' && <p className="whatsapp-inline-state">Carregando mensagens…</p>}
                  {messagesState === 'error' && <p className="whatsapp-inline-state is-error" role="alert">{messagesError}</p>}
                  {messagesState === 'ready' && messages.length === 0 && (
                    <p className="whatsapp-inline-state">Ainda não há mensagens nesta conversa.</p>
                  )}
                  {messages.map((message) => {
                    const latestStatus = message.statuses.at(-1)?.status
                    return (
                      <article className={`whatsapp-message-bubble is-${message.direction}`} key={message.id}>
                        <p>{getMessageFallback(message)}</p>
                        <footer>
                          <time>{formatWhatsAppDate(message.occurredAt)}</time>
                          {message.direction === 'outbound' && latestStatus && <span>{latestStatus}</span>}
                        </footer>
                      </article>
                    )
                  })}
                </div>
                <p className="whatsapp-thread-note">As mensagens atualizam automaticamente a cada 5 segundos enquanto a aba estiver aberta. “Assumir no WhatsApp” pausa o bot nesta conversa.</p>
              </>
            ) : (
              <div className="whatsapp-conversation-placeholder">
                <div className="whatsapp-placeholder-icon"><MessageCircle size={25} /></div>
                {conversationSearch || conversationFilter !== 'all' ? (
                  <>
                    <h2>Nenhuma conversa selecionada</h2>
                    <p>A busca ou o filtro atual não mostra uma conversa para abrir.</p>
                    <button className="text-button" type="button" onClick={() => { setConversationSearch(''); setConversationFilter('all') }}>
                      Limpar busca e filtros
                    </button>
                  </>
                ) : (
                  <>
                    <h2>Seu atendimento começa por aqui</h2>
                    <p>Quando o webhook estiver conectado e alguém responder, a conversa ficará disponível nesta tela.</p>
                    <button className="text-button" type="button" onClick={() => setActiveTab('settings')}>
                      Ver configuração <ArrowUpRight size={15} />
                    </button>
                  </>
                )}
              </div>
            )}
          </section>
        </div>
      ) : (
        <div className="whatsapp-settings-layout" role="tabpanel">
          <section className="panel whatsapp-settings-card">
            <div className="whatsapp-settings-heading">
              <div className="whatsapp-settings-icon"><MessageCircle size={20} /></div>
              <div>
                <span className="eyebrow">{evolutionIntegrationEnabled ? 'EVOLUTION API · WHATSAPP WEB' : 'OPENCLAW · WHATSAPP WEB'}</span>
                <h2>{evolutionIntegrationEnabled ? evolutionConnectionReady ? 'Evolution conectada' : 'Conectar pela Evolution' : 'OpenClaw exclusivo'}</h2>
                <p>{evolutionIntegrationEnabled ? 'A sessão é mantida pela Evolution API no servidor de WhatsApp conectado à sua conta DigiBusca.' : 'A sessão, o atendimento e a prospecção deste número são operados pelo OpenClaw. A Evolution não recebe nem envia mensagens.'}</p>
              </div>
            </div>

            {evolutionIntegrationEnabled ? <>
              <div className="whatsapp-setup-list" aria-live="polite">
                <SetupRow label="Evolution API configurada" configured={loadState === 'ready' && status?.evolutionConfigured === true} />
                <SetupRow label="Webhook local protegido" configured={loadState === 'ready' && status?.webhookConfigured === true} />
                <SetupRow label="Chave de serviço Supabase" configured={loadState === 'ready' && status?.persistenceConfigured === true} />
                <SetupRow label="Armazenamento de conexões" configured={loadState === 'ready' && status?.connectionStorageReady === true} />
              </div>

              <section className="whatsapp-embedded-signup" aria-labelledby="whatsapp-evolution-title">
              <div>
                <span className="eyebrow">PAREAMENTO PELO CELULAR</span>
                <h3 id="whatsapp-evolution-title">Conectar WhatsApp</h3>
                <p>No celular, abra WhatsApp → Aparelhos conectados → Conectar aparelho e leia o QR Code.</p>
              </div>
              <button
                className="secondary-button"
                type="button"
                onClick={() => void connectWhatsAppAccount()}
                disabled={status?.integrationEnabled !== true || !status?.evolutionConfigured || status?.connectionStorageReady !== true || connectBusy}
              >
                <QrCode size={15} />
                {connectBusy ? 'Preparando QR Code…' : evolutionConnectionReady ? 'Atualizar conexão' : 'Gerar QR Code'}
              </button>
              {loadState === 'ready' && status?.integrationEnabled === false && <p className="whatsapp-connect-state is-pending">Ative <code>WHATSAPP_INTEGRATION_ENABLED=true</code> em <code>backend/.env</code> para liberar as rotas de conexão. As automações continuam desligadas pelos runtimes separados.</p>}
              {loadState === 'ready' && status?.evolutionConfigured === false && <p className="whatsapp-connect-state is-pending">Configure <code>EVOLUTION_API_URL</code>, <code>EVOLUTION_API_KEY</code>, <code>EVOLUTION_WEBHOOK_SECRET</code> e <code>EVOLUTION_WEBHOOK_URL</code> em <code>backend/.env</code>.</p>}
              {status?.persistenceConfigured === false && <p className="whatsapp-connect-state is-pending">Configure <code>SUPABASE_SERVICE_ROLE_KEY</code> em <code>backend/.env</code> para salvar a conexão e as mensagens recebidas.</p>}
              {status?.persistenceConfigured === true && status.connectionStorageReady === false && <p className="whatsapp-connect-state is-pending">Aplique as migrations <code>20261027205127_whatsapp_webhook.sql</code> e <code>20261027205128_whatsapp_coexistence.sql</code> no Supabase antes do pareamento.</p>}
              {connectError && <p className="whatsapp-connect-state is-error" role="alert">{connectError}</p>}
              {connectNotice && <p className="whatsapp-connect-state is-ready" role="status">{connectNotice}</p>}
              {connectQrCode && <div className="whatsapp-evolution-qr"><img src={connectQrCode} alt="QR Code para conectar o WhatsApp" /><span>Aguarde a confirmação do pareamento nesta tela.</span></div>}
              {connectionsState === 'loading' && <p className="whatsapp-connect-state">Carregando estado da instância…</p>}
              {connectionsState === 'error' && <p className="whatsapp-connect-state is-error" role="alert">{connectionsError}</p>}
              {connectionsState === 'ready' && visibleWhatsAppConnections.length > 0 && (
                <ul className="whatsapp-connected-numbers" aria-label="Conexões WhatsApp">
                  {visibleWhatsAppConnections.map((connection) => (
                    <li key={connection.phoneNumberId}>
                      <span><strong>{connection.displayPhoneNumber || (connection.platformType === 'OPENCLAW_WEB' ? 'WhatsApp via OpenClaw' : connection.phoneNumberId)}</strong><small>{connection.platformType === 'OPENCLAW_WEB' ? 'OpenClaw · pareamento registrado' : 'Evolution API'} · {connection.connectionState || 'estado desconhecido'}</small></span>
                      <span className={`whatsapp-connected-badge${connection.connectionState?.toLowerCase() === 'open' ? '' : ' is-pending'}`}>{connection.platformType === 'OPENCLAW_WEB' ? 'Registrado' : connection.connectionState?.toLowerCase() === 'open' ? 'Conectado' : 'Aguardando conexão'}</span>
                    </li>
                  ))}
                </ul>
              )}
              </section>
            </> : <section className="whatsapp-embedded-signup" aria-labelledby="whatsapp-evolution-title">
              <div>
                <span className="eyebrow">CANAL DESATIVADO</span>
                <h3 id="whatsapp-evolution-title">Evolution desativada</h3>
                <p>O QR e o webhook da Evolution ficam bloqueados nesta instalação. Use o cartão do OpenClaw abaixo para conferir runtime, ponte, banco e registro do pareamento.</p>
              </div>
              {connectionsState === 'ready' && visibleWhatsAppConnections.length > 0 && (
                <ul className="whatsapp-connected-numbers" aria-label="Conexões WhatsApp">
                  {visibleWhatsAppConnections.map((connection) => (
                    <li key={connection.phoneNumberId}>
                      <span><strong>{connection.displayPhoneNumber || 'WhatsApp via OpenClaw'}</strong><small>OpenClaw · registro {connection.connectionState || 'pendente'}</small></span>
                      <span className={`whatsapp-connected-badge${status?.openClawSessionLiveVerified === true ? '' : ' is-pending'}`}>{status?.openClawSessionLiveVerified === true ? 'Conectado' : 'Sessão não verificada'}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>}

            <section className="whatsapp-embedded-signup" aria-labelledby="whatsapp-openclaw-title">
              <div>
                <span className="eyebrow">OPENCLAW · WHATSAPP WEB</span>
                <h3 id="whatsapp-openclaw-title">{openClawConnectionRegistered ? 'Sessão do OpenClaw' : 'Registrar pareamento feito na VPS'}</h3>
                <p>{openClawConnectionRegistered ? 'O número está associado ao DigiBusca. Confirme o estado conectado no canal WhatsApp do OpenClaw.' : 'Faça o pareamento pelo QR no terminal do OpenClaw. Depois, registre aqui para associar essa sessão à conta DigiBusca.'}</p>
              </div>
              <div className="whatsapp-setup-list" aria-live="polite">
                <SetupRow label="Runtime do OpenClaw" configured={status?.openClawRuntimeEnabled === true} />
                <SetupRow label="MCP privado" configured={status?.openClawMcpConfigured === true} />
                <SetupRow label="Ponte protegida" configured={status?.openClawBridgeConfigured === true} />
                <SetupRow label="Gateway acessível" configured={status?.openClawGatewayReady === true} />
                <SetupRow label="Pareamento registrado no DigiBusca" configured={openClawConnectionRegistered} />
                <SetupRow label="Sessão ativa do WhatsApp Web" configured={status?.openClawSessionLiveVerified === true} pendingLabel="Não verificada" readyLabel="Ativa" />
                <SetupRow label="Despacho automático da fila" configured={status?.openClawProspectingDispatcherConfigured === true} />
                <SetupRow label="Banco e permissões do OpenClaw" configured={status?.openClawStorageReady === true} />
              </div>
              <label className="whatsapp-check-row">
                <input
                  type="checkbox"
                  checked={openClawSessionManuallyConfirmed}
                  disabled={!openClawConnectionRegistered || status?.openClawGatewayReady !== true}
                  onChange={(event) => setOpenClawSessionManuallyConfirmed(event.target.checked)}
                />
                <span>Conferi agora no OpenClaw que a sessão do WhatsApp Web está conectada. O DigiBusca não monitora essa sessão continuamente.</span>
              </label>
              <button
                className="secondary-button"
                type="button"
                onClick={() => void registerOpenClawConnection()}
                disabled={openClawRegisterBusy || status?.openClawRuntimeEnabled !== true || status.openClawMcpConfigured !== true || status.openClawBridgeConfigured !== true || status.openClawStorageReady !== true}
              >
                <Check size={15} />
                {openClawRegisterBusy ? 'Registrando…' : openClawConnectionRegistered ? 'Atualizar registro' : 'Já pareei o QR · registrar sessão'}
              </button>
              {openClawRegisterError && <p className="whatsapp-connect-state is-error" role="alert">{openClawRegisterError}</p>}
              {openClawRegisterNotice && <p className="whatsapp-connect-state is-ready" role="status">{openClawRegisterNotice}</p>}
              {openClawConnectionRegistered && !openClawRegisterNotice && <p className="whatsapp-connect-state is-pending" role="status">O DigiBusca confirma que o Gateway e o pareamento estão registrados. A sessão ativa do WhatsApp Web ainda não é verificada automaticamente; confira o canal no OpenClaw antes de operar a fila.</p>}
            </section>

            <section className="whatsapp-embedded-signup whatsapp-calendar-panel" aria-labelledby="google-calendar-title">
              <div className="whatsapp-calendar-heading">
                <div className="whatsapp-settings-icon"><CalendarDays size={20} /></div>
                <div>
                  <span className="eyebrow">AGENDA · REUNIÕES</span>
                  <h3 id="google-calendar-title">Google Agenda e Meet</h3>
                  <p>O Cristhian consulta sua disponibilidade e, depois da confirmação do cliente, salva a reunião na agenda e cria o link do Meet.</p>
                </div>
              </div>
              <div className="whatsapp-calendar-status" aria-live="polite">
                <span className={`whatsapp-connected-badge${googleCalendarStatus?.connected ? '' : ' is-pending'}`}>
                  {googleCalendarState === 'loading' ? 'Verificando conexão…' : googleCalendarStatus?.connected ? 'Conectado' : 'Não conectado'}
                </span>
                {googleCalendarStatus?.connected && googleCalendarStatus.accountEmail && <strong>{googleCalendarStatus.accountEmail}</strong>}
              </div>
              <div className="whatsapp-calendar-actions">
                {googleCalendarStatus?.connected ? (
                  <button className="secondary-button" type="button" onClick={() => void disconnectGoogleCalendar()} disabled={googleCalendarBusy}>
                    <CalendarDays size={15} />
                    {googleCalendarBusy ? 'Desconectando…' : 'Desconectar Google Agenda'}
                  </button>
                ) : (
                  <button className="secondary-button" type="button" onClick={() => void connectGoogleCalendar()} disabled={googleCalendarBusy || googleCalendarState === 'loading' || googleCalendarStatus?.configured !== true || googleCalendarStatus.storageReady !== true}>
                    <CalendarDays size={15} />
                    {googleCalendarBusy ? 'Abrindo autorização…' : 'Conectar Google Agenda'}
                  </button>
                )}
                {googleCalendarStatus?.oauthClientStored && !googleCalendarConfigEditing && (
                  <button className="secondary-button" type="button" onClick={() => setGoogleCalendarConfigEditing(true)} disabled={googleCalendarBusy || googleCalendarConfigBusy}>
                    <ShieldCheck size={15} />
                    Alterar credenciais OAuth
                  </button>
                )}
              </div>
              {googleCalendarState === 'loading' && <p className="whatsapp-connect-state">Verificando a integração no backend…</p>}
              {googleCalendarState === 'error' && !googleCalendarError && <p className="whatsapp-connect-state is-error" role="alert">Não foi possível verificar a conexão. Atualize o status para tentar novamente.</p>}
              {(googleCalendarStatus?.configured === false || googleCalendarConfigEditing) && googleCalendarStatus?.storageReady === true && (
                <div className="whatsapp-calendar-oauth-form">
                  <p>Configure o cliente OAuth Web do Google Cloud para guardar as credenciais protegidas no Supabase Vault. Habilite a Google Calendar API e use este URI de redirecionamento:</p>
                  <code>https://whatsapp-api.digiuptech.com.br/api/integrations/google-calendar/callback</code>
                  <label className="whatsapp-form-field" htmlFor="google-calendar-client-id">Client ID
                    <input id="google-calendar-client-id" type="text" autoComplete="off" spellCheck={false} maxLength={512} value={googleCalendarClientId} onChange={(event) => setGoogleCalendarClientId(event.target.value)} placeholder="...apps.googleusercontent.com" />
                  </label>
                  <label className="whatsapp-form-field" htmlFor="google-calendar-client-secret">Client Secret
                    <input id="google-calendar-client-secret" type="password" autoComplete="new-password" maxLength={4096} value={googleCalendarClientSecret} onChange={(event) => setGoogleCalendarClientSecret(event.target.value)} placeholder="Cole o Client Secret do OAuth Web" />
                  </label>
                  <button className="secondary-button" type="button" onClick={() => void saveGoogleCalendarClient()} disabled={googleCalendarConfigBusy || !googleCalendarClientId.trim() || !googleCalendarClientSecret.trim()}>
                    <ShieldCheck size={15} />
                    {googleCalendarConfigBusy ? 'Guardando credenciais…' : googleCalendarConfigEditing ? 'Atualizar credenciais OAuth' : 'Salvar credenciais OAuth'}
                  </button>
                  {googleCalendarConfigEditing && <button className="secondary-button" type="button" onClick={() => { setGoogleCalendarConfigEditing(false); setGoogleCalendarClientId(''); setGoogleCalendarClientSecret('') }} disabled={googleCalendarConfigBusy}>Cancelar</button>}
                </div>
              )}
              {googleCalendarStatus?.storageReady === false && (
                <p className="whatsapp-connect-state is-pending">A migration <code>20261124164658_google_calendar_meet_integration.sql</code> ainda precisa ser aplicada no Supabase para guardar a conexão com segurança.</p>
              )}
              {googleCalendarStatus?.connected && <p className="whatsapp-connect-state is-ready"><Video size={15} /> Eventos novos recebem um link do Meet. O Cristhian não confirma horário ocupado nem cria reunião antes do aceite do cliente.</p>}
              {googleCalendarError && <p className="whatsapp-connect-state is-error" role="alert">{googleCalendarError}</p>}
              {googleCalendarNotice && <p className="whatsapp-connect-state is-ready" role="status">{googleCalendarNotice}</p>}
            </section>

            <section className="whatsapp-automation-panel" aria-labelledby="whatsapp-automation-title">
              <div className="whatsapp-automation-heading">
                <div>
                  <span className="eyebrow">ATENDIMENTO POR ETAPAS</span>
                  <h3 id="whatsapp-automation-title">Respostas automáticas</h3>
                  <p>O bot só responde depois de uma mensagem recebida. Ele não inicia prospecção nem dispara a saudação de abertura.</p>
                </div>
                <span className={`whatsapp-automation-pill${automationPersistedEnabled ? ' is-on' : ''}`}>
                  {automationPersistedEnabled ? (automationForm.automationEnabled ? 'Ativada' : 'Ativa até salvar') : automationForm.automationEnabled ? 'Ativação pendente' : 'Desativada'}
                </span>
              </div>

              {visibleWhatsAppConnections.length > 1 && (
                <label className="whatsapp-form-field">
                  <span>Número WhatsApp</span>
                  <AppSelect
                    value={automationPhoneNumberId}
                    onValueChange={setAutomationPhoneNumberId}
                    ariaLabel="Número WhatsApp para respostas automáticas"
                    options={visibleWhatsAppConnections.map((connection) => ({
                      value: connection.phoneNumberId,
                      label: connection.displayPhoneNumber || connection.phoneNumberId,
                    }))}
                  />
                </label>
              )}
              {visibleWhatsAppConnections.length === 0 && <p className="whatsapp-connect-state is-pending">Registre um número WhatsApp do OpenClaw antes de configurar as respostas automáticas.</p>}
              {((automationForm.responseMode === 'openclaw' && status?.openClawStorageReady === false) || (automationForm.responseMode !== 'openclaw' && status?.automationStorageReady === false)) && (
                automationForm.responseMode === 'openclaw'
                  ? <p className="whatsapp-connect-state is-pending">A verificação do banco ou das permissões do OpenClaw falhou. Confira a estrutura do runtime OpenClaw, a revisão de contatos e o acesso do serviço às colunas necessárias.</p>
                  : <p className="whatsapp-connect-state is-pending">A estrutura de atendimento ainda não está completa no Supabase. Aplique as migrations de WhatsApp até <code>20261128190904_remove_legacy_ai_providers.sql</code> antes de salvar.</p>
              )}
              {automationState === 'loading' && <p className="whatsapp-connect-state">Carregando configuração…</p>}

              {automationState === 'ready' && !automationProfileSaved && (
                <p className="whatsapp-connect-state is-pending">Rascunho inicial baseado no site público da DigiUP. Ele não inclui preços; revise os fatos e a rota humana antes de aprovar. As aprovações deste rascunho começam desligadas.</p>
              )}

              <div className="whatsapp-automation-fields">
                <label className="whatsapp-form-field is-wide">
                  <span>Como o bot deve operar</span>
                  <AppSelect
                    value={automationForm.responseMode}
                    ariaLabel="Como o bot deve operar"
                    onValueChange={(value) => {
                      const responseMode = value as WhatsAppAutomationProfileInput['responseMode']
                      setAutomationForm((current) => ({ ...current, responseMode, contentApproved: false, automationEnabled: false }))
                    }}
                    options={[
                      { value: 'openclaw', label: 'OpenClaw · Cristhian principal no WhatsApp Web' },
                      { value: 'handoff_only', label: 'Somente atendimento humano' },
                    ]}
                  />
                  <small>{automationForm.responseMode === 'openclaw'
                    ? 'O OpenClaw atende pelo WhatsApp Web e sincroniza as mensagens com o DigiBusca. A ativação exige o número pareado, o MCP e a ponte privada prontos.'
                    : 'O sistema registra as conversas e pedidos de atendimento, sem gerar ou enviar respostas automáticas.'}</small>
                  {automationForm.responseMode === 'openclaw' && (
                    <small className="whatsapp-connect-state is-pending">
                      Estado: runtime {status?.openClawRuntimeEnabled ? 'habilitado' : 'desligado'} · MCP {status?.openClawMcpConfigured ? 'configurado' : 'pendente'} · ponte {status?.openClawBridgeConfigured ? 'configurada' : 'pendente'} · Gateway {status?.openClawGatewayReady ? 'acessível' : 'indisponível'} · banco {status?.openClawStorageReady ? 'pronto' : 'estrutura ou permissões pendentes'} · pareamento {openClawConnectionRegistered ? 'registrado' : 'pendente'}.
                    </small>
                  )}
                </label>
                <label className="whatsapp-form-field">
                  <span>Nome do negócio</span>
                  <input value={automationForm.businessName} maxLength={120} onChange={(event) => updateAutomationContent('businessName', event.target.value)} placeholder="Nome que a pessoa reconhece" />
                </label>
                <label className="whatsapp-form-field">
                  <span>Como o atendente se apresenta</span>
                  <input value={automationForm.senderIdentity} maxLength={120} onChange={(event) => updateAutomationContent('senderIdentity', event.target.value)} placeholder="Ex.: Cristhian, agente de atendimento da DigiUP" />
                </label>
                <label className="whatsapp-form-field is-wide">
                  <span>Serviço e problema que resolve</span>
                  <textarea value={automationForm.serviceSummary} maxLength={1500} rows={3} onChange={(event) => updateAutomationContent('serviceSummary', event.target.value)} placeholder="Descreva a oferta em termos que podem ser repetidos ao lead." />
                </label>
                <label className="whatsapp-form-field is-wide">
                  <span>Fatos e condições comerciais aprovados</span>
                  <textarea value={automationForm.approvedFacts} maxLength={2000} rows={3} onChange={(event) => updateAutomationContent('approvedFacts', event.target.value)} placeholder="Inclua somente escopo, preço, prazo e condições que o bot pode afirmar." />
                </label>
                <label className="whatsapp-form-field is-wide">
                  <span>Contato ou rota de atendimento humano</span>
                  <input value={automationForm.escalationContact} maxLength={180} onChange={(event) => updateAutomationContent('escalationContact', event.target.value)} placeholder="Telefone, e-mail ou instrução de transferência" />
                </label>
              </div>

              <div className="whatsapp-automation-approvals">
                <label className="whatsapp-check-row">
                  <input type="checkbox" checked={automationForm.channelApproved} onChange={(event) => setAutomationForm((current) => ({ ...current, channelApproved: event.target.checked, automationEnabled: event.target.checked && current.contentApproved ? current.automationEnabled : false }))} />
                  <span>Autorizo respostas automáticas neste número, somente após a pessoa nos escrever.</span>
                </label>
                <label className="whatsapp-check-row">
                  <input type="checkbox" checked={automationForm.contentApproved} onChange={(event) => setAutomationForm((current) => ({ ...current, contentApproved: event.target.checked, automationEnabled: event.target.checked && current.channelApproved ? current.automationEnabled : false }))} />
                  <span>{automationForm.responseMode === 'openclaw'
                    ? 'Aprovo o uso do OpenClaw como agente deste número e a sincronização das mensagens com o DigiBusca.'
                    : 'Aprovo a pausa da automação e o encaminhamento interno para atendimento humano.'}</span>
                </label>
                <label className="whatsapp-check-row is-enable">
                  <input
                    type="checkbox"
                    checked={automationForm.automationEnabled}
                    disabled={!selectedAutomationRuntimeEnabled || !automationForm.channelApproved || !automationForm.contentApproved || (automationForm.responseMode === 'openclaw' && !automationForm.automationEnabled && !openClawSessionCanActivate) || (automationForm.responseMode === 'openclaw' && (!status?.openClawMcpConfigured || !status?.openClawBridgeConfigured || !status?.openClawGatewayReady || !status?.openClawStorageReady || !openClawConnectionRegistered))}
                    onChange={(event) => setAutomationForm((current) => ({ ...current, automationEnabled: event.target.checked }))}
                  />
                  <span>Ativar respostas automáticas após salvar as aprovações.</span>
                </label>
              </div>
              {automationPersistedEnabled && automationPersistedResponseMode !== automationForm.responseMode && (
                <p className="whatsapp-connect-state is-pending" role="alert">
                  A mudança de modo está somente no rascunho. Salvar pausa as respostas e exige nova aprovação do conteúdo.
                </p>
              )}
              <p className="whatsapp-automation-privacy">{automationForm.responseMode === 'openclaw'
                ? 'O OpenClaw atende pelo WhatsApp Web. O DigiBusca aplica aprovações, registra consentimento e descadastro, e mantém o histórico e a fila sincronizados.'
                : 'Neste modo, não há respostas automáticas. As conversas ficam disponíveis para atendimento humano no WhatsApp conectado.'}</p>
              {automationError && <p className="whatsapp-connect-state is-error" role="alert">{automationError}</p>}
              {automationNotice && <p className="whatsapp-connect-state is-ready" role="status">{automationNotice}</p>}
              <div className="whatsapp-automation-actions">
                <button className="secondary-button" type="button" onClick={() => void saveAutomationSettings()} disabled={automationBusy || !automationPhoneNumberId || automationState === 'loading' || status?.automationStorageReady !== true || (automationForm.automationEnabled && (!selectedAutomationRuntimeEnabled || !automationForm.channelApproved || !automationForm.contentApproved || !automationForm.businessName.trim() || !automationForm.senderIdentity.trim() || !automationForm.serviceSummary.trim() || !automationForm.escalationContact.trim() || (automationForm.responseMode === 'openclaw' && (!openClawSessionCanActivate && !automationPersistedEnabled || !status?.openClawMcpConfigured || !status?.openClawBridgeConfigured || !status?.openClawGatewayReady || !status?.openClawStorageReady || !openClawConnectionRegistered))))}>
                  <ShieldCheck size={15} />
                  {automationBusy ? 'Salvando…' : 'Salvar regras'}
                </button>
              </div>
            </section>

            <div className="whatsapp-settings-actions">
              <button className="secondary-button" type="button" onClick={() => { void loadStatus(); setRefreshKey((value) => value + 1) }}>
                <RefreshCw size={15} /> Atualizar status
              </button>
            </div>
          </section>

        </div>
      )}
    </section>
  )
}
