-- Fondo de trabajadores (04/12): los conceptos y sus porcentajes los crea y
-- cambia sólo el administrador. Nueva acción 'conceptos' en el módulo fondo.
UPDATE "roles"
SET "permisos" = jsonb_set(
  "permisos"::jsonb,
  '{fondo}',
  COALESCE("permisos"::jsonb -> 'fondo', '[]'::jsonb) || '["conceptos"]'::jsonb
)
WHERE "nombre" IN ('admin', 'Administrador')
  AND NOT COALESCE("permisos"::jsonb -> 'fondo', '[]'::jsonb) ? 'conceptos';
