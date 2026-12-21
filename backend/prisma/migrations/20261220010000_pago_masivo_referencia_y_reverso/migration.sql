-- Pago masivo de salud (20/12): la referencia se puede cargar después, cuando
-- salud avisa con qué movimiento pagó, y el pago completo se puede reversar.
ALTER TABLE "pagos_masivos_feria" ALTER COLUMN "documento" DROP NOT NULL;
ALTER TABLE "pagos_masivos_feria" ADD COLUMN "fecha_reverso" TIMESTAMP(3);
ALTER TABLE "pagos_masivos_feria" ADD COLUMN "motivo_reverso" TEXT;
ALTER TABLE "pagos_masivos_feria" ADD COLUMN "reversado_por" INTEGER;

CREATE INDEX "pagos_masivos_feria_created_at_idx" ON "pagos_masivos_feria"("created_at");
