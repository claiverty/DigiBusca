-- Keep the OpenClaw WhatsApp agent and handoff-only profiles. Disable legacy
-- response modes before narrowing the database constraint.
update public.whatsapp_automation_profiles
   set response_mode = 'handoff_only',
       automation_enabled = false,
       content_approved_at = null,
       updated_at = now()
 where response_mode not in ('handoff_only', 'openclaw');

alter table public.whatsapp_automation_profiles
  drop constraint if exists whatsapp_automation_profiles_response_mode_check,
  drop constraint if exists whatsapp_automation_profiles_openbot_agent_id_check,
  drop constraint if exists whatsapp_automation_profiles_openbot_enabled_check,
  drop constraint if exists whatsapp_automation_profiles_agent_provider_check,
  drop constraint if exists whatsapp_automation_profiles_agent_model_check;

alter table public.whatsapp_automation_profiles
  add constraint whatsapp_automation_profiles_response_mode_check
    check (response_mode in ('handoff_only', 'openclaw'));

alter table public.whatsapp_automation_profiles
  drop column if exists openbot_agent_id,
  drop column if exists agent_provider,
  drop column if exists agent_model;

update public.whatsapp_automation_runs
   set status = 'failed',
       reason = 'legacy_ai_provider_removed',
       completed_at = coalesce(completed_at, now())
 where response_provider in ('gemini', 'openbot', 'digibot_agent')
   and status = 'processing';

-- Keep historical runs while removing provider names that the new check rejects.
update public.whatsapp_automation_runs
   set response_provider = null
 where response_provider in ('gemini', 'openbot', 'digibot_agent');

drop index if exists public.whatsapp_automation_runs_openbot_client_message_idx;
drop index if exists public.whatsapp_automation_runs_openbot_pending_idx;

drop function if exists public.claim_whatsapp_openbot_agent_lock(text, uuid);
drop function if exists public.release_whatsapp_openbot_agent_lock(text, uuid);
drop function if exists public.claim_whatsapp_openbot_run(uuid, uuid);
drop function if exists public.release_whatsapp_openbot_run(uuid, uuid);
drop table if exists public.whatsapp_openbot_agent_locks;

alter table public.whatsapp_automation_runs
  drop constraint if exists whatsapp_automation_runs_response_provider_check;
alter table public.whatsapp_automation_runs
  add constraint whatsapp_automation_runs_response_provider_check
    check (response_provider is null or response_provider = 'openclaw');

alter table public.whatsapp_automation_runs
  drop column if exists openbot_agent_id,
  drop column if exists openbot_client_message_id,
  drop column if exists openbot_prompt,
  drop column if exists openbot_request_started_at,
  drop column if exists openbot_delivery_id,
  drop column if exists openbot_context_prepared_at,
  drop column if exists openbot_context_cleared_at,
  drop column if exists openbot_processing_claim_id,
  drop column if exists openbot_processing_claimed_until,
  drop column if exists generated_response,
  drop column if exists sending_started_at,
  drop column if exists profile_updated_at;

drop function if exists public.merge_whatsapp_agent_qualification(uuid, uuid, jsonb);
drop function if exists public.purge_expired_whatsapp_agent_qualifications();
drop table if exists public.whatsapp_agent_qualifications;

drop function if exists public.save_whatsapp_ai_provider_credential(uuid, text, text, text);
drop function if exists public.get_whatsapp_ai_provider_credential(uuid, text);
drop function if exists public.list_whatsapp_ai_provider_connections(uuid);
drop function if exists public.disable_whatsapp_ai_provider_credential(uuid, text);

delete from vault.secrets
 where name like 'digibusca-whatsapp-ai-%';

drop table if exists public.whatsapp_ai_provider_connections;
