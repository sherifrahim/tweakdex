-- Open-source catalogue seed, applied to the live project on 2026-12-27 as the trusted backend.
-- Metadata and links to official releases only. No binaries are downloaded or hosted.
-- Each licence and source repository was checked by hand on 2026-12-27; evidence is stored in apps.rights_evidence.
-- Not idempotent: run once on an empty catalogue. The worker refreshes listings on its first sync.

do $seed$
declare
  r_utm uuid; r_ish uuid; r_itor uuid; r_cry uuid;
  a uuid;
  v_actor text := 'open-source seed (trusted backend, requested by owner)';
  v_checked text := 'checked 2026-12-27';
  rec record;
begin
  -- Developer-published AltStore sources
  insert into public.repositories (name, slug, source_url, format, description, homepage_url, status, last_sync_stats)
  values ('UTM Repository', 'utm', 'https://alt.getutm.app', 'altstore',
          'Official AltStore source published by the UTM developers.', 'https://github.com/utmapp/UTM', 'active',
          jsonb_build_object('apps', 2, 'seeded', true))
  returning id into r_utm;
  insert into public.repositories (name, slug, source_url, format, description, homepage_url, status, last_sync_stats)
  values ('iSH', 'ish', 'https://ish.app/altstore.json', 'altstore',
          'Official AltStore source published by the iSH project.', 'https://ish.app', 'active',
          jsonb_build_object('apps', 1, 'seeded', true))
  returning id into r_ish;
  insert into public.repositories (name, slug, source_url, format, description, homepage_url, status, last_sync_stats)
  values ('iTorrent Source', 'itorrent', 'https://xitrix.github.io/iTorrent/AltStore.json', 'altstore',
          'Official AltStore source published by the iTorrent developer, linked from the project README.',
          'https://github.com/XITRIX/iTorrent', 'active',
          jsonb_build_object('apps', 1, 'seeded', true))
  returning id into r_itor;
  insert into public.repositories (name, slug, source_url, format, description, homepage_url, status, last_sync_stats)
  values ('crystall1ne.dev', 'crystall1ne', 'https://alt.crystall1ne.dev', 'altstore',
          'AltStore source run by the lead iOS developer of PojavLauncher.', 'https://github.com/PojavLauncherTeam/PojavLauncher_iOS', 'active',
          jsonb_build_object('apps', 1, 'seeded', true))
  returning id into r_cry;

  for rec in select * from (values
    (r_utm, 'utm', 'UTM', 'Virtual machines for iOS (with JIT support)', 'osy', 'com.utmapp.UTM',
     'https://github.com/utmapp/UTM', 'Apache-2.0', 'https://alt.getutm.app/icon.png',
     'Full system emulator and virtual machine host for iOS, based on QEMU. This build needs JIT.',
     'Apache-2.0 per the LICENSE file and license sidebar of the public repository github.com/utmapp/UTM. Listed in the developers'' own AltStore source alt.getutm.app. Release asset hosted on the project''s GitHub releases.',
     array['developer-tools','utilities'], '5.0.9', '', '2026-11-18T09:03:04Z'::timestamptz, '14.0',
     'https://github.com/utmapp/UTM/releases/download/v5.0.9-2/UTM.ipa'),
    (r_utm, 'utm-se', 'UTM SE', 'Virtual machines for iOS (without JIT support)', 'osy', 'com.utmapp.UTM-SE',
     'https://github.com/utmapp/UTM', 'Apache-2.0', 'https://alt.getutm.app/icon.png',
     'Slower edition of UTM that runs without JIT, for devices where JIT is not available.',
     'Apache-2.0 per the LICENSE file and license sidebar of the public repository github.com/utmapp/UTM. Listed in the developers'' own AltStore source alt.getutm.app. Release asset hosted on the project''s GitHub releases.',
     array['developer-tools','utilities'], '5.0.9', '', '2026-11-18T09:03:04Z'::timestamptz, '14.0',
     'https://github.com/utmapp/UTM/releases/download/v5.0.9-2/UTM-SE.ipa'),
    (r_ish, 'ish', 'iSH', 'Linux shell for iOS', 'Theodore Dubois and contributors', 'app.ish.iSH',
     'https://github.com/ish-app/ish', 'GPL-3.0', 'https://ish.app/assets/icon-full.png',
     'iSH is a project to get a Linux shell environment running locally on your iOS device, using a usermode x86 emulator.',
     'GPLv3 per LICENSE.md in the public repository github.com/ish-app/ish, with additional terms in LICENSE.IOS; later contributions are also GPLv2. Listed in the project''s own AltStore source ish.app/altstore.json.',
     array['developer-tools','utilities'], null, null, null, null,
     'https://github.com/ish-app/ish/releases/download/builds/813/iSH.ipa'),
    (r_itor, 'itorrent', 'iTorrent', 'Torrent client for iOS', 'XITRIX', 'com.xitrix.iTorrent2',
     'https://github.com/XITRIX/iTorrent', 'MIT', 'https://raw.githubusercontent.com/XITRIX/xitrix.github.io/master/icon.png',
     'Torrent client for iOS with Files app support.',
     'MIT per the license sidebar and License section of the public repository github.com/XITRIX/iTorrent. The README links the developer''s own AltStore source xitrix.github.io/iTorrent/AltStore.json.',
     array['utilities','media'], '2.3.0', '1', '2026-12-01T13:25:01Z'::timestamptz, '16.0',
     'https://github.com/XITRIX/iTorrent/releases/download/v2.3.0-1/iTorrent.ipa'),
    (r_cry, 'pojavlauncher', 'PojavLauncher iOS', 'Minecraft: Java Edition launcher for iOS', 'PojavLauncherTeam', 'net.kdt.pojavlauncher',
     'https://github.com/PojavLauncherTeam/PojavLauncher_iOS', 'GPL-3.0',
     'https://raw.githubusercontent.com/PojavLauncherTeam/PojavLauncher_iOS/main/Natives/Assets.xcassets/AppIcon-Dark.appiconset/AppIcon-Dark_1024x1024.png',
     'Launcher for Minecraft: Java Edition on iOS. The project was archived on Sep 23, 2025 and no longer receives updates.',
     'GPL-3.0 per the license sidebar of the public repository github.com/PojavLauncherTeam/PojavLauncher_iOS (archived Sep 23, 2025). Listed in alt.crystall1ne.dev, run by the lead iOS port developer named in the README. Release asset hosted on the project''s GitHub releases.',
     array['games'], '2.2', '', '2023-05-06T17:00:00-05:00'::timestamptz, '12.2',
     'https://github.com/PojavLauncherTeam/PojavLauncher_iOS/releases/download/v2.2/net.kdt.pojavlauncher-2.2-ios.ipa')
  ) as t(repo, slug, name, subtitle, dev, bundle, src, lic, icon, descr, evidence, cats, ver, build, rel, minos, dl)
  loop
    insert into public.apps (slug, name, subtitle, description, developer_name, bundle_id, source_code_url,
                             license_spdx, icon_url, rights_status, rights_evidence, rights_verified_at, moderation_status)
    values (rec.slug, rec.name, rec.subtitle, rec.descr, rec.dev, rec.bundle, rec.src,
            rec.lic, rec.icon, 'open_source', rec.evidence || ' (' || v_checked || ')', now(), 'approved')
    returning id into a;

    insert into public.app_categories (app_id, category_id)
    select a, c.id from public.categories c where c.slug::text = any(rec.cats);

    insert into public.repository_apps (repository_id, app_id, external_bundle_id, external_name, external_version,
                                        external_download_url, external_payload, version_source)
    values (rec.repo, a, rec.bundle, rec.name, rec.ver, rec.dl,
            jsonb_build_object('name', rec.name, 'developer', rec.dev, 'subtitle', rec.subtitle,
                               'icon_url', rec.icon, 'seeded', true,
                               'versions', case when rec.ver is null then '[]'::jsonb else jsonb_build_array(
                                 jsonb_build_object('version', rec.ver, 'build', rec.build, 'date', rec.rel,
                                                    'min_os', rec.minos, 'notes', null, 'size', null)) end),
            true);

    if rec.ver is not null then
      insert into public.app_versions (app_id, version, build, min_os_version, released_at, source_repository_id)
      values (a, rec.ver, rec.build, rec.minos, rec.rel, rec.repo);
    end if;

    perform app_private.log_event('moderation.seed_approved', 'apps', a, jsonb_build_object(
      'to', 'approved', 'rights', 'open_source', 'license', rec.lic, 'source_code_url', rec.src,
      'evidence', rec.evidence, 'categories', to_jsonb(rec.cats), 'version_source_repository', rec.repo,
      'actor', v_actor));
  end loop;

  for rec in select id from public.repositories where id in (r_utm, r_ish, r_itor, r_cry) loop
    perform app_private.log_event('moderation.repository_active', 'repositories', rec.id,
      jsonb_build_object('from', null, 'to', 'active', 'reason', 'developer-published source for verified open-source apps', 'actor', v_actor));
  end loop;
end
$seed$;
