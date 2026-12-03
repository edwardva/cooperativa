-- Traspasos de acuerdos (Funeraria y Salud) que se pueden revertir el mismo día (02/12/2026)
CREATE TABLE "traspasos_acuerdo" (
    "id" SERIAL NOT NULL,
    "modulo" VARCHAR(20) NOT NULL,
    "acuerdo_funeraria_id" INTEGER,
    "numero_original" VARCHAR(20),
    "numero_final" VARCHAR(20),
    "socio_anterior_id" INTEGER NOT NULL,
    "socio_nuevo_id" INTEGER NOT NULL,
    "motivo" TEXT NOT NULL,
    "deshacer" JSONB NOT NULL,
    "usuario_id" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revertido_at" TIMESTAMP(3),
    "revertido_por" INTEGER,

    CONSTRAINT "traspasos_acuerdo_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "traspasos_acuerdo_modulo_created_at_idx" ON "traspasos_acuerdo"("modulo", "created_at");
CREATE INDEX "traspasos_acuerdo_acuerdo_funeraria_id_idx" ON "traspasos_acuerdo"("acuerdo_funeraria_id");
CREATE INDEX "traspasos_acuerdo_numero_final_idx" ON "traspasos_acuerdo"("numero_final");
