# Reconciliação das migrations do Supabase

## Estado do ledger

Na consulta de produção de 30/11/2026, antes do reparo, o ledger continha
somente `011`, `012`, `014` e `015`, sob as versões remotas `20261103155207`,
`20261103155252`, `20261109160000` e `20261109163130`. Depois da revisão das
evidências, foram registrados 11 repairs somente de ledger. A consulta posterior
retornou 15 versões no total; 14 migrations locais continuam ausentes por falta
de evidência suficiente. O catálogo atual não prova a ordem histórica nem todas
as transformações de dados.

Os nomes locais foram normalizados para o formato `<timestamp>_<name>.sql`.
Os timestamps foram derivados do commit que introduziu cada arquivo, convertidos
para UTC; migrations adicionadas no mesmo commit receberam segundos consecutivos.
As quatro versões já existentes no remoto foram preservadas exatamente. A
renomeação não altera SQL nem comprova aplicação em produção. A CLI compara o
timestamp do arquivo com a versão remota. A documentação oficial descreve esse
formato e a comparação pelos timestamps
([referência da CLI](https://supabase.com/docs/reference/cli/supabase-migration-list)).
Não execute `db push` enquanto as 14 migrations ausentes não forem reconciliadas:
a CLI pode apresentá-las como pendentes e tentar executá-las.

Use `supabase-production-audit.sql` para repetir as consultas somente de
leitura. Os 11 registros descritos abaixo alteraram apenas o ledger; nenhum SQL
de migration foi reaplicado. Não marque as 14 versões restantes como aplicadas
até revisar cada migration e os efeitos de dados correspondentes.

Uma consulta complementar a `extensions.pg_stat_statements`, feita em
29/11/2026, encontrou `track_utility = on`, `stats_reset =
2026-10-17 22:52:52.114324+00` e `dealloc = 0`. Os fingerprints de DDL disponíveis
cobrem apenas statements desde esse reset. Eles ajudam a identificar SQL que
foi executado, mas não guardam horário por statement nem o resultado da
transação; uma chamada pode pertencer a uma tentativa revertida. Use-os como
corroboração, nunca como prova isolada de que uma migration inteira foi
aplicada.

## Matriz de evidências

| Migration | Pós-condição que precisa corresponder | Evidência já observada / limite |
|---|---|---|
| 001 `initial_persistence` | `saved_leads`, `sales`, RLS, policies, índices e privilégios do proprietário | Catálogo final tem as tabelas esperadas, RLS ativo e nenhuma tabela pública concedida a `anon`; não prova a execução histórica. |
| 002 `saved_leads_place_id_only` | Snapshot respeita o identificador Google e não conserva conteúdo permanente fora do cache temporário | 31 leads conferidos: nenhum `lead_data.id` diverge de `lead_id`; a transformação original não pode ser provada depois que a migration 005 permitiu cache. |
| 003 `google_api_usage` | Tabelas de uso, policies por `auth.uid()`, funções e baseline `2026-09-01 = 403` | Baseline 403 e ACLs finais foram observados; contadores não foram incrementados na auditoria. |
| 004 `lead_interactions` | Tabela, índice por lead/data, RLS e acesso do proprietário | Tabela, RLS e grant final presentes no catálogo; acesso `service_role` foi conferido à parte. |
| 005 `saved_lead_snapshot_cache` | Coluna e índice de expiração; snapshots não mínimos têm validade | 27 snapshots com expiração; nenhum snapshot não mínimo sem expiração, entre 31 leads. |
| 006 `enforce_google_api_monthly_limit` | `reserve_google_api_usage(text)` e grants `authenticated`/`anon` | Função restaurada manualmente usando o SQL local; corpo/hash e ACL conferidos (`authenticated=true`, `anon=false`). O uso não foi consumido. Registrada no repair-only de 30/11. |
| 007 `conversation_tracking` | Campos de etapa, contato, próxima ação e consentimento do destinatário | Colunas e constraint final foram observadas; o marcador legado foi convertido pela 022, então o valor intermediário não é recuperável. |
| 008 `whatsapp_cloud_consent` | Constraint de estados `unknown`, `opted_in`, `opted_out` | Constraint final presente; zero linhas mantêm o marcador antigo da busca como consentimento do destinatário. |
| 009 `whatsapp_webhook` | Conexões, conversas, mensagens, eventos, RLS, policies, grants e triggers | Quatro tabelas, RLS e triggers esperados foram observados; sem grants de tabela para `anon`. |
| 010 `whatsapp_coexistence` | Estado de coexistência e contatos; escrita interna por `service_role` | Tabela de contatos e colunas de estado final presentes; o acesso direto do proprietário às conexões foi removido conforme esperado. |
| 013 `whatsapp_prospecting_queue` | Configuração, fila, índices e funções de reserva/candidatos | Objetos finais e ACLs de `service_role` observados; 20 linhas `sent` históricas, nenhuma linha ativa. |
| 016 `whatsapp_openbot_replies` | Colunas, índices, locks e funções intermediárias do OpenBot | Relato histórico específico confirma que 016 e 017 foram aplicadas e validadas em 19/11. A 028 removeu esses objetos. Ambas registradas no repair-only de 30/11. |
| 017 `whatsapp_contact_opt_out_dedupe` | Deduplicação por telefone na reserva; opt-out bloqueado pelo backend antes de enfileirar e enviar | Relato histórico específico confirma que 016 e 017 foram aplicadas e validadas em 19/11. O corpo intermediário foi substituído pelas migrations 018 e 024; o corpo final mantém a prevenção de duplicidade e a janela 09:00–14:00. A função SQL não testa `opted_out`; o backend verifica consentimento e descadastro ao enfileirar e antes do envio. Registrada no repair-only de 30/11. |
| 018 `whatsapp_prospecting_schedule_9_to_14` | Reserva em dias úteis, janela `09:00–14:00` e limite diário | Corpo da função foi conferido e contém a janela esperada; settings de prospecção seguem desligadas. |
| 019 `digibot_agent_runtime` | Cache temporário de qualificação e funções de merge/expurgo | `pg_stat_statements` contém fingerprints da inclusão de `agent_provider`/`agent_model` e da constraint de modelo; também contém as remoções posteriores da 028. Isso mostra SQL executado, mas não o resultado das transações. Os objetos estão ausentes; nenhuma qualificação foi lida ou restaurada. |
| 020 `whatsapp_daily_prospecting_chat` | Campanhas diárias, leitura por proprietário e cidade padrão | Relato histórico específico confirma aplicação em produção em 20/11; tabela, RLS, policy e índice final conferidos. Registrada no repair-only de 30/11; fila permanece desligada. |
| 021 `whatsapp_ai_provider_connections` | Conexões de IA e secrets Vault intermediários | Tabela/funções e secrets legados foram removidos pela 028; as conexões de Google Calendar continuam usando Vault. |
| 022 `openclaw_cristhian_runtime` | Autorização do titular separada do consentimento; reserva de cota por usuário; funções OpenClaw | 27 leads autorizados pelo titular, zero marcadores legados e ACLs finais observados. A função de cota por usuário corresponde ao corpo local. O fingerprint do `UPDATE` específico da migration Gemini temporária não apareceu na consulta de statements desde o reset de 17/10; essa ausência não prova que não foi executado. A migration OpenClaw está no Git como substituta, mas a história de aplicação da versão Gemini continua inconclusiva. Não reclassificar autorização do titular como consentimento do destinatário. |
| 023 `google_calendar_meet_integration` | Tabelas protegidas, funções de OAuth/Calendar e Vault | Relato histórico específico confirma aplicação em 24/11; tabelas, Vault e grants de funções foram observados. Não consultar valores secretos durante a auditoria. Registrada no repair-only de 30/11. |
| 024 `whatsapp_prospecting_contact_review` | Pausa de segurança, revisão de identidade, OpenClaw exclusivo e liquidação da fila | Relato histórico específico confirma execução bem-sucedida em 25/11; revisão, transporte e funções conferidos. Reset reaplicado: zero perfis/configurações ativos e zero itens pendentes. A 029 corrigiu a permissão do trigger. Registrada no repair-only de 30/11. |
| 025 `idempotent_lead_follow_up` | Função de follow-up idempotente restrita ao backend | O registro operacional inclui 024–027 como aplicadas em 25/11; corpo, assinatura e ACL conferidos (`service_role=true`, `anon/authenticated=false`). A função não foi chamada durante a auditoria. Registrada no repair-only de 30/11. |
| 026 `atomic_openclaw_prospecting_settlement` | Liquidação atômica, idempotente e vinculada à autorização de envio | O registro operacional inclui 024–027 como aplicadas em 25/11; corpo, assinatura e ACL `service_role` conferidos; sem disparo de prospecção na auditoria. Registrada no repair-only de 30/11. |
| 027 `openclaw_readiness_permissions` | `service_role` lê somente `lead_interactions.whatsapp_message_id` | O registro operacional inclui 024–027 como aplicadas em 25/11; grant específico da coluna observado. Registrada no repair-only de 30/11. Não ampliar o grant para a tabela inteira. |
| 028 `remove_legacy_ai_providers` | Sem objetos/valores Gemini/OpenBot e com histórico preservado | A versão corrigida foi aplicada manualmente; objetos legados ausentes, nenhum valor de provedor antigo e 55 execuções históricas preservadas. Registrada no repair-only de 30/11. O fingerprint do `UPDATE` aparece duas vezes, compatível com a tentativa revertida e a execução corrigida; `pg_stat_statements` sozinho não distingue resultados de transação. |

## Reparo do ledger em 30/11/2026

O ledger foi consultado no projeto de produção `knyucghbrrfskckqycwp` antes do
repair e retornou as quatro versões já conhecidas. Depois, quatro comandos
`INSERT ... ON CONFLICT DO NOTHING ... RETURNING version, name` adicionaram
somente metadados de versão/nome à tabela `supabase_migrations.schema_migrations`.
Os 11 retornos foram conferidos. Nenhum arquivo SQL de migration foi executado
nessa operação; `supabase db push` também não foi executado.

| Versão | Migration | Evidência usada |
|---|---|---|
| `20261001192520` | 006 `enforce_google_api_monthly_limit` | SQL local restaurado manualmente; corpo/hash e ACL conferidos. |
| `20261119161543` | 016 `whatsapp_openbot_replies` | Relato histórico específico de aplicação e validação em 19/11. |
| `20261119161544` | 017 `whatsapp_contact_opt_out_dedupe` | Mesmo relato específico de aplicação e validação em 19/11. |
| `20261120001717` | 020 `whatsapp_daily_prospecting_chat` | Relato histórico específico de aplicação em 20/11 e catálogo final conferido. |
| `20261124164658` | 023 `google_calendar_meet_integration` | Relato histórico específico de sucesso em 24/11 e estado final conferido. |
| `20261125151444` | 024 `whatsapp_prospecting_contact_review` | Relato histórico específico de sucesso em 25/11 e estado final conferido. |
| `20261125151445` | 025 `idempotent_lead_follow_up` | Relato operacional do grupo 024–027 e corpo/ACL conferidos. |
| `20261125160129` | 026 `atomic_openclaw_prospecting_settlement` | Relato operacional do grupo 024–027 e corpo/ACL conferidos. |
| `20261125170424` | 027 `openclaw_readiness_permissions` | Relato operacional do grupo 024–027 e grant de coluna conferido. |
| `20261128190904` | 028 `remove_legacy_ai_providers` | Relato da versão corrigida aplicada em 29/11 e pós-condições conferidas. |
| `20261129191710` | 029 `restrict_contact_review_trigger_function` | Aplicação manual em 29/11; ACL confirmou `false` para `anon`, `authenticated` e `service_role`, trigger presente. |

A consulta de verificação retornou 15 linhas: as quatro versões originais e as
11 acima. Permanecem ausentes por evidência insuficiente: 001–005, 007–010,
013, 018, 019, 021 e 022 (14 versões). Não registrar essas lacunas por
suposição. A migration 029 não foi reaplicada; seu SQL já havia sido aplicado
manualmente em 29/11.

## Evidência complementar de statements e funções

O fingerprint de `REVOKE ALL ON FUNCTION
public.enforce_whatsapp_prospecting_contact_review() FROM PUBLIC, anon,
authenticated` aparece uma vez em `pg_stat_statements`. Em conjunto com a ACL
atual sem `EXECUTE` e o trigger ainda instalado, isso corrobora a aplicação
manual da 029. O registro no ledger em 30/11 não reaplicou esse SQL; a limitação
transacional descrita acima permanece.

Para distinguir a migration 019 da versão Gemini temporária 022, a consulta
encontrou os fingerprints de inclusão e constraint de `agent_model`, mas não
encontrou o `UPDATE` específico que definiria `gemini-4-hydrogen`. As inclusões
correspondem à 019 e as remoções à 028. Como a ausência de um fingerprint não
prova que o statement nunca rodou, a 022 continua sem confirmação histórica.

Também foram comparados os corpos locais e remotos das funções abaixo. O hash
MD5 foi calculado depois de normalizar whitespace em `pg_proc.prosrc` e no SQL
local. Hash igual comprova que o corpo atual corresponde ao arquivo local; não
prova sozinho quando nem como foi aplicado.

| Migration | Função | MD5 do corpo normalizado | ACL observada |
|---|---|---|---|
| 006 | `reserve_google_api_usage(text)` | `1dddb9baa2d9ceff2a311aadcf6887a1` | `authenticated=true`; `anon` e `service_role=false` |
| 022 | `reserve_google_api_usage_for_user(uuid,text)` | `583c24ab4eb0c63d8bb682fb797b6f96` | `service_role=true`; `anon` e `authenticated=false` |
| 024 | `enforce_whatsapp_prospecting_contact_review()` | `76e06ca696a9093bc07f623aee03295b` | não é `SECURITY DEFINER`; `EXECUTE=false` para os três roles consultados |
| 024 | `claim_whatsapp_prospecting_queue_item(uuid,timestamptz)` | `0302ef32fc9146ee30dec88b78787ca6` | `service_role=true`; `anon` e `authenticated=false` |
| 024 | `list_whatsapp_prospecting_queue_candidates(timestamptz,integer)` | `87ac9eaf5e3db0fe052fe20827e21e62` | `service_role=true`; `anon` e `authenticated=false` |
| 025 | `schedule_saved_lead_follow_up(uuid,text,date,text)` | `efde4b746031b2d0a5f9450a690d42e9` | `service_role=true`; `anon` e `authenticated=false` |
| 026 | `settle_openclaw_prospecting_delivery(...)` | `c555e3c72e7b020b495b9edd40c905c5` | `service_role=true`; `anon` e `authenticated=false` |

Na auditoria de 29/11, também apareceram fingerprints de DDL para objetos de OpenClaw,
revisão/filas, follow-up, Calendar e conexões legadas. Isso reforça que partes
das migrations 020–028 foram executadas, mas os fingerprints não comprovam por
si só que todas as instruções de cada arquivo foram confirmadas. Por esse
motivo, a auditoria de 29/11 não acrescentou versões. O repair de 30/11 usou
os relatos históricos específicos ou o conjunto adicional de estado final,
corpo/hash e ACL descrito acima.

## Limites dos logs históricos

O painel de Logs do projeto foi consultado em 29/11/2026. O plano Free retém
logs por um dia; a consulta de Postgres das últimas 24 horas retornou somente
oito mensagens de checkpoint, sem statements de migrations. A página Log
Drains não oferece um destino de retenção no plano atual. No catálogo do banco
há `pg_stat_statements`, mas não `pgaudit` nem uma tabela própria de auditoria
de DDL; `auth.audit_log_entries` é a trilha do Supabase Auth. Portanto, os logs
disponíveis não recuperam a história das migrations de novembro.

O binário `supabase` também não está instalado, e não há configuração local
`supabase/config.toml` nem arquivo de token da CLI. A consulta SQL direta
continua sendo a fonte da lista remota. A CLI oficial descreve `migration
repair` como uma alteração do ledger, sem executar SQL; não usar esse comando
para preencher lacunas sem evidência da aplicação completa
([referência oficial](https://supabase.com/docs/guides/deployment/database-migrations)).

## Critério para reparar o histórico

1. **Concluído em 30/11:** repetir a consulta remota do ledger e comparar os
   retornos com a matriz e os relatos históricos.
2. Resolver as 14 versões ainda ausentes: 001–005, 007–010, 013, 018, 019, 021
   e 022. Conferir separadamente efeitos de dados e versões intermediárias que
   o estado final já não preserva, em especial 002, 019, 021 e 022.
3. **Concluído localmente:** normalizar os 29 nomes para timestamps únicos,
   preservar os quatro timestamps remotos e manter a ordem das migrations.
4. Conferir `supabase migration list --remote` quando a CLI e a autenticação
   estiverem disponíveis; o binário `supabase` não está instalado neste
   ambiente. A consulta SQL direta confirmou 15 versões após o repair.
5. Só voltar a usar `db push` depois que as 14 versões ausentes estiverem
   reconciliadas e as transformações de dados sem evidência histórica tiverem
   sido resolvidas.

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
