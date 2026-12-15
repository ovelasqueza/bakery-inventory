'use client';

// Encabezado de la Caja: logo y reloj a la izquierda y, con turno, el Grupo_Acciones a la derecha
// (Req 1.1, 1.2, 2.1–2.5). El botón para abrir el cajón es flotante (BotonAbrirCajon variante="flotante").

import { useEffect, useState, type ReactNode } from 'react';
import { LogoLizpan } from '@/components/marca/LogoLizpan';
import { hora12 } from '@/lib/fechas/bogota';
import { ENCABEZADO, MEDIDAS, type LayoutCaja } from '@/lib/caja/layout';

const INTERVALO_RELOJ_MS = 1000;
const FORMATO_SOLO_DIA = new Intl.DateTimeFormat('es-CO', {
  timeZone: 'America/Bogota',
  weekday: 'long',
});

function capitalizar(texto: string): string {
  return texto.replace(/^./, (c) => c.toLocaleUpperCase('es-CO'));
}

/**
 * Reloj y día de la semana en hora de Bogotá (texto limpio sin recuadro).
 */
function Reloj({ compacto = false }: { compacto?: boolean }) {
  const [ahora, setAhora] = useState<Date | null>(null);

  useEffect(() => {
    setAhora(new Date());
    const id = window.setInterval(() => setAhora(new Date()), INTERVALO_RELOJ_MS);
    return () => window.clearInterval(id);
  }, []);

  let hora = '--:--';
  let sufijo = '';
  if (ahora) {
    [hora, sufijo] = hora12(ahora).split(' ');
  }

  const dia = ahora ? capitalizar(FORMATO_SOLO_DIA.format(ahora)) : '';

  return (
    <span
      className="flex flex-col justify-center gap-0.5 text-lz-charcoal"
      aria-label={dia ? `Hora actual ${hora} ${sufijo}. ${dia}` : `Hora actual ${hora} ${sufijo}`}
    >
      <span className="flex items-baseline gap-1">
        <span
          className={`font-lz-display font-bold leading-none tracking-tight tabular-nums ${
            compacto ? 'text-xl' : 'text-2xl'
          }`}
        >
          {hora}
        </span>
        <span className="font-lz-display text-xs font-bold leading-none text-lz-charcoal-muted">
          {sufijo}
        </span>
      </span>
      <span className="whitespace-nowrap text-xs font-semibold leading-none text-lz-charcoal-muted">
        {dia}
      </span>
    </span>
  );
}

/**
 * Botón sutil para refrescar la aplicación en monitores táctiles sin teclado (equivale a F5).
 */
function BotonRefrescar() {
  const [refrescando, setRefrescando] = useState(false);

  function refrescar() {
    if (refrescando) return;
    setRefrescando(true);
    window.location.reload();
  }

  return (
    <button
      type="button"
      onClick={refrescar}
      disabled={refrescando}
      title="Actualizar aplicación"
      aria-label="Actualizar aplicación"
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-lz-charcoal-muted/75 transition hover:bg-lz-oat hover:text-lz-sage active:scale-90 disabled:opacity-50"
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        className={`h-4 w-4 ${refrescando ? 'animate-spin text-lz-sage' : ''}`}
        fill="none"
        stroke="currentColor"
        strokeWidth={2.2}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M21 12a9 9 0 1 1-2.64-6.36" />
        <path d="M21 3v6h-6" />
      </svg>
    </button>
  );
}

interface EncabezadoCajaProps {
  /** Ausente mientras carga o con error: se muestra solo logo + reloj. */
  layout?: LayoutCaja;
  /** Grupo_Acciones (solo con turno abierto); va a la derecha. */
  acciones?: ReactNode;
}

export function EncabezadoCaja({ layout, acciones }: EncabezadoCajaProps = {}) {
  const conAcciones = acciones != null && acciones !== false;
  // Sin acciones siempre logo + reloj (Req 2.1); con acciones según el ancho (Req 2.2–2.4).
  const parte = conAcciones ? layout?.encabezado ?? 'completo' : 'completo';
  const margen = layout?.modo === 'movil' ? ENCABEZADO.margen.movil : ENCABEZADO.margen.escritorio;

  return (
    <header
      className="flex shrink-0 items-center justify-between overflow-hidden border-b border-lz-border bg-lz-linen"
      style={{
        height: conAcciones && layout ? layout.altoEncabezado : MEDIDAS.encabezado,
        paddingLeft: margen,
        paddingRight: margen,
        columnGap: conAcciones && parte !== 'acciones' ? ENCABEZADO.gapIzquierda : 0,
      }}
    >
      {parte === 'completo' && (
        // El logo cede espacio para que el Grupo_Acciones siempre quepa.
        <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden sm:gap-3">
          <LogoLizpan alto={80} className="min-w-0 max-w-full shrink object-contain object-left" />
          <div className="flex shrink-0 items-center gap-1.5 border-l border-lz-border pl-2 sm:pl-3">
            <Reloj />
            <BotonRefrescar />
          </div>
        </div>
      )}
      {parte === 'reloj' && (
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden">
          <Reloj compacto />
          <BotonRefrescar />
        </div>
      )}
      {parte === 'acciones' && (
        <div className="mr-1 flex shrink-0 items-center">
          <BotonRefrescar />
        </div>
      )}

      {conAcciones && <div className="ml-auto flex shrink-0 items-center">{acciones}</div>}
    </header>
  );
}

export default EncabezadoCaja;