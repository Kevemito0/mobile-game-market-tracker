-- 0009: discard the first machine translations, which kept SentencePiece word markers ("▁")
-- because of a decoding bug, and let a corrected engine run replace machine translations.
-- Manual translations are never overwritten.
begin;

delete from text_translations where method = 'machine';

create or replace function store_translations(payload jsonb) returns jsonb
language plpgsql as $$
declare r jsonb; n int := 0;
begin
    for r in select * from jsonb_array_elements(coalesce(payload->'rows', '[]'::jsonb)) loop
        continue when coalesce(trim(r->>'tgt_text'), '') = '' or coalesce(r->>'src_text', '') = '';
        insert into text_translations (src_lang, tgt_lang, src_text, tgt_text, method, engine)
        values ('zh', 'en', r->>'src_text', r->>'tgt_text', 'machine', payload->>'engine')
        on conflict (src_lang, tgt_lang, src_hash) do update
            set tgt_text = excluded.tgt_text, engine = excluded.engine, created_at = now()
            where text_translations.method = 'machine';
        n := n + 1;
    end loop;
    return jsonb_build_object('stored', n);
end $$;

revoke all on function store_translations(jsonb) from public, anon, authenticated;
do $$ begin
    if exists (select 1 from pg_roles where rolname = 'service_role') then
        grant execute on function store_translations(jsonb) to service_role;
    end if;
end $$;

commit;
