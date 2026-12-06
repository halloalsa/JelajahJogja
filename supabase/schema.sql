create table public.reviews (
  id uuid primary key default gen_random_uuid(),
  destination_id text not null check (char_length(destination_id) between 1 and 80),
  nickname text not null check (char_length(btrim(nickname)) between 1 and 30),
  rating smallint not null check (rating between 1 and 5),
  comment text not null check (char_length(btrim(comment)) between 5 and 300),
  is_sample boolean not null default false,
  created_at timestamptz not null default now()
);

create index reviews_destination_idx
  on public.reviews (destination_id, created_at desc);

alter table public.reviews enable row level security;

create policy "reviews_select_public" on public.reviews
  for select to anon using (true);

create policy "reviews_insert_public" on public.reviews
  for insert to anon with check (is_sample = false);

revoke all on public.reviews from anon;
grant select, insert on public.reviews to anon;
