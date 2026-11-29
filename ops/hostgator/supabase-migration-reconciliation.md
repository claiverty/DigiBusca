# Reconciliação das migrations do Supabase

## Estado do ledger

Na consulta de produção de 29/11/2026, `supabase_migrations.schema_migrations`
retornou somente `011`, `012`, `014` e `015`, sob as versões remotas
`20261103155207`, `20261103155252`, `20261109160000` e `20261109163130`.
As 24 migrations abaixo não aparecem no ledger. Há evidência de partes do
estado final implantadas ou corrigidas manualmente; cada linha registra também
o que ainda não pode ser provado. O catálogo atual não prova a ordem histórica
nem todas as transformações de dados.

Os nomes locais foram normalizados para o formato `<timestamp>_<name>.sql`.
Os timestamps foram derivados do commit que introduziu cada arquivo, convertidos
para UTC; migrations adicionadas no mesmo commit receberam segundos consecutivos.
As quatro versões já existentes no remoto foram preservadas exatamente. A
renomeação não altera SQL nem comprova aplicação em produção. A CLI compara o
timestamp do arquivo com a versão remota. A documentação oficial descreve esse
formato e a comparação pelos timestamps
([referência da CLI](https://supabase.com/docs/reference/cli/supabase-migration-list)).
Não execute `db push` enquanto as migrations ausentes não forem reconciliadas:
a CLI pode apresentá-las como pendentes e tentar executá-las.

Use `supabase-production-audit.sql` para repetir as consultas somente de
leitura. Não execute `supabase db push` nem marque versões como aplicadas até
revisar os resultados com a migration correspondente.

## Matriz de evidências

| Migration | Pós-condição que precisa corresponder | Evidência já observada / limite |
|---|---|---|
| 001 `initial_persistence` | `saved_leads`, `sales`, RLS, policies, índices e privilégios do proprietário | Catálogo final tem as tabelas esperadas, RLS ativo e nenhuma tabela pública concedida a `anon`; não prova a execução histórica. |
| 002 `saved_leads_place_id_only` | Snapshot respeita o identificador Google e não conserva conteúdo permanente fora do cache temporário | 31 leads conferidos: nenhum `lead_data.id` diverge de `lead_id`; a transformação original não pode ser provada depois que a migration 005 permitiu cache. |
| 003 `google_api_usage` | Tabelas de uso, policies por `auth.uid()`, funções e baseline `2026-09-01 = 403` | Baseline 403 e ACLs finais foram observados; contadores não foram incrementados na auditoria. |
| 004 `lead_interactions` | Tabela, índice por lead/data, RLS e acesso do proprietário | Tabela, RLS e grant final presentes no catálogo; acesso `service_role` foi conferido à parte. |
| 005 `saved_lead_snapshot_cache` | Coluna e índice de expiração; snapshots não mínimos têm validade | 27 snapshots com expiração; nenhum snapshot não mínimo sem expiração, entre 31 leads. |
| 006 `enforce_google_api_monthly_limit` | `reserve_google_api_usage(text)` e grants `authenticated`/`anon` | Função foi restaurada manualmente usando o SQL local; `authenticated=true`, `anon=false`. O uso não foi consumido; a migration ainda falta no ledger. |
| 007 `conversation_tracking` | Campos de etapa, contato, próxima ação e consentimento do destinatário | Colunas e constraint final foram observadas; o marcador legado foi convertido pela 022, então o valor intermediário não é recuperável. |
| 008 `whatsapp_cloud_consent` | Constraint de estados `unknown`, `opted_in`, `opted_out` | Constraint final presente; zero linhas mantêm o marcador antigo da busca como consentimento do destinatário. |
| 009 `whatsapp_webhook` | Conexões, conversas, mensagens, eventos, RLS, policies, grants e triggers | Quatro tabelas, RLS e triggers esperados foram observados; sem grants de tabela para `anon`. |
| 010 `whatsapp_coexistence` | Estado de coexistência e contatos; escrita interna por `service_role` | Tabela de contatos e colunas de estado final presentes; o acesso direto do proprietário às conexões foi removido conforme esperado. |
| 013 `whatsapp_prospecting_queue` | Configuração, fila, índices e funções de reserva/candidatos | Objetos finais e ACLs de `service_role` observados; 20 linhas `sent` históricas, nenhuma linha ativa. |
| 016 `whatsapp_openbot_replies` | Colunas, índices, locks e funções intermediárias do OpenBot | A 028 removeu esses objetos; ausência atual é coerente com a limpeza, mas não comprova que a 016 foi executada. |
| 017 `whatsapp_contact_opt_out_dedupe` | Deduplicação por telefone na reserva; opt-out bloqueado pelo backend antes de enfileirar e enviar | A função SQL atual mantém a prevenção de duplicidade e foi verificada com a janela final 09:00–14:00. O corpo intermediário foi substituído pelas migrations 018 e 024, então seu estado histórico não pode ser provado. A função SQL atual não testa `opted_out`; o backend verifica consentimento e descadastro ao enfileirar e novamente antes do envio. |
| 018 `whatsapp_prospecting_schedule_9_to_14` | Reserva em dias úteis, janela `09:00–14:00` e limite diário | Corpo da função foi conferido e contém a janela esperada; settings de prospecção seguem desligadas. |
| 019 `digibot_agent_runtime` | Cache temporário de qualificação e funções de merge/expurgo | Objetos removidos pela 028; nenhuma qualificação foi lida ou restaurada. A ausência final, sozinha, não prova execução da 019. |
| 020 `whatsapp_daily_prospecting_chat` | Campanhas diárias, leitura por proprietário e cidade padrão | Tabela, RLS, policy e índice final foram conferidos no catálogo; fila permanece desligada. |
| 021 `whatsapp_ai_provider_connections` | Conexões de IA e secrets Vault intermediários | Tabela/funções e secrets legados foram removidos pela 028; as conexões de Google Calendar continuam usando Vault. |
| 022 `openclaw_cristhian_runtime` | Autorização do titular separada do consentimento; reserva de cota por usuário; funções OpenClaw | 27 leads autorizados pelo titular, zero marcadores legados e ACLs finais observados. O Git registra uma versão anterior `022_whatsapp_gemini_4_hydrogen.sql`, revertida e substituída pela migration OpenClaw; não há evidência de que a versão Gemini tenha sido aplicada em produção. A 028 removeu `agent_model`, então o catálogo final não resolve essa dúvida. Não reclassificar autorização do titular como consentimento do destinatário. |
| 023 `google_calendar_meet_integration` | Tabelas protegidas, funções de OAuth/Calendar e Vault | Tabelas, Vault e grants de funções foram observados; não consultar valores secretos durante a auditoria. |
| 024 `whatsapp_prospecting_contact_review` | Pausa de segurança, revisão de identidade, OpenClaw exclusivo e liquidação da fila | Revisão, transporte e corpo das funções foram conferidos; reset reaplicado: zero perfis/configurações ativos e zero itens pendentes. A auditoria detectou `EXECUTE` público na função trigger; a migration 029 foi aplicada manualmente e a função agora retorna `false` para `anon`, `authenticated` e `service_role`. O trigger continua instalado. |
| 025 `idempotent_lead_follow_up` | Função de follow-up idempotente restrita ao backend | Assinatura e ACL conferidas (`service_role=true`, `anon/authenticated=false`). O corpo em produção contém as proteções para status terminal, data passada e ação obrigatória, além da comparação `IS DISTINCT FROM` para não gravar se nada mudou. A função não foi chamada durante a auditoria. |
| 026 `atomic_openclaw_prospecting_settlement` | Liquidação atômica, idempotente e vinculada à autorização de envio | Corpo, assinatura e ACL `service_role` foram conferidos; sem disparo de prospecção na auditoria. |
| 027 `openclaw_readiness_permissions` | `service_role` lê somente `lead_interactions.whatsapp_message_id` | Grant específico da coluna foi observado; não ampliar o grant para a tabela inteira. |
| 028 `remove_legacy_ai_providers` | Sem objetos/valores Gemini/OpenBot e com histórico preservado | Objetos legados ausentes, nenhum valor de provedor antigo e 55 execuções históricas preservadas. A aplicação foi manual, sem registrar no ledger. |

## Migration 029 aplicada fora do ledger

A migration `20261129191710_restrict_contact_review_trigger_function.sql` revoga
`EXECUTE` de `PUBLIC`, `anon` e `authenticated` na função trigger da 024. Ela
foi aplicada manualmente no SQL Editor de produção em 29/11/2026. A consulta
posterior confirmou `has_function_privilege = false` para `anon`,
`authenticated` e `service_role`; o trigger de revisão continua presente. A
execução não adicionou registro ao ledger, que continua contendo apenas as
versões correspondentes a 011, 012, 014 e 015. Não executar `db push` nem
registrar 029 isoladamente antes de concluir a reconciliação do histórico.

## Critério para reparar o histórico

1. Repetir o SQL de auditoria e comparar cada objeto final com a matriz acima.
2. Conferir separadamente efeitos de dados e versões intermediárias que o
   estado final já não preserva, em especial 002, as versões 016, 019, 021 e
   022, e as transformações de dados da 028.
3. **Concluído localmente:** normalizar os 29 nomes para timestamps únicos,
   preservar os quatro timestamps remotos e manter a ordem das migrations.
4. Conferir `supabase migration list --remote` quando a CLI e a autenticação
   estiverem disponíveis; reparar somente versões cuja aplicação esteja
   comprovada. Não reaplicar a 029, já executada manualmente.
5. Só voltar a usar `db push` depois que a listagem local/remota estiver alinhada
   e as transformações de dados sem evidência histórica tiverem sido resolvidas.

## Mapeamento dos nomes normalizados

Os números abaixo são os identificadores sequenciais usados antes da
normalização e continuam sendo as referências da matriz de evidências.

| ID anterior | Versão local atual | Migration |
|---|---|---|
| 001 | `20260904153023` | `initial_persistence` |
| 002 | `20260904200441` | `saved_leads_place_id_only` |
| 003 | `20260908121744` | `google_api_usage` |
| 004 | `20260910035648` | `lead_interactions` |
| 005 | `20260911210611` | `saved_lead_snapshot_cache` |
| 006 | `20261001192520` | `enforce_google_api_monthly_limit` |
| 007 | `20261013180616` | `conversation_tracking` |
| 008 | `20261020154410` | `whatsapp_cloud_consent` |
| 009 | `20261027205127` | `whatsapp_webhook` |
| 010 | `20261027205128` | `whatsapp_coexistence` |
| 011 | `20261103155207` | `whatsapp_reply_automation` |
| 012 | `20261103155252` | `whatsapp_automation_fk_indexes` |
| 013 | `20261107201015` | `whatsapp_prospecting_queue` |
| 014 | `20261109160000` | `whatsapp_automation_response_mode` |
| 015 | `20261109163130` | `whatsapp_automation_response_mode_safety_reset` |
| 016 | `20261119161543` | `whatsapp_openbot_replies` |
| 017 | `20261119161544` | `whatsapp_contact_opt_out_dedupe` |
| 018 | `20261119183012` | `whatsapp_prospecting_schedule_9_to_14` |
| 019 | `20261119221036` | `digibot_agent_runtime` |
| 020 | `20261120001717` | `whatsapp_daily_prospecting_chat` |
| 021 | `20261120180931` | `whatsapp_ai_provider_connections` |
| 022 | `20261123160527` | `openclaw_cristhian_runtime` |
| 023 | `20261124164658` | `google_calendar_meet_integration` |
| 024 | `20261125151444` | `whatsapp_prospecting_contact_review` |
| 025 | `20261125151445` | `idempotent_lead_follow_up` |
| 026 | `20261125160129` | `atomic_openclaw_prospecting_settlement` |
| 027 | `20261125170424` | `openclaw_readiness_permissions` |
| 028 | `20261128190904` | `remove_legacy_ai_providers` |
| 029 | `20261129191710` | `restrict_contact_review_trigger_function` |
