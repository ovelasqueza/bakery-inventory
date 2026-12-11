'use client';

// Grupo_Acciones: 6 botones iguales dentro del Encabezado_Caja, separados 8 px, siempre con ícono y nombre (Req 1.1, 1.3, 1.6, 1.8, 3.1, 3.2).

import type { ReactNode } from 'react';
import { ENCABEZADO, type LayoutCaja } from '@/lib/caja/layout';

export type AccionCaja =
  | 'ventas'
  | 'pedidos'
  | 'gastos'
  | 'retiro'
  | 'vales'
  | 'autoconsumo'
  | 'calculadora'
  | 'cerrar';

interface BarraAccionesCajaProps {
  layout: LayoutCaja;
  /** Acción cuya vista está abierta; se resalta con tono activo y `aria-pressed`. */
  activo: AccionCaja | null;
  onAccion: (a: AccionCaja) => void;
  /** Cantidad de pedidos pendientes cuya fecha de entrega es hoy (o atrasada). */
  alertasPedidos?: number;
}

function Icono({ children }: { children: ReactNode }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="h-6 w-6 shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </svg>
  );
}

const ICONO_VENTAS = (
  <Icono>
    <path d="M3 4h2l2.4 11.2a2 2 0 0 0 2 1.6h7.7a2 2 0 0 0 2-1.5L21 8H6" />
    <circle cx="10" cy="20.5" r="1" />
    <circle cx="17" cy="20.5" r="1" />
  </Icono>
);

const ICONO_PEDIDOS = (
  <Icono>
    <rect x="4" y="4" width="16" height="17" rx="2" />
    <path d="M8 2v4M16 2v4M4 10h16" />
    <path d="M9 14l2 2 4-4" />
  </Icono>
);

const ICONO_GASTOS = (
  <Icono>
    <rect x="3" y="6" width="18" height="12" rx="2" />
    <circle cx="12" cy="12" r="2.5" />
    <path d="M7 12h.01M17 12h.01" />
  </Icono>
);

const ICONO_RETIRO = (
  <Icono>
    <rect x="3" y="10" width="18" height="10" rx="2" />
    <circle cx="12" cy="15" r="2" />
    <path d="M12 3v5M9.5 5.5 12 8l2.5-2.5" />
  </Icono>
);

const ICONO_VALES = (
  <Icono>
    <path d="M4 7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v3a2 2 0 0 0 0 4v3a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-3a2 2 0 0 0 0-4V7z" />
    <path d="M9 12h6M9 9h3" />
  </Icono>
);

/** Taza con vapor: consumo de la casa. */
const ICONO_AUTOCONSUMO = (
  <Icono>
    <path d="M4 10h13v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5v-5z" />
    <path d="M17 11h1.5a2.5 2.5 0 0 1 0 5H17" />
    <path d="M8 3v3M12 3v3" />
  </Icono>
);

const ICONO_CALCULADORA = (
  <Icono>
    <rect x="5" y="2.5" width="14" height="19" rx="2" />
    <path d="M8 6.5h8v3H8z" />
    <path d="M8.5 13h.01M12 13h.01M15.5 13h.01M8.5 17h.01M12 17h.01M15.5 17h.01" />
  </Icono>
);

const ICONO_CERRAR = (
  <Icono>
    <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
    <path d="M16 17l5-5-5-5M21 12H9" />
  </Icono>
);

type Tono = 'normal' | 'activo' | 'peligro' | 'alerta';

const TONOS: Record<Tono, string> = {
  normal: 'border-lz-border bg-lz-surface text-lz-charcoal hover:bg-lz-sage-light hover:text-lz-sage',
  activo: 'border-lz-sage bg-lz-sage text-lz-surface',
  peligro: 'border-lz-border bg-lz-surface text-lz-charcoal hover:border-lz-danger-border hover:bg-lz-danger-surface hover:text-lz-danger',
  alerta: 'border-2 border-lz-amber bg-lz-amber-light text-lz-charcoal hover:bg-lz-amber-light/80',
};

const ACCIONES: ReadonlyArray<{ accion: AccionCaja; texto: string; etiqueta: ReactNode; icono: ReactNode }> = [
  { accion: 'ventas', texto: 'Ventas', etiqueta: 'Ventas', icono: ICONO_VENTAS },
  // <wbr>: si no cabe, parte después de la barra ("Gastos/" · "Pedidos").
  { accion: 'gastos', texto: 'Gastos/Pedidos', etiqueta: <>Gastos/<wbr />Pedidos</>, icono: ICONO_GASTOS },
  { accion: 'retiro', texto: 'Retiros', etiqueta: 'Retiros', icono: ICONO_RETIRO },
  { accion: 'vales', texto: 'Vales', etiqueta: 'Vales', icono: ICONO_VALES },
  { accion: 'autoconsumo', texto: 'Autoconsumo', etiqueta: 'Autoconsumo', icono: ICONO_AUTOCONSUMO },
  { accion: 'calculadora', texto: 'Calculadora', etiqueta: 'Calculadora', icono: ICONO_CALCULADORA },
  { accion: 'pedidos', texto: 'Abono pedidos', etiqueta: 'Abono pedidos', icono: ICONO_PEDIDOS },
  { accion: 'cerrar', texto: 'Cerrar turno', etiqueta: 'Cerrar turno', icono: ICONO_CERRAR },
];

export function BarraAccionesCaja({ layout, activo, onAccion, alertasPedidos = 0 }: BarraAccionesCajaProps) {
  const ancho = layout.anchoBotonAccion;
  const gap = ENCABEZADO.gap;
  const porFila = layout.filasAcciones === 2 ? Math.ceil(ENCABEZADO.botones / 2) : ENCABEZADO.botones;
  const enLinea = layout.etiquetaAcciones === 'en-linea';
  const compacto = layout.filasAcciones === 2;

  // El nombre siempre se ve: al lado del ícono si hay ancho, o debajo si no.
  const forma = enLinea
    ? 'flex-row gap-2 px-2'
    : `flex-col px-1 ${compacto ? 'gap-0.5 [&>svg]:h-5 [&>svg]:w-5' : 'gap-1'}`;
  const letra = enLinea
    ? 'text-left text-sm'
    : `text-center ${compacto || ancho < 84 ? 'text-[11px]' : 'text-xs'}`;

  return (
    <nav
      aria-label="Acciones de caja"
      className="grid shrink-0 items-center"
      style={{
        gridTemplateColumns: `repeat(${porFila}, minmax(0, 1fr))`,
        columnGap: gap,
        rowGap: ENCABEZADO.gapFilas,
        width: porFila * ancho + (porFila - 1) * gap,
      }}
    >
      {ACCIONES.map(({ accion, texto, etiqueta, icono }) => {
        const esActivo = activo === accion;
        const conAlertaPedido = accion === 'pedidos' && alertasPedidos > 0;
        const tono: Tono = esActivo
          ? 'activo'
          : accion === 'cerrar'
            ? 'peligro'
            : conAlertaPedido
              ? 'alerta'
              : 'normal';
        return (
          <button
            key={accion}
            type="button"
            onClick={() => onAccion(accion)}
            title={
              conAlertaPedido
                ? `${texto} (${alertasPedidos} para entregar hoy)`
                : texto
            }
            aria-pressed={esActivo ? true : undefined}
            className={`relative inline-flex min-w-[44px] items-center justify-center rounded-2xl border font-semibold transition-colors ${forma} ${TONOS[tono]}`}
            style={{ width: ancho, height: layout.altoBotonAccion, minHeight: ENCABEZADO.toqueMin }}
          >
            {conAlertaPedido && (
              <span
                aria-label={`${alertasPedidos} ${alertasPedidos === 1 ? 'pedido para entregar hoy' : 'pedidos para entregar hoy'}`}
                className="pointer-events-none absolute -right-1.5 -top-2 z-10 inline-flex h-6 min-w-[26px] items-center justify-center gap-0.5 rounded-full border-2 border-lz-surface bg-lz-danger px-1.5 text-[11px] font-extrabold leading-none text-lz-surface shadow-lz-soft"
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  className="h-3.5 w-3.5 shrink-0 animate-campana"
                  fill="currentColor"
                >
                  <path d="M12 2a2 2 0 0 0-2 2v.34A7.002 7.002 0 0 0 5 11v4l-2 2v1h18v-1l-2-2v-4a7.002 7.002 0 0 0-5-6.66V4a2 2 0 0 0-2-2zm-2.5 18a2.5 2.5 0 0 0 5 0h-5z" />
                </svg>
                <span className="tabular-nums">{alertasPedidos}</span>
              </span>
            )}
            {icono}
            <span className={`line-clamp-2 min-w-0 overflow-hidden leading-tight ${letra}`}>{etiqueta}</span>
          </button>
        );
      })}
    </nav>
  );
}

export default BarraAccionesCaja;
