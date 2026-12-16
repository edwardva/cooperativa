-- Pago masivo de salud de una feria (15/12), como "Gen. Pago Ferias" del sistema actual.

-- AlterTable
ALTER TABLE "colecta" ADD COLUMN     "pago_masivo_id" INTEGER;

-- CreateTable
CREATE TABLE "pagos_masivos_feria" (
    "id" SERIAL NOT NULL,
    "ubicacion_id" INTEGER NOT NULL,
    "ano" INTEGER NOT NULL,
    "semana" INTEGER NOT NULL,
    "fecha_pago" DATE NOT NULL,
    "documento" VARCHAR(50) NOT NULL,
    "monto_recibido_bs" DECIMAL(14,2) NOT NULL,
    "monto_calculado_usd" DECIMAL(12,2) NOT NULL,
    "monto_calculado_bs" DECIMAL(14,2) NOT NULL,
    "tasa_cambio" DECIMAL(10,4) NOT NULL,
    "cantidad_socios" INTEGER NOT NULL,
    "cantidad_acuerdos" INTEGER NOT NULL,
    "cantidad_semanas" INTEGER NOT NULL,
    "observaciones" TEXT,
    "usuario_id" INTEGER NOT NULL,
    "caja_id" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pagos_masivos_feria_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "pagos_masivos_feria_ubicacion_id_ano_semana_idx" ON "pagos_masivos_feria"("ubicacion_id", "ano", "semana");

-- CreateIndex
CREATE INDEX "colecta_pago_masivo_id_idx" ON "colecta"("pago_masivo_id");

-- AddForeignKey
ALTER TABLE "colecta" ADD CONSTRAINT "colecta_pago_masivo_id_fkey" FOREIGN KEY ("pago_masivo_id") REFERENCES "pagos_masivos_feria"("id") ON DELETE SET NULL ON UPDATE CASCADE;

