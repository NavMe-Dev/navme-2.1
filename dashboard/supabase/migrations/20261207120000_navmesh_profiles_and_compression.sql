-- Keep the normal and accessibility (step-free) navigation meshes on the same
-- project without overloading the single active-navmesh flag. Metadata also records
-- whether the browser compressed the binary before upload.
ALTER TABLE public.navme_media
  ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.navme_media
  DROP CONSTRAINT IF EXISTS navme_media_media_type_check;

ALTER TABLE public.navme_media
  ADD CONSTRAINT navme_media_media_type_check
  CHECK (media_type = ANY (ARRAY[
    'image'::text, 'video'::text, 'model'::text, 'splat'::text,
    'matterport'::text, 'navmesh'::text, 'navmesh_stepfree'::text
  ]));

