ALTER TABLE projects ADD COLUMN tariff_type TEXT NOT NULL DEFAULT '';
UPDATE projects SET tariff_type = COALESCE((SELECT tariff_type FROM sites WHERE sites.project_id = projects.id ORDER BY sort_order, created_at LIMIT 1), '3.2.2');
