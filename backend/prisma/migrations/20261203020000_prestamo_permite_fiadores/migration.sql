-- Línea blanca no lleva fiadores: para eso da la inicial (03/12/2026)
ALTER TABLE "tipos_prestamo" ADD COLUMN "permite_fiadores" BOOLEAN NOT NULL DEFAULT true;
UPDATE "tipos_prestamo" SET "permite_fiadores" = false WHERE "codigo" IN ('04', '11');
