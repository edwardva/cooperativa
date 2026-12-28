-- ============================================================
-- 27/12/2026 - Funeraria: el código sociales ES el número de acuerdo
-- ============================================================
-- Los acuerdos que ya tenían código sociales pasan a tenerlo como número.
-- Quedan sin cambio, para corregirlos a mano desde Funeraria, los códigos
-- repetidos en varios acuerdos, los que ya son número de otro acuerdo y los
-- que no caben en numero_acuerdo (20 caracteres).
UPDATE "acuerdos_funeraria" a
SET "codigo_social"  = upper(btrim(a."codigo_social")),
    "numero_acuerdo" = upper(btrim(a."codigo_social"))
WHERE a."codigo_social" IS NOT NULL
  AND btrim(a."codigo_social") <> ''
  AND length(btrim(a."codigo_social")) <= 20
  AND NOT EXISTS (
    SELECT 1 FROM "acuerdos_funeraria" o
    WHERE o."id" <> a."id"
      AND (upper(btrim(o."codigo_social")) = upper(btrim(a."codigo_social"))
        OR upper(btrim(o."numero_acuerdo")) = upper(btrim(a."codigo_social")))
  );
