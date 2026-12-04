-- Aval de retiro (04/12/2026): las prestaciones acumuladas del trabajador del
-- Triunfo respaldan préstamos de divisas, efectivo y línea blanca. Lo bloqueado
-- es informativo: el dinero lo maneja contabilidad.
ALTER TABLE "socios" ADD COLUMN "aval_retiro_usd" DECIMAL(12,2) NOT NULL DEFAULT 0;
ALTER TABLE "socios" ADD COLUMN "aval_retiro_actualizado_at" TIMESTAMP(3);
ALTER TABLE "prestamos" ADD COLUMN "aval_retiro_usd" DECIMAL(12,2) NOT NULL DEFAULT 0;

ALTER TABLE "tipos_prestamo" ADD COLUMN "admite_aval_retiro" BOOLEAN NOT NULL DEFAULT false;
UPDATE "tipos_prestamo" SET "admite_aval_retiro" = true WHERE "codigo" IN ('04', '05', '99');

-- Gastos médicos y medicamentos: al socio trabajador se le da directo, sin fianza
ALTER TABLE "tipos_prestamo" ADD COLUMN "trabajador_sin_fianza" BOOLEAN NOT NULL DEFAULT false;
UPDATE "tipos_prestamo" SET "trabajador_sin_fianza" = true WHERE "codigo" IN ('03', '12');
