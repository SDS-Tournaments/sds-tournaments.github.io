update public.sponsors
set logo_url = '/sponsors/carx-technologies.png'
where tier = 'general' and lower(name) = 'carx technologies';

update public.sponsors
set logo_url = '/sponsors/active.jpg',
    url = 'https://discord.gg/3bHwQP2v6T',
    active = true
where tier = 'partner' and lower(name) = 'active';

insert into public.sponsors (name, logo_url, url, tier, on_overlay)
select 'Active', '/sponsors/active.jpg', 'https://discord.gg/3bHwQP2v6T', 'partner', false
where not exists (
  select 1 from public.sponsors where tier = 'partner' and lower(name) = 'active'
);
