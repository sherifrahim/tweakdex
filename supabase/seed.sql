-- Reference data. Applied by `supabase db reset` locally and safe to run more than once.
insert into public.categories (slug, name, description, sort_order) values
  ('productivity', 'Productivity', 'Notes, tasks, documents and focus tools.', 10),
  ('developer-tools', 'Developer Tools', 'Terminals, editors, network and debugging utilities.', 20),
  ('utilities', 'Utilities', 'Small tools that do one job well.', 30),
  ('media', 'Media', 'Players, readers and viewers.', 40),
  ('privacy-security', 'Privacy & Security', 'Blockers, password managers, encryption.', 50),
  ('emulators', 'Emulators', 'Emulators for hardware you own. ROMs are never listed or hosted.', 60),
  ('education', 'Education', 'Learning and reference.', 70),
  ('social', 'Social', 'Open clients for open networks.', 80),
  ('games', 'Games', 'Open-source and freely redistributable games.', 90)
on conflict (slug) do update set name = excluded.name, description = excluded.description,
  sort_order = excluded.sort_order;
