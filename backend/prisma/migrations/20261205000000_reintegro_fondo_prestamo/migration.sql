-- Gastos médicos (05/12): el reintegro que da el Fondo de trabajadores por las
-- facturas se abona al préstamo de gastos médicos del trabajador. El abono
-- guarda qué aporte lo pagó, para reversarlo junto con el aporte.
ALTER TABLE "abonos_prestamo" ADD COLUMN "fondo_grupo_id" INTEGER;
CREATE INDEX "abonos_prestamo_fondo_grupo_id_idx" ON "abonos_prestamo"("fondo_grupo_id");
