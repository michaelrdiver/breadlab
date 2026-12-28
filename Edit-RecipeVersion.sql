begin;

-- Stop if the owner column does not exist or is not a UUID.
do $$
begin
  if not exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'recipes'
      and column_name = 'owner_id'
      and udt_name = 'uuid'
  ) then
    raise exception 'The verified recipe owner column must exist and be a UUID.';
  end if;
end;
$$;

create or replace function public.breadlab_edit_recipe_version(
  p_recipe_id text,
  p_revision_id text,
  p_ingredients jsonb,
  p_method text,
  p_original_ingredients jsonb,
  p_original_method text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := auth.uid();
begin
  if caller is null then
    raise exception 'Sign in before editing a recipe.' using errcode = '42501';
  end if;

  if pg_catalog.jsonb_typeof(p_ingredients) is distinct from 'array' then
    raise exception 'Ingredients must be a list.';
  end if;
  if pg_catalog.jsonb_array_length(p_ingredients) = 0
     or nullif(pg_catalog.btrim(p_method), '') is null then
    raise exception 'Enter ingredients and a method or recipe steps.';
  end if;

  -- The owner check is explicit because this function runs as its owner.
  -- Also reject a stale save if these fields changed after the editor opened.
  update public.recipe_revisions as v
     set ingredients = payload.ingredients,
         method = p_method
    from public.recipes as r,
         pg_catalog.jsonb_populate_record(
           null::public.recipe_revisions,
           pg_catalog.jsonb_build_object('ingredients', p_ingredients)
         ) as payload
   where v.recipe_id = r.id
     and r.id::text = p_recipe_id
     and v.id::text = p_revision_id
     and r."owner_id" = caller
     and r.deleted_at is null
     and v.deleted_at is null
     and pg_catalog.to_jsonb(v.ingredients) is not distinct from p_original_ingredients
     and v.method is not distinct from p_original_method;

  if not found then
    raise exception 'This version changed or is no longer available. Cancel, reload the library, and reopen the version.';
  end if;
end;
$$;

revoke all on function public.breadlab_edit_recipe_version(
  text, text, jsonb, text, jsonb, text
) from public, anon, authenticated;

grant execute on function public.breadlab_edit_recipe_version(
  text, text, jsonb, text, jsonb, text
) to authenticated;

notify pgrst, 'reload schema';

commit;
