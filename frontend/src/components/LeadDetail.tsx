import { AlertTriangle, ArrowLeft, Bookmark, CheckCircle2, ExternalLink, History, LoaderCircle, MessageCircle, Phone } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { localDateKey } from '../lib/dates'
import { conversationStages } from '../../../backend/src/contracts/aiOutreach'
import { awaitingReplyNextAction } from '../../../backend/src/contracts/lead'
import { createApproachMessage } from '../lib/approachMessage'
import { hasContactPhone } from '../lib/phone'
import { createLeadInteraction, getLeadInteractions, getSiteHealth, type SiteHealthResult } from '../services/leadsService'
import { CurrencyInput, currencyCentsToNumber } from './CurrencyInput'
import { AppSelect } from './AppSelect'
import { DatePicker } from './DatePicker'
import { SaleServiceField } from './SaleServiceField'
import { AiOutreachAssistant } from './AiOutreachAssistant'
import { getWhatsAppLeadTimeline, type WhatsAppLeadTimelineItem } from '../services/whatsappService'
import type { Lead, LeadStatus, LeadUpdate } from '../types'
import { interactionChannels, type InteractionChannel, type LeadInteraction } from '../types/interactions'
import type { CreateSaleInput } from '../types/sales'
import './LeadDetail.css'

type LeadDetailProps = {
  lead: Lead
  isSaved: boolean
  onBack: () => void
  onToggleSave: () => Promise<void>
  onUpdateLead: (changes: LeadUpdate) => Promise<void>
  onRegisterSale: (input: Omit<CreateSaleInput, 'businessName' | 'leadId'>) => Promise<void>
  onOpenProspecting: (draftMessage: string) => Promise<void>
}

const leadStatuses: LeadStatus[] = [
  'Novo',
  'Contatado',
  'Respondeu',
  'Proposta',
  'Ganhou',
  'Perdeu',
]

function formatRetrievedAt(value: string) {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value))
}

function getToday() {
  return localDateKey()
}

function toDateTimeLocal(value?: string) {
  if (!value) return ''
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return ''
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

function formatInteractionDate(value: string) {
  return new Intl.DateTimeFormat('pt-BR', { dateStyle: 'medium' }).format(
    new Date(`${value}T12:00:00`),
  )
}

function formatWhatsAppTimelineDate(value: string) {
  return new Intl.DateTimeFormat('pt-BR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
}

export function LeadDetail({
  lead,
  isSaved,
  onBack,
  onToggleSave,
  onUpdateLead,
  onRegisterSale,
  onOpenProspecting,
}: LeadDetailProps) {
  const [message, setMessage] = useState(lead.draftMessage ?? createApproachMessage(lead))
  const [status, setStatus] = useState<LeadStatus>(lead.status)
  const [conversationStage, setConversationStage] = useState(lead.conversationStage ?? 'Abertura')
  const [contactName, setContactName] = useState(lead.contactName ?? '')
  const [nextAction, setNextAction] = useState(lead.nextAction ?? '')
  const [whatsappConsentStatus, setWhatsappConsentStatus] = useState<NonNullable<Lead['whatsappConsentStatus']>>(lead.whatsappConsentStatus ?? 'unknown')
  const [whatsappConsentSource, setWhatsappConsentSource] = useState(lead.whatsappConsentSource ?? '')
  const [whatsappConsentAt, setWhatsappConsentAt] = useState(toDateTimeLocal(lead.whatsappConsentAt))
  const [notes, setNotes] = useState(lead.notes ?? '')
  const [nextFollowUp, setNextFollowUp] = useState(lead.nextFollowUp ?? '')
  const [isSaving, setIsSaving] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [saleService, setSaleService] = useState('')
  const [saleAmount, setSaleAmount] = useState('')
  const [saleDate, setSaleDate] = useState(localDateKey())
  const [saleFeedback, setSaleFeedback] = useState('')
  const [isRegisteringSale, setIsRegisteringSale] = useState(false)
  const [interactions, setInteractions] = useState<LeadInteraction[]>([])
  const [interactionStatus, setInteractionStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const [interactionAttempt, setInteractionAttempt] = useState(0)
  const [whatsappTimeline, setWhatsappTimeline] = useState<WhatsAppLeadTimelineItem[]>([])
  const [whatsappTimelineStatus, setWhatsappTimelineStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const [whatsappTimelineAttempt, setWhatsappTimelineAttempt] = useState(0)
  const [interactionChannel, setInteractionChannel] = useState<InteractionChannel>('WhatsApp')
  const [interactionDate, setInteractionDate] = useState(getToday())
  const [interactionNotes, setInteractionNotes] = useState('')
  const [interactionOutcome, setInteractionOutcome] = useState('')
  const [interactionFeedback, setInteractionFeedback] = useState('')
  const [isRegisteringInteraction, setIsRegisteringInteraction] = useState(false)
  const [siteHealth, setSiteHealth] = useState<SiteHealthResult | undefined>()
  const [siteHealthStatus, setSiteHealthStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const hasPhone = hasContactPhone(lead.phone)

  useEffect(() => {
    if (!isSaved) {
      setInteractions([])
      setInteractionStatus('idle')
      return
    }

    let active = true
    setInteractionStatus('loading')
    void getLeadInteractions(lead.id)
      .then((items) => {
        if (!active) return
        setInteractions(items)
        setInteractionStatus('ready')
      })
      .catch(() => {
        if (active) setInteractionStatus('error')
      })

    return () => {
      active = false
    }
  }, [interactionAttempt, isSaved, lead.id])

  useEffect(() => {
    if (!isSaved) {
      setWhatsappTimeline([])
      setWhatsappTimelineStatus('idle')
      return
    }
    let active = true
    setWhatsappTimelineStatus('loading')
    void getWhatsAppLeadTimeline(lead.id)
      .then((items) => {
        if (!active) return
        setWhatsappTimeline(items)
        setWhatsappTimelineStatus('ready')
      })
      .catch(() => {
        if (active) setWhatsappTimelineStatus('error')
      })
    return () => { active = false }
  }, [isSaved, lead.id, whatsappTimelineAttempt])

  useEffect(() => {
    if (!lead.website) {
      setSiteHealth(undefined)
      setSiteHealthStatus('idle')
      return
    }

    let active = true
    setSiteHealth(undefined)
    setSiteHealthStatus('loading')
    void getSiteHealth(lead.website)
      .then((result) => {
        if (!active) return
        setSiteHealth(result)
        setSiteHealthStatus('ready')
      })
      .catch(() => {
        if (active) setSiteHealthStatus('error')
      })

    return () => {
      active = false
    }
  }, [lead.website])

  async function handleToggleSave() {
    setIsSaving(true)
    try {
      await onToggleSave()
    } catch {
      setFeedback('Não foi possível alterar o lead salvo. Tente novamente.')
    } finally {
      setIsSaving(false)
    }
  }

  async function handleSaveChanges() {
    setIsSaving(true)
    setFeedback('')

    if (whatsappConsentStatus === 'opted_in' && (!whatsappConsentSource.trim() || !whatsappConsentAt || !Number.isFinite(new Date(whatsappConsentAt).getTime()))) {
      setFeedback('Para registrar a autorização, informe onde e quando ela foi obtida.')
      setIsSaving(false)
      return false
    }

    try {
      await onUpdateLead({
        status,
        notes,
        nextFollowUp,
        draftMessage: message,
        conversationStage, contactName, nextAction,
        whatsappConsentStatus,
        whatsappConsentSource: whatsappConsentStatus === 'opted_in' ? whatsappConsentSource.trim() : '',
        whatsappConsentAt: whatsappConsentStatus === 'opted_in' ? new Date(whatsappConsentAt).toISOString() : '',
      })
      setFeedback('Alterações salvas.')
      return true
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : 'Não foi possível salvar as alterações.')
      return false
    } finally {
      setIsSaving(false)
    }
  }

  async function handleOpenProspecting() {
    setIsSaving(true)
    setFeedback('')
    try {
      await onOpenProspecting(message)
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : 'Não foi possível salvar a mensagem e abrir a fila.')
    } finally {
      setIsSaving(false)
    }
  }

  function markAwaitingReply() {
    setNextFollowUp('')
    setNextAction(awaitingReplyNextAction)
  }

  function handleConsentStatusChange(nextStatus: NonNullable<Lead['whatsappConsentStatus']>) {
    setWhatsappConsentStatus(nextStatus)
    if (nextStatus !== 'opted_in' || whatsappConsentStatus !== 'opted_in') {
      setWhatsappConsentSource('')
      setWhatsappConsentAt('')
    }
  }

  async function handleRegisterSale() {
    const amount = currencyCentsToNumber(saleAmount)
    setSaleFeedback('')

    if (!saleService.trim() || !Number.isFinite(amount) || amount < 0 || !saleDate) {
      setSaleFeedback('Informe serviço, valor e data da venda.')
      return
    }

    setIsRegisteringSale(true)
    try {
      await onRegisterSale({ service: saleService, amount, soldAt: saleDate })
      setSaleService('')
      setSaleAmount('')
      setSaleFeedback('Venda registrada no Financeiro.')
    } catch (error) {
      setSaleFeedback(
        error instanceof Error ? error.message : 'Não foi possível registrar a venda.',
      )
    } finally {
      setIsRegisteringSale(false)
    }
  }

  async function handleRegisterInteraction(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setInteractionFeedback('')

    if (!interactionNotes.trim() || !interactionDate) {
      setInteractionFeedback('Informe a data e o resumo da interação.')
      return
    }

    setIsRegisteringInteraction(true)
    try {
      const interaction = await createLeadInteraction(lead.id, {
        channel: interactionChannel,
        occurredAt: interactionDate,
        notes: interactionNotes,
        outcome: interactionOutcome,
      })
      setInteractions((current) => [interaction, ...current].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt) || b.createdAt.localeCompare(a.createdAt)))
      setInteractionNotes('')
      setInteractionOutcome('')
      setInteractionFeedback('Interação registrada.')
    } catch (error) {
      setInteractionFeedback(
        error instanceof Error ? error.message : 'Não foi possível registrar a interação.',
      )
    } finally {
      setIsRegisteringInteraction(false)
    }
  }

  const whatsappMessageIds = new Set(whatsappTimeline.map((message) => message.providerMessageId))
  const latestWhatsAppMessage = whatsappTimeline[0]
  const latestInboundReply = latestWhatsAppMessage?.direction === 'inbound' && !latestWhatsAppMessage.isPlaceholder
    ? latestWhatsAppMessage.body?.trim().slice(0, 2_000) || undefined
    : undefined
  const timelineEntries = [
    ...interactions
      .filter((interaction) => !interaction.whatsappMessageId || !whatsappMessageIds.has(interaction.whatsappMessageId))
      .map((interaction) => ({ kind: 'interaction' as const, timestamp: new Date(`${interaction.occurredAt}T12:00:00`).getTime(), interaction })),
    ...whatsappTimeline.map((message) => ({ kind: 'whatsapp' as const, timestamp: new Date(message.occurredAt).getTime(), message })),
  ].sort((left, right) => right.timestamp - left.timestamp)

  return (
    <section className="detail-view">
      <button className="back-button" type="button" onClick={onBack}>
        <ArrowLeft size={16} /> Voltar
      </button>
      <div className="detail-header">
        <div>
          <span className="opportunity-pill">{lead.opportunity}</span>
          <h1>{lead.name}</h1>
          <p>
            {lead.category} · {lead.address}
          </p>
        </div>
        <div className="score-large">
          <strong>{lead.score}%</strong>
          <span>oportunidade</span>
        </div>
      </div>
      <div className="detail-toolbar">
        <button
          className={`secondary-button${isSaved ? ' saved' : ''}`}
          type="button"
          onClick={() => void handleToggleSave()}
          disabled={isSaving}
        >
          <Bookmark size={16} fill={isSaved ? 'currentColor' : 'none'} />
          {isSaving ? 'Salvando...' : isSaved ? 'Lead salvo' : 'Salvar lead'}
        </button>
      </div>
      <div className="detail-grid">
        <div className="detail-main">
          <div className="panel">
            <span className="eyebrow">Diagnóstico</span>
            <h2>Uma oportunidade clara de abordagem</h2>
            <p>{lead.diagnosis}</p>
          </div>
          <div className="panel">
            <div className="approach-heading">
              <span className="eyebrow">Abordagem sugerida</span>
              <AiOutreachAssistant lead={lead} currentStage={conversationStage} latestInboundReply={latestInboundReply} onUseMessage={(text, stage) => { setMessage(text); setConversationStage(stage) }} />
            </div>
            <textarea
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              aria-label="Mensagem de abordagem"
            />
            <div className="panel-actions">
              <button className="primary-button" type="button" onClick={() => void handleOpenProspecting()} disabled={!hasPhone || isSaving} title={!hasPhone ? 'Este perfil não tem telefone público disponível.' : 'Salve a mensagem e abra a fila da Evolution API.'}>
                <MessageCircle size={17} /> {isSaving ? 'Salvando…' : hasPhone ? 'Abrir fila WhatsApp' : 'WhatsApp indisponível'}
              </button>
              <button
                className="secondary-button"
                type="button"
                onClick={() => void handleSaveChanges()}
                disabled={isSaving}
              >
                {isSaving ? 'Salvando...' : 'Salvar mensagem e acompanhamento'}
              </button>
            </div>
          </div>
          <div className="panel whatsapp-consent-panel">
            <span className="eyebrow">PERMISSÃO DE CONTATO</span>
            <h2>Consentimento para WhatsApp</h2>
            <p>Leads retornados pela busca DigiBusca já recebem a origem de autorização. Se o contato pedir para parar, marque o descadastro para bloquear novos envios.</p>
            {!isSaved && (
              <div className="consent-save-prompt">
                <span>Salve este lead antes de registrar a autorização.</span>
                <button className="secondary-button" type="button" onClick={() => void handleToggleSave()} disabled={isSaving}>
                  {isSaving ? 'Salvando…' : 'Salvar lead'}
                </button>
              </div>
            )}
            <label className="detail-field">
              <span>Status do consentimento</span>
              <AppSelect
                value={whatsappConsentStatus}
                onValueChange={(value) => handleConsentStatusChange(value as NonNullable<Lead['whatsappConsentStatus']>)}
                ariaLabel="Status do consentimento para WhatsApp"
                disabled={!isSaved}
                options={[
                  { value: 'unknown', label: 'Não registrado' },
                  { value: 'opted_in', label: 'Autorizou contato' },
                  { value: 'opted_out', label: 'Pediu para não contatar' },
                ]}
              />
            </label>
            {whatsappConsentStatus === 'opted_in' && (
              <div className="detail-form-grid">
                <label className="detail-field">
                  <span>Onde a autorização foi obtida?</span>
                  <input value={whatsappConsentSource} maxLength={250} onChange={(event) => setWhatsappConsentSource(event.target.value)} placeholder="Ex.: formulário do site, evento ou indicação" disabled={!isSaved} />
                </label>
                <label className="detail-field">
                  <span>Quando foi obtida?</span>
                  <input type="datetime-local" value={whatsappConsentAt} onChange={(event) => setWhatsappConsentAt(event.target.value)} disabled={!isSaved} />
                </label>
              </div>
            )}
            {isSaved && (
              <div className="panel-actions">
                <button className="secondary-button" type="button" onClick={() => void handleSaveChanges()} disabled={isSaving}>
                  {isSaving ? 'Salvando…' : 'Salvar consentimento'}
                </button>
                {feedback && <span className="save-feedback" role="status">{feedback}</span>}
              </div>
            )}
          </div>
          <div className="panel detail-follow-up">
            <span className="eyebrow">Acompanhamento</span>
            <div className="detail-form-grid">
              <label className="detail-field">
                <span>Status</span>
                <AppSelect
                  value={status}
                  onValueChange={(value) => setStatus(value as LeadStatus)}
                  ariaLabel="Status do lead"
                  options={leadStatuses.map((leadStatus) => ({ value: leadStatus, label: leadStatus }))}
                />
              </label>
              <label className="detail-field">
                <span>Lembrete para revisar</span>
                <DatePicker value={nextFollowUp} onChange={setNextFollowUp} />
              </label>
            </div>
            <div className="detail-form-grid">
              <label className="detail-field">
                <span>Etapa da conversa</span>
                <AppSelect
                  value={conversationStage}
                  onValueChange={setConversationStage}
                  ariaLabel="Etapa da conversa"
                  options={conversationStages.map((item) => ({ value: item, label: item }))}
                />
              </label>
              <label className="detail-field"><span>Pessoa de contato</span><input value={contactName} maxLength={120} onChange={(event) => setContactName(event.target.value)} placeholder="Nome e função, se informados" /></label>
            </div>
            <label className="detail-field"><span>Próximo passo</span><input value={nextAction} maxLength={500} onChange={(event) => setNextAction(event.target.value)} placeholder="Ex.: aguardar resposta; revisar a conversa; confirmar escopo após retorno" /></label>
            <div className="panel-actions reminder-quick-actions">
              <button className="text-button" type="button" onClick={markAwaitingReply}><MessageCircle size={14} aria-hidden="true" /> Aguardar resposta</button>
              {[1, 3, 7].map((days) => <button className="text-button" type="button" key={days} onClick={() => { const date = new Date(); date.setDate(date.getDate() + days); setNextFollowUp(localDateKey(date)) }}>Lembrar em {days} dia(s)</button>)}
              <button className="text-button" type="button" onClick={() => setNextFollowUp('')}>Remover lembrete</button>
            </div>
            <p className="follow-up-guidance">Lembretes são internos: servem para revisar a conversa e não enviam mensagens. Sem um próximo passo claro, deixe a pessoa responder no tempo dela.</p>
            <label className="detail-field">
              <span>Observações</span>
              <textarea
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                placeholder="Registre necessidade, prazo, decisor e condições que a pessoa informou. Separe fatos de hipóteses."
                aria-label="Observações do lead"
              />
            </label>
            <div className="panel-actions follow-up-actions">
              <button
                className="primary-button"
                type="button"
                onClick={() => void handleSaveChanges()}
                disabled={isSaving}
              >
                {isSaving ? 'Salvando...' : 'Salvar acompanhamento'}
              </button>
              {feedback && (
                <span className="save-feedback" role="status">
                  {feedback}
                </span>
              )}
            </div>
          </div>
          <div className="panel lead-interactions">
            <div className="section-heading">
              <div>
                <span className="eyebrow">HISTÓRICO</span>
                <h2>Linha do tempo</h2>
              </div>
              <History size={19} className="section-muted-icon" aria-hidden="true" />
            </div>
            {!isSaved ? (
              <div className="interaction-save-prompt">
                <p>Salve o lead para registrar os contatos e acompanhar a evolução da conversa.</p>
                <button
                  className="secondary-button"
                  type="button"
                  onClick={() => void handleToggleSave()}
                  disabled={isSaving}
                >
                  {isSaving ? 'Salvando...' : 'Salvar lead'}
                </button>
              </div>
            ) : (
              <>
                <form className="interaction-form" onSubmit={handleRegisterInteraction}>
                  <div className="detail-form-grid">
                    <label className="detail-field">
                      <span>Canal</span>
                      <AppSelect
                        value={interactionChannel}
                        onValueChange={(value) => setInteractionChannel(value as InteractionChannel)}
                        ariaLabel="Canal da interação"
                        options={interactionChannels.map((channel) => ({ value: channel, label: channel }))}
                      />
                    </label>
                    <label className="detail-field">
                      <span>Data do contato</span>
                      <DatePicker value={interactionDate} onChange={setInteractionDate} />
                    </label>
                  </div>
                  <label className="detail-field">
                    <span>O que aconteceu?</span>
                    <textarea
                      value={interactionNotes}
                      onChange={(event) => setInteractionNotes(event.target.value)}
                      placeholder="Ex.: Apresentei a ideia e combinei de enviar uma proposta."
                      aria-label="Resumo da interação"
                      maxLength={5_000}
                    />
                  </label>
                  <label className="detail-field">
                    <span>Resultado (opcional)</span>
                    <input
                      value={interactionOutcome}
                      onChange={(event) => setInteractionOutcome(event.target.value)}
                      placeholder="Ex.: Pediu retorno na próxima semana"
                      aria-label="Resultado da interação"
                      maxLength={500}
                    />
                  </label>
                  <div className="panel-actions interaction-actions">
                    <button className="primary-button" type="submit" disabled={isRegisteringInteraction}>
                      {isRegisteringInteraction ? 'Registrando...' : 'Registrar interação'}
                    </button>
                    {interactionFeedback && (
                      <span className="save-feedback" role="status">{interactionFeedback}</span>
                    )}
                  </div>
                </form>
                {interactionStatus === 'loading' && <div className="data-state">Carregando histórico...</div>}
                {interactionStatus === 'error' && (
                  <div className="data-state" role="alert">
                    <p>Não foi possível carregar o histórico.</p>
                    <button
                      className="secondary-button"
                      type="button"
                      onClick={() => setInteractionAttempt((value) => value + 1)}
                    >
                      Tentar novamente
                    </button>
                  </div>
                )}
                {interactionStatus === 'ready' && interactions.length === 0 && (
                  whatsappTimeline.length === 0 && whatsappTimelineStatus === 'ready'
                    ? <p className="interaction-empty">Nenhuma interação ou conversa vinculada ainda.</p>
                    : null
                )}
                {whatsappTimelineStatus === 'loading' && <div className="data-state">Carregando mensagens do WhatsApp…</div>}
                {whatsappTimelineStatus === 'error' && (
                  <div className="data-state" role="alert">
                    <p>Não foi possível carregar as conversas vinculadas.</p>
                    <button className="secondary-button" type="button" onClick={() => setWhatsappTimelineAttempt((value) => value + 1)}>Tentar novamente</button>
                  </div>
                )}
                {timelineEntries.length > 0 && (
                  <div className="interaction-list" aria-label="Interações registradas">
                    {timelineEntries.map((entry) => entry.kind === 'interaction' ? (
                      <article className="interaction-row" key={`interaction-${entry.interaction.id}`}>
                        <div className="interaction-row-heading">
                          <strong>{entry.interaction.channel}</strong>
                          <time dateTime={entry.interaction.occurredAt}>{formatInteractionDate(entry.interaction.occurredAt)}</time>
                        </div>
                        <p>{entry.interaction.notes}</p>
                        {entry.interaction.outcome && <small>Resultado: {entry.interaction.outcome}</small>}
                      </article>
                    ) : (
                      <article className={`interaction-row whatsapp-timeline-message is-${entry.message.direction}`} key={`whatsapp-${entry.message.id}`}>
                        <div className="interaction-row-heading">
                          <strong>{entry.message.direction === 'inbound' ? entry.message.contactName || 'Contato no WhatsApp' : 'DigiBusca · WhatsApp'}</strong>
                          <time dateTime={entry.message.occurredAt}>{formatWhatsAppTimelineDate(entry.message.occurredAt)}</time>
                        </div>
                        <p>{entry.message.body?.trim() || (entry.message.isPlaceholder ? 'Mensagem registrada; o conteúdo não está disponível.' : `Mensagem ${entry.message.messageType} recebida.`)}</p>
                      </article>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
          <div className="panel sale-from-lead">
            <div className="section-heading">
              <div>
                <span className="eyebrow">CONVERSÃO</span>
                <h2>Registrar venda deste lead</h2>
              </div>
            </div>
            <div className="detail-form-grid">
              <label className="detail-field">
                <span>Serviço vendido</span>
                <SaleServiceField value={saleService} onChange={setSaleService} />
              </label>
              <label className="detail-field">
                <span>Valor</span>
                <CurrencyInput value={saleAmount} onChange={setSaleAmount} />
              </label>
            </div>
            <label className="detail-field">
              <span>Data da venda</span>
                <DatePicker value={saleDate} onChange={setSaleDate} />
            </label>
            <div className="panel-actions follow-up-actions">
              <button
                className="primary-button"
                type="button"
                onClick={() => void handleRegisterSale()}
                disabled={isRegisteringSale}
              >
                {isRegisteringSale ? 'Registrando...' : 'Registrar venda'}
              </button>
              {saleFeedback && (
                <span className="save-feedback" role="status">
                  {saleFeedback}
                </span>
              )}
            </div>
          </div>
        </div>
        <aside className="detail-side panel">
          <span className="eyebrow">Informações encontradas</span>
          <dl>
            <div>
              <dt>Telefone</dt>
              <dd>{lead.phone}</dd>
            </div>
            <div>
              <dt>Avaliação</dt>
              <dd>
                {lead.rating} em 5 ({lead.reviews})
              </dd>
            </div>
            <div>
              <dt>Site</dt>
              <dd>
                {lead.website ? (
                  <div className="site-info">
                    <a href={lead.website} target="_blank" rel="noreferrer">
                      Abrir site <ExternalLink size={13} />
                    </a>
                    {siteHealthStatus === 'loading' && (
                      <span className="site-health site-health-loading" role="status">
                        <LoaderCircle size={13} /> Verificando site...
                      </span>
                    )}
                    {siteHealthStatus === 'error' && (
                      <span className="site-health site-health-error" role="status">
                        <AlertTriangle size={13} /> Verificação indisponível
                      </span>
                    )}
                    {siteHealthStatus === 'ready' && siteHealth && (
                      <span className={`site-health site-health-${siteHealth.status}`} role="status">
                        {siteHealth.status === 'healthy' && <CheckCircle2 size={13} />}
                        {siteHealth.status !== 'healthy' && <AlertTriangle size={13} />}
                        {siteHealth.status === 'healthy' && 'Site respondendo'}
                        {siteHealth.status === 'insecure' && 'Site sem HTTPS'}
                        {siteHealth.status === 'not_found' && 'Site não encontrado'}
                        {siteHealth.status === 'http_error' && `Site com erro ${siteHealth.statusCode ?? ''}`.trim()}
                        {siteHealth.status === 'unreachable' && 'Site fora do ar'}
                      </span>
                    )}
                  </div>
                ) : (
                  'Não encontrado'
                )}
              </dd>
            </div>
            {lead.googleMapsUri && (
              <div>
                <dt>Fonte</dt>
                <dd>
                  <a href={lead.googleMapsUri} target="_blank" rel="noreferrer" translate="no">
                    {lead.source} <ExternalLink size={13} />
                  </a>
                </dd>
              </div>
            )}
            <div>
              <dt>Consultado</dt>
              <dd>{formatRetrievedAt(lead.retrievedAt)}</dd>
            </div>
          </dl>
          {hasPhone ? (
            <a className="contact-link" href={`tel:${lead.phone}`}>
              <Phone size={16} /> Ligar para a empresa
            </a>
          ) : (
            <span className="contact-link contact-unavailable">
              <Phone size={16} /> Telefone não disponível
            </span>
          )}
        </aside>
      </div>
    </section>
  )
}
