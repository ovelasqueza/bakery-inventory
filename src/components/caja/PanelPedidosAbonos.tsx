'use client';

// Panel de Pedidos y Abonos de clientes en Caja.
// - Sin polling ni bucles: consulta Supabase únicamente al abrir o al cambiar de pestaña/guardar.
// - Cada abono o pago de saldo registra una venta en el turno actual para que cuadre el cajón.
// - Imprime automáticamente el recibo térmico al crear el pedido y al pagar/entregar, con reimpresión.

import { useCallback, useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import { useToast } from '@/components/ui';
import { AvisoSinConexion } from '@/components/caja/AvisoSinConexion';
import { useClaveIdempotente } from '@/hooks/caja/useClaveIdempotente';
import { ErrorApp } from '@/lib/api/errores';
import type { MetodoPagoParam } from '@/lib/api/parametros';
import {
  cancelarPedidoAbono,
  crearPedidoAbono,
  esFaltaMigracionPedidos,
  listarPedidosAbonos,
  registrarPagoPedido,
  type PedidoAbono,
} from '@/lib/api/pedidosAbonos';
import type { ProductoCaja } from '@/lib/caja/busqueda';
import type { Carrito } from '@/lib/caja/carrito';
import { metodoPorDefecto } from '@/lib/caja/cobro';
import { conMiles } from '@/lib/caja/validacion';
import { diaLocal, fechaHora12, nombreDiaSemana, sumarDias } from '@/lib/fechas/bogota';
import { imprimirReciboPedidoAbono, mensajeImpresionPedido } from '@/lib/recibo/reciboPedidoAbono';
import { formatCurrency } from '@/lib/utils';

type Pestana = 'pendientes' | 'nuevo' | 'historial';

interface LineaBorrador {
  productoId: string;
  nombreProducto: string;
  precioUnitario: number;
  cantidad: number;
}

interface PanelPedidosAbonosProps {
  turnoId: string;
  productos: ProductoCaja[];
  metodosPago: MetodoPagoParam[];
  carritoActual: Carrito;
  onVaciarCarritoSiSeUso?: () => void;
  onAbrirCajonSiEfectivo?: (esEfectivo: boolean) => void;
  onTurnoCerrado: () => void;
  onCerrar: () => void;
}

function formatearFechaCorta(dia: string): string {
  const partes = dia.split('-');
  if (partes.length !== 3) return dia;
  const [a, m, d] = partes;
  const nombre = nombreDiaSemana(dia);
  return nombre ? `${nombre} ${d}/${m}/${a}` : `${d}/${m}/${a}`;
}

function etiquetaEntrega(fechaEntrega: string, hoy: string): { texto: string; tono: string } | null {
  if (fechaEntrega === hoy) {
    return { texto: 'ENTREGA HOY', tono: 'bg-lz-amber text-lz-charcoal' };
  }
  const manana = sumarDias(hoy, 1);
  if (fechaEntrega === manana) {
    return { texto: 'MAÑANA', tono: 'bg-lz-sage-light text-lz-sage-dark' };
  }
  if (fechaEntrega < hoy) {
    return { texto: 'ATRASADO', tono: 'bg-lz-danger text-lz-surface' };
  }
  return null;
}

function parsearMonto(texto: string): number {
  const limpio = texto.replace(/[^\d]/g, '');
  if (!limpio) return 0;
  return Number.parseInt(limpio, 10) || 0;
}

export function PanelPedidosAbonos({
  turnoId,
  productos,
  metodosPago,
  carritoActual,
  onVaciarCarritoSiSeUso,
  onAbrirCajonSiEfectivo,
  onTurnoCerrado,
  onCerrar,
}: PanelPedidosAbonosProps) {
  const { showToast } = useToast();
  const idTitulo = useId();
  const idCliente = useId();
  const idTelefono = useId();
  const idFecha = useId();
  const idHora = useId();
  const idNota = useId();
  const idAbono = useId();

  const hoy = useMemo(() => diaLocal(new Date()), []);
  const manana = useMemo(() => sumarDias(hoy, 1), [hoy]);
  const metodosActivos = useMemo(() => metodosPago.filter((m) => m.activo), [metodosPago]);
  const metodoInicialId = useMemo(() => metodoPorDefecto(metodosActivos) ?? '', [metodosActivos]);

  // Si ya había productos en el carrito, abrimos en "Nuevo pedido", si no en "Pendientes".
  const [pestana, setPestana] = useState<Pestana>(carritoActual.length > 0 ? 'nuevo' : 'pendientes');

  // Listas (se cargan bajo demanda, sin polling)
  const [pendientes, setPendientes] = useState<PedidoAbono[]>([]);
  const [historial, setHistorial] = useState<PedidoAbono[]>([]);
  const [pendientesCargados, setPendientesCargados] = useState(false);
  const [historialCargado, setHistorialCargado] = useState(false);
  const [cargandoLista, setCargandoLista] = useState(false);
  const [errorLista, setErrorLista] = useState<ErrorApp | null>(null);
  const [filtroBusqueda, setFiltroBusqueda] = useState('');

  // Estado del formulario "Nuevo pedido"
  const [lineas, setLineas] = useState<LineaBorrador[]>(() =>
    carritoActual.map((c) => ({
      productoId: c.productoId,
      nombreProducto: c.nombre,
      precioUnitario: c.precio,
      cantidad: c.cantidad,
    }))
  );
  const [usoCarrito, setUsoCarrito] = useState(carritoActual.length > 0);
  const [busquedaProd, setBusquedaProd] = useState('');
  const [cliente, setCliente] = useState('');
  const [telefono, setTelefono] = useState('');
  const [fechaEntrega, setFechaEntrega] = useState(manana);
  const [horaEntrega, setHoraEntrega] = useState('');
  const [nota, setNota] = useState('');
  const [abonoTexto, setAbonoTexto] = useState('');
  const [metodoId, setMetodoId] = useState(metodoInicialId);
  const [guardandoNuevo, setGuardandoNuevo] = useState(false);
  const [errorForm, setErrorForm] = useState<string | null>(null);

  // Estado de pago / entrega sobre un pedido pendiente
  const [pedidoPagandoId, setPedidoPagandoId] = useState<string | null>(null);
  const [pagoValorTexto, setPagoValorTexto] = useState('');
  const [pagoMetodoId, setPagoMetodoId] = useState(metodoInicialId);
  const [procesandoPago, setProcesandoPago] = useState(false);
  const [confirmandoCancelarId, setConfirmandoCancelarId] = useState<string | null>(null);
  const [imprimiendoId, setImprimiendoId] = useState<string | null>(null);

  const firmaNuevo = JSON.stringify([
    turnoId,
    cliente.trim(),
    fechaEntrega,
    abonoTexto,
    metodoId,
    lineas.map((l) => `${l.productoId}:${l.cantidad}`),
  ]);
  const { clave: claveNuevo, renovar: renovarClaveNuevo } = useClaveIdempotente(firmaNuevo);

  const firmaPago = JSON.stringify([turnoId, pedidoPagandoId, pagoValorTexto, pagoMetodoId]);
  const { clave: clavePago, renovar: renovarClavePago } = useClaveIdempotente(firmaPago);

  const cargarPendientes = useCallback(async () => {
    setCargandoLista(true);
    setErrorLista(null);
    try {
      const lista = await listarPedidosAbonos('pendientes');
      setPendientes(lista);
      setPendientesCargados(true);
    } catch (e) {
      setErrorLista(e instanceof ErrorApp ? e : new ErrorApp('DESCONOCIDO', e));
    } finally {
      setCargandoLista(false);
    }
  }, []);

  const cargarHistorial = useCallback(async () => {
    setCargandoLista(true);
    setErrorLista(null);
    try {
      const lista = await listarPedidosAbonos('entregados');
      setHistorial(lista);
      setHistorialCargado(true);
    } catch (e) {
      setErrorLista(e instanceof ErrorApp ? e : new ErrorApp('DESCONOCIDO', e));
    } finally {
      setCargandoLista(false);
    }
  }, []);

  // Carga bajo demanda al entrar a cada pestaña por primera vez
  useEffect(() => {
    if (pestana === 'pendientes' && !pendientesCargados) {
      void cargarPendientes();
    } else if (pestana === 'historial' && !historialCargado) {
      void cargarHistorial();
    }
  }, [pestana, pendientesCargados, historialCargado, cargarPendientes, cargarHistorial]);

  const totalNuevo = useMemo(
    () => lineas.reduce((s, l) => s + l.cantidad * l.precioUnitario, 0),
    [lineas]
  );
  const abonoNumero = useMemo(() => parsearMonto(abonoTexto), [abonoTexto]);
  const faltaPorPagar = Math.max(0, totalNuevo - abonoNumero);

  const productosFiltrados = useMemo(() => {
    const q = busquedaProd.trim().toLowerCase();
    if (!q) return productos.slice(0, 12);
    return productos.filter((p) => p.nombre.toLowerCase().includes(q)).slice(0, 12);
  }, [productos, busquedaProd]);

  const listaVisible = useMemo(() => {
    const base = pestana === 'pendientes' ? pendientes : historial;
    const q = filtroBusqueda.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (p) =>
        p.cliente.toLowerCase().includes(q) ||
        String(p.numeroPedido).includes(q) ||
        (p.telefono ?? '').toLowerCase().includes(q) ||
        p.detalles.some((d) => d.nombreProducto.toLowerCase().includes(q))
    );
  }, [pestana, pendientes, historial, filtroBusqueda]);

  function agregarProducto(p: ProductoCaja) {
    setLineas((prev) => {
      const existe = prev.find((l) => l.productoId === p.id);
      if (existe) {
        return prev.map((l) =>
          l.productoId === p.id ? { ...l, cantidad: Math.min(999, l.cantidad + 1) } : l
        );
      }
      return [
        ...prev,
        { productoId: p.id, nombreProducto: p.nombre, precioUnitario: p.precio, cantidad: 1 },
      ];
    });
    setErrorForm(null);
  }

  function cambiarCantidad(productoId: string, delta: number) {
    setLineas((prev) =>
      prev
        .map((l) => (l.productoId === productoId ? { ...l, cantidad: l.cantidad + delta } : l))
        .filter((l) => l.cantidad > 0)
    );
  }

  async function imprimirPedido(
    pedido: PedidoAbono,
    pagoActual?: number,
    metodoNombre?: string
  ) {
    setImprimiendoId(pedido.id);
    try {
      const res = await imprimirReciboPedidoAbono(pedido, {
        pagoActual: pagoActual ?? null,
        metodoPagoActual: metodoNombre ?? null,
      });
      showToast(mensajeImpresionPedido(res), res.ok ? 'success' : 'warning');
    } finally {
      setImprimiendoId(null);
    }
  }

  async function guardarNuevoPedido(e: FormEvent) {
    e.preventDefault();
    setErrorForm(null);

    if (lineas.length === 0) {
      setErrorForm('Agrega al menos un producto al pedido.');
      return;
    }
    if (!cliente.trim()) {
      setErrorForm('Escribe el nombre del cliente.');
      return;
    }
    if (!fechaEntrega) {
      setErrorForm('Selecciona la fecha en que el cliente reclama el pedido.');
      return;
    }
    if (abonoNumero > totalNuevo) {
      setErrorForm('El abono no puede ser mayor al total del pedido.');
      return;
    }
    if (abonoNumero > 0 && !metodoId) {
      setErrorForm('Selecciona el método de pago del abono.');
      return;
    }

    setGuardandoNuevo(true);
    try {
      const metodo = metodosActivos.find((m) => m.id === metodoId);
      const creado = await crearPedidoAbono({
        clave: claveNuevo,
        turnoId,
        cliente: cliente.trim(),
        telefono: telefono.trim() || null,
        fechaEntrega,
        horaEntrega: horaEntrega.trim() || null,
        nota: nota.trim() || null,
        lineas: lineas.map((l) => ({
          productoId: l.productoId,
          nombreProducto: l.nombreProducto,
          cantidad: l.cantidad,
          precioUnitario: l.precioUnitario,
          subtotal: l.cantidad * l.precioUnitario,
        })),
        abono: abonoNumero,
        metodoPagoId: abonoNumero > 0 ? metodoId : null,
      });

      if (abonoNumero > 0 && metodo?.esEfectivo) {
        onAbrirCajonSiEfectivo?.(true);
      }

      if (usoCarrito) {
        onVaciarCarritoSiSeUso?.();
        setUsoCarrito(false);
      }

      // Actualizar lista local sin reconsultar la BD
      setPendientes((prev) =>
        [creado, ...prev.filter((x) => x.id !== creado.id)].sort((a, b) =>
          a.fechaEntrega.localeCompare(b.fechaEntrega)
        )
      );
      setPendientesCargados(true);

      // Limpiar formulario
      setLineas([]);
      setCliente('');
      setTelefono('');
      setFechaEntrega(manana);
      setHoraEntrega('');
      setNota('');
      setAbonoTexto('');
      setBusquedaProd('');
      renovarClaveNuevo();

      showToast(`Pedido #${creado.numeroPedido} guardado`, 'success');
      setPestana('pendientes');

      // Impresión automática del recibo al crear el pedido
      void imprimirPedido(creado, abonoNumero > 0 ? abonoNumero : undefined, metodo?.nombre);
    } catch (err) {
      if (err instanceof ErrorApp && err.codigo === 'TURNO_CERRADO') {
        showToast('El turno ya fue cerrado', 'warning');
        onTurnoCerrado();
        return;
      }
      if (esFaltaMigracionPedidos(err)) {
        setErrorForm(
          'Falta ejecutar el script supabase/migration-pedidos-abonos.sql en Supabase.'
        );
      } else {
        setErrorForm(
          err instanceof ErrorApp && err.codigo === 'SIN_CONEXION'
            ? 'Sin conexión a internet. Revisa y vuelve a intentar.'
            : 'No se pudo guardar el pedido. Intenta de nuevo.'
        );
      }
    } finally {
      setGuardandoNuevo(false);
    }
  }

  function abrirPagoPedido(p: PedidoAbono) {
    if (pedidoPagandoId === p.id) {
      setPedidoPagandoId(null);
      return;
    }
    setPedidoPagandoId(p.id);
    setPagoValorTexto(p.saldoPendiente > 0 ? conMiles(String(p.saldoPendiente)) : '0');
    setPagoMetodoId(metodoInicialId);
    setConfirmandoCancelarId(null);
  }

  async function confirmarPago(pedido: PedidoAbono, entregar: boolean) {
    const monto = parsearMonto(pagoValorTexto);
    if (monto > pedido.saldoPendiente) {
      showToast('El valor supera lo que falta por pagar.', 'warning');
      return;
    }
    if (entregar && monto < pedido.saldoPendiente) {
      showToast('Para entregar el pedido debe quedar pagado el saldo completo.', 'warning');
      return;
    }
    if (!entregar && monto <= 0) {
      showToast('Escribe un abono mayor a $ 0.', 'warning');
      return;
    }
    if (monto > 0 && !pagoMetodoId) {
      showToast('Selecciona el método de pago.', 'warning');
      return;
    }

    setProcesandoPago(true);
    try {
      const metodo = metodosActivos.find((m) => m.id === pagoMetodoId);
      const actualizado = await registrarPagoPedido({
        clave: clavePago,
        pedidoId: pedido.id,
        turnoId,
        metodoPagoId: pagoMetodoId || metodoInicialId,
        valor: monto,
        entregar,
      });

      if (monto > 0 && metodo?.esEfectivo) {
        onAbrirCajonSiEfectivo?.(true);
      }

      renovarClavePago();
      setPedidoPagandoId(null);

      if (actualizado.estado === 'entregado') {
        setPendientes((prev) => prev.filter((x) => x.id !== actualizado.id));
        if (historialCargado) {
          setHistorial((prev) => [actualizado, ...prev.filter((x) => x.id !== actualizado.id)]);
        }
        showToast(`Pedido #${actualizado.numeroPedido} pagado y entregado`, 'success');
      } else {
        setPendientes((prev) =>
          prev.map((x) => (x.id === actualizado.id ? actualizado : x))
        );
        showToast(`Abono registrado en pedido #${actualizado.numeroPedido}`, 'success');
      }

      // Impresión automática del recibo actualizado
      void imprimirPedido(actualizado, monto > 0 ? monto : undefined, metodo?.nombre);
    } catch (err) {
      if (err instanceof ErrorApp && err.codigo === 'TURNO_CERRADO') {
        showToast('El turno ya fue cerrado', 'warning');
        onTurnoCerrado();
        return;
      }
      showToast('No se pudo registrar el pago. Intenta de nuevo.', 'error');
    } finally {
      setProcesandoPago(false);
    }
  }

  async function confirmarCancelar(pedido: PedidoAbono) {
    setProcesandoPago(true);
    try {
      const cancelado = await cancelarPedidoAbono(pedido.id);
      setPendientes((prev) => prev.filter((x) => x.id !== cancelado.id));
      if (historialCargado) {
        setHistorial((prev) => [cancelado, ...prev.filter((x) => x.id !== cancelado.id)]);
      }
      setConfirmandoCancelarId(null);
      showToast(`Pedido #${cancelado.numeroPedido} cancelado`, 'info');
    } catch {
      showToast('No se pudo cancelar el pedido.', 'error');
    } finally {
      setProcesandoPago(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={idTitulo}
      className="fixed inset-0 z-50 flex items-center justify-center bg-lz-charcoal/50 p-2 sm:p-4"
    >
      <div className="flex h-[94vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-lz-border bg-lz-linen shadow-lz-float">
        {/* Encabezado */}
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-lz-border bg-lz-surface px-4 py-3">
          <div>
            <h2 id={idTitulo} className="font-lz-display text-xl font-bold text-lz-charcoal">
              Pedidos y Abonos
            </h2>
            <p className="text-xs text-lz-charcoal-muted">
              Separa pedidos con abono inicial y cobra el saldo cuando el cliente pase a recogerlo
            </p>
          </div>
          <button
            type="button"
            onClick={onCerrar}
            className="min-h-[44px] rounded-xl border border-lz-border bg-lz-surface px-4 text-sm font-semibold text-lz-charcoal hover:bg-lz-oat"
          >
            Cerrar
          </button>
        </header>

        {/* Pestañas */}
        <div className="flex items-center gap-2 border-b border-lz-border bg-lz-surface px-4 py-2">
          <button
            type="button"
            onClick={() => setPestana('pendientes')}
            className={`min-h-[42px] rounded-xl px-4 text-sm font-bold transition-colors ${
              pestana === 'pendientes'
                ? 'bg-lz-sage text-lz-surface'
                : 'bg-lz-linen text-lz-charcoal hover:bg-lz-sage-light'
            }`}
          >
            Pendientes {pendientesCargados ? `(${pendientes.length})` : ''}
          </button>
          <button
            type="button"
            onClick={() => setPestana('nuevo')}
            className={`min-h-[42px] rounded-xl px-4 text-sm font-bold transition-colors ${
              pestana === 'nuevo'
                ? 'bg-lz-sage text-lz-surface'
                : 'bg-lz-linen text-lz-charcoal hover:bg-lz-sage-light'
            }`}
          >
            + Nuevo pedido / abono
          </button>
          <button
            type="button"
            onClick={() => setPestana('historial')}
            className={`ml-auto min-h-[42px] rounded-xl px-3 text-xs font-semibold transition-colors sm:text-sm ${
              pestana === 'historial'
                ? 'bg-lz-charcoal text-lz-surface'
                : 'bg-lz-linen text-lz-charcoal-muted hover:bg-lz-oat'
            }`}
          >
            Entregados
          </button>
        </div>

        {/* Contenido principal */}
        <div className="flex-1 overflow-y-auto p-3 sm:p-4">
          {pestana === 'nuevo' ? (
            <form onSubmit={guardarNuevoPedido} className="flex flex-col gap-4">
              {/* 1. Selección de productos */}
              <section className="flex flex-col gap-2.5 rounded-2xl border border-lz-border bg-lz-surface p-3.5 shadow-lz-soft">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-lz-display text-base font-bold text-lz-charcoal">
                    1. Productos del pedido
                  </h3>
                  {carritoActual.length > 0 && lineas.length === 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setLineas(
                          carritoActual.map((c) => ({
                            productoId: c.productoId,
                            nombreProducto: c.nombre,
                            precioUnitario: c.precio,
                            cantidad: c.cantidad,
                          }))
                        );
                        setUsoCarrito(true);
                      }}
                      className="rounded-xl bg-lz-sage-light px-3 py-1.5 text-xs font-bold text-lz-sage-dark"
                    >
                      Traer del carrito ({carritoActual.length})
                    </button>
                  )}
                </div>

                <input
                  type="search"
                  value={busquedaProd}
                  onChange={(e) => setBusquedaProd(e.target.value)}
                  placeholder="Buscar producto para agregar al pedido…"
                  className="min-h-[42px] w-full rounded-xl border-2 border-lz-border bg-lz-linen/50 px-3 text-sm text-lz-charcoal focus:border-lz-sage focus:bg-lz-surface focus:outline-none"
                />

                <div className="flex flex-wrap gap-1.5">
                  {productosFiltrados.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => agregarProducto(p)}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-lz-border bg-lz-linen px-3 py-1.5 text-xs font-semibold text-lz-charcoal transition hover:border-lz-sage hover:bg-lz-sage-light active:scale-95"
                    >
                      <span>+ {p.nombre}</span>
                      <span className="font-lz-display text-lz-sage-dark tabular-nums">
                        {formatCurrency(p.precio)}
                      </span>
                    </button>
                  ))}
                </div>

                {lineas.length > 0 && (
                  <ul className="divide-y divide-lz-border rounded-xl border border-lz-border bg-lz-linen/60">
                    {lineas.map((l) => (
                      <li
                        key={l.productoId}
                        className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-semibold text-lz-charcoal">
                            {l.nombreProducto}
                          </p>
                          <p className="text-xs text-lz-charcoal-muted tabular-nums">
                            {formatCurrency(l.precioUnitario)} c/u
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => cambiarCantidad(l.productoId, -1)}
                            className="flex h-9 w-9 items-center justify-center rounded-lg border border-lz-border bg-lz-surface text-base font-bold"
                          >
                            −
                          </button>
                          <span className="w-7 text-center font-lz-display font-bold tabular-nums">
                            {l.cantidad}
                          </span>
                          <button
                            type="button"
                            onClick={() => cambiarCantidad(l.productoId, 1)}
                            className="flex h-9 w-9 items-center justify-center rounded-lg border border-lz-border bg-lz-surface text-base font-bold"
                          >
                            +
                          </button>
                          <span className="min-w-[80px] text-right font-lz-display font-bold tabular-nums text-lz-charcoal">
                            {formatCurrency(l.cantidad * l.precioUnitario)}
                          </span>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              {/* 2. Cliente y fecha de entrega */}
              <section className="grid grid-cols-1 gap-3 rounded-2xl border border-lz-border bg-lz-surface p-3.5 shadow-lz-soft sm:grid-cols-2">
                <h3 className="font-lz-display text-base font-bold text-lz-charcoal sm:col-span-2">
                  2. Datos del cliente y fecha de entrega
                </h3>

                <div className="flex flex-col gap-1">
                  <label htmlFor={idCliente} className="text-xs font-semibold text-lz-charcoal-muted">
                    Nombre del cliente *
                  </label>
                  <input
                    id={idCliente}
                    type="text"
                    required
                    maxLength={80}
                    value={cliente}
                    onChange={(e) => setCliente(e.target.value)}
                    placeholder="Ej. Doña Carmen"
                    className="min-h-[44px] rounded-xl border-2 border-lz-border bg-lz-surface px-3 text-sm text-lz-charcoal focus:border-lz-sage focus:outline-none"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label htmlFor={idTelefono} className="text-xs font-semibold text-lz-charcoal-muted">
                    Teléfono (opcional)
                  </label>
                  <input
                    id={idTelefono}
                    type="tel"
                    maxLength={30}
                    value={telefono}
                    onChange={(e) => setTelefono(e.target.value)}
                    placeholder="Ej. 300 123 4567"
                    className="min-h-[44px] rounded-xl border-2 border-lz-border bg-lz-surface px-3 text-sm text-lz-charcoal focus:border-lz-sage focus:outline-none"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <div className="flex items-center justify-between">
                    <label htmlFor={idFecha} className="text-xs font-semibold text-lz-charcoal-muted">
                      ¿Cuándo lo reclama? (Fecha entrega) *
                    </label>
                    <div className="flex gap-1">
                      <button
                        type="button"
                        onClick={() => setFechaEntrega(hoy)}
                        className={`rounded-lg px-2 py-0.5 text-[11px] font-bold ${
                          fechaEntrega === hoy
                            ? 'bg-lz-sage text-lz-surface'
                            : 'bg-lz-linen text-lz-charcoal-muted'
                        }`}
                      >
                        Hoy
                      </button>
                      <button
                        type="button"
                        onClick={() => setFechaEntrega(manana)}
                        className={`rounded-lg px-2 py-0.5 text-[11px] font-bold ${
                          fechaEntrega === manana
                            ? 'bg-lz-sage text-lz-surface'
                            : 'bg-lz-linen text-lz-charcoal-muted'
                        }`}
                      >
                        Mañana
                      </button>
                    </div>
                  </div>
                  <input
                    id={idFecha}
                    type="date"
                    required
                    value={fechaEntrega}
                    onChange={(e) => setFechaEntrega(e.target.value)}
                    className="min-h-[44px] rounded-xl border-2 border-lz-border bg-lz-surface px-3 text-sm text-lz-charcoal focus:border-lz-sage focus:outline-none"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label htmlFor={idHora} className="text-xs font-semibold text-lz-charcoal-muted">
                    Hora aproximada de entrega (opcional)
                  </label>
                  <input
                    id={idHora}
                    type="text"
                    maxLength={30}
                    value={horaEntrega}
                    onChange={(e) => setHoraEntrega(e.target.value)}
                    placeholder="Ej. 3:00 pm o En la mañana"
                    className="min-h-[44px] rounded-xl border-2 border-lz-border bg-lz-surface px-3 text-sm text-lz-charcoal focus:border-lz-sage focus:outline-none"
                  />
                </div>

                <div className="flex flex-col gap-1 sm:col-span-2">
                  <label htmlFor={idNota} className="text-xs font-semibold text-lz-charcoal-muted">
                    Nota o indicación especial (opcional)
                  </label>
                  <input
                    id={idNota}
                    type="text"
                    maxLength={200}
                    value={nota}
                    onChange={(e) => setNota(e.target.value)}
                    placeholder="Ej. Escribir Feliz Cumpleaños, empacar en caja…"
                    className="min-h-[44px] rounded-xl border-2 border-lz-border bg-lz-surface px-3 text-sm text-lz-charcoal focus:border-lz-sage focus:outline-none"
                  />
                </div>
              </section>

              {/* 3. Abono y método de pago */}
              <section className="flex flex-col gap-3 rounded-2xl border-2 border-lz-sage-tint bg-lz-surface p-3.5 shadow-lz-soft">
                <h3 className="font-lz-display text-base font-bold text-lz-charcoal">
                  3. Abono inicial
                </h3>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor={idAbono} className="text-xs font-semibold text-lz-charcoal-muted">
                      ¿Cuánto abona hoy? (pesos)
                    </label>
                    <input
                      id={idAbono}
                      type="text"
                      inputMode="numeric"
                      value={abonoTexto}
                      onChange={(e) => setAbonoTexto(conMiles(e.target.value))}
                      placeholder="0"
                      className="min-h-[48px] rounded-xl border-2 border-lz-sage bg-lz-surface px-3 font-lz-display text-xl font-bold tabular-nums text-lz-charcoal focus:outline-none"
                    />
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => setAbonoTexto('0')}
                        className="rounded-lg border border-lz-border bg-lz-linen px-2.5 py-1 text-xs font-semibold"
                      >
                        Sin abono ($ 0)
                      </button>
                      {totalNuevo > 0 && (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              setAbonoTexto(conMiles(String(Math.round(totalNuevo / 2))))
                            }
                            className="rounded-lg border border-lz-border bg-lz-linen px-2.5 py-1 text-xs font-semibold"
                          >
                            50% ({formatCurrency(Math.round(totalNuevo / 2))})
                          </button>
                          <button
                            type="button"
                            onClick={() => setAbonoTexto(conMiles(String(totalNuevo)))}
                            className="rounded-lg border border-lz-border bg-lz-linen px-2.5 py-1 text-xs font-semibold"
                          >
                            Total ({formatCurrency(totalNuevo)})
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {abonoNumero > 0 && (
                    <div className="flex flex-col gap-1.5">
                      <span className="text-xs font-semibold text-lz-charcoal-muted">
                        ¿Cómo pagó el abono?
                      </span>
                      <div className="flex flex-wrap gap-2">
                        {metodosActivos.map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => setMetodoId(m.id)}
                            className={`min-h-[44px] flex-1 rounded-xl border-2 px-3 text-sm font-bold transition-colors ${
                              metodoId === m.id
                                ? 'border-lz-sage bg-lz-sage text-lz-surface'
                                : 'border-lz-border bg-lz-linen text-lz-charcoal'
                            }`}
                          >
                            {m.nombre}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* Resumen de montos */}
                <div className="grid grid-cols-3 gap-2 rounded-xl bg-lz-oat p-3 text-center">
                  <div>
                    <p className="text-[11px] font-semibold text-lz-charcoal-muted">Total pedido</p>
                    <p className="font-lz-display text-base font-bold tabular-nums text-lz-charcoal sm:text-lg">
                      {formatCurrency(totalNuevo)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] font-semibold text-lz-charcoal-muted">Abona hoy</p>
                    <p className="font-lz-display text-base font-bold tabular-nums text-lz-sage-dark sm:text-lg">
                      {formatCurrency(abonoNumero)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] font-semibold text-lz-charcoal-muted">Falta por pagar</p>
                    <p className="font-lz-display text-base font-extrabold tabular-nums text-lz-amber sm:text-lg">
                      {formatCurrency(faltaPorPagar)}
                    </p>
                  </div>
                </div>

                {errorForm && (
                  <p
                    role="alert"
                    className="rounded-xl border border-lz-danger-border bg-lz-danger-surface px-3 py-2 text-sm font-semibold text-lz-danger"
                  >
                    {errorForm}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={guardandoNuevo || lineas.length === 0}
                  className="min-h-[52px] w-full rounded-2xl bg-lz-sage-dark px-5 font-lz-display text-base font-bold text-lz-surface transition hover:bg-lz-sage disabled:opacity-50"
                >
                  {guardandoNuevo
                    ? 'Guardando pedido…'
                    : 'Guardar pedido e imprimir recibo'}
                </button>
              </section>
            </form>
          ) : (
            <div className="flex flex-col gap-3">
              {/* Buscador y botón actualizar manual */}
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="search"
                  value={filtroBusqueda}
                  onChange={(e) => setFiltroBusqueda(e.target.value)}
                  placeholder="Buscar por cliente, #pedido o producto…"
                  className="min-h-[42px] flex-1 rounded-xl border-2 border-lz-border bg-lz-surface px-3 text-sm text-lz-charcoal focus:border-lz-sage focus:outline-none"
                />
                <button
                  type="button"
                  disabled={cargandoLista}
                  onClick={() =>
                    void (pestana === 'pendientes' ? cargarPendientes() : cargarHistorial())
                  }
                  className="min-h-[42px] rounded-xl border border-lz-border bg-lz-surface px-3.5 text-sm font-semibold text-lz-charcoal hover:bg-lz-sage-light disabled:opacity-50"
                >
                  {cargandoLista ? 'Cargando…' : 'Actualizar'}
                </button>
              </div>

              {errorLista && (
                <div className="rounded-2xl border border-lz-danger-border bg-lz-danger-surface p-4 text-sm text-lz-danger">
                  {esFaltaMigracionPedidos(errorLista) ? (
                    <p className="font-semibold">
                      Aún no se han creado las tablas de Pedidos/Abonos en Supabase. Ejecuta el
                      script <code>supabase/migration-pedidos-abonos.sql</code> en el SQL Editor de
                      Supabase y vuelve a intentar.
                    </p>
                  ) : (
                    <AvisoSinConexion
                      mensaje={
                        errorLista.codigo === 'SIN_CONEXION'
                          ? 'Revise el internet y vuelva a intentar.'
                          : 'No se pudieron cargar los pedidos. Intente de nuevo.'
                      }
                      onReintentar={() => {
                        void (pestana === 'pendientes' ? cargarPendientes() : cargarHistorial());
                      }}
                    />
                  )}
                </div>
              )}

              {cargandoLista && listaVisible.length === 0 ? (
                <div className="py-12 text-center text-sm text-lz-charcoal-muted">
                  Cargando pedidos…
                </div>
              ) : listaVisible.length === 0 ? (
                <div className="rounded-2xl border border-lz-border bg-lz-surface p-8 text-center">
                  <p className="font-lz-display text-base font-bold text-lz-charcoal">
                    {pestana === 'pendientes'
                      ? 'No hay pedidos pendientes'
                      : 'No hay pedidos entregados recientes'}
                  </p>
                  {pestana === 'pendientes' && (
                    <button
                      type="button"
                      onClick={() => setPestana('nuevo')}
                      className="mt-3 min-h-[44px] rounded-xl bg-lz-sage px-4 text-sm font-bold text-lz-surface"
                    >
                      + Crear primer pedido / abono
                    </button>
                  )}
                </div>
              ) : (
                <div className="flex flex-col gap-3">
                  {listaVisible.map((p) => {
                    const badgeEntrega =
                      p.estado === 'pendiente' ? etiquetaEntrega(p.fechaEntrega, hoy) : null;
                    const abiertoPago = pedidoPagandoId === p.id;
                    const montoPago = parsearMonto(pagoValorTexto);

                    return (
                      <article
                        key={p.id}
                        className="flex flex-col gap-2.5 rounded-2xl border border-lz-border bg-lz-surface p-3.5 shadow-lz-soft"
                      >
                        {/* Cabecera de la tarjeta */}
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="rounded-lg bg-lz-charcoal px-2 py-0.5 font-lz-display text-xs font-bold text-lz-surface">
                                #{p.numeroPedido}
                              </span>
                              <h3 className="font-lz-display text-base font-bold text-lz-charcoal">
                                {p.cliente}
                              </h3>
                              {badgeEntrega && (
                                <span
                                  className={`rounded-lg px-2 py-0.5 text-[11px] font-bold ${badgeEntrega.tono}`}
                                >
                                  {badgeEntrega.texto}
                                </span>
                              )}
                              {p.estado === 'entregado' && (
                                <span className="rounded-lg bg-lz-sage-light px-2 py-0.5 text-[11px] font-bold text-lz-sage-dark">
                                  ENTREGADO
                                </span>
                              )}
                              {p.estado === 'cancelado' && (
                                <span className="rounded-lg bg-lz-danger-surface px-2 py-0.5 text-[11px] font-bold text-lz-danger">
                                  CANCELADO
                                </span>
                              )}
                            </div>
                            <p className="mt-0.5 text-xs font-semibold text-lz-sage-dark">
                              Entrega: {formatearFechaCorta(p.fechaEntrega)}
                              {p.horaEntrega ? ` · ${p.horaEntrega}` : ''}
                              {p.telefono ? ` · Tel: ${p.telefono}` : ''}
                            </p>
                            {p.nota && (
                              <p className="mt-0.5 text-xs text-lz-charcoal-muted">Nota: {p.nota}</p>
                            )}
                          </div>

                          <div className="text-right">
                            <p className="text-[11px] text-lz-charcoal-muted">Falta por pagar</p>
                            <p
                              className={`font-lz-display text-lg font-extrabold tabular-nums ${
                                p.saldoPendiente > 0 ? 'text-lz-amber' : 'text-lz-sage-dark'
                              }`}
                            >
                              {formatCurrency(p.saldoPendiente)}
                            </p>
                          </div>
                        </div>

                        {/* Productos y montos */}
                        <div className="rounded-xl bg-lz-linen/70 px-3 py-2 text-xs">
                          <ul className="flex flex-col gap-1">
                            {p.detalles.map((d) => (
                              <li key={d.id} className="flex justify-between gap-2">
                                <span className="font-medium text-lz-charcoal">
                                  {d.cantidad} × {d.nombreProducto}
                                </span>
                                <span className="font-lz-display font-semibold tabular-nums text-lz-charcoal">
                                  {formatCurrency(d.subtotal)}
                                </span>
                              </li>
                            ))}
                          </ul>
                          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-lz-border pt-1.5 text-xs">
                            <span>
                              Total: <strong className="tabular-nums">{formatCurrency(p.total)}</strong>
                            </span>
                            <span className="text-lz-sage-dark">
                              Abonado:{' '}
                              <strong className="tabular-nums">{formatCurrency(p.totalAbonado)}</strong>
                            </span>
                            <span className="text-lz-charcoal-muted">
                              Creado: {fechaHora12(p.creadoEn)}
                            </span>
                          </div>
                        </div>

                        {/* Botones de acción */}
                        <div className="flex flex-wrap items-center gap-2">
                          {p.estado === 'pendiente' && (
                            <button
                              type="button"
                              onClick={() => abrirPagoPedido(p)}
                              className="min-h-[42px] flex-1 rounded-xl bg-lz-sage-dark px-3 text-sm font-bold text-lz-surface hover:bg-lz-sage"
                            >
                              {p.saldoPendiente > 0
                                ? `Pagar saldo (${formatCurrency(p.saldoPendiente)}) / Entregar`
                                : 'Marcar como entregado'}
                            </button>
                          )}

                          <button
                            type="button"
                            disabled={imprimiendoId === p.id}
                            onClick={() => void imprimirPedido(p)}
                            className="min-h-[42px] rounded-xl border border-lz-border bg-lz-surface px-3 text-xs font-semibold text-lz-charcoal hover:bg-lz-sage-light disabled:opacity-50 sm:text-sm"
                          >
                            {imprimiendoId === p.id ? 'Imprimiendo…' : 'Reimprimir recibo'}
                          </button>

                          {p.estado === 'pendiente' &&
                            (confirmandoCancelarId === p.id ? (
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={procesandoPago}
                                  onClick={() => void confirmarCancelar(p)}
                                  className="min-h-[42px] rounded-xl bg-lz-danger px-3 text-xs font-bold text-lz-surface"
                                >
                                  Confirmar cancelar
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmandoCancelarId(null)}
                                  className="min-h-[42px] rounded-xl border border-lz-border px-2.5 text-xs font-semibold"
                                >
                                  No
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmandoCancelarId(p.id)}
                                className="min-h-[42px] rounded-xl border border-lz-danger-border px-3 text-xs font-semibold text-lz-danger hover:bg-lz-danger-surface"
                              >
                                Cancelar
                              </button>
                            ))}
                        </div>

                        {/* Panel desplegable de pago / entrega */}
                        {abiertoPago && p.estado === 'pendiente' && (
                          <div className="flex flex-col gap-2.5 rounded-xl border-2 border-lz-sage-tint bg-lz-sage-light/60 p-3">
                            {p.saldoPendiente > 0 && (
                              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                                <div className="flex flex-col gap-1">
                                  <label className="text-xs font-semibold text-lz-charcoal-muted">
                                    Valor que paga hoy (máx. {formatCurrency(p.saldoPendiente)})
                                  </label>
                                  <input
                                    type="text"
                                    inputMode="numeric"
                                    value={pagoValorTexto}
                                    onChange={(e) => setPagoValorTexto(conMiles(e.target.value))}
                                    className="min-h-[44px] rounded-xl border-2 border-lz-sage bg-lz-surface px-3 font-lz-display text-lg font-bold tabular-nums text-lz-charcoal"
                                  />
                                </div>
                                <div className="flex flex-col gap-1">
                                  <span className="text-xs font-semibold text-lz-charcoal-muted">
                                    Método de pago
                                  </span>
                                  <div className="flex flex-wrap gap-1.5">
                                    {metodosActivos.map((m) => (
                                      <button
                                        key={m.id}
                                        type="button"
                                        onClick={() => setPagoMetodoId(m.id)}
                                        className={`min-h-[44px] flex-1 rounded-xl border-2 px-2.5 text-xs font-bold ${
                                          pagoMetodoId === m.id
                                            ? 'border-lz-sage bg-lz-sage text-lz-surface'
                                            : 'border-lz-border bg-lz-surface text-lz-charcoal'
                                        }`}
                                      >
                                        {m.nombre}
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              </div>
                            )}

                            <div className="flex flex-wrap gap-2">
                              {p.saldoPendiente > 0 && montoPago < p.saldoPendiente && (
                                <button
                                  type="button"
                                  disabled={procesandoPago || montoPago <= 0}
                                  onClick={() => void confirmarPago(p, false)}
                                  className="min-h-[44px] flex-1 rounded-xl border-2 border-lz-sage bg-lz-surface px-3 text-sm font-bold text-lz-sage-dark disabled:opacity-50"
                                >
                                  {procesandoPago
                                    ? 'Guardando…'
                                    : `Registrar abono (${formatCurrency(montoPago)}) e imprimir`}
                                </button>
                              )}

                              <button
                                type="button"
                                disabled={procesandoPago || montoPago < p.saldoPendiente}
                                onClick={() => void confirmarPago(p, true)}
                                className="min-h-[44px] flex-1 rounded-xl bg-lz-sage-dark px-3 text-sm font-bold text-lz-surface hover:bg-lz-sage disabled:opacity-50"
                              >
                                {procesandoPago
                                  ? 'Procesando…'
                                  : p.saldoPendiente > 0
                                    ? `Pagar ${formatCurrency(p.saldoPendiente)}, entregar e imprimir`
                                    : 'Confirmar entrega e imprimir'}
                              </button>
                            </div>
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default PanelPedidosAbonos;
