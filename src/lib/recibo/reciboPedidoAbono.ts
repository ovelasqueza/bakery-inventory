/** Armado e impresión del tiquete de Pedido / Abono en impresora térmica ESC/POS (80 mm). */
import type { PedidoAbono } from '@/lib/api/pedidosAbonos';
import { imprimirEnAgente } from '@/lib/cajon';
import { fechaHora12, nombreDiaSemana } from '@/lib/fechas/bogota';
import { ENCABEZADO_RECIBO } from './config';
import { armarBytes } from './escpos';
import type { ResultadoRecibo } from './imprimir';
import { bytesLogoEscPos } from './logo';
import {
  anchoDe,
  dineroRecibo,
  fila,
  recortar,
  separador,
  type Alineacion,
  type Estilo,
  type LineaRecibo,
} from './texto';

function limpio(texto: string): string {
  return texto.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').trim();
}

function linea(texto: string, estilo: Estilo = 'normal', alineacion: Alineacion = 'izquierda'): LineaRecibo {
  return { texto: recortar(texto, anchoDe(estilo)), estilo, alineacion };
}

function filaDinero(izquierda: string, valor: number, estilo: Estilo = 'normal'): LineaRecibo {
  return { texto: fila(izquierda, dineroRecibo(valor), anchoDe(estilo)), estilo, alineacion: 'izquierda' };
}

function formatearFechaEntrega(dia: string): string {
  const partes = dia.split('-');
  if (partes.length !== 3) return dia;
  const [a, m, d] = partes;
  const nombre = nombreDiaSemana(dia);
  return nombre ? `${nombre} ${d}/${m}/${a}` : `${d}/${m}/${a}`;
}

export interface OpcionesReciboPedido {
  /** Monto del pago o abono recibido en este momento (opcional, para resaltarlo en el tiquete). */
  pagoActual?: number | null;
  metodoPagoActual?: string | null;
}

export function lineasReciboPedidoAbono(
  pedido: PedidoAbono,
  opciones: OpcionesReciboPedido = {}
): LineaRecibo[] {
  const pagadoCompleto = pedido.saldoPendiente <= 0;
  const tituloEstado =
    pedido.estado === 'entregado'
      ? 'PEDIDO ENTREGADO'
      : pagadoCompleto
        ? 'PEDIDO PAGADO'
        : 'PEDIDO / ABONO';

  const lineas: LineaRecibo[] = [
    linea(ENCABEZADO_RECIBO.nombre, 'grande', 'centro'),
    linea(ENCABEZADO_RECIBO.nit, 'normal', 'centro'),
    linea(ENCABEZADO_RECIBO.linea2, 'normal', 'centro'),
    linea(`${tituloEstado} #${pedido.numeroPedido}`, 'alto', 'centro'),
    linea(separador('=')),
    { texto: fila('Cliente:', limpio(pedido.cliente)), estilo: 'negrita', alineacion: 'izquierda' },
  ];

  if (pedido.telefono) {
    lineas.push({ texto: fila('Teléfono:', limpio(pedido.telefono)), estilo: 'normal', alineacion: 'izquierda' });
  }

  lineas.push(
    {
      texto: fila('Fecha entrega:', formatearFechaEntrega(pedido.fechaEntrega)),
      estilo: 'negrita',
      alineacion: 'izquierda',
    }
  );

  if (pedido.horaEntrega) {
    lineas.push({
      texto: fila('Hora entrega:', limpio(pedido.horaEntrega)),
      estilo: 'negrita',
      alineacion: 'izquierda',
    });
  }

  lineas.push({
    texto: fila('Registrado:', fechaHora12(pedido.creadoEn)),
    estilo: 'normal',
    alineacion: 'izquierda',
  });

  if (pedido.nota) {
    lineas.push(linea(`Nota: ${limpio(pedido.nota)}`));
  }

  lineas.push(linea(separador('-')));
  lineas.push(linea('PRODUCTOS DEL PEDIDO', 'negrita'));

  for (const d of pedido.detalles) {
    lineas.push(filaDinero(`${d.cantidad} x ${limpio(d.nombreProducto)}`, d.subtotal));
  }

  lineas.push(linea(separador('-')));
  lineas.push(filaDinero('TOTAL PEDIDO', pedido.total, 'negrita'));

  if (opciones.pagoActual && opciones.pagoActual > 0) {
    const etiquetaPago = opciones.metodoPagoActual
      ? `Pago hoy (${limpio(opciones.metodoPagoActual)})`
      : 'Pago recibido hoy';
    lineas.push(filaDinero(etiquetaPago, opciones.pagoActual));
  } else if (pedido.pagos.length === 1) {
    const unico = pedido.pagos[0];
    lineas.push(filaDinero(`Abono (${limpio(unico.metodoNombre)})`, unico.valor));
  }

  lineas.push(filaDinero('TOTAL ABONADO', pedido.totalAbonado, 'negrita'));

  lineas.push(linea(separador('-')));

  if (pagadoCompleto) {
    lineas.push(filaDinero('FALTA POR PAGAR', 0, 'alto'));
    lineas.push(linea('PAGADO EN SU TOTALIDAD', 'negrita', 'centro'));
  } else {
    lineas.push(filaDinero('FALTA POR PAGAR', pedido.saldoPendiente, 'alto'));
  }

  lineas.push(linea(separador('=')));
  if (pedido.estado === 'entregado') {
    lineas.push(linea('¡Gracias por su compra!', 'normal', 'centro'));
  } else {
    lineas.push(linea('Presente este recibo al reclamar', 'normal', 'centro'));
    lineas.push(linea('su pedido. ¡Gracias!', 'normal', 'centro'));
  }

  return lineas;
}

export function bytesReciboPedidoAbono(
  pedido: PedidoAbono,
  opciones: OpcionesReciboPedido = {}
): Uint8Array {
  return armarBytes(lineasReciboPedidoAbono(pedido, opciones), bytesLogoEscPos());
}

export async function imprimirReciboPedidoAbono(
  pedido: PedidoAbono,
  opciones: OpcionesReciboPedido = {}
): Promise<ResultadoRecibo> {
  const bytes = bytesReciboPedidoAbono(pedido, opciones);
  return imprimirEnAgente(bytes);
}

export function mensajeImpresionPedido(r: ResultadoRecibo): string {
  if (r.ok) return 'Recibo de pedido impreso';
  switch (r.motivo) {
    case 'sin_agente':
      return 'Pedido guardado, pero no se pudo imprimir: el agente de la impresora no responde.';
    case 'error':
      return `Pedido guardado, pero falló la impresión: ${r.mensaje.trim().replace(/\.+$/, '')}.`;
    case 'sin_datos':
      return 'No se pudo armar el recibo del pedido.';
  }
}
