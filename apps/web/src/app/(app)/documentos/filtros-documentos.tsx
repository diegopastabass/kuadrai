"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@astryxdesign/core/Button";
import { DateInput } from "@astryxdesign/core/DateInput";
import { Selector } from "@astryxdesign/core/Selector";
import { Stack } from "@astryxdesign/core/Stack";
import { aQueryString, ORIGENES, parsearFiltros, TIPOS_FILTRO, type FiltrosDocumentos as Filtros } from "@/lib/data/documentos/filtros";
import { ESTADO_PAGO, ETIQUETA_DIRECCION, ETIQUETA_ORIGEN, ETIQUETA_TIPO } from "@/lib/data/documentos/presentacion";

type Fecha = `${number}${number}${number}${number}-${number}${number}-${number}${number}`;

const OPCIONES_TIPO = TIPOS_FILTRO.map((t) => ({ value: t, label: ETIQUETA_TIPO[t] }));
const OPCIONES_DIRECCION = (Object.keys(ETIQUETA_DIRECCION) as (keyof typeof ETIQUETA_DIRECCION)[]).map((d) => ({ value: d, label: ETIQUETA_DIRECCION[d] }));
const OPCIONES_ESTADO = (Object.keys(ESTADO_PAGO) as (keyof typeof ESTADO_PAGO)[]).map((e) => ({ value: e, label: ESTADO_PAGO[e].etiqueta }));

const OPCIONES_ORIGEN = ORIGENES.map((o) => ({ value: o, label: ETIQUETA_ORIGEN[o] }));

/** Filtros vía `searchParams`: el servidor vuelve a validarlos (lo inválido se ignora). */
export function FiltrosDocumentos({ inicial }: { inicial: Filtros }) {
  const router = useRouter();
  const [tipo, setTipo] = useState<string | null>(inicial.tipo ?? null);
  const [direccion, setDireccion] = useState<string | null>(inicial.direccion ?? null);
  const [estadoPago, setEstadoPago] = useState<string | null>(inicial.estadoPago ?? null);
  const [origen, setOrigen] = useState<string | null>(inicial.origen ?? null);
  const [desde, setDesde] = useState<string | undefined>(inicial.desde);
  const [hasta, setHasta] = useState<string | undefined>(inicial.hasta);

  function ir(filtros: Filtros) {
    const qs = aQueryString(filtros);
    router.push(qs ? `/documentos?${qs}` : "/documentos");
  }

  function aplicar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    ir(parsearFiltros({ tipo: tipo ?? undefined, direccion: direccion ?? undefined, estadoPago: estadoPago ?? undefined, origen: origen ?? undefined, desde, hasta }));
  }

  return (
    <form role="search" aria-label="Filtrar documentos" onSubmit={aplicar}>
      <Stack gap={3}>
        <Stack direction="horizontal" gap={3} wrap="wrap" vAlign="end">
          <Selector label="Tipo de documento" placeholder="Todos" options={OPCIONES_TIPO} value={tipo} onChange={setTipo} hasClear width={280} />
          <Selector label="Dirección" placeholder="Todas" options={OPCIONES_DIRECCION} value={direccion} onChange={setDireccion} hasClear width={160} />
          <Selector label="Estado de pago" placeholder="Todos" options={OPCIONES_ESTADO} value={estadoPago} onChange={setEstadoPago} hasClear width={180} />
          <Selector label="Origen" placeholder="Todos" options={OPCIONES_ORIGEN} value={origen} onChange={setOrigen} hasClear width={220} />
          <DateInput label="Desde" value={desde as Fecha | undefined} onChange={setDesde} max={hasta as Fecha | undefined} hasClear format="date" width={180} />
          <DateInput label="Hasta" value={hasta as Fecha | undefined} onChange={setHasta} min={desde as Fecha | undefined} hasClear format="date" width={180} />
        </Stack>
        <Stack direction="horizontal" gap={2}>
          <Button type="submit" variant="primary" label="Aplicar filtros" />
          <Button type="button" variant="ghost" label="Limpiar filtros" onClick={() => ir({})} />
        </Stack>
      </Stack>
    </form>
  );
}
