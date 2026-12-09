-- Legacy messages have no authoritative intake timestamp. Leave them NULL.
alter table public.complaint_messages add column telegram_received_at timestamptz;

create or replace function public.process_telegram_update() returns jsonb
language plpgsql set search_path = '' as $$
declare
  job public.telegram_update_inbox%rowtype;
  customer public.customers%rowtype;
  ticket public.complaints%rowtype;
  chat_id bigint;
  body text;
  is_new boolean;
  result jsonb := '{}'::jsonb;
begin
  select * into job from public.telegram_update_inbox
    where completed_at is null and failed_at is null and available_at <= now()
    order by available_at, received_at for update skip locked limit 1;
  if not found then return null; end if;

  begin
    if exists (
      select 1 from public.bots b join public.organizations o on o.id = b.org_id
      where b.id = job.bot_id and b.org_id = job.org_id and b.status = 'active'
        and b.id in (
          select allowed.id from public.bots allowed where allowed.org_id = job.org_id and allowed.status = 'active'
          order by allowed.created_at, allowed.id limit o.max_bots
        )
    ) then
      insert into public.customers as current_customer
        (org_id, telegram_user_id, username, first_name, last_name, phone)
      values (job.org_id, (job.payload->>'user_id')::bigint, job.payload->>'username',
        job.payload->>'first_name', job.payload->>'last_name', job.payload->>'phone')
      on conflict (org_id, telegram_user_id) do update set
        username = excluded.username, first_name = excluded.first_name, last_name = excluded.last_name,
        phone = coalesce(excluded.phone, current_customer.phone), updated_at = now()
      returning * into customer;

      chat_id := (job.payload->>'chat_id')::bigint;
      body := job.payload->>'text';
      select * into ticket from public.complaints c
        where c.org_id = job.org_id and c.bot_id = job.bot_id and c.customer_id = customer.id
          and (c.telegram_chat_id = chat_id or (c.telegram_chat_id is null and chat_id = customer.telegram_user_id))
          and c.status in ('pending', 'in_progress')
        order by c.created_at desc limit 1 for update;
      is_new := not found;
      if is_new then
        insert into public.complaints (org_id, bot_id, customer_id, telegram_chat_id, ticket_number, title, description, category)
        values (job.org_id, job.bot_id, customer.id, chat_id, 'TICK-' || upper(left(gen_random_uuid()::text, 8)),
          case when length(body) > 50 then left(body, 47) || '...' else body end, body, job.payload->>'category')
        returning * into ticket;
      else
        update public.complaints set description = description || E'\n---\n[Update]: ' || body,
          telegram_chat_id = chat_id, updated_at = now()
          where id = ticket.id and org_id = job.org_id;
      end if;

      insert into public.complaint_messages
        (org_id, complaint_id, sender_type, sender_id, sender_name, message_text, telegram_message_id, telegram_received_at)
      values (job.org_id, ticket.id, 'customer', customer.id::text,
        coalesce(nullif(concat_ws(' ', customer.first_name, customer.last_name), ''), customer.username, 'Customer'),
        body, (job.payload->>'message_id')::bigint, job.received_at);

      if is_new then
        result := jsonb_build_object('bot_id', job.bot_id, 'org_id', job.org_id, 'chat_id', chat_id,
          'ticket_number', ticket.ticket_number, 'message_id', job.payload->'message_id');
      end if;
    end if;
    update public.telegram_update_inbox set completed_at = now(), payload = null
      where bot_id = job.bot_id and update_id = job.update_id and org_id = job.org_id;
    return result;
  exception when others then
    update public.telegram_update_inbox set attempts = job.attempts + 1, last_error_code = SQLSTATE,
      available_at = now() + make_interval(secs => least(300, 5 * (1 << job.attempts))),
      failed_at = case when job.attempts >= 7 then now() end
      where bot_id = job.bot_id and update_id = job.update_id and org_id = job.org_id;
    return jsonb_build_object('dead_letter', job.attempts >= 7, 'update_id', job.update_id);
  end;
end;
$$;
