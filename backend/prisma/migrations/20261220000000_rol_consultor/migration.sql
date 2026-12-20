-- Rol consultor (pedido del 17/12): personal de las oficinas de salud y de
-- funeraria que entra sólo a verificar el titular, sus beneficiarios y hasta
-- qué semana tienen pagado. No ve ahorro, préstamos, colecta ni nada más.
INSERT INTO "roles" ("nombre", "descripcion", "permisos")
VALUES (
  'consultor',
  'Oficinas de salud y funeraria: consulta titular, beneficiarios y semanas pagadas, nada más',
  '{"consulta_servicios": ["read"]}'::jsonb
)
ON CONFLICT ("nombre") DO NOTHING;

-- El administrador y el rol consulta, que ya ven salud y funeraria, también la usan
UPDATE "roles"
SET "permisos" = "permisos"::jsonb || '{"consulta_servicios": ["read"]}'::jsonb
WHERE "nombre" IN ('admin', 'consulta', 'Administrador');
