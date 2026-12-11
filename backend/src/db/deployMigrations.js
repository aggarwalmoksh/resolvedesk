import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { fingerprintToken } from '../services/botSecrets.js';
import '../config.js';

const connection = process.env.MIGRATION_DATABASE_URL;
function runSql(sql) {
  const target = new URL(connection);
  if (!['postgres:', 'postgresql:'].includes(target.protocol) || !target.hostname || !target.pathname.slice(1)) {
    throw new Error('MIGRATION_DATABASE_URL must be a PostgreSQL connection URI.');
  }
  const sslMode = target.searchParams.get('sslmode') || 'require';
  if (!['require', 'verify-ca', 'verify-full'].includes(sslMode)) {
    throw new Error('The migration connection must require TLS.');
  }
  const result = spawnSync('psql', ['-X', '--no-password', '--set=ON_ERROR_STOP=1', '--single-transaction', '--file=-'], {
    input: sql,
    stdio: ['pipe', 'inherit', 'inherit'],
    env: {
      ...process.env,
      PGHOST: target.hostname,
      PGPORT: target.port || '5432',
      PGDATABASE: decodeURIComponent(target.pathname.slice(1)),
      PGUSER: decodeURIComponent(target.username),
      PGPASSWORD: decodeURIComponent(target.password),
      PGSSLMODE: sslMode,
      PGCONNECT_TIMEOUT: '10',
    },
  });
  if (result.error) throw new Error('Could not launch psql. Install the PostgreSQL client in the migration environment.');
  if (result.status !== 0) throw new Error('Database migration failed. Review the PostgreSQL error above.');
}

try {
  if (!connection) throw new Error('Set MIGRATION_DATABASE_URL to the target Supabase PostgreSQL connection string.');
  fingerprintToken('');
  const hardening = readFileSync(new URL('./migrations/harden_tenant_and_telegram.sql', import.meta.url), 'utf8')
    .replace(/^begin;\s*/i, '').replace(/commit;\s*$/i, '');
  const triage = readFileSync(new URL('./migrations/add_ai_triage.sql', import.meta.url), 'utf8');
  const ticketTitles = readFileSync(new URL('./migrations/add_triage_ticket_titles.sql', import.meta.url), 'utf8');
  runSql(`
    select pg_advisory_xact_lock(781534620);
    create schema if not exists resolvedesk_migrations;
    revoke all on schema resolvedesk_migrations from public, anon, authenticated;
    create table if not exists resolvedesk_migrations.applied (version text primary key);
    select not exists (
      select 1 from resolvedesk_migrations.applied where version = 'tenant_telegram_v1'
    ) as pending \\gset
    \\if :pending
      select (
        to_regprocedure('public.process_telegram_update()') is not null
        and to_regclass('public.telegram_update_inbox') is not null
        and to_regclass('public.workspace_revisions') is not null
        and exists (
          select 1 from pg_constraint where conrelid = 'public.bots'::regclass
            and conname = 'bots_encrypted_token'
        )
      ) as installed \\gset
      \\if :installed
        \\echo Adopting the previously applied hardening migration.
      \\else
        ${hardening}
      \\endif
      insert into resolvedesk_migrations.applied values ('tenant_telegram_v1');
    \\endif
    -- Earlier successful manual installs validated every tenant reference already.
    alter table public.complaints add column if not exists isolation_review_required boolean not null default false;
    select not exists (
      select 1 from resolvedesk_migrations.applied where version = 'ticket_triage_v1'
    ) as triage_pending \\gset
    \\if :triage_pending
      ${triage}
      insert into resolvedesk_migrations.applied values ('ticket_triage_v1');
    \\endif
    select not exists (
      select 1 from resolvedesk_migrations.applied where version = 'triage_ticket_titles_v1'
    ) as ticket_titles_pending \\gset
    \\if :ticket_titles_pending
      ${ticketTitles}
      insert into resolvedesk_migrations.applied values ('triage_ticket_titles_v1');
    \\endif
    select not exists (select 1 from resolvedesk_migrations.applied where version='workspace_policies_v1') as policies_pending \\gset
    \\if :policies_pending
      ${readFileSync(new URL('./migrations/add_workspace_policies.sql', import.meta.url), 'utf8')}
      insert into resolvedesk_migrations.applied values ('workspace_policies_v1');
    \\endif
    select not exists (select 1 from resolvedesk_migrations.applied where version='policy_publication_readback_v1') as policies_pending \\gset
    \\if :policies_pending
      ${readFileSync(new URL('./migrations/add_policy_publication_readback.sql', import.meta.url), 'utf8')}
      insert into resolvedesk_migrations.applied values ('policy_publication_readback_v1');
    \\endif
    select not exists (select 1 from resolvedesk_migrations.applied where version='ticket_assist_v1') as policies_pending \\gset
    \\if :policies_pending
      select (to_regclass('public.refund_reviews') is not null) as installed \\gset
      \\if :installed
        \\echo Adopting previously applied ticket_assist_v1.
      \\else
        ${readFileSync(new URL('./migrations/add_ticket_assist.sql', import.meta.url), 'utf8')}
      \\endif
      insert into resolvedesk_migrations.applied values ('ticket_assist_v1');
    \\endif
    select not exists (select 1 from resolvedesk_migrations.applied where version='ticket_assist_v2') as policies_pending \\gset
    \\if :policies_pending
      select (to_regclass('public.assist_latest_message') is not null) as installed \\gset
      \\if :installed
        \\echo Adopting previously applied ticket_assist_v2.
      \\else
        ${readFileSync(new URL('./migrations/revise_ticket_assist.sql', import.meta.url), 'utf8')}
      \\endif
      insert into resolvedesk_migrations.applied values ('ticket_assist_v2');
    \\endif
    select not exists (select 1 from resolvedesk_migrations.applied where version='auto_turns_v1') as policies_pending \\gset
    \\if :policies_pending
      ${readFileSync(new URL('./migrations/auto_turns.sql', import.meta.url), 'utf8')}
      insert into resolvedesk_migrations.applied values ('auto_turns_v1');
    \\endif
    select not exists (select 1 from resolvedesk_migrations.applied where version='ticket_assist_evidence_v1') as policies_pending \\gset
    \\if :policies_pending
      ${readFileSync(new URL('./migrations/ticket_assist_evidence.sql', import.meta.url), 'utf8')}
      insert into resolvedesk_migrations.applied values ('ticket_assist_evidence_v1');
    \\endif
    select not exists (select 1 from resolvedesk_migrations.applied where version='auto_turn_clarification_v1') as policies_pending \\gset
    \\if :policies_pending
      ${readFileSync(new URL('./migrations/auto_turn_clarification.sql', import.meta.url), 'utf8')}
      insert into resolvedesk_migrations.applied values ('auto_turn_clarification_v1');
    \\endif
    select not exists (select 1 from resolvedesk_migrations.applied where version='telegram_message_intake_v1') as policies_pending \\gset
    \\if :policies_pending
      ${readFileSync(new URL('./migrations/telegram_message_intake_time.sql', import.meta.url), 'utf8')}
      insert into resolvedesk_migrations.applied values ('telegram_message_intake_v1');
    \\endif
    select not exists (select 1 from resolvedesk_migrations.applied where version='refund_review_revision_v1') as policies_pending \\gset
    \\if :policies_pending
      ${readFileSync(new URL('./migrations/fix_refund_review_revision.sql', import.meta.url), 'utf8')}
      insert into resolvedesk_migrations.applied values ('refund_review_revision_v1');
    \\endif
    select not exists (select 1 from resolvedesk_migrations.applied where version='ai_feature_flags_v1') as policies_pending \\gset
    \\if :policies_pending
      select (to_regclass('public.ai_feature_flags') is not null) as installed \\gset
      \\if :installed
        \\echo Adopting previously applied ai_feature_flags_v1.
      \\else
        ${readFileSync(new URL('./migrations/add_ai_feature_flags.sql', import.meta.url), 'utf8')}
      \\endif
      insert into resolvedesk_migrations.applied values ('ai_feature_flags_v1');
    \\endif
    select not exists (select 1 from resolvedesk_migrations.applied where version='policy_vector_rag_v1') as policies_pending \\gset
    \\if :policies_pending
      select (
        to_regclass('public.workspace_policy_chunks') is not null
        and to_regprocedure('public.hybrid_search_workspace_policies(uuid,text,text,extensions.vector,text,integer)') is not null
      ) as installed \\gset
      \\if :installed
        \\echo Adopting previously applied policy_vector_rag_v1.
      \\else
        ${readFileSync(new URL('./migrations/add_policy_vector_rag.sql', import.meta.url), 'utf8')}
      \\endif
      insert into resolvedesk_migrations.applied values ('policy_vector_rag_v1');
    \\endif
    select not exists (select 1 from resolvedesk_migrations.applied where version='parent_child_chunks_v1') as policies_pending \\gset
    \\if :policies_pending
      ${readFileSync(new URL('./migrations/add_parent_child_chunks_v1.sql', import.meta.url), 'utf8')}
      insert into resolvedesk_migrations.applied values ('parent_child_chunks_v1');
    \\endif
    select not exists (select 1 from resolvedesk_migrations.applied where version='policy_section_access_v1') as policies_pending \\gset
    \\if :policies_pending
      ${readFileSync(new URL('./migrations/policy_section_access.sql', import.meta.url), 'utf8')}
      insert into resolvedesk_migrations.applied values ('policy_section_access_v1');
    \\endif
    select not exists (select 1 from resolvedesk_migrations.applied where version='ticket_policy_rag_v2') as policies_pending \\gset
    \\if :policies_pending
      ${readFileSync(new URL('./migrations/ticket_policy_rag_v2.sql', import.meta.url), 'utf8')}
      insert into resolvedesk_migrations.applied values ('ticket_policy_rag_v2');
    \\endif
    notify pgrst, 'reload schema';
  `);

  const backfill = spawnSync(process.execPath, [fileURLToPath(new URL('./migrateBotTokens.js', import.meta.url))], {
    stdio: 'inherit',
  });
  if (backfill.status !== 0) throw new Error('Bot token backfill failed. Fix the reported error and rerun the migration.');
  runSql('alter table public.bots validate constraint bots_encrypted_token;');
  if (process.argv.includes('--policy-vectors')) {
    runSql(`
      select pg_advisory_xact_lock(781534620);
      select not exists (select 1 from resolvedesk_migrations.applied where version='policy_vectors_v1') as policies_pending \\gset
      \\if :policies_pending
        ${readFileSync(new URL('./migrations/add_policy_vectors.sql', import.meta.url), 'utf8')}
        insert into resolvedesk_migrations.applied values ('policy_vectors_v1');
      \\endif
      select not exists (select 1 from resolvedesk_migrations.applied where version='policy_children_v1') as children_pending \\gset
      \\if :children_pending
        ${readFileSync(new URL('./migrations/add_policy_children.sql', import.meta.url), 'utf8')}
        insert into resolvedesk_migrations.applied values ('policy_children_v1');
      \\endif
      notify pgrst, 'reload schema';
    `);
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
