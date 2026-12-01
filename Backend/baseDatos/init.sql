-- =================================================================
-- CREACIÓN DE TABLAS (ACTUALIZADO PARA SPRINT 5)
-- =================================================================

-- Borrar tablas antiguas si existen para un reinicio limpio
DROP TABLE IF EXISTS "inventory_receipt_lines", "inventory_receipts", "inventory_stock", "cash_register_expenses", "cash_register_sessions", "order_items", "orders", "menu_item_ingredients", "menu_item_accompaniments", "menu_items", "categories", "printers", "stations", "ingredients", "accompaniments", "tables", "user_sessions", "users" CASCADE;

-- Tabla para usuarios y roles
CREATE TABLE "users" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "username" varchar(100) UNIQUE NOT NULL,
  "password_hash" text NOT NULL,
  "role" varchar(255) NOT NULL,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT (now())
);

-- Tabla para sesiones de usuario (una sesion activa por usuario)
CREATE TABLE "user_sessions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "device_id" varchar(100) NULL,
  "created_at" timestamptz NOT NULL DEFAULT (now()),
  "expires_at" timestamptz NOT NULL,
  "revoked_at" timestamptz NULL,
  "revoked_reason" text NULL
);

-- Recepciones internas de mercancía; no son documentos fiscales.
CREATE TABLE "inventory_receipts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "receipt_number" varchar(40) UNIQUE NOT NULL,
  "received_by" uuid NOT NULL REFERENCES "users"("id"),
  "supplier_name" varchar(255) NOT NULL DEFAULT '',
  "notes" text NULL,
  "status" varchar(20) NOT NULL DEFAULT 'registered' CHECK (status IN ('registered', 'cancelled')),
  "total" numeric(14, 2) NOT NULL DEFAULT 0,
  "created_at" timestamptz NOT NULL DEFAULT (now())
);

CREATE TABLE "inventory_receipt_lines" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "receipt_id" uuid NOT NULL REFERENCES "inventory_receipts"("id") ON DELETE CASCADE,
  "menu_item_id" uuid NULL,
  "item_name" varchar(255) NOT NULL,
  "quantity" numeric(14, 3) NOT NULL CHECK (quantity > 0),
  "unit" varchar(10) NOT NULL CHECK (unit IN ('kg', 'g', 'lb', 'unidad', 'caja')),
  "unit_cost" numeric(14, 2) NOT NULL CHECK (unit_cost >= 0),
  "line_total" numeric(14, 2) NOT NULL CHECK (line_total >= 0)
);

CREATE TABLE "inventory_stock" (
  "item_name" varchar(255) NOT NULL,
  "unit" varchar(10) NOT NULL CHECK (unit IN ('kg', 'g', 'lb', 'unidad', 'caja')),
  "quantity" numeric(14, 3) NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  "total_cost" numeric(14, 2) NOT NULL DEFAULT 0 CHECK (total_cost >= 0),
  "updated_at" timestamptz NOT NULL DEFAULT (now()),
  PRIMARY KEY ("item_name", "unit")
);

-- Tabla para turnos de caja
CREATE TABLE "cash_register_sessions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "status" varchar(20) NOT NULL CHECK (status IN ('open', 'closed', 'pending_close')),
  "open_time" timestamptz NOT NULL DEFAULT (now()),
  "close_time" timestamptz NULL,
  "initial_cash" numeric(12, 2) NOT NULL DEFAULT 0,
  "final_cash_expected" numeric(12, 2) NULL,
  "final_cash_actual" numeric(12, 2) NULL,
  "discrepancy" numeric(12, 2) NULL,
  "justification" text NULL,
  "created_at" timestamptz NOT NULL DEFAULT (now()),
  "updated_at" timestamptz NOT NULL DEFAULT (now())
);

-- Tabla para gastos de caja
CREATE TABLE "cash_register_expenses" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "session_id" uuid NOT NULL REFERENCES "cash_register_sessions"("id") ON DELETE CASCADE,
  "amount" numeric(12, 2) NOT NULL,
  "description" text NOT NULL,
  "image_path" text NULL,
  "created_at" timestamptz NOT NULL DEFAULT (now())
);

-- Tabla para las mesas del restaurante
CREATE TABLE "tables" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "table_number" integer UNIQUE NOT NULL,
  "is_active" boolean NOT NULL DEFAULT true
);

-- Tabla genérica para configuración (Ej. Layout de mesas)
CREATE TABLE "settings" (
  "key" varchar(50) PRIMARY KEY,
  "value" jsonb NOT NULL,
  "updated_at" timestamptz NOT NULL DEFAULT (now())
);


-- Tablas para el sistema de estaciones e impresoras (CREAR PRIMERO)
CREATE TABLE "stations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "name" varchar(100) UNIQUE NOT NULL,
  "description" text,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT (now())
);

CREATE TABLE "printers" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "name" varchar(100) UNIQUE NOT NULL,
  "ip_address" varchar(45) NOT NULL,
  "port" integer NOT NULL DEFAULT 9100,
  "printer_type" varchar(20) NOT NULL DEFAULT 'escpos' CHECK (printer_type IN ('escpos', 'pdf', 'raw')),
  "station_id" uuid NOT NULL REFERENCES "stations"("id") ON DELETE CASCADE,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT (now())
);

-- Tablas para la gestión granular del menú (CON station_id desde el inicio)
CREATE TABLE "categories" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "name" varchar(100) UNIQUE NOT NULL,
  "station_id" uuid REFERENCES "stations"("id"),
  "tracks_stock" boolean NOT NULL DEFAULT false
);

CREATE TABLE "ingredients" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "name" varchar(100) UNIQUE NOT NULL
);

CREATE TABLE "accompaniments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "name" varchar(100) UNIQUE NOT NULL,
  "price" numeric(10, 2) NOT NULL DEFAULT 0
);

-- Tabla de ítems del menú refactorizada
CREATE TABLE "menu_items" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "name" varchar(255) NOT NULL,
  "description" text,
  "price" numeric(10, 2) NOT NULL,
  "category_id" uuid NOT NULL REFERENCES "categories"("id"),
  "tracks_stock" boolean NOT NULL DEFAULT false,
  "is_available" boolean NOT NULL DEFAULT true,
  "order_count" integer NOT NULL DEFAULT 0,
  "stock_quantity" numeric(14, 3) NOT NULL DEFAULT 0 CHECK (stock_quantity >= 0),
  "warehouse_quantity" numeric(14, 3) NOT NULL DEFAULT 0 CHECK (warehouse_quantity >= 0),
  "display_quantity" numeric(14, 3) NOT NULL DEFAULT 0 CHECK (display_quantity >= 0),
  "image_url" text NOT NULL DEFAULT ''
);


-- Tablas de pivote para las relaciones
CREATE TABLE "menu_item_ingredients" (
  "menu_item_id" uuid NOT NULL REFERENCES "menu_items"("id") ON DELETE CASCADE,
  "ingredient_id" uuid NOT NULL REFERENCES "ingredients"("id") ON DELETE CASCADE,
  PRIMARY KEY ("menu_item_id", "ingredient_id")
);

CREATE TABLE "menu_item_accompaniments" (
  "menu_item_id" uuid NOT NULL REFERENCES "menu_items"("id") ON DELETE CASCADE,
  "accompaniment_id" uuid NOT NULL REFERENCES "accompaniments"("id") ON DELETE CASCADE,
  PRIMARY KEY ("menu_item_id", "accompaniment_id")
);

CREATE TABLE "stock_reservations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "waiter_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "menu_item_id" uuid NOT NULL REFERENCES "menu_items"("id") ON DELETE CASCADE,
  "quantity" numeric(14, 3) NOT NULL CHECK ("quantity" >= 0),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  "business_date" date NOT NULL DEFAULT (now() AT TIME ZONE 'America/Bogota')::date
);

CREATE UNIQUE INDEX "stock_reservations_waiter_item_idx" ON "stock_reservations" ("waiter_id", "menu_item_id");
CREATE INDEX "stock_reservations_business_date_idx" ON "stock_reservations" ("business_date");

-- Tabla para las órdenes
CREATE TABLE "orders" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "parent_order_id" uuid REFERENCES "orders"("id") ON DELETE SET NULL,
  "waiter_id" uuid NOT NULL REFERENCES "users"("id"),
  "cashier_id" uuid REFERENCES "users"("id"),
  "table_id" uuid NOT NULL REFERENCES "tables"("id"),
  "table_number" integer NOT NULL,
  "status" varchar(30) NOT NULL DEFAULT 'pendiente_aprobacion',
  "total" numeric(10, 2) NOT NULL,
  -- Tipo de orden: mesa (permite híbridos), llevar (todo empacado), domicilio (todo empacado + dirección)
  "order_type" varchar(20) NOT NULL DEFAULT 'mesa' CHECK (order_type IN ('mesa', 'llevar', 'domicilio')),
  -- Nombre del cliente (obligatorio para llevar y domicilio, NULL para mesa)
  "customer_name" varchar(255) NULL,
  -- Campos opcionales para domicilio (solo cuando order_type = 'domicilio')
  "delivery_address" text NULL,
  "delivery_phone" varchar(20) NULL,
  "delivery_notes" text NULL,
  -- Nuevos campos para el flujo de pagos con evidencia
  "payment_method" varchar(20) NULL,
  "payment_proof_path" text NULL,
  -- Hash de transaccion en blockchain (Arbitrum)
  "blockchain_tx_hash" text NULL,
  -- Trazabilidad de impresión
  "print_status" varchar(20) NOT NULL DEFAULT 'pending',
  "print_attempts" integer NOT NULL DEFAULT 0,
  "last_print_error" text NULL,
  "printed_at" timestamptz NULL,
  "last_print_attempt_at" timestamptz NULL,
  "cash_session_id" uuid REFERENCES "cash_register_sessions"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT (now()),
  "updated_at" timestamptz NOT NULL DEFAULT (now())
);

-- Tabla de pivote para los ítems dentro de una orden
CREATE TABLE "order_items" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "order_id" uuid NOT NULL REFERENCES "orders"("id") ON DELETE CASCADE,
  "menu_item_id" uuid NOT NULL REFERENCES "menu_items"("id"),
  "quantity" integer NOT NULL CHECK (quantity > 0),
  "price_at_order" numeric(10, 2) NOT NULL,
  "notes" text,
  "customizations" jsonb,
  "is_takeout" boolean NOT NULL DEFAULT false
);

-- Tabla para soportar múltiples pagos por orden (Pagos Divididos)
CREATE TABLE "order_payments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "order_id" uuid NOT NULL REFERENCES "orders"("id") ON DELETE CASCADE,
  "amount" numeric(10, 2) NOT NULL,
  "payment_method" varchar(20) NOT NULL CHECK (payment_method IN ('efectivo', 'transferencia')),
  "payment_proof_path" text NULL,
  "cash_session_id" uuid REFERENCES "cash_register_sessions"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT (now())
);

-- =================================================================
-- FUNCIONES Y TRIGGERS
-- =================================================================

-- Función para actualizar el timestamp de 'updated_at' automáticamente.
-- REGLA: updated_at representa el momento de la última modificación COMERCIAL
-- de la orden (pago, estado, total, mesa, mesero, edición, etc.). Las columnas
-- técnicas de seguimiento (notarización en blockchain e impresión de cocina)
-- NO deben mover esa fecha: de lo contrario, notarizar o reimprimir una
-- comanda vieja la haría aparecer como "venta de hoy" en los reportes del
-- gerente, en el cierre de caja y en el historial de facturas.
CREATE OR REPLACE FUNCTION trigger_set_timestamp()
RETURNS TRIGGER AS $$
DECLARE
  old_json jsonb;
  new_json jsonb;
  col text;
  -- Columnas técnicas: su cambio no altera la fecha de venta.
  technical_columns text[] := ARRAY[
    'updated_at',
    'blockchain_tx_hash', 'blockchain_attempts', 'blockchain_last_error',
    'blockchain_last_attempt_at',
    'print_status', 'print_attempts', 'last_print_error', 'printed_at',
    'last_print_attempt_at'
  ];
BEGIN
  old_json := to_jsonb(OLD);
  new_json := to_jsonb(NEW);

  -- Si el UPDATE fija updated_at explícitamente (migraciones/reparaciones),
  -- respetar ese valor tal cual.
  IF (old_json ->> 'updated_at') IS DISTINCT FROM (new_json ->> 'updated_at') THEN
    RETURN NEW;
  END IF;

  -- ¿Cambió alguna columna no técnica?
  FOR col IN SELECT k FROM jsonb_object_keys(old_json) AS t(k) LOOP
    IF NOT (col = ANY(technical_columns))
       AND (old_json ->> col) IS DISTINCT FROM (new_json ->> col) THEN
      NEW.updated_at = NOW();
      RETURN NEW;
    END IF;
  END LOOP;

  -- Solo cambiaron columnas técnicas (notarización/impresión): conservar la fecha original.
  NEW.updated_at = OLD.updated_at;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Trigger que se dispara antes de actualizar una orden
CREATE TRIGGER set_timestamp
BEFORE UPDATE ON orders
FOR EACH ROW
EXECUTE PROCEDURE trigger_set_timestamp();


-- =================================================================
-- ÍNDICES Y DATOS DE PRUEBA (SEED DATA)
-- =================================================================

-- Crear índices para mejorar el rendimiento de las búsquedas
CREATE INDEX ON "orders" ("status");
CREATE INDEX ON "orders" ("waiter_id");
CREATE INDEX ON "orders" ("parent_order_id");
CREATE INDEX ON "orders" ("print_status");
CREATE INDEX ON "orders" ("blockchain_tx_hash");
CREATE INDEX ON "orders" ("updated_at");
CREATE INDEX ON "menu_items" ("order_count");
CREATE INDEX ON "menu_items" ("category_id");
CREATE INDEX ON "printers" ("station_id");
CREATE INDEX ON "categories" ("station_id");
CREATE INDEX ON "user_sessions" ("user_id");
CREATE INDEX ON "user_sessions" ("expires_at");
CREATE UNIQUE INDEX ON "user_sessions" ("user_id") WHERE revoked_at IS NULL;

-- Insertar usuarios (Contraseña para todos: 1234)
-- Hash generado con Costo 10 (Go Default)
INSERT INTO users (id, username, password_hash, role) VALUES 
('a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11', 'admin', '$2a$10$WSGyBeAYZbWnKWpZPFYisOytio6OZFExD6uKYRIXjOHOyndQanxzq', 'admin'),
('a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a12', 'mesero1', '$2a$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy', 'mesero'),
('a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a13', 'cajero1', '$2a$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy', 'cajero');

-- Insertar mesas
INSERT INTO tables (id, table_number) VALUES
('b0eebc99-9c0b-4ef8-bb6d-6bb9bd380b11', 1),
('b0eebc99-9c0b-4ef8-bb6d-6bb9bd380b12', 2),
-- Mesas virtuales para órdenes especiales
('b0eebc99-9c0b-4ef8-bb6d-6bb9bd380b99', 9999),  -- Mesa virtual para LLEVAR
('b0eebc99-9c0b-4ef8-bb6d-6bb9bd380b98', 9998);  -- Mesa virtual para DOMICILIOS

-- Insertar estaciones de preparación
INSERT INTO stations (id, name, description) VALUES
('e01e6f2b-2250-4630-8a2e-8a3d2a1f9d01', 'Cocina Principal', 'Preparación de platos principales y entradas'),
('e02e6f2b-2250-4630-8a2e-8a3d2a1f9d02', 'Bar', 'Preparación de bebidas alcohólicas y no alcohólicas'),
('e03e6f2b-2250-4630-8a2e-8a3d2a1f9d03', 'Parrilla', 'Preparación de carnes a la parrilla'),
('e04e6f2b-2250-4630-8a2e-8a3d2a1f9d04', 'Postres', 'Preparación de postres y dulces');

-- Insertar impresoras de ejemplo
INSERT INTO printers (id, name, ip_address, port, printer_type, station_id) VALUES
('b01e6f2b-2250-4630-8a2e-8a3d2a1f9e01', 'Impresora Cocina 1', '192.168.1.101', 9100, 'escpos', 'e01e6f2b-2250-4630-8a2e-8a3d2a1f9d01'),
('b02e6f2b-2250-4630-8a2e-8a3d2a1f9e02', 'Impresora Bar 1', '192.168.1.102', 9100, 'escpos', 'e02e6f2b-2250-4630-8a2e-8a3d2a1f9d02'),
('b03e6f2b-2250-4630-8a2e-8a3d2a1f9e03', 'Impresora Parrilla 1', '192.168.1.103', 9100, 'escpos', 'e03e6f2b-2250-4630-8a2e-8a3d2a1f9d03'),
('b04e6f2b-2250-4630-8a2e-8a3d2a1f9e04', 'Impresora Postres 1', '192.168.1.104', 9100, 'escpos', 'e04e6f2b-2250-4630-8a2e-8a3d2a1f9d04');

-- Insertar categorías, ingredientes y acompañantes con UUIDs válidos
INSERT INTO categories (id, name, station_id) VALUES
('c01e6f2b-2250-4630-8a2e-8a3d2a1f9c34', 'Platos Fuertes', 'e01e6f2b-2250-4630-8a2e-8a3d2a1f9d01'),
('c02e6f2b-2250-4630-8a2e-8a3d2a1f9c35', 'Bebidas', 'e02e6f2b-2250-4630-8a2e-8a3d2a1f9d02');
INSERT INTO ingredients (id, name) VALUES ('d01e6f2b-2250-4630-8a2e-8a3d2a1f9c36', 'Panceta'), ('d02e6f2b-2250-4630-8a2e-8a3d2a1f9c37', 'Bondiola');
INSERT INTO accompaniments (id, name, price) VALUES ('a01e6f2b-2250-4630-8a2e-8a3d2a1f9c38', 'Papa', 2.00), ('a02e6f2b-2250-4630-8a2e-8a3d2a1f9c39', 'Yuca', 2.50), ('a03e6f2b-2250-4630-8a2e-8a3d2a1f9c40', 'Hielo', 0.00);

-- Insertar ítems de menú
INSERT INTO menu_items (id, name, description, price, category_id) VALUES
('f01e6f2b-2250-4630-8a2e-8a3d2a1f9c41', 'Picada de la Casa', 'Una deliciosa mezcla de carnes.', 50.00, 'c01e6f2b-2250-4630-8a2e-8a3d2a1f9c34'),
('f02e6f2b-2250-4630-8a2e-8a3d2a1f9c42', 'Gaseosa', 'Botella de 350ml.', 3.00, 'c02e6f2b-2250-4630-8a2e-8a3d2a1f9c35');

-- Relacionar ítems con ingredientes y acompañantes
INSERT INTO menu_item_ingredients (menu_item_id, ingredient_id) VALUES ('f01e6f2b-2250-4630-8a2e-8a3d2a1f9c41', 'd01e6f2b-2250-4630-8a2e-8a3d2a1f9c36'), ('f01e6f2b-2250-4630-8a2e-8a3d2a1f9c41', 'd02e6f2b-2250-4630-8a2e-8a3d2a1f9c37');
INSERT INTO menu_item_accompaniments (menu_item_id, accompaniment_id) VALUES ('f01e6f2b-2250-4630-8a2e-8a3d2a1f9c41', 'a01e6f2b-2250-4630-8a2e-8a3d2a1f9c38'), ('f01e6f2b-2250-4630-8a2e-8a3d2a1f9c41', 'a02e6f2b-2250-4630-8a2e-8a3d2a1f9c39'), ('f02e6f2b-2250-4630-8a2e-8a3d2a1f9c42', 'a03e6f2b-2250-4630-8a2e-8a3d2a1f9c40');
