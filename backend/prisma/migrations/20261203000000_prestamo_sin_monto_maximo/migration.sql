-- Gastos médicos no tiene monto máximo: se presta lo que el socio necesite (03/12/2026).
-- Por encima del último tramo de la tabla se usan las condiciones de ese tramo.
ALTER TABLE "tipos_prestamo" ADD COLUMN "sin_monto_maximo" BOOLEAN NOT NULL DEFAULT false;

UPDATE "tipos_prestamo" SET "sin_monto_maximo" = true WHERE "codigo" = '12';
