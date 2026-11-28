import { WhatsAppStore } from '../data/whatsappStore.js'
import { isProjectServiceCorrection } from './whatsappProjectContext.js'
import type { WhatsAppWebhookEvents } from './whatsappWebhook.js'

const optOutPattern = /^\s*(?:por favor[, ]+)?(?:parar(?: de me (?:procurar|contatar|ligar|chamar|mandar mensagens?))?|pare(?: de (?:me )?(?:procur\w*|contat\w*|lig\w*|cham\w*|mandar mensagens?|enviar mensagens?))?|cancelar|cancele|sair|remover|descadastrar|stop|unsubscribe|nao entre(?: mais)? em contato(?: comigo)?(?: nunca mais| de novo| novamente)?|nao quero(?: mais)? contato|nao quero(?: mais)? receber(?: mensagens?| contato| comunicacoes?)?|nao quero que (?:voces? )?(?:me )?(?:procurem?|contatem?|liguem?|chamem?)|nao quero ser contatad[oa]|nao me (?:envie|mande|contate|procure|ligue|chame)(?: mais| de novo| novamente)?|nao mandar(?: mais)?|nao envie(?: mais)?|nao mande(?: mais)?|nunca mais (?:me )?(?:procure|contate|ligue|chame|mande|envie)|me (?:remova|remove|retire|tire) da lista)(?: por favor)?(?:[.!?,\s]|$)/i
const explicitOptOutPattern = /\b(?:nao entre(?: mais)? em contato(?: comigo)?(?: nunca mais| de novo| novamente)?|nao quero(?: mais)? contato|nao quero(?: mais)? receber (?:mensagens?|contato|comunicacoes?)|nao quero que (?:voces? )?(?:me )?(?:procurem?|contatem?|liguem?|chamem?)|nao quero ser contatad[oa]|nao me (?:envie|mande|contate|procure|ligue|chame)(?: mais| de novo| novamente)?|nunca mais (?:me )?(?:procure|contate|ligue|chame|mande|envie))\b/i
const refusalPattern = /\b(?:nao tenho interesse|nao quero|sem interesse)\b/i
const repeatedReplyPattern = /\bnao (?:quero|vou) (?:repetir|responder(?: isso)? de novo|falar disso de novo)\b/i

function normalizeMessage(text: string) {
  return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('pt-BR').trim()
}

function requestsStop(text: string) {
  const normalized = normalizeMessage(text)
  const clauses = normalized.split(/[.!?,;\n]+|\b(?:e|mas)\b/).map((clause) => clause.trim()).filter(Boolean)
  if (explicitOptOutPattern.test(normalized) || clauses.some((clause) => optOutPattern.test(clause))) return true
  return !isProjectServiceCorrection(text) && !repeatedReplyPattern.test(normalized) && refusalPattern.test(normalized)
}

export async function persistWhatsAppStopRequests(events: WhatsAppWebhookEvents) {
  const inboundMessages = events.messages.filter((message) => (
    message.source === 'live' && message.direction === 'inbound' && message.messageType === 'text' && Boolean(message.body?.trim())
  ))
  const store = new WhatsAppStore()
  if (!(await store.isAutomationStorageReady())) return

  for (const message of inboundMessages) {
    if (!requestsStop(message.body ?? '')) continue
    const context = await store.getAutomationRuntimeContext(message.phoneNumberId, message.contactWaId)
    if (!context) continue
    const normalized = normalizeMessage(message.body ?? '')
    if (explicitOptOutPattern.test(normalized) || /\b(?:parar|pare|descadastrar|unsubscribe|stop|remover|sair|cancelar|cancele)\b/i.test(normalized)) {
      await store.markConversationOptedOut(context.userId, context.conversationId)
    } else {
      await store.setConversationAutomationPaused(context.userId, context.conversationId, true, 'refusal')
    }
  }
}
