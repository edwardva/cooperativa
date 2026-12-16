-- Gastos médicos para el socio que NO es trabajador (pedido del 15/12).
--
-- El de gastos médicos (12) se le da directo al trabajador, sin fianza. Cuando,
-- previo acuerdo, se le da a otro socio, va por este tipo nuevo: cobra el
-- interés de la tabla y pide un respaldo (ahorro propio + fiadores) de sólo un
-- porcentaje del préstamo, el del parámetro PORCENTAJE_FIANZA_GASTOS_MEDICOS_SOCIO,
-- que sólo el administrador puede cambiar.

ALTER TABLE "tipos_prestamo" ADD COLUMN "respaldo_parcial" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "prestamos" ADD COLUMN "porcentaje_respaldo" DECIMAL(5,2) NOT NULL DEFAULT 100;

-- Igual que gastos médicos (sin inicial, sin monto máximo, en bolívares, con
-- fiadores) pero sin el trato directo del trabajador y con respaldo parcial.
INSERT INTO "tipos_prestamo" (
  "codigo", "nombre", "descripcion", "tasa_interes_anual", "tasa_interes_mensual", "tasa_mora_mensual",
  "plazo_maximo_semanas", "requiere_fiadores", "sin_monto_maximo", "sin_inicial", "respaldo_divisas",
  "permite_fiadores", "admite_aval_retiro", "trabajador_sin_fianza", "respaldo_parcial", "moneda", "estado"
)
SELECT '13', 'Gastos médicos (socio no trabajador)',
       'Gastos médicos para un socio que no es trabajador, por acuerdo previo: cobra interés y pide respaldo parcial (fianza).',
       12.00, 1.00, 2.00, 52, false, true, true, false, true, false, false, true, 'BS', true
WHERE NOT EXISTS (SELECT 1 FROM "tipos_prestamo" WHERE "codigo" = '13');

INSERT INTO "parametros_sistema" ("clave", "valor", "descripcion", "tipo_dato", "updated_at")
VALUES (
  'PORCENTAJE_FIANZA_GASTOS_MEDICOS_SOCIO', '50',
  'Porcentaje del préstamo de gastos médicos a un socio no trabajador que debe quedar respaldado (ahorro propio + fiadores)',
  'number', CURRENT_TIMESTAMP
)
ON CONFLICT ("clave") DO NOTHING;
