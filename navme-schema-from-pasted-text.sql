-- Recreates the 35 public tables and inline constraints present in the supplied snapshot.
-- Schema only: no rows, RLS policies, grants, standalone indexes, functions, or triggers.
-- Run on an empty target project; this script does not drop existing objects.
BEGIN;


CREATE TABLE public.site_settings (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  client_name text NOT NULL,
  client_slug text NOT NULL UNIQUE,
  package_code text NOT NULL DEFAULT 'university_enterprise'::text,
  ar_enabled boolean NOT NULL DEFAULT true,
  offline_enabled boolean NOT NULL DEFAULT true,
  voice_enabled boolean NOT NULL DEFAULT true,
  settings_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT site_settings_pkey PRIMARY KEY (id)
);
CREATE TABLE public.users (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  auth_user_id uuid UNIQUE,
  email text NOT NULL UNIQUE,
  full_name text,
  role text NOT NULL DEFAULT 'viewer'::text CHECK (role = ANY (ARRAY['admin'::text, 'editor'::text, 'viewer'::text])),
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT users_pkey PRIMARY KEY (id)
);
CREATE TABLE public.languages (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  lang_code text NOT NULL UNIQUE,
  label text NOT NULL,
  is_default boolean NOT NULL DEFAULT false,
  CONSTRAINT languages_pkey PRIMARY KEY (id)
);
CREATE TABLE public.buildings (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  navme_map_id uuid NOT NULL,
  storage_base_url text NOT NULL,
  name text NOT NULL,
  address text,
  embed_url text NOT NULL,
  default_sweep_id text,
  settings_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  navme_map_slug text,
  CONSTRAINT buildings_pkey PRIMARY KEY (id)
);
CREATE TABLE public.blocks (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  building_id uuid NOT NULL,
  name text NOT NULL,
  CONSTRAINT blocks_pkey PRIMARY KEY (id),
  CONSTRAINT blocks_building_id_fkey FOREIGN KEY (building_id) REFERENCES public.buildings(id)
);
CREATE TABLE public.floors (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  building_id uuid NOT NULL,
  block_id uuid,
  floor_number integer NOT NULL,
  name text NOT NULL,
  elevation_z double precision NOT NULL DEFAULT 0,
  plan_image_url text,
  plan_meta_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT floors_pkey PRIMARY KEY (id),
  CONSTRAINT floors_building_id_fkey FOREIGN KEY (building_id) REFERENCES public.buildings(id),
  CONSTRAINT floors_block_id_fkey FOREIGN KEY (block_id) REFERENCES public.blocks(id)
);
CREATE TABLE public.sweeps (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  building_id uuid NOT NULL,
  floor_id uuid NOT NULL,
  sweep_index integer NOT NULL,
  sweep_key text NOT NULL,
  name text,
  x double precision NOT NULL,
  y double precision NOT NULL,
  z double precision NOT NULL,
  yaw double precision NOT NULL DEFAULT 0,
  CONSTRAINT sweeps_pkey PRIMARY KEY (id),
  CONSTRAINT sweeps_building_id_fkey FOREIGN KEY (building_id) REFERENCES public.buildings(id),
  CONSTRAINT sweeps_floor_id_fkey FOREIGN KEY (floor_id) REFERENCES public.floors(id)
);
CREATE TABLE public.nav_nodes (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  building_id uuid NOT NULL,
  floor_id uuid NOT NULL,
  sweep_id uuid,
  x double precision NOT NULL,
  y double precision NOT NULL,
  z double precision NOT NULL,
  node_type text NOT NULL DEFAULT 'walkable'::text CHECK (node_type = ANY (ARRAY['walkable'::text, 'stairs'::text, 'elevator'::text, 'escalator'::text, 'entrance'::text, 'exit'::text])),
  is_accessible boolean NOT NULL DEFAULT true,
  is_active boolean NOT NULL DEFAULT true,
  CONSTRAINT nav_nodes_pkey PRIMARY KEY (id),
  CONSTRAINT nav_nodes_building_id_fkey FOREIGN KEY (building_id) REFERENCES public.buildings(id),
  CONSTRAINT nav_nodes_floor_id_fkey FOREIGN KEY (floor_id) REFERENCES public.floors(id),
  CONSTRAINT nav_nodes_sweep_id_fkey FOREIGN KEY (sweep_id) REFERENCES public.sweeps(id)
);
CREATE TABLE public.nav_edges (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  from_node_id uuid NOT NULL,
  to_node_id uuid NOT NULL,
  weight double precision NOT NULL,
  is_accessible boolean NOT NULL DEFAULT true,
  bidirectional boolean NOT NULL DEFAULT true,
  CONSTRAINT nav_edges_pkey PRIMARY KEY (id),
  CONSTRAINT nav_edges_from_node_id_fkey FOREIGN KEY (from_node_id) REFERENCES public.nav_nodes(id),
  CONSTRAINT nav_edges_to_node_id_fkey FOREIGN KEY (to_node_id) REFERENCES public.nav_nodes(id)
);
CREATE TABLE public.vertical_connections (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  building_id uuid NOT NULL,
  name text NOT NULL,
  connection_type text NOT NULL CHECK (connection_type = ANY (ARRAY['stairs'::text, 'elevator'::text, 'escalator'::text])),
  is_accessible boolean NOT NULL DEFAULT false,
  node_ids_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  CONSTRAINT vertical_connections_pkey PRIMARY KEY (id),
  CONSTRAINT vertical_connections_building_id_fkey FOREIGN KEY (building_id) REFERENCES public.buildings(id)
);
CREATE TABLE public.categories (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  name text NOT NULL,
  icon text,
  color text,
  parent_id uuid,
  sort_order integer NOT NULL DEFAULT 0,
  CONSTRAINT categories_pkey PRIMARY KEY (id),
  CONSTRAINT categories_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES public.categories(id)
);
CREATE TABLE public.pois (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  building_id uuid NOT NULL,
  floor_id uuid NOT NULL,
  sweep_id uuid,
  nav_node_id uuid,
  category_id uuid,
  name text NOT NULL,
  description text,
  x double precision NOT NULL,
  y double precision NOT NULL,
  z double precision NOT NULL,
  working_hours text,
  contact_info text,
  is_accessible boolean NOT NULL DEFAULT true,
  metadata_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT pois_pkey PRIMARY KEY (id),
  CONSTRAINT pois_building_id_fkey FOREIGN KEY (building_id) REFERENCES public.buildings(id),
  CONSTRAINT pois_floor_id_fkey FOREIGN KEY (floor_id) REFERENCES public.floors(id),
  CONSTRAINT pois_sweep_id_fkey FOREIGN KEY (sweep_id) REFERENCES public.sweeps(id),
  CONSTRAINT pois_nav_node_id_fkey FOREIGN KEY (nav_node_id) REFERENCES public.nav_nodes(id),
  CONSTRAINT pois_category_id_fkey FOREIGN KEY (category_id) REFERENCES public.categories(id)
);
CREATE TABLE public.media (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  poi_id uuid NOT NULL,
  media_type text NOT NULL CHECK (media_type = ANY (ARRAY['image'::text, 'video'::text, 'audio'::text])),
  url text NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  CONSTRAINT media_pkey PRIMARY KEY (id),
  CONSTRAINT media_poi_id_fkey FOREIGN KEY (poi_id) REFERENCES public.pois(id)
);
CREATE TABLE public.guided_tours (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  building_id uuid NOT NULL,
  name text NOT NULL,
  description text,
  is_active boolean NOT NULL DEFAULT true,
  CONSTRAINT guided_tours_pkey PRIMARY KEY (id),
  CONSTRAINT guided_tours_building_id_fkey FOREIGN KEY (building_id) REFERENCES public.buildings(id)
);
CREATE TABLE public.guided_tour_stops (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  tour_id uuid NOT NULL,
  sweep_id uuid,
  poi_id uuid,
  stop_order integer NOT NULL,
  narration_text text,
  audio_url text,
  camera_yaw double precision,
  camera_pitch double precision,
  CONSTRAINT guided_tour_stops_pkey PRIMARY KEY (id),
  CONSTRAINT guided_tour_stops_tour_id_fkey FOREIGN KEY (tour_id) REFERENCES public.guided_tours(id),
  CONSTRAINT guided_tour_stops_sweep_id_fkey FOREIGN KEY (sweep_id) REFERENCES public.sweeps(id),
  CONSTRAINT guided_tour_stops_poi_id_fkey FOREIGN KEY (poi_id) REFERENCES public.pois(id)
);
CREATE TABLE public.user_preferences (
  user_id uuid NOT NULL,
  preferred_lang text NOT NULL DEFAULT 'en'::text,
  voice_enabled boolean NOT NULL DEFAULT true,
  avoid_stairs boolean NOT NULL DEFAULT false,
  prefer_elevators boolean NOT NULL DEFAULT false,
  wheelchair_only boolean NOT NULL DEFAULT false,
  share_location_ok boolean NOT NULL DEFAULT false,
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT user_preferences_pkey PRIMARY KEY (user_id),
  CONSTRAINT user_preferences_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id)
);
CREATE TABLE public.saved_places (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  poi_id uuid NOT NULL,
  label text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT saved_places_pkey PRIMARY KEY (id),
  CONSTRAINT saved_places_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id),
  CONSTRAINT saved_places_poi_id_fkey FOREIGN KEY (poi_id) REFERENCES public.pois(id)
);
CREATE TABLE public.recent_destinations (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  poi_id uuid NOT NULL,
  visited_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT recent_destinations_pkey PRIMARY KEY (id),
  CONSTRAINT recent_destinations_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id),
  CONSTRAINT recent_destinations_poi_id_fkey FOREIGN KEY (poi_id) REFERENCES public.pois(id)
);
CREATE TABLE public.shared_locations (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  creator_id uuid,
  building_id uuid NOT NULL,
  floor_id uuid NOT NULL,
  sweep_id uuid,
  x double precision NOT NULL,
  y double precision NOT NULL,
  z double precision NOT NULL,
  label text,
  share_token text NOT NULL UNIQUE,
  expires_at timestamp with time zone NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT shared_locations_pkey PRIMARY KEY (id),
  CONSTRAINT shared_locations_creator_id_fkey FOREIGN KEY (creator_id) REFERENCES public.users(id),
  CONSTRAINT shared_locations_building_id_fkey FOREIGN KEY (building_id) REFERENCES public.buildings(id),
  CONSTRAINT shared_locations_floor_id_fkey FOREIGN KEY (floor_id) REFERENCES public.floors(id),
  CONSTRAINT shared_locations_sweep_id_fkey FOREIGN KEY (sweep_id) REFERENCES public.sweeps(id)
);
CREATE TABLE public.ar_sessions (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid,
  building_id uuid NOT NULL,
  started_at timestamp with time zone NOT NULL DEFAULT now(),
  ended_at timestamp with time zone,
  device_info jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT ar_sessions_pkey PRIMARY KEY (id),
  CONSTRAINT ar_sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id),
  CONSTRAINT ar_sessions_building_id_fkey FOREIGN KEY (building_id) REFERENCES public.buildings(id)
);
CREATE TABLE public.ar_events (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL,
  event_type text NOT NULL,
  node_id uuid,
  poi_id uuid,
  payload_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT ar_events_pkey PRIMARY KEY (id),
  CONSTRAINT ar_events_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.ar_sessions(id),
  CONSTRAINT ar_events_node_id_fkey FOREIGN KEY (node_id) REFERENCES public.nav_nodes(id),
  CONSTRAINT ar_events_poi_id_fkey FOREIGN KEY (poi_id) REFERENCES public.pois(id)
);
CREATE TABLE public.offline_packages (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  building_id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1,
  bundle_url text NOT NULL,
  size_bytes bigint NOT NULL DEFAULT 0,
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT offline_packages_pkey PRIMARY KEY (id),
  CONSTRAINT offline_packages_building_id_fkey FOREIGN KEY (building_id) REFERENCES public.buildings(id)
);
CREATE TABLE public.feedback (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid,
  building_id uuid NOT NULL,
  floor_id uuid,
  poi_id uuid,
  issue_type text NOT NULL DEFAULT 'general'::text CHECK (issue_type = ANY (ARRAY['general'::text, 'wrong_location'::text, 'inaccessible_route'::text, 'navigation_error'::text])),
  rating integer CHECK (rating >= 1 AND rating <= 5),
  comment text,
  status text NOT NULL DEFAULT 'open'::text CHECK (status = ANY (ARRAY['open'::text, 'resolved'::text, 'dismissed'::text])),
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT feedback_pkey PRIMARY KEY (id),
  CONSTRAINT feedback_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id),
  CONSTRAINT feedback_building_id_fkey FOREIGN KEY (building_id) REFERENCES public.buildings(id),
  CONSTRAINT feedback_floor_id_fkey FOREIGN KEY (floor_id) REFERENCES public.floors(id),
  CONSTRAINT feedback_poi_id_fkey FOREIGN KEY (poi_id) REFERENCES public.pois(id)
);
CREATE TABLE public.navme_logins (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  password text NOT NULL DEFAULT ''::text,
  poi_type text NOT NULL,
  map_code text NOT NULL DEFAULT ''::text,
  client_id text NOT NULL DEFAULT ''::text,
  client_secret text NOT NULL DEFAULT ''::text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  navme_map_slug text,
  CONSTRAINT navme_logins_pkey PRIMARY KEY (id)
);
CREATE TABLE public.navme_project_features (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  poi_type text NOT NULL UNIQUE,
  features jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  assistant boolean NOT NULL DEFAULT false,
  block_enabled boolean NOT NULL DEFAULT false,
  companion_model text,
  custom_media boolean NOT NULL DEFAULT false,
  facilities boolean NOT NULL DEFAULT false,
  feedback boolean NOT NULL DEFAULT false,
  fps_display boolean NOT NULL DEFAULT false,
  guided_tours boolean NOT NULL DEFAULT false,
  languages boolean NOT NULL DEFAULT false,
  localization_display boolean NOT NULL DEFAULT false,
  matterport_navigation boolean NOT NULL DEFAULT false,
  mini3d_gta_embed boolean NOT NULL DEFAULT false,
  navme_gmap_enabled boolean NOT NULL DEFAULT false,
  navme_robo_companion boolean NOT NULL DEFAULT false,
  people_search boolean NOT NULL DEFAULT false,
  save_location boolean NOT NULL DEFAULT false,
  snapshot boolean NOT NULL DEFAULT false,
  treasure boolean NOT NULL DEFAULT false,
  walkthrough_mode text,
  whatsapp boolean NOT NULL DEFAULT false,
  CONSTRAINT navme_project_features_pkey PRIMARY KEY (id)
);
CREATE TABLE public.treasure_items (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  poi_type text NOT NULL,
  name text,
  sort_order integer NOT NULL DEFAULT 0,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  organization_id uuid,
  CONSTRAINT treasure_items_pkey PRIMARY KEY (id)
);
CREATE TABLE public.navme_blocks (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  poi_type text NOT NULL,
  zone_name text NOT NULL DEFAULT ''::text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  organization_id uuid,
  CONSTRAINT navme_blocks_pkey PRIMARY KEY (id)
);
CREATE TABLE public.navme_categories (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  poi_type text NOT NULL,
  name text NOT NULL,
  icon text,
  color text,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  organization_id uuid,
  category_names jsonb NOT NULL DEFAULT '[]'::jsonb,
  category_type text,
  icon_key text,
  name_ar text,
  name_en text,
  name_hi text,
  name_bn text,
  name_es text,
  name_fr text,
  name_de text,
  name_zh text,
  name_ta text,
  name_te text,
  name_kn text,
  name_ml text,
  name_mr text,
  name_gu text,
  name_pa text,
  name_ur text,
  name_pt text,
  name_ru text,
  name_ja text,
  name_ko text,
  CONSTRAINT navme_categories_pkey PRIMARY KEY (id)
);
CREATE TABLE public.navme_media (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  poi_type text NOT NULL,
  poi_id uuid,
  media_type text,
  url text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  organization_id uuid,
  media_url text,
  is_active boolean NOT NULL DEFAULT true,
  file_name text,
  mime_type text,
  media_url_ios text,
  label text,
  pos_x double precision DEFAULT 0,
  pos_y double precision DEFAULT 0,
  pos_z double precision DEFAULT 0,
  rot_x double precision DEFAULT 0,
  rot_y double precision DEFAULT 0,
  rot_z double precision DEFAULT 0,
  scale_x double precision DEFAULT 1,
  scale_y double precision DEFAULT 1,
  scale_z double precision DEFAULT 1,
  width double precision DEFAULT 1,
  height double precision DEFAULT 1,
  redirect_link text,
  created_by uuid,
  CONSTRAINT navme_media_pkey PRIMARY KEY (id)
);
CREATE TABLE public.navme_floors (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  poi_type text NOT NULL,
  name text NOT NULL,
  floor_number integer DEFAULT 0,
  slice_y double precision DEFAULT 0,
  sort_order integer NOT NULL DEFAULT 0,
  plan_url text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  organization_id uuid,
  CONSTRAINT navme_floors_pkey PRIMARY KEY (id)
);
CREATE TABLE public.navme_pois (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  poi_type text NOT NULL,
  poi_name text NOT NULL,
  floor_id uuid,
  category_id uuid,
  x double precision DEFAULT 0,
  y double precision DEFAULT 0,
  z double precision DEFAULT 0,
  description text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  category_type text,
  floor_name text,
  block_name text,
  sweep_id text,
  is_accessible boolean NOT NULL DEFAULT true,
  is_active boolean NOT NULL DEFAULT true,
  expected_pos_x double precision DEFAULT 0,
  expected_pos_y double precision DEFAULT 0,
  expected_pos_z double precision DEFAULT 0,
  pos_x double precision DEFAULT 0,
  pos_y double precision DEFAULT 0,
  pos_z double precision DEFAULT 0,
  rot_x double precision DEFAULT 0,
  rot_y double precision DEFAULT 0,
  rot_z double precision DEFAULT 0,
  rot_w double precision DEFAULT 1,
  node_id text,
  keywords text,
  icon text,
  color text,
  organization_id uuid,
  show_in_ar boolean NOT NULL DEFAULT true,
  show_in_2d boolean NOT NULL DEFAULT true,
  show_in_3d boolean NOT NULL DEFAULT true,
  CONSTRAINT navme_pois_pkey PRIMARY KEY (id)
);
CREATE TABLE public.navme_facilities (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  poi_type text NOT NULL,
  facility_name text NOT NULL,
  floor_id uuid,
  x double precision DEFAULT 0,
  y double precision DEFAULT 0,
  z double precision DEFAULT 0,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  organization_id uuid,
  facility_category text,
  facility_group text,
  floor_name text,
  icon_key text,
  pos_x double precision DEFAULT 0,
  pos_y double precision DEFAULT 0,
  pos_z double precision DEFAULT 0,
  expected_pos_x double precision DEFAULT 0,
  expected_pos_y double precision DEFAULT 0,
  expected_pos_z double precision DEFAULT 0,
  expected_normal_x double precision DEFAULT 0,
  expected_normal_y double precision DEFAULT 1,
  expected_normal_z double precision DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  show_in_ar boolean NOT NULL DEFAULT true,
  facility_names jsonb NOT NULL DEFAULT '{}'::jsonb,
  facility_categories jsonb NOT NULL DEFAULT '{}'::jsonb,
  facility_groups jsonb NOT NULL DEFAULT '{}'::jsonb,
  facility_name_en text,
  facility_name_es text,
  facility_name_fr text,
  facility_name_ar text,
  facility_name_zh text,
  facility_name_ja text,
  facility_name_hi text,
  facility_name_kn text,
  facility_name_pt text,
  facility_name_ta text,
  facility_name_ml text,
  facility_name_te text,
  facility_name_bn text,
  facility_name_enus text,
  facility_category_en text,
  facility_category_es text,
  facility_category_fr text,
  facility_category_ar text,
  facility_category_zh text,
  facility_category_ja text,
  facility_category_hi text,
  facility_category_kn text,
  facility_category_pt text,
  facility_category_ta text,
  facility_category_ml text,
  facility_category_te text,
  facility_category_bn text,
  facility_category_enus text,
  facility_group_en text,
  facility_group_es text,
  facility_group_fr text,
  facility_group_ar text,
  facility_group_zh text,
  facility_group_ja text,
  facility_group_hi text,
  facility_group_kn text,
  facility_group_pt text,
  facility_group_ta text,
  facility_group_ml text,
  facility_group_te text,
  facility_group_bn text,
  facility_group_enus text,
  CONSTRAINT navme_facilities_pkey PRIMARY KEY (id)
);
CREATE TABLE public.navme_poi_categories (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  poi_id uuid NOT NULL,
  category_id uuid NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  CONSTRAINT navme_poi_categories_pkey PRIMARY KEY (id),
  CONSTRAINT navme_poi_categories_poi_id_fkey FOREIGN KEY (poi_id) REFERENCES public.navme_pois(id),
  CONSTRAINT navme_poi_categories_category_id_fkey FOREIGN KEY (category_id) REFERENCES public.navme_categories(id)
);
CREATE TABLE public.navme_stair_chains (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  poi_type text NOT NULL,
  name text NOT NULL DEFAULT ''::text,
  chain_data jsonb NOT NULL DEFAULT '[]'::jsonb,
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT navme_stair_chains_pkey PRIMARY KEY (id)
);
CREATE TABLE public.wayfinding_users (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  full_name text NOT NULL CHECK (char_length(TRIM(BOTH FROM full_name)) >= 1 AND char_length(TRIM(BOTH FROM full_name)) <= 120),
  phone text NOT NULL,
  phone_normalized text GENERATED ALWAYS AS (regexp_replace(phone, '[^0-9+]'::text, ''::text, 'g'::text)) STORED,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT wayfinding_users_pkey PRIMARY KEY (id)
);

COMMIT;
