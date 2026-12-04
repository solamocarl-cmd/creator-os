\set ON_ERROR_STOP off
\set A '00000000-0000-0000-0000-00000000000a'
\set B '00000000-0000-0000-0000-00000000000b'
create temp table results (name text, ok boolean);
grant all on results to authenticated, anon;

-- User A writes
set role authenticated;
select set_config('request.jwt.claim.sub', :'A', false);
insert into public.records (store, id, data, updated_at) values ('projects', 'p1', '{"title":"A"}', '2000-01-01');
insert into results select 'A sees own row', count(*) = 1 from public.records;
insert into results select 'server sets updated_at', updated_at > now() - interval '1 minute' from public.records where id = 'p1';
insert into public.records (store, id, data) values ('timelineVersions', 'v1', '{"hash":"x"}');
reset role;

-- User B cannot see, change or impersonate
set role authenticated;
select set_config('request.jwt.claim.sub', :'B', false);
insert into results select 'B sees nothing of A', count(*) = 0 from public.records;
with u as (update public.records set data = '{"title":"hacked"}' where id = 'p1' returning 1) insert into results select 'B cannot update A', count(*) = 0 from u;
with d as (delete from public.records where id = 'p1' returning 1) insert into results select 'B cannot delete A', count(*) = 0 from d;
do $$ begin
  insert into public.records (owner_id, store, id, data) values ('00000000-0000-0000-0000-00000000000a', 'projects', 'evil', '{}');
  insert into results values ('B cannot write as A', false);
exception when others then insert into results values ('B cannot write as A', true);
end $$;
do $$ begin
  insert into public.records (store, id, data) values ('secrets', 'k', '{}');
  insert into results values ('unknown stores rejected', false);
exception when others then insert into results values ('unknown stores rejected', true);
end $$;
reset role;

-- A cannot rewrite a timeline version or move a row to another owner
set role authenticated;
select set_config('request.jwt.claim.sub', :'A', false);
do $$ begin
  update public.records set data = '{"hash":"y"}' where id = 'v1';
  insert into results values ('versions immutable', false);
exception when others then insert into results values ('versions immutable', true);
end $$;
with t as (update public.records set deleted = true where id = 'v1' returning 1) insert into results select 'versions can be deleted', count(*) = 1 from t;
do $$ begin
  update public.records set owner_id = '00000000-0000-0000-0000-00000000000b' where id = 'p1';
  insert into results values ('owner cannot change', false);
exception when others then insert into results values ('owner cannot change', true);
end $$;
-- Storage: own folder only
insert into storage.objects (bucket_id, name) values ('media', :'A' || '/blob1');
insert into results select 'A uploads to own folder', count(*) = 1 from storage.objects;
do $$ begin
  insert into storage.objects (bucket_id, name) values ('media', '00000000-0000-0000-0000-00000000000b/x');
  insert into results values ('A cannot upload into B folder', false);
exception when others then insert into results values ('A cannot upload into B folder', true);
end $$;
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', :'B', false);
insert into results select 'B cannot list A media', count(*) = 0 from storage.objects;
reset role;

-- Anonymous: nothing
set role anon;
do $$ begin
  perform count(*) from public.records;
  insert into results values ('anon cannot read', false);
exception when others then insert into results values ('anon cannot read', true);
end $$;
reset role;

select name, case when ok then 'PASS' else 'FAIL' end from results;
select case when bool_and(ok) then 'ALL PASS' else 'SOME FAILED' end from results;
