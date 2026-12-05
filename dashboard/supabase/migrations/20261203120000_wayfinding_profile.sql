-- Wayfinding self-service profile fields for navme-2.0-dev.
-- Additive migration: the editor profile RPCs remain unchanged.

ALTER TABLE public.navme_accounts
  ADD COLUMN IF NOT EXISTS phone text,
  ADD COLUMN IF NOT EXISTS bio text,
  ADD COLUMN IF NOT EXISTS avatar_url text;

CREATE OR REPLACE FUNCTION public.account_get_own_wayfinding_profile(
  p_email text,
  p_password text
)
RETURNS TABLE (
  account_id uuid,
  email text,
  display_name text,
  phone text,
  bio text,
  avatar_url text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  aid uuid;
  acc public.navme_accounts%ROWTYPE;
BEGIN
  aid := public.verify_navme_account(p_email, p_password);
  IF aid IS NULL THEN RAISE EXCEPTION 'Invalid credentials'; END IF;
  SELECT * INTO acc FROM public.navme_accounts WHERE id = aid;
  IF NOT FOUND OR NOT acc.is_active THEN RAISE EXCEPTION 'Invalid credentials'; END IF;
  RETURN QUERY SELECT acc.id, acc.email, acc.display_name, acc.phone, acc.bio, acc.avatar_url;
END;
$$;

CREATE OR REPLACE FUNCTION public.account_update_own_wayfinding_profile(
  p_email text,
  p_password text,
  p_display_name text DEFAULT NULL,
  p_new_email text DEFAULT NULL,
  p_phone text DEFAULT NULL,
  p_bio text DEFAULT NULL,
  p_avatar_url text DEFAULT NULL
)
RETURNS TABLE (
  account_id uuid,
  email text,
  display_name text,
  phone text,
  bio text,
  avatar_url text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  aid uuid;
  acc public.navme_accounts%ROWTYPE;
  next_email text;
  conflict_id uuid;
BEGIN
  aid := public.verify_navme_account(p_email, p_password);
  IF aid IS NULL THEN RAISE EXCEPTION 'Invalid credentials'; END IF;
  SELECT * INTO acc FROM public.navme_accounts WHERE id = aid;
  IF NOT FOUND OR NOT acc.is_active THEN RAISE EXCEPTION 'Invalid credentials'; END IF;

  next_email := COALESCE(NULLIF(trim(p_new_email), ''), acc.email);
  IF lower(trim(next_email)) <> lower(trim(acc.email)) THEN
    SELECT id INTO conflict_id FROM public.navme_accounts
      WHERE lower(trim(email)) = lower(trim(next_email)) AND id <> aid LIMIT 1;
    IF conflict_id IS NOT NULL THEN RAISE EXCEPTION 'Email already in use'; END IF;
  END IF;

  UPDATE public.navme_accounts
  SET email = next_email,
      display_name = CASE WHEN p_display_name IS NULL THEN acc.display_name ELSE NULLIF(trim(p_display_name), '') END,
      phone = CASE WHEN p_phone IS NULL THEN acc.phone ELSE NULLIF(trim(p_phone), '') END,
      bio = CASE WHEN p_bio IS NULL THEN acc.bio ELSE NULLIF(trim(p_bio), '') END,
      avatar_url = CASE WHEN p_avatar_url IS NULL THEN acc.avatar_url ELSE NULLIF(trim(p_avatar_url), '') END,
      updated_at = now()
  WHERE id = aid
  RETURNING id, navme_accounts.email, navme_accounts.display_name,
            navme_accounts.phone, navme_accounts.bio, navme_accounts.avatar_url
  INTO account_id, email, display_name, phone, bio, avatar_url;
  RETURN NEXT;
END;
$$;

GRANT EXECUTE ON FUNCTION public.account_get_own_wayfinding_profile(text, text) TO anon, authenticated, PUBLIC;
GRANT EXECUTE ON FUNCTION public.account_update_own_wayfinding_profile(text, text, text, text, text, text, text) TO anon, authenticated, PUBLIC;
