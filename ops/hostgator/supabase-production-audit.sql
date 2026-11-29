-- Auditoria somente de leitura para comparar o estado final de produção com
-- as migrations locais. Executar no SQL Editor do projeto Supabase.
-- Não altera catálogo, dados nem histórico de migrations.
begin read only;

-- Histórico remoto. Compare com a matriz migration por migration no README.
select version, name
from supabase_migrations.schema_migrations
order by version;

-- Fontes de histórico/auditoria disponíveis no banco; isso não inclui logs da
-- plataforma Supabase nem prova commits de transações passadas.
select 'extension' as kind, extname as name
from pg_extension
where extname ~* '(audit|pgaudit|pg_stat_statements)'
union all
select 'event_trigger', evtname || ' : ' || evtevent
from pg_event_trigger
union all
select 'audit_or_migration_table', schemaname || '.' || tablename
from pg_tables
where schemaname not in ('pg_catalog', 'information_schema')
  and tablename ~* '(audit|migration|ddl|schema_history)'
order by 1, 2;

-- pg_stat_statements agrega fingerprints desde o último reset, sem resultado
-- de commit/rollback por statement.
select
  current_setting('pg_stat_statements.track_utility', true) as track_utility,
  stats_reset,
  dealloc
from extensions.pg_stat_statements_info;

-- Tabelas públicas e proteções RLS.
select
  n.nspname as schema_name,
  c.relname as table_name,
  c.relrowsecurity as rls_enabled,
  c.relforcerowsecurity as force_rls,
  has_table_privilege('anon', c.oid, 'select') as anon_select,
  has_table_privilege('anon', c.oid, 'insert') as anon_insert,
  has_table_privilege('anon', c.oid, 'update') as anon_update,
  has_table_privilege('anon', c.oid, 'delete') as anon_delete,
  has_table_privilege('authenticated', c.oid, 'select') as authenticated_select,
  has_table_privilege('authenticated', c.oid, 'insert') as authenticated_insert,
  has_table_privilege('authenticated', c.oid, 'update') as authenticated_update,
  has_table_privilege('authenticated', c.oid, 'delete') as authenticated_delete,
  has_table_privilege('service_role', c.oid, 'select') as service_role_select,
  has_table_privilege('service_role', c.oid, 'insert') as service_role_insert,
  has_table_privilege('service_role', c.oid, 'update') as service_role_update,
  has_table_privilege('service_role', c.oid, 'delete') as service_role_delete
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relkind in ('r', 'p')
order by c.relname;

-- Colunas finais; compare especialmente as áreas WhatsApp, Google e OpenClaw.
select table_name, column_name, data_type, is_nullable, column_default
from information_schema.columns
where table_schema = 'public'
order by table_name, ordinal_position;

-- Índices e constraints finais.
select schemaname, tablename, indexname, indexdef
from pg_indexes
where schemaname = 'public'
order by tablename, indexname;

select
  n.nspname as schema_name,
  t.relname as table_name,
  con.conname as constraint_name,
  con.contype as constraint_type,
  con.convalidated as validated,
  pg_get_constraintdef(con.oid) as definition
from pg_constraint con
join pg_class t on t.oid = con.conrelid
join pg_namespace n on n.oid = t.relnamespace
where n.nspname = 'public'
order by t.relname, con.conname;

-- Policies e triggers instalados.
select schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
from pg_policies
where schemaname = 'public'
order by tablename, policyname;

select
  event_object_table as table_name,
  trigger_name,
  event_manipulation,
  action_timing,
  action_statement
from information_schema.triggers
where trigger_schema = 'public'
order by event_object_table, trigger_name, event_manipulation;

-- Effective function grants. The PUBLIC column checks the explicit ACL entry;
-- role columns show effective EXECUTE, including privileges inherited from PUBLIC.
select
  p.oid::regprocedure as function_signature,
  p.prosecdef as security_definer,
  coalesce((
    select bool_or(a.grantee = 0 and a.privilege_type = 'EXECUTE')
    from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
  ), false) as public_execute,
  has_function_privilege('anon', p.oid, 'execute') as anon_execute,
  has_function_privilege('authenticated', p.oid, 'execute') as authenticated_execute,
  has_function_privilege('service_role', p.oid, 'execute') as service_role_execute
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.prokind = 'f'
order by p.oid::regprocedure::text;

-- Aggregate data checks; no lead, phone, message, or credential values are returned.
select month_start, request_count
from public.google_api_usage_baselines
where month_start = date '2026-09-01';

select
  count(*) as saved_leads,
  count(*) filter (where lead_data->>'id' is distinct from lead_id) as lead_id_mismatches,
  count(*) filter (
    where lead_data <> jsonb_build_object('id', lead_id)
      and lead_data_expires_at is null
  ) as non_minimal_snapshots_without_expiry,
  count(*) filter (
    where lead_data <> jsonb_build_object('id', lead_id)
      and lead_data_expires_at is not null
  ) as expiring_snapshots,
  count(*) filter (
    where whatsapp_outbound_authorization_status = 'authorized_by_owner'
  ) as owner_authorized_leads,
  count(*) filter (
    where whatsapp_consent_status = 'opted_in'
      and whatsapp_consent_source = 'Busca DigiBusca/Google configurada pelo titular para retornar leads autorizados ao contato por WhatsApp'
  ) as legacy_owner_marker_rows
from public.saved_leads;

select
  count(*) as profiles,
  count(*) filter (where automation_enabled) as active_profiles,
  count(*) filter (where content_approved_at is not null) as profiles_with_content_approval
from public.whatsapp_automation_profiles;

select
  count(*) as prospecting_settings,
  count(*) filter (where enabled) as enabled_settings,
  count(*) filter (where next_new_lead_at is not null) as scheduled_settings
from public.whatsapp_prospecting_settings;

select status, count(*) as rows
from public.whatsapp_prospecting_queue
group by status
order by status;

select
  count(*) as historical_runs,
  count(*) filter (where response_provider in ('gemini', 'openbot', 'digibot_agent')) as legacy_provider_rows
from public.whatsapp_automation_runs;

-- Existence/count checks only; never select decrypted secrets or secret values.
select
  to_regclass('public.whatsapp_openbot_agent_locks') is not null as legacy_openbot_lock_table_present,
  to_regclass('public.whatsapp_agent_qualifications') is not null as legacy_qualification_table_present,
  to_regclass('public.whatsapp_ai_provider_connections') is not null as legacy_ai_connection_table_present,
  to_regclass('public.google_calendar_connections') is not null as calendar_connections_table_present,
  to_regclass('public.google_calendar_oauth_clients') is not null as calendar_oauth_clients_table_present,
  (select count(*) from vault.secrets where name like 'digibusca-whatsapp-ai-%') as legacy_whatsapp_ai_secret_names;

rollback;
