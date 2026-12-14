-- =================================================================
-- Migration: Per-video booking assignment on /admin/koc-mapping
-- Purpose:  One KOC can have videos booked by different staff.
--           1) get_koc_mappings_summary: replace the non-deterministic
--              ARRAY_AGG(...)[1] with the full list of distinct
--              assignees + count of unassigned videos.
--           2) get_koc_videos_for_mapping: list every video of one KOC
--              with its GMV and assignee, so each video can be assigned
--              individually.
-- =================================================================

-- Return type changes → must drop first (also avoids PGRST203 ambiguity).
DROP FUNCTION IF EXISTS get_koc_mappings_summary();
DROP FUNCTION IF EXISTS get_koc_mappings_summary(INT, INT, TEXT);

CREATE OR REPLACE FUNCTION get_koc_mappings_summary(
  p_limit  INT  DEFAULT NULL,
  p_offset INT  DEFAULT 0,
  p_search TEXT DEFAULT NULL
)
RETURNS TABLE (
  creator_id         TEXT,
  creator_name       TEXT,
  assigned_user_id   UUID,     -- set only when ALL videos share one assignee
  assigned_user_ids  UUID[],   -- distinct assignees (non-null)
  unassigned_count   BIGINT,
  video_count        BIGINT,
  total_gmv          NUMERIC,
  total_count        BIGINT
)
LANGUAGE sql
STABLE
AS $$
  WITH per_video AS (
    SELECT
      COALESCE(v.creator_id, 'unknown')      AS creator_id,
      v.creator_name,
      v.assigned_user_id,
      COALESCE(SUM(m.gmv), 0)::NUMERIC       AS gmv
    FROM videos v
    LEFT JOIN video_period_metrics m ON m.video_id = v.video_id
    WHERE v.source_type = 'koc'
    GROUP BY v.id, v.creator_id, v.creator_name, v.assigned_user_id
  ),
  per_creator AS (
    SELECT
      creator_id,
      (ARRAY_AGG(creator_name) FILTER (WHERE creator_name IS NOT NULL))[1] AS creator_name,
      COALESCE(
        ARRAY_AGG(DISTINCT assigned_user_id) FILTER (WHERE assigned_user_id IS NOT NULL),
        '{}'::UUID[]
      ) AS assigned_user_ids,
      COUNT(*) FILTER (WHERE assigned_user_id IS NULL)::BIGINT AS unassigned_count,
      COUNT(*)::BIGINT  AS video_count,
      COALESCE(SUM(gmv), 0)::NUMERIC AS total_gmv
    FROM per_video
    GROUP BY creator_id
  ),
  filtered AS (
    SELECT *
    FROM per_creator
    WHERE
      p_search IS NULL
      OR p_search = ''
      OR creator_name ILIKE '%' || p_search || '%'
      OR creator_id   ILIKE '%' || p_search || '%'
  ),
  counted AS (
    SELECT *, COUNT(*) OVER ()::BIGINT AS total_count
    FROM filtered
  )
  SELECT
    creator_id,
    creator_name,
    CASE WHEN unassigned_count = 0 AND cardinality(assigned_user_ids) = 1
         THEN assigned_user_ids[1] END AS assigned_user_id,
    assigned_user_ids,
    unassigned_count,
    video_count,
    total_gmv,
    total_count
  FROM counted
  ORDER BY total_gmv DESC, creator_id ASC
  LIMIT  COALESCE(p_limit, 2147483647)
  OFFSET COALESCE(p_offset, 0);
$$;

DROP FUNCTION IF EXISTS get_koc_videos_for_mapping(TEXT);

CREATE OR REPLACE FUNCTION get_koc_videos_for_mapping(
  p_creator_id TEXT
)
RETURNS TABLE (
  video_id          TEXT,
  video_title       TEXT,
  published_at      DATE,
  product_name      TEXT,
  assigned_user_id  UUID,
  gmv               NUMERIC
)
LANGUAGE sql
STABLE
AS $$
  SELECT
    v.video_id::TEXT,
    v.video_title::TEXT,
    v.published_at::DATE,
    v.product_name::TEXT,
    v.assigned_user_id,
    COALESCE(SUM(m.gmv), 0)::NUMERIC AS gmv
  FROM videos v
  LEFT JOIN video_period_metrics m ON m.video_id = v.video_id
  WHERE v.source_type = 'koc'
    AND COALESCE(v.creator_id, 'unknown') = p_creator_id
  GROUP BY v.id, v.video_id, v.video_title, v.published_at, v.product_name, v.assigned_user_id
  ORDER BY v.published_at DESC NULLS LAST, v.video_id DESC;
$$;

GRANT EXECUTE ON FUNCTION get_koc_mappings_summary(INT, INT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION get_koc_videos_for_mapping(TEXT) TO anon, authenticated;
