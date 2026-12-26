-- Inventario (22/12): categorías, artículos, proveedores, compras y notas de entrega.
-- La existencia no se guarda: es lo comprado menos lo entregado.

-- CreateEnum
CREATE TYPE "TipoCompraInventario" AS ENUM ('fiscal', 'no_fiscal');

-- CreateEnum
CREATE TYPE "TipoEntregaInventario" AS ENUM ('prestamo', 'venta');

-- CreateTable
CREATE TABLE "inventario_categorias" (
    "id" SERIAL NOT NULL,
    "codigo" VARCHAR(10) NOT NULL,
    "descripcion" VARCHAR(100) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "inventario_categorias_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventario_articulos" (
    "id" SERIAL NOT NULL,
    "codigo" VARCHAR(30) NOT NULL,
    "descripcion" VARCHAR(150) NOT NULL,
    "precio_venta_usd" DECIMAL(12,2) NOT NULL,
    "categoria_id" INTEGER NOT NULL,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "inventario_articulos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventario_proveedores" (
    "id" SERIAL NOT NULL,
    "rif" VARCHAR(15) NOT NULL,
    "razon_social" VARCHAR(150) NOT NULL,
    "direccion" TEXT,
    "telefono" VARCHAR(100),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "inventario_proveedores_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventario_compras" (
    "id" SERIAL NOT NULL,
    "numero_factura" VARCHAR(30) NOT NULL,
    "fecha" DATE NOT NULL,
    "proveedor_id" INTEGER NOT NULL,
    "tipo_compra" "TipoCompraInventario" NOT NULL,
    "tasa_cambio" DECIMAL(12,4) NOT NULL,
    "observacion" TEXT,
    "usuario_id" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "inventario_compras_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventario_compras_detalle" (
    "id" SERIAL NOT NULL,
    "compra_id" INTEGER NOT NULL,
    "articulo_id" INTEGER NOT NULL,
    "cantidad" INTEGER NOT NULL,
    "precio_usd" DECIMAL(12,2) NOT NULL,
    "precio_bs" DECIMAL(14,2) NOT NULL,

    CONSTRAINT "inventario_compras_detalle_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventario_entregas" (
    "id" SERIAL NOT NULL,
    "fecha" DATE NOT NULL,
    "socio_id" INTEGER NOT NULL,
    "tipo" "TipoEntregaInventario" NOT NULL,
    "descripcion" TEXT,
    "observacion" TEXT,
    "tasa_cambio" DECIMAL(12,4) NOT NULL,
    "usuario_id" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "inventario_entregas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventario_entregas_detalle" (
    "id" SERIAL NOT NULL,
    "entrega_id" INTEGER NOT NULL,
    "articulo_id" INTEGER NOT NULL,
    "cantidad" INTEGER NOT NULL,
    "precio_venta_usd" DECIMAL(12,2) NOT NULL,

    CONSTRAINT "inventario_entregas_detalle_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "inventario_categorias_codigo_key" ON "inventario_categorias"("codigo");

-- CreateIndex
CREATE UNIQUE INDEX "inventario_categorias_descripcion_key" ON "inventario_categorias"("descripcion");

-- CreateIndex
CREATE UNIQUE INDEX "inventario_articulos_codigo_key" ON "inventario_articulos"("codigo");

-- CreateIndex
CREATE INDEX "inventario_articulos_categoria_id_idx" ON "inventario_articulos"("categoria_id");

-- CreateIndex
CREATE INDEX "inventario_articulos_descripcion_idx" ON "inventario_articulos"("descripcion");

-- CreateIndex
CREATE UNIQUE INDEX "inventario_proveedores_rif_key" ON "inventario_proveedores"("rif");

-- CreateIndex
CREATE INDEX "inventario_proveedores_razon_social_idx" ON "inventario_proveedores"("razon_social");

-- CreateIndex
CREATE INDEX "inventario_compras_fecha_idx" ON "inventario_compras"("fecha");

-- CreateIndex
CREATE UNIQUE INDEX "inventario_compras_proveedor_id_numero_factura_key" ON "inventario_compras"("proveedor_id", "numero_factura");

-- CreateIndex
CREATE INDEX "inventario_compras_detalle_articulo_id_idx" ON "inventario_compras_detalle"("articulo_id");

-- CreateIndex
CREATE UNIQUE INDEX "inventario_compras_detalle_compra_id_articulo_id_key" ON "inventario_compras_detalle"("compra_id", "articulo_id");

-- CreateIndex
CREATE INDEX "inventario_entregas_fecha_idx" ON "inventario_entregas"("fecha");

-- CreateIndex
CREATE INDEX "inventario_entregas_socio_id_idx" ON "inventario_entregas"("socio_id");

-- CreateIndex
CREATE INDEX "inventario_entregas_detalle_articulo_id_idx" ON "inventario_entregas_detalle"("articulo_id");

-- CreateIndex
CREATE UNIQUE INDEX "inventario_entregas_detalle_entrega_id_articulo_id_key" ON "inventario_entregas_detalle"("entrega_id", "articulo_id");

-- AddForeignKey
ALTER TABLE "inventario_articulos" ADD CONSTRAINT "inventario_articulos_categoria_id_fkey" FOREIGN KEY ("categoria_id") REFERENCES "inventario_categorias"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventario_compras" ADD CONSTRAINT "inventario_compras_proveedor_id_fkey" FOREIGN KEY ("proveedor_id") REFERENCES "inventario_proveedores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventario_compras" ADD CONSTRAINT "inventario_compras_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventario_compras_detalle" ADD CONSTRAINT "inventario_compras_detalle_compra_id_fkey" FOREIGN KEY ("compra_id") REFERENCES "inventario_compras"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventario_compras_detalle" ADD CONSTRAINT "inventario_compras_detalle_articulo_id_fkey" FOREIGN KEY ("articulo_id") REFERENCES "inventario_articulos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventario_entregas" ADD CONSTRAINT "inventario_entregas_socio_id_fkey" FOREIGN KEY ("socio_id") REFERENCES "socios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventario_entregas" ADD CONSTRAINT "inventario_entregas_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventario_entregas_detalle" ADD CONSTRAINT "inventario_entregas_detalle_entrega_id_fkey" FOREIGN KEY ("entrega_id") REFERENCES "inventario_entregas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventario_entregas_detalle" ADD CONSTRAINT "inventario_entregas_detalle_articulo_id_fkey" FOREIGN KEY ("articulo_id") REFERENCES "inventario_articulos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Reglas que la base cuida aunque alguien escriba directo en ella
ALTER TABLE "inventario_articulos" ADD CONSTRAINT "inventario_articulos_precio_venta_check" CHECK ("precio_venta_usd" >= 0);
ALTER TABLE "inventario_compras" ADD CONSTRAINT "inventario_compras_tasa_check" CHECK ("tasa_cambio" > 0);
ALTER TABLE "inventario_compras_detalle" ADD CONSTRAINT "inventario_compras_detalle_cantidad_check" CHECK ("cantidad" > 0);
ALTER TABLE "inventario_compras_detalle" ADD CONSTRAINT "inventario_compras_detalle_precios_check" CHECK ("precio_usd" >= 0 AND "precio_bs" >= 0);
ALTER TABLE "inventario_entregas" ADD CONSTRAINT "inventario_entregas_tasa_check" CHECK ("tasa_cambio" > 0);
ALTER TABLE "inventario_entregas_detalle" ADD CONSTRAINT "inventario_entregas_detalle_cantidad_check" CHECK ("cantidad" > 0);
ALTER TABLE "inventario_entregas_detalle" ADD CONSTRAINT "inventario_entregas_detalle_precio_check" CHECK ("precio_venta_usd" >= 0);

-- Categorías con las que arranca la cooperativa
INSERT INTO "inventario_categorias" ("codigo", "descripcion", "updated_at") VALUES
  ('01', 'REPUESTO DE BICICLETA', CURRENT_TIMESTAMP),
  ('02', 'TELEFONÍA', CURRENT_TIMESTAMP),
  ('03', 'BICICLETAS', CURRENT_TIMESTAMP),
  ('04', 'LENCERÍAS', CURRENT_TIMESTAMP),
  ('05', 'OTROS', CURRENT_TIMESTAMP),
  ('06', 'LINEA BLANCA', CURRENT_TIMESTAMP)
ON CONFLICT DO NOTHING;
