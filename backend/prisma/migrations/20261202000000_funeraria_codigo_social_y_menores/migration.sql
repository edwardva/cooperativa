-- ============================================================
-- 02/12/2026 - Funeraria y Salud
-- ============================================================

-- 1) El código sociales pasa a ser del ACUERDO de funeraria (solo se agrega o
--    corrige desde Funeraria). Cada acuerdo recibe el código que tenía su
--    socio para no perder lo ya cargado. socios.codigo_social queda obsoleto.
ALTER TABLE "acuerdos_funeraria" ADD COLUMN "codigo_social" VARCHAR(30);

UPDATE "acuerdos_funeraria" a
SET "codigo_social" = s."codigo_social"
FROM "beneficiarios" b
JOIN "socios" s ON s."id" = b."socio_id"
WHERE a."beneficiario_id" = b."id"
  AND s."codigo_social" IS NOT NULL
  AND btrim(s."codigo_social") <> '';

-- 2) Menores sin cédula: el correlativo MENOR-N pasa a ser POR SOCIO
--    (antes era un solo contador para toda la cooperativa). Se renumeran los
--    existentes dentro de cada expediente conservando su orden. En dos pasos
--    para no chocar con el índice único (socio_id, cedula).
CREATE TEMP TABLE "_menores_renumerados" AS
SELECT
  "id",
  'MENOR-' || ROW_NUMBER() OVER (
    PARTITION BY "socio_id"
    ORDER BY CAST(substring("cedula" FROM '^MENOR-([0-9]+)$') AS INTEGER), "id"
  ) AS "nueva"
FROM "beneficiarios"
WHERE "cedula" ~ '^MENOR-[0-9]+$';

UPDATE "beneficiarios" b SET "cedula" = '#MENOR-' || b."id"
FROM "_menores_renumerados" m WHERE b."id" = m."id";

UPDATE "beneficiarios" b SET "cedula" = m."nueva"
FROM "_menores_renumerados" m WHERE b."id" = m."id";

DROP TABLE "_menores_renumerados";

-- 3) Funeraria: el beneficiario debe tener 75 años o menos para disfrutar del
--    servicio (regla confirmada el 02/12). Salud no tiene límite de edad.
UPDATE "parametros_sistema"
SET "valor" = '75'
WHERE "clave" = 'EDAD_MAXIMA_BENEFICIARIO_FUNERARIA';
