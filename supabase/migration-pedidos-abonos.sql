-- ============================================
-- MIGRACIÓN: Pedidos y Abonos de clientes
-- Ejecutar este script en el SQL Editor de Supabase DESPUÉS de
-- supabase/migration-ventas.sql y supabase/migration-barra-acciones.sql.
--
-- Es idempotente: se puede ejecutar varias veces sin error.
-- No modifica ni borra tablas existentes.
--
-- Reglas de negocio:
--   - Un pedido guarda productos del catálogo, cliente, fecha de entrega,
--     total, total abonado y estado ('pendiente', 'entregado', 'cancelado').
--   - Cada abono o pago de saldo registra una venta tipo 'valor' en el turno
--     abierto actual (en `ventas` + `venta_detalles`) para que el efectivo
--     del cajón, el cierre de turno, el tiquete de Doña Mariela y los reportes
--     cuadren exactamente en el día/turno en que entra la plata.
--   - Las escrituras se hacen en una sola llamada RPC atómica (sin bucles).
-- ============================================

-- 1. Tabla principal: pedidos_abonos
CREATE TABLE IF NOT EXISTS pedidos_abonos (
    id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
    numero_pedido SERIAL NOT NULL,
    clave UUID NOT NULL UNIQUE,
    turno_id UUID NOT NULL REFERENCES turnos(id) ON DELETE RESTRICT,
    cliente VARCHAR(80) NOT NULL
        CHECK (length(trim(cliente)) BETWEEN 1 AND 80),
    telefono VARCHAR(30),
    fecha_entrega DATE NOT NULL,
    hora_entrega VARCHAR(30),
    nota VARCHAR(200),
    total INTEGER NOT NULL
        CHECK (total BETWEEN 1 AND 100000000),
    total_abonado INTEGER NOT NULL DEFAULT 0
        CHECK (total_abonado >= 0 AND total_abonado <= total),
    estado VARCHAR(15) NOT NULL DEFAULT 'pendiente'
        CHECK (estado IN ('pendiente', 'entregado', 'cancelado')),
    creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    entregado_en TIMESTAMPTZ,
    cancelado_en TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS pedidos_abonos_estado_entrega
    ON pedidos_abonos (estado, fecha_entrega ASC, creado_en DESC);
CREATE INDEX IF NOT EXISTS pedidos_abonos_creado_en
    ON pedidos_abonos (creado_en DESC);

-- 2. Detalle de productos del pedido
CREATE TABLE IF NOT EXISTS pedido_abono_detalles (
    id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
    pedido_id UUID NOT NULL REFERENCES pedidos_abonos(id) ON DELETE CASCADE,
    producto_id UUID REFERENCES productos(id) ON DELETE RESTRICT,
    nombre_producto VARCHAR(255) NOT NULL,
    cantidad INTEGER NOT NULL CHECK (cantidad BETWEEN 1 AND 999),
    precio_unitario INTEGER NOT NULL CHECK (precio_unitario BETWEEN 0 AND 99999999),
    subtotal INTEGER NOT NULL CHECK (subtotal >= 0)
);

CREATE INDEX IF NOT EXISTS pedido_abono_detalles_pedido
    ON pedido_abono_detalles (pedido_id);

-- 3. Historial de abonos y pago de saldo (vinculado al turno y venta donde entró el dinero)
CREATE TABLE IF NOT EXISTS pedido_abono_pagos (
    id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
    clave UUID NOT NULL UNIQUE,
    pedido_id UUID NOT NULL REFERENCES pedidos_abonos(id) ON DELETE RESTRICT,
    turno_id UUID NOT NULL REFERENCES turnos(id) ON DELETE RESTRICT,
    venta_id UUID REFERENCES ventas(id) ON DELETE RESTRICT,
    metodo_pago_id UUID NOT NULL REFERENCES metodos_pago(id) ON DELETE RESTRICT,
    metodo_nombre VARCHAR(40) NOT NULL,
    es_efectivo BOOLEAN NOT NULL DEFAULT TRUE,
    valor INTEGER NOT NULL CHECK (valor BETWEEN 1 AND 10000000),
    tipo VARCHAR(15) NOT NULL CHECK (tipo IN ('abono', 'saldo')),
    creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS pedido_abono_pagos_pedido
    ON pedido_abono_pagos (pedido_id, creado_en ASC);

-- 4. Seguridad RLS (solo lectura pública; escrituras únicamente mediante RPC SECURITY DEFINER)
ALTER TABLE pedidos_abonos ENABLE ROW LEVEL SECURITY;
ALTER TABLE pedido_abono_detalles ENABLE ROW LEVEL SECURITY;
ALTER TABLE pedido_abono_pagos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "pedidos_abonos_leer" ON pedidos_abonos;
CREATE POLICY "pedidos_abonos_leer" ON pedidos_abonos
    FOR SELECT TO anon, authenticated
    USING (TRUE);

DROP POLICY IF EXISTS "pedido_abono_detalles_leer" ON pedido_abono_detalles;
CREATE POLICY "pedido_abono_detalles_leer" ON pedido_abono_detalles
    FOR SELECT TO anon, authenticated
    USING (TRUE);

DROP POLICY IF EXISTS "pedido_abono_pagos_leer" ON pedido_abono_pagos;
CREATE POLICY "pedido_abono_pagos_leer" ON pedido_abono_pagos
    FOR SELECT TO anon, authenticated
    USING (TRUE);

-- 5. Helper interno: serializar un pedido completo (cabecera + detalles + pagos)
CREATE OR REPLACE FUNCTION obtener_pedido_abono_json(p_pedido_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions AS $$
DECLARE
    v_pedido pedidos_abonos%ROWTYPE;
    v_detalles JSONB;
    v_pagos JSONB;
BEGIN
    SELECT * INTO v_pedido FROM pedidos_abonos WHERE id = p_pedido_id;
    IF NOT FOUND THEN
        RETURN NULL;
    END IF;

    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'id', d.id,
                'producto_id', d.producto_id,
                'nombre_producto', d.nombre_producto,
                'cantidad', d.cantidad,
                'precio_unitario', d.precio_unitario,
                'subtotal', d.subtotal
            )
            ORDER BY d.id
        ),
        '[]'::jsonb
    )
    INTO v_detalles
    FROM pedido_abono_detalles d
    WHERE d.pedido_id = p_pedido_id;

    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'id', p.id,
                'turno_id', p.turno_id,
                'venta_id', p.venta_id,
                'metodo_pago_id', p.metodo_pago_id,
                'metodo_nombre', p.metodo_nombre,
                'es_efectivo', p.es_efectivo,
                'valor', p.valor,
                'tipo', p.tipo,
                'creado_en', p.creado_en
            )
            ORDER BY p.creado_en ASC
        ),
        '[]'::jsonb
    )
    INTO v_pagos
    FROM pedido_abono_pagos p
    WHERE p.pedido_id = p_pedido_id;

    RETURN jsonb_build_object(
        'id', v_pedido.id,
        'numero_pedido', v_pedido.numero_pedido,
        'turno_id', v_pedido.turno_id,
        'cliente', v_pedido.cliente,
        'telefono', v_pedido.telefono,
        'fecha_entrega', v_pedido.fecha_entrega,
        'hora_entrega', v_pedido.hora_entrega,
        'nota', v_pedido.nota,
        'total', v_pedido.total,
        'total_abonado', v_pedido.total_abonado,
        'saldo_pendiente', v_pedido.total - v_pedido.total_abonado,
        'estado', v_pedido.estado,
        'creado_en', v_pedido.creado_en,
        'entregado_en', v_pedido.entregado_en,
        'cancelado_en', v_pedido.cancelado_en,
        'detalles', v_detalles,
        'pagos', v_pagos
    );
END;
$$;

-- 6. RPC: crear_pedido_abono
-- Crea el pedido con sus productos y, si p_abono > 0, registra la venta en el turno abierto.
CREATE OR REPLACE FUNCTION crear_pedido_abono(
    p_clave UUID,
    p_turno_id UUID,
    p_cliente TEXT,
    p_telefono TEXT,
    p_fecha_entrega DATE,
    p_hora_entrega TEXT,
    p_nota TEXT,
    p_lineas JSONB,
    p_abono INTEGER,
    p_metodo_pago_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions AS $$
DECLARE
    v_existente UUID;
    v_pedido_id UUID;
    v_total INTEGER := 0;
    v_linea JSONB;
    v_cant INTEGER;
    v_precio INTEGER;
    v_sub INTEGER;
    v_prod_id UUID;
    v_nombre TEXT;
    v_metodo RECORD;
    v_venta_id UUID;
BEGIN
    IF p_clave IS NULL THEN
        RAISE EXCEPTION 'DATOS_INVALIDOS: falta clave';
    END IF;

    -- Idempotencia
    SELECT id INTO v_existente FROM pedidos_abonos WHERE clave = p_clave;
    IF FOUND THEN
        RETURN obtener_pedido_abono_json(v_existente);
    END IF;

    -- Verificar turno abierto
    IF NOT EXISTS (SELECT 1 FROM turnos WHERE id = p_turno_id AND cerrado_en IS NULL) THEN
        RAISE EXCEPTION 'TURNO_CERRADO';
    END IF;

    IF p_cliente IS NULL OR length(trim(p_cliente)) < 1 OR length(trim(p_cliente)) > 80 THEN
        RAISE EXCEPTION 'DATOS_INVALIDOS: nombre de cliente inválido';
    END IF;

    IF p_fecha_entrega IS NULL THEN
        RAISE EXCEPTION 'DATOS_INVALIDOS: falta fecha de entrega';
    END IF;

    IF p_lineas IS NULL OR jsonb_typeof(p_lineas) <> 'array' OR jsonb_array_length(p_lineas) = 0 THEN
        RAISE EXCEPTION 'DATOS_INVALIDOS: el pedido debe tener al menos un producto';
    END IF;

    -- Calcular total validando cada línea
    FOR v_linea IN SELECT * FROM jsonb_array_elements(p_lineas) LOOP
        v_cant := COALESCE((v_linea->>'cantidad')::INTEGER, 0);
        v_precio := COALESCE((v_linea->>'precio_unitario')::INTEGER, -1);
        v_sub := COALESCE((v_linea->>'subtotal')::INTEGER, v_cant * v_precio);
        v_nombre := trim(COALESCE(v_linea->>'nombre_producto', ''));

        IF v_cant < 1 OR v_cant > 999 OR v_precio < 0 OR v_sub < 0 OR length(v_nombre) = 0 THEN
            RAISE EXCEPTION 'DATOS_INVALIDOS: línea de producto inválida';
        END IF;
        v_total := v_total + v_sub;
    END LOOP;

    IF v_total < 1 OR v_total > 100000000 THEN
        RAISE EXCEPTION 'DATOS_INVALIDOS: total del pedido inválido';
    END IF;

    IF p_abono IS NULL OR p_abono < 0 OR p_abono > v_total THEN
        RAISE EXCEPTION 'DATOS_INVALIDOS: el abono debe estar entre 0 y el total del pedido';
    END IF;

    IF p_abono > 10000000 THEN
        RAISE EXCEPTION 'DATOS_INVALIDOS: el abono supera el máximo permitido por movimiento';
    END IF;

    -- Insertar cabecera
    INSERT INTO pedidos_abonos (
        clave, turno_id, cliente, telefono, fecha_entrega, hora_entrega, nota,
        total, total_abonado, estado
    )
    VALUES (
        p_clave,
        p_turno_id,
        trim(p_cliente),
        NULLIF(trim(COALESCE(p_telefono, '')), ''),
        p_fecha_entrega,
        NULLIF(trim(COALESCE(p_hora_entrega, '')), ''),
        NULLIF(trim(COALESCE(p_nota, '')), ''),
        v_total,
        p_abono,
        'pendiente'
    )
    RETURNING id INTO v_pedido_id;

    -- Insertar líneas
    FOR v_linea IN SELECT * FROM jsonb_array_elements(p_lineas) LOOP
        v_prod_id := NULLIF(trim(COALESCE(v_linea->>'producto_id', '')), '')::UUID;
        v_cant := (v_linea->>'cantidad')::INTEGER;
        v_precio := (v_linea->>'precio_unitario')::INTEGER;
        v_sub := COALESCE((v_linea->>'subtotal')::INTEGER, v_cant * v_precio);
        v_nombre := trim(v_linea->>'nombre_producto');

        INSERT INTO pedido_abono_detalles (
            pedido_id, producto_id, nombre_producto, cantidad, precio_unitario, subtotal
        )
        VALUES (
            v_pedido_id, v_prod_id, v_nombre, v_cant, v_precio, v_sub
        );
    END LOOP;

    -- Si hay abono inicial, registrarlo como ingreso en el turno actual (ventas + venta_detalles)
    IF p_abono > 0 THEN
        SELECT id, nombre, es_efectivo INTO v_metodo
        FROM metodos_pago
        WHERE id = p_metodo_pago_id AND activo = TRUE;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'DATOS_INVALIDOS: método de pago inválido o inactivo';
        END IF;

        INSERT INTO ventas (
            clave, turno_id, total, metodo_pago_id, es_efectivo,
            efectivo_recibido, cambio, estado, tipo
        )
        VALUES (
            p_clave, p_turno_id, p_abono, v_metodo.id, v_metodo.es_efectivo,
            p_abono, 0, 'registrada', 'valor'
        )
        RETURNING id INTO v_venta_id;

        INSERT INTO venta_detalles (
            venta_id, producto_id, nombre_producto, cantidad, precio_unitario, orden
        )
        VALUES (
            v_venta_id, NULL, 'Venta por valor', 1, p_abono, 1
        );

        INSERT INTO pedido_abono_pagos (
            clave, pedido_id, turno_id, venta_id, metodo_pago_id,
            metodo_nombre, es_efectivo, valor, tipo
        )
        VALUES (
            p_clave, v_pedido_id, p_turno_id, v_venta_id, v_metodo.id,
            v_metodo.nombre, v_metodo.es_efectivo, p_abono,
            CASE WHEN p_abono = v_total THEN 'saldo' ELSE 'abono' END
        );
    END IF;

    RETURN obtener_pedido_abono_json(v_pedido_id);
END;
$$;

-- 7. RPC: registrar_pago_pedido
-- Registra un abono adicional o el pago del saldo restante (y opcionalmente marca el pedido como entregado).
CREATE OR REPLACE FUNCTION registrar_pago_pedido(
    p_clave UUID,
    p_pedido_id UUID,
    p_turno_id UUID,
    p_metodo_pago_id UUID,
    p_valor INTEGER,
    p_entregar BOOLEAN DEFAULT FALSE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions AS $$
DECLARE
    v_pago_existente RECORD;
    v_pedido pedidos_abonos%ROWTYPE;
    v_saldo INTEGER;
    v_nuevo_abonado INTEGER;
    v_metodo RECORD;
    v_venta_id UUID;
BEGIN
    IF p_clave IS NULL THEN
        RAISE EXCEPTION 'DATOS_INVALIDOS: falta clave';
    END IF;

    -- Idempotencia si ya se procesó el pago con esa clave
    SELECT pedido_id INTO v_pago_existente FROM pedido_abono_pagos WHERE clave = p_clave;
    IF FOUND THEN
        RETURN obtener_pedido_abono_json(v_pago_existente.pedido_id);
    END IF;

    -- Verificar turno abierto
    IF NOT EXISTS (SELECT 1 FROM turnos WHERE id = p_turno_id AND cerrado_en IS NULL) THEN
        RAISE EXCEPTION 'TURNO_CERRADO';
    END IF;

    SELECT * INTO v_pedido FROM pedidos_abonos WHERE id = p_pedido_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NO_ENCONTRADO: pedido no existe';
    END IF;

    IF v_pedido.estado <> 'pendiente' THEN
        RETURN obtener_pedido_abono_json(p_pedido_id);
    END IF;

    v_saldo := v_pedido.total - v_pedido.total_abonado;

    IF p_valor IS NULL OR p_valor < 0 OR p_valor > v_saldo THEN
        RAISE EXCEPTION 'DATOS_INVALIDOS: el pago supera el saldo pendiente';
    END IF;

    IF p_valor = 0 AND NOT (p_entregar AND v_saldo = 0) THEN
        RAISE EXCEPTION 'DATOS_INVALIDOS: debe ingresar un valor mayor a 0';
    END IF;

    IF p_valor > 10000000 THEN
        RAISE EXCEPTION 'DATOS_INVALIDOS: el pago supera el máximo permitido por movimiento';
    END IF;

    v_nuevo_abonado := v_pedido.total_abonado + p_valor;

    IF p_valor > 0 THEN
        SELECT id, nombre, es_efectivo INTO v_metodo
        FROM metodos_pago
        WHERE id = p_metodo_pago_id AND activo = TRUE;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'DATOS_INVALIDOS: método de pago inválido o inactivo';
        END IF;

        INSERT INTO ventas (
            clave, turno_id, total, metodo_pago_id, es_efectivo,
            efectivo_recibido, cambio, estado, tipo
        )
        VALUES (
            p_clave, p_turno_id, p_valor, v_metodo.id, v_metodo.es_efectivo,
            p_valor, 0, 'registrada', 'valor'
        )
        RETURNING id INTO v_venta_id;

        INSERT INTO venta_detalles (
            venta_id, producto_id, nombre_producto, cantidad, precio_unitario, orden
        )
        VALUES (
            v_venta_id, NULL, 'Venta por valor', 1, p_valor, 1
        );

        INSERT INTO pedido_abono_pagos (
            clave, pedido_id, turno_id, venta_id, metodo_pago_id,
            metodo_nombre, es_efectivo, valor, tipo
        )
        VALUES (
            p_clave, p_pedido_id, p_turno_id, v_venta_id, v_metodo.id,
            v_metodo.nombre, v_metodo.es_efectivo, p_valor,
            CASE WHEN v_nuevo_abonado = v_pedido.total THEN 'saldo' ELSE 'abono' END
        );
    END IF;

    IF p_entregar AND v_nuevo_abonado < v_pedido.total THEN
        RAISE EXCEPTION 'DATOS_INVALIDOS: para entregar el pedido debe quedar pagado en su totalidad';
    END IF;

    UPDATE pedidos_abonos
    SET
        total_abonado = v_nuevo_abonado,
        estado = CASE WHEN p_entregar THEN 'entregado' ELSE estado END,
        entregado_en = CASE WHEN p_entregar THEN NOW() ELSE entregado_en END
    WHERE id = p_pedido_id;

    RETURN obtener_pedido_abono_json(p_pedido_id);
END;
$$;

-- 8. RPC: cancelar_pedido_abono
CREATE OR REPLACE FUNCTION cancelar_pedido_abono(p_pedido_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions AS $$
DECLARE
    v_pedido pedidos_abonos%ROWTYPE;
BEGIN
    SELECT * INTO v_pedido FROM pedidos_abonos WHERE id = p_pedido_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NO_ENCONTRADO: pedido no existe';
    END IF;

    IF v_pedido.estado = 'pendiente' THEN
        UPDATE pedidos_abonos
        SET estado = 'cancelado', cancelado_en = NOW()
        WHERE id = p_pedido_id;
    END IF;

    RETURN obtener_pedido_abono_json(p_pedido_id);
END;
$$;

-- 9. Permisos para anon y authenticated
GRANT EXECUTE ON FUNCTION obtener_pedido_abono_json(UUID) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION crear_pedido_abono(UUID, UUID, TEXT, TEXT, DATE, TEXT, TEXT, JSONB, INTEGER, UUID) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION registrar_pago_pedido(UUID, UUID, UUID, UUID, INTEGER, BOOLEAN) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION cancelar_pedido_abono(UUID) TO anon, authenticated;
