-- Disposable CI database only. Minimal stand-ins for Supabase authentication
-- and membership, with real production record versioning and atomic RPC migrations.
create role anon nologin;
create role authenticated nologin;
create schema auth;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
$$;
create table public.workspaces(id uuid primary key,name text not null,slug text not null unique);
create table public.workspace_members(workspace_id uuid references public.workspaces(id),user_id uuid references auth.users(id),role text not null,primary key(workspace_id,user_id));
create function public.can_edit_workspace(ws uuid) returns boolean language sql stable as $$
  select exists(select 1 from public.workspace_members m where m.workspace_id=ws and m.user_id=auth.uid() and m.role in ('owner','editor'))
$$;
create table public.tracker_records(
  workspace_id uuid not null references public.workspaces(id),
  record_type text not null,record_id text not null,data jsonb not null default '{}',
  deleted_at timestamptz,created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id),updated_client text,
  primary key(workspace_id,record_type,record_id)
);
insert into auth.users values('11111111-1111-4111-8111-111111111111');
insert into public.workspaces values('1ead2eeb-4aeb-443f-bdf7-ad7a1c901bca','Synthetic CI fixture','ci-only');
insert into public.workspace_members values('1ead2eeb-4aeb-443f-bdf7-ad7a1c901bca','11111111-1111-4111-8111-111111111111','owner');
