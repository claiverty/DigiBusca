-- The contact review guard is called by its queue trigger, not exposed as an RPC.
revoke all on function public.enforce_whatsapp_prospecting_contact_review()
  from public, anon, authenticated;
