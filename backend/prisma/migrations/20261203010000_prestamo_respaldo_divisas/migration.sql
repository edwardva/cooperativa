-- Préstamos sin inicial y préstamo en divisas (03/12/2026).
--
-- Gastos médicos (12), Efectivo (05) y Divisas (99) no llevan inicial: los
-- cubre entero el ahorro del socio y, si no le alcanza, el de sus fiadores.
-- Línea blanca sí la lleva.
ALTER TABLE "tipos_prestamo" ADD COLUMN "sin_inicial" BOOLEAN NOT NULL DEFAULT false;
UPDATE "tipos_prestamo" SET "sin_inicial" = true WHERE "codigo" IN ('05', '12', '99');

-- En Divisas el respaldo sale sólo de las cuentas de ahorro en divisas.
ALTER TABLE "tipos_prestamo" ADD COLUMN "respaldo_divisas" BOOLEAN NOT NULL DEFAULT false;
UPDATE "tipos_prestamo" SET "respaldo_divisas" = true WHERE "codigo" = '99';
