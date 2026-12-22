-- Pago masivo de salud (21/12): la feria a veces no paga el mismo día. Se
-- registra igual (los socios quedan al día) y queda "pendiente por cobrar"
-- hasta que salud paga; entonces se marca cobrado con su referencia.
ALTER TABLE "pagos_masivos_feria" ADD COLUMN "por_cobrar" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "pagos_masivos_feria" ADD COLUMN "fecha_cobro" TIMESTAMP(3);
ALTER TABLE "pagos_masivos_feria" ADD COLUMN "cobrado_por" INTEGER;
