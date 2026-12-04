import { describe, expect, it } from 'vitest';
import type { PedidoAbono } from '@/lib/api/pedidosAbonos';
import { bytesReciboPedidoAbono, lineasReciboPedidoAbono } from './reciboPedidoAbono';
import { decodificarPC850 } from './escpos';

function pedidoEjemplo(overrides: Partial<PedidoAbono> = {}): PedidoAbono {
  return {
    id: 'ped-1',
    numeroPedido: 15,
    turnoId: 't-1',
    cliente: 'María Gómez',
    telefono: '3001234567',
    fechaEntrega: '2026-12-05', // Sábado
    horaEntrega: '4:00 pm',
    nota: 'Sin azúcar encima',
    total: 50_000,
    totalAbonado: 20_000,
    saldoPendiente: 30_000,
    estado: 'pendiente',
    creadoEn: '2026-12-04T15:00:00Z',
    entregadoEn: null,
    canceladoEn: null,
    detalles: [
      {
        id: 'd-1',
        productoId: 'p-1',
        nombreProducto: 'Torta de chocolate',
        cantidad: 1,
        precioUnitario: 50_000,
        subtotal: 50_000,
      },
    ],
    pagos: [
      {
        id: 'pg-1',
        turnoId: 't-1',
        ventaId: 'v-1',
        metodoPagoId: 'm-1',
        metodoNombre: 'Efectivo',
        esEfectivo: true,
        valor: 20_000,
        tipo: 'abono',
        creadoEn: '2026-12-04T15:00:00Z',
      },
    ],
    ...overrides,
  };
}

describe('reciboPedidoAbono', () => {
  it('incluye cliente, fecha de entrega con día, abono y saldo pendiente', () => {
    const lineas = lineasReciboPedidoAbono(pedidoEjemplo(), {
      pagoActual: 20_000,
      metodoPagoActual: 'Efectivo',
    });
    const texto = lineas.map((l) => l.texto).join('\n');

    expect(texto).toContain('PEDIDO / ABONO #15');
    expect(texto).toContain('María Gómez');
    expect(texto).toContain('Sábado 05/12/2026');
    expect(texto).toContain('4:00 pm');
    expect(texto).toContain('1 x Torta de chocolate');
    expect(texto).toContain('TOTAL PEDIDO');
    expect(texto).toContain('$ 50.000');
    expect(texto).toContain('TOTAL ABONADO');
    expect(texto).toContain('$ 20.000');
    expect(texto).toContain('FALTA POR PAGAR');
    expect(texto).toContain('$ 30.000');
  });

  it('marca PEDIDO ENTREGADO y PAGADO EN SU TOTALIDAD cuando el saldo es 0', () => {
    const p = pedidoEjemplo({
      totalAbonado: 50_000,
      saldoPendiente: 0,
      estado: 'entregado',
      entregadoEn: '2026-12-05T21:00:00Z',
    });
    const bytes = bytesReciboPedidoAbono(p, { pagoActual: 30_000, metodoPagoActual: 'Nequi' });
    const texto = decodificarPC850(bytes);

    expect(texto).toContain('PEDIDO ENTREGADO #15');
    expect(texto).toContain('PAGADO EN SU TOTALIDAD');
    expect(texto).toContain('Pago hoy (Nequi)');
  });
});
