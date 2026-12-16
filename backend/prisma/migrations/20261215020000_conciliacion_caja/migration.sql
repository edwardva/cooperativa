-- Conciliación de caja (pedido del 15/12): lo que el cajero tiene en físico al
-- final del día, por medio de pago y con su justificación, contra lo cobrado.

-- AlterTable
ALTER TABLE "cierre_caja" ADD COLUMN     "diferencia_bs" DECIMAL(14,2),
ADD COLUMN     "tasa_conciliacion" DECIMAL(10,4),
ADD COLUMN     "total_fisico_bs" DECIMAL(14,2);

-- CreateTable
CREATE TABLE "ingresos_conciliacion" (
    "id" SERIAL NOT NULL,
    "usuario_id" INTEGER NOT NULL,
    "caja_id" INTEGER,
    "cierre_id" INTEGER,
    "medio" VARCHAR(30) NOT NULL,
    "moneda" "Moneda" NOT NULL DEFAULT 'BS',
    "monto" DECIMAL(14,2) NOT NULL,
    "referencia" VARCHAR(100),
    "justificacion" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ingresos_conciliacion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ingresos_conciliacion_usuario_id_cierre_id_idx" ON "ingresos_conciliacion"("usuario_id", "cierre_id");

-- AddForeignKey
ALTER TABLE "ingresos_conciliacion" ADD CONSTRAINT "ingresos_conciliacion_cierre_id_fkey" FOREIGN KEY ("cierre_id") REFERENCES "cierre_caja"("id") ON DELETE SET NULL ON UPDATE CASCADE;

