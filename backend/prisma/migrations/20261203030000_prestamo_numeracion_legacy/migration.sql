-- El número del préstamo (el del pagaré) sigue la numeración del sistema actual
-- (03/12/2026): 6 dígitos correlativos. Se guarda el último que dio el sistema
-- viejo; si sigue dando números antes del cambio, se actualiza este parámetro.
INSERT INTO "parametros_sistema" ("clave", "valor", "descripcion", "tipo_dato", "updated_at", "created_at")
VALUES (
  'prestamo_ultimo_numero_legacy',
  '81076',
  'Último número de préstamo (pagaré) dado por el sistema viejo. El siguiente préstamo toma el mayor entre este y el último de 6 dígitos registrado, más uno.',
  'number',
  NOW(),
  NOW()
)
ON CONFLICT ("clave") DO NOTHING;
