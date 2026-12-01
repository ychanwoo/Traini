begin;
create or replace function public.close_training_week(p_user_id uuid,p_starts_on date,p_timezone text,p_revision text) returns void
language plpgsql security definer set search_path='' as $$
declare s jsonb; day date;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_user_id::text,917));
 day:=(now() at time zone p_timezone)::date;
 if not exists(select 1 from public.profiles where id=p_user_id and training_timezone=p_timezone)
 or p_starts_on is distinct from public.training_closeout_week(day) then raise exception 'closeout_period'; end if;
 s:=public.weekly_review_snapshot(p_user_id,p_starts_on,p_timezone);
 if p_revision is null or p_revision is distinct from s->>'closeoutRevision' then raise exception 'closeout_changed'; end if;
 if not exists (
   select 1 from public.weekly_training_reviews r
   where r.user_id=p_user_id and r.starts_on=p_starts_on and r.timezone=p_timezone
     and r.input_revision=s->>'revision'
 ) then raise exception 'review_required'; end if;
 insert into public.training_week_closeouts(user_id,starts_on,timezone,snapshot_revision)
 values(p_user_id,p_starts_on,p_timezone,p_revision)
 on conflict(user_id,starts_on,timezone) do update set snapshot_revision=excluded.snapshot_revision,closed_at=now()
 where training_week_closeouts.snapshot_revision is distinct from excluded.snapshot_revision;
end $$;
create or replace function public.begin_weekly_review(p_user_id uuid,p_starts_on date,p_timezone text,p_revision text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare existing uuid; job uuid;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_user_id::text,917));
 if p_revision is distinct from (public.weekly_review_snapshot(p_user_id,p_starts_on,p_timezone)->>'revision') then raise exception 'review_changed'; end if;
 select id into existing from public.weekly_training_reviews where user_id=p_user_id and starts_on=p_starts_on and timezone=p_timezone and input_revision=p_revision;
 if found then return jsonb_build_object('state','existing','reviewId',existing); end if;
 update public.training_generation_requests set state='failed',failure_code='interrupted',finished_at=now() where user_id=p_user_id and state='running' and lease_expires_at<=now();
 if exists(select 1 from public.training_generation_requests where user_id=p_user_id and state='running') then return jsonb_build_object('state','busy'); end if;
 if exists(select 1 from public.training_generation_requests where user_id=p_user_id and started_at>now()-interval '60 seconds') or
   (select count(*) from public.training_generation_requests where user_id=p_user_id and started_at>now()-interval '24 hours')>=5 then return jsonb_build_object('state','limited'); end if;
 insert into public.training_generation_requests(user_id,starts_on,state,input_revision,kind) values(p_user_id,p_starts_on,'running',p_revision,'review') returning id into job;
 return jsonb_build_object('state','started','requestId',job);
end $$;

commit;
