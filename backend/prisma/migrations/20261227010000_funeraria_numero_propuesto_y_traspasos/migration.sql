-- ============================================================
-- 27/12/2026 - Funeraria: todo acuerdo tiene número
-- ============================================================

-- 1) Acuerdo traspasado con código sociales: su número es el código con "-T".
--    Solo donde el número ya es el código y el resultado está libre.
UPDATE "acuerdos_funeraria" a
SET "numero_acuerdo" = a."codigo_social" || '-T'
WHERE a."numero_acuerdo" = a."codigo_social"
  AND a."codigo_social" !~ '-T[0-9]*$'
  AND length(a."codigo_social") <= 18
  AND EXISTS (
    SELECT 1 FROM "traspasos_acuerdo" t
    WHERE t."modulo" = 'funeraria' AND t."acuerdo_funeraria_id" = a."id" AND t."revertido_at" IS NULL
  )
  AND NOT EXISTS (SELECT 1 FROM "acuerdos_funeraria" o WHERE o."numero_acuerdo" = a."codigo_social" || '-T');

-- 2) Acuerdos sin número (venían del sistema anterior): reciben el propuesto,
--    "expediente-N", con los correlativos libres del socio en orden de creación.
WITH sin_numero AS (
  SELECT a."id", s."id" AS socio_id, s."codigo_socio",
         ROW_NUMBER() OVER (PARTITION BY s."id" ORDER BY a."id") AS orden,
         COUNT(*) OVER (PARTITION BY s."id") AS cantidad
  FROM "acuerdos_funeraria" a
  JOIN "beneficiarios" b ON b."id" = a."beneficiario_id"
  JOIN "socios" s ON s."id" = b."socio_id"
  WHERE a."numero_acuerdo" IS NULL OR btrim(a."numero_acuerdo") = ''
),
socios_pendientes AS (
  SELECT DISTINCT socio_id, "codigo_socio", cantidad FROM sin_numero
),
libres AS (
  SELECT p.socio_id, p."codigo_socio" || '-' || n AS numero,
         ROW_NUMBER() OVER (PARTITION BY p.socio_id ORDER BY n) AS orden
  FROM socios_pendientes p
  CROSS JOIN LATERAL generate_series(0, p.cantidad + 50) AS n
  WHERE NOT EXISTS (
    SELECT 1 FROM "acuerdos_funeraria" o WHERE o."numero_acuerdo" = p."codigo_socio" || '-' || n
  )
)
UPDATE "acuerdos_funeraria" a
SET "numero_acuerdo" = l.numero
FROM sin_numero x
JOIN libres l ON l.socio_id = x.socio_id AND l.orden = x.orden
WHERE a."id" = x."id";
