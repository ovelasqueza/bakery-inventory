import { ErrorApp, llamarRpc, traducirError } from '@/lib/api/errores';
import { supabase } from '@/lib/supabase';

const TIEMPO_LIMITE_MS = 15_000;

export type EstadoPedidoAbono = 'pendiente' | 'entregado' | 'cancelado';

export interface DetallePedidoAbono {
  id: string;
  productoId: string | null;
  nombreProducto: string;
  cantidad: number;
  precioUnitario: number;
  subtotal: number;
}

export interface PagoPedidoAbono {
  id: string;
  turnoId: string;
  ventaId: string | null;
  metodoPagoId: string;
  metodoNombre: string;
  esEfectivo: boolean;
  valor: number;
  tipo: 'abono' | 'saldo';
  creadoEn: string;
}

export interface PedidoAbono {
  id: string;
  numeroPedido: number;
  turnoId: string;
  cliente: string;
  telefono: string | null;
  fechaEntrega: string; // 'AAAA-MM-DD'
  horaEntrega: string | null;
  nota: string | null;
  total: number;
  totalAbonado: number;
  saldoPendiente: number;
  estado: EstadoPedidoAbono;
  creadoEn: string;
  entregadoEn: string | null;
  canceladoEn: string | null;
  detalles: DetallePedidoAbono[];
  pagos: PagoPedidoAbono[];
}

export interface EntradaLineaPedido {
  productoId: string | null;
  nombreProducto: string;
  cantidad: number;
  precioUnitario: number;
  subtotal: number;
}

export interface EntradaCrearPedido {
  clave: string;
  turnoId: string;
  cliente: string;
  telefono?: string | null;
  fechaEntrega: string; // 'AAAA-MM-DD'
  horaEntrega?: string | null;
  nota?: string | null;
  lineas: EntradaLineaPedido[];
  abono: number;
  metodoPagoId: string | null;
}

export interface EntradaPagoPedido {
  clave: string;
  pedidoId: string;
  turnoId: string;
  metodoPagoId: string;
  valor: number;
  entregar: boolean;
}

interface DetalleCrudo {
  id: string;
  producto_id: string | null;
  nombre_producto: string;
  cantidad: number;
  precio_unitario: number;
  subtotal: number;
}

interface PagoCrudo {
  id: string;
  turno_id: string;
  venta_id: string | null;
  metodo_pago_id: string;
  metodo_nombre: string;
  es_efectivo: boolean;
  valor: number;
  tipo: 'abono' | 'saldo';
  creado_en: string;
}

interface PedidoCrudo {
  id: string;
  numero_pedido: number;
  turno_id: string;
  cliente: string;
  telefono: string | null;
  fecha_entrega: string;
  hora_entrega: string | null;
  nota: string | null;
  total: number;
  total_abonado: number;
  saldo_pendiente?: number;
  estado: EstadoPedidoAbono;
  creado_en: string;
  entregado_en: string | null;
  cancelado_en: string | null;
  detalles?: DetalleCrudo[] | null;
  pagos?: PagoCrudo[] | null;
  pedido_abono_detalles?: DetalleCrudo[] | null;
  pedido_abono_pagos?: PagoCrudo[] | null;
}

function sinConexion(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

function aPedido(p: PedidoCrudo): PedidoAbono {
  const detallesRaw = p.detalles ?? p.pedido_abono_detalles ?? [];
  const pagosRaw = p.pagos ?? p.pedido_abono_pagos ?? [];
  const total = Number(p.total) || 0;
  const totalAbonado = Number(p.total_abonado) || 0;

  return {
    id: p.id,
    numeroPedido: Number(p.numero_pedido) || 0,
    turnoId: p.turno_id,
    cliente: p.cliente,
    telefono: p.telefono ?? null,
    fechaEntrega: p.fecha_entrega,
    horaEntrega: p.hora_entrega ?? null,
    nota: p.nota ?? null,
    total,
    totalAbonado,
    saldoPendiente: p.saldo_pendiente !== undefined ? Number(p.saldo_pendiente) : Math.max(0, total - totalAbonado),
    estado: p.estado,
    creadoEn: p.creado_en,
    entregadoEn: p.entregado_en ?? null,
    canceladoEn: p.cancelado_en ?? null,
    detalles: detallesRaw.map((d) => ({
      id: d.id,
      productoId: d.producto_id ?? null,
      nombreProducto: d.nombre_producto,
      cantidad: Number(d.cantidad) || 0,
      precioUnitario: Number(d.precio_unitario) || 0,
      subtotal: Number(d.subtotal) || 0,
    })),
    pagos: [...pagosRaw]
      .sort((a, b) => Date.parse(a.creado_en) - Date.parse(b.creado_en))
      .map((pg) => ({
        id: pg.id,
        turnoId: pg.turno_id,
        ventaId: pg.venta_id ?? null,
        metodoPagoId: pg.metodo_pago_id,
        metodoNombre: pg.metodo_nombre,
        esEfectivo: Boolean(pg.es_efectivo),
        valor: Number(pg.valor) || 0,
        tipo: pg.tipo,
        creadoEn: pg.creado_en,
      })),
  };
}

export function esFaltaMigracionPedidos(e: unknown): boolean {
  if (!(e instanceof ErrorApp) || e.codigo !== 'DESCONOCIDO') return false;
  const d = e.detalle as { code?: unknown; message?: unknown } | null | undefined;
  if (!d || typeof d !== 'object') return false;
  const code = typeof d.code === 'string' ? d.code : '';
  const msg = typeof d.message === 'string' ? d.message : '';
  return (
    code === 'PGRST202' ||
    code === 'PGRST205' ||
    code === '42P01' ||
    code === '42883' ||
    /pedidos_abonos|crear_pedido_abono|registrar_pago_pedido/i.test(msg)
  );
}

/**
 * Cuenta únicamente cuántos pedidos pendientes tienen fecha_entrega <= hoy (para entregar hoy o atrasados).
 * Usa `head: true` (0 bytes de cuerpo, una sola consulta liviana al abrir turno, sin polling).
 */
export async function contarPedidosEntregaHoy(hoy: string): Promise<number> {
  if (sinConexion()) return 0;
  try {
    const { count, error } = await supabase
      .from('pedidos_abonos')
      .select('id', { count: 'exact', head: true })
      .eq('estado', 'pendiente')
      .lte('fecha_entrega', hoy)
      .abortSignal(AbortSignal.timeout(TIEMPO_LIMITE_MS));
    if (error) return 0;
    return count ?? 0;
  } catch {
    return 0;
  }
}

/**
 * Una sola consulta a Supabase para listar pedidos según filtro ('pendiente' o historial reciente).
 * No hace polling ni consultas en bucle.
 */
export async function listarPedidosAbonos(filtro: 'pendientes' | 'entregados' = 'pendientes'): Promise<PedidoAbono[]> {
  if (sinConexion()) throw new ErrorApp('SIN_CONEXION');

  try {
    let query = supabase
      .from('pedidos_abonos')
      .select(
        'id, numero_pedido, turno_id, cliente, telefono, fecha_entrega, hora_entrega, nota, total, total_abonado, estado, creado_en, entregado_en, cancelado_en, pedido_abono_detalles(id, producto_id, nombre_producto, cantidad, precio_unitario, subtotal), pedido_abono_pagos(id, turno_id, venta_id, metodo_pago_id, metodo_nombre, es_efectivo, valor, tipo, creado_en)'
      )
      .abortSignal(AbortSignal.timeout(TIEMPO_LIMITE_MS));

    if (filtro === 'pendientes') {
      query = query.eq('estado', 'pendiente').order('fecha_entrega', { ascending: true }).order('creado_en', { ascending: false }).limit(100);
    } else {
      query = query.in('estado', ['entregado', 'cancelado']).order('creado_en', { ascending: false }).limit(40);
    }

    const { data, error, status } = await query;
    if (error) throw traducirError(error, status);
    return ((data ?? []) as unknown as PedidoCrudo[]).map(aPedido);
  } catch (e) {
    if (e instanceof ErrorApp) throw e;
    throw traducirError(e);
  }
}

export async function crearPedidoAbono(entrada: EntradaCrearPedido): Promise<PedidoAbono> {
  const data = await llamarRpc<PedidoCrudo>('crear_pedido_abono', {
    p_clave: entrada.clave,
    p_turno_id: entrada.turnoId,
    p_cliente: entrada.cliente.trim(),
    p_telefono: entrada.telefono?.trim() || null,
    p_fecha_entrega: entrada.fechaEntrega,
    p_hora_entrega: entrada.horaEntrega?.trim() || null,
    p_nota: entrada.nota?.trim() || null,
    p_lineas: entrada.lineas.map((l) => ({
      producto_id: l.productoId,
      nombre_producto: l.nombreProducto,
      cantidad: l.cantidad,
      precio_unitario: l.precioUnitario,
      subtotal: l.subtotal,
    })),
    p_abono: Math.round(entrada.abono),
    p_metodo_pago_id: entrada.abono > 0 ? entrada.metodoPagoId : null,
  });
  return aPedido(data);
}

export async function registrarPagoPedido(entrada: EntradaPagoPedido): Promise<PedidoAbono> {
  const data = await llamarRpc<PedidoCrudo>('registrar_pago_pedido', {
    p_clave: entrada.clave,
    p_pedido_id: entrada.pedidoId,
    p_turno_id: entrada.turnoId,
    p_metodo_pago_id: entrada.metodoPagoId,
    p_valor: Math.round(entrada.valor),
    p_entregar: entrada.entregar,
  });
  return aPedido(data);
}

export async function cancelarPedidoAbono(pedidoId: string): Promise<PedidoAbono> {
  const data = await llamarRpc<PedidoCrudo>('cancelar_pedido_abono', {
    p_pedido_id: pedidoId,
  });
  return aPedido(data);
}
