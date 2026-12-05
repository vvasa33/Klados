-- Local organizations and projects. Provision Auth users separately through Studio.
insert into public.organizations (id, name, slug) values
  ('00000000-0000-4000-8000-000000000001', 'Klados Lab', 'klados-lab'),
  ('00000000-0000-4000-8000-000000000002', 'Independent Lab', 'independent-lab');
insert into public.projects (organization_id, name, slug) values
  ('00000000-0000-4000-8000-000000000001', 'Core Platform', 'core-platform'),
  ('00000000-0000-4000-8000-000000000002', 'Private Project', 'private-project');
