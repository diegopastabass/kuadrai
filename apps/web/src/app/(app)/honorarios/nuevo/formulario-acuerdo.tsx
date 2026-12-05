"use client";

import { startTransition, useActionState, useState } from "react";
import { tasaRetencionBp } from "@kuadrai/shared";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { DateInput } from "@astryxdesign/core/DateInput";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Selector } from "@astryxdesign/core/Selector";
import { Stack } from "@astryxdesign/core/Stack";
import { Switch } from "@astryxdesign/core/Switch";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { crearAcuerdo } from "@/lib/data/honorarios/acciones";
import type { ContraparteVisible } from "@/lib/data/honorarios/consultas";
import { ESTADO_INICIAL } from "@/lib/data/honorarios/esquemas";
import { comoIso } from "../_componentes/formato";
import { formatearTasa } from "@/lib/data/honorarios/reglas";

type Unidad = "dia" | "hora" | "proyecto";

const ETIQUETA_TARIFA: Record<Unidad, string> = {
  dia: "Tarifa por día",
  hora: "Tarifa por hora",
  proyecto: "Precio total del proyecto",
};

/** "85.000" o "$85.000" → 85000; null si no es un entero positivo. */
function montoDesdeTexto(texto: string): number | null {
  const limpio = texto.replace(/[$.\s]/g, "");
  if (!/^\d{1,9}$/.test(limpio)) return null;
  const n = Number(limpio);
  return n > 0 ? n : null;
}

export function FormularioAcuerdo({ contrapartes, hoy, hastaSugerido }: { contrapartes: ContraparteVisible[]; hoy: string; hastaSugerido: string }) {
  const [estado, accion, pendiente] = useActionState(crearAcuerdo, ESTADO_INICIAL);
  const [clienteId, setClienteId] = useState<string | undefined>(contrapartes.length === 1 ? contrapartes[0]!.id : undefined);
  const [servicio, setServicio] = useState("");
  const [unidad, setUnidad] = useState<Unidad>("dia");
  const [montoTexto, setMontoTexto] = useState("");
  const [desde, setDesde] = useState(hoy);
  const [hasta, setHasta] = useState(hastaSugerido);
  const [diasHabiles, setDiasHabiles] = useState(true);
  const [medioDia, setMedioDia] = useState(false);
  const [horasExtra, setHorasExtra] = useState(false);
  const [errorLocal, setErrorLocal] = useState<Record<string, string>>({});

  const cliente = contrapartes.find((c) => c.id === clienteId);
  const porCampo = { ...(estado.estado === "error" ? estado.porCampo : undefined), ...errorLocal };
  const status = (campo: string) => (porCampo[campo] ? { type: "error" as const, message: porCampo[campo] } : undefined);

  function enviar() {
    const errores: Record<string, string> = {};
    const monto = montoDesdeTexto(montoTexto);
    if (!clienteId) errores.clienteId = "Elige a tu cliente.";
    if (servicio.trim().length < 3) errores.servicio = "Describe el servicio en al menos 3 letras.";
    if (monto === null) errores.monto = "Escribe la tarifa en pesos, solo números (por ejemplo 85000).";
    if (!desde) errores.desde = "Elige la fecha de inicio.";
    if (!hasta) errores.hasta = "Elige la fecha de término.";
    else if (desde && hasta < desde) errores.hasta = "La fecha de término no puede ser anterior a la de inicio.";
    setErrorLocal(errores);
    if (Object.keys(errores).length > 0 || !clienteId || monto === null) return;
    startTransition(() =>
      accion({
        clienteId,
        servicio: servicio.trim(),
        unidad,
        monto,
        desde,
        hasta,
        diasHabilesSolamente: diasHabiles,
        permiteMedioDia: unidad === "dia" && medioDia,
        permiteHorasExtra: unidad === "hora" && horasExtra,
      }),
    );
  }

  const tasa = formatearTasa(tasaRetencionBp(hoy));

  return (
    <Stack gap={4} hAlign="stretch">
      {estado.estado === "error" ? (
        <Banner status="error" role="alert" title={estado.errores[0] ?? "Revisa los campos."} collapsible={false} />
      ) : null}
      <Selector
        label="Cliente"
        placeholder="Elige a tu cliente"
        options={contrapartes.map((c) => ({
          value: c.id,
          label: c.nombre,
          description: c.retieneHonorarios ? "Retiene honorarios" : "No retiene honorarios",
        }))}
        value={clienteId}
        onChange={(v) => setClienteId(v ?? undefined)}
        size="lg"
        isRequired
        status={status("clienteId")}
        description={
          cliente
            ? cliente.retieneHonorarios
              ? `Este cliente te retiene el ${tasa}: recibes el líquido.`
              : `Este cliente no retiene: recibes el bruto y apartas el ${tasa} para impuestos.`
            : "Lo que retiene sale de los datos del cliente, no se elige aquí."
        }
      />
      <TextInput
        label="Servicio"
        placeholder="Ej.: Cubrir turnos en el local"
        value={servicio}
        onChange={setServicio}
        size="lg"
        isRequired
        status={status("servicio")}
      />
      <Stack gap={1}>
        <Text type="label">Cobras por</Text>
        <SegmentedControl label="Cobras por" value={unidad} onChange={(v) => setUnidad(v as Unidad)} size="lg" layout="fill">
          <SegmentedControlItem value="dia" label="Día" />
          <SegmentedControlItem value="hora" label="Hora" />
          <SegmentedControlItem value="proyecto" label="Proyecto" />
        </SegmentedControl>
      </Stack>
      <TextInput
        label={ETIQUETA_TARIFA[unidad]}
        description="En pesos, sin decimales."
        placeholder="85000"
        inputMode="numeric"
        value={montoTexto}
        onChange={setMontoTexto}
        size="lg"
        isRequired
        status={status("monto")}
      />
      <Stack direction="horizontal" gap={3} wrap="wrap">
        <DateInput label="Desde" value={comoIso(desde)} onChange={(v) => setDesde(v ?? "")} size="lg" isRequired status={status("desde")} />
        <DateInput label="Hasta" value={comoIso(hasta)} min={comoIso(desde)} onChange={(v) => setHasta(v ?? "")} size="lg" isRequired status={status("hasta")} />
      </Stack>
      <Switch
        label="Solo días hábiles"
        description="Sin fines de semana ni feriados de Chile."
        value={diasHabiles}
        onChange={setDiasHabiles}
      />
      {unidad === "dia" ? <Switch label="Permite medio día" value={medioDia} onChange={setMedioDia} /> : null}
      {unidad === "hora" ? (
        <Switch label="Permite horas extra" description="Más de 8 horas en un día." value={horasExtra} onChange={setHorasExtra} />
      ) : null}
      <Button label="Crear acuerdo" variant="primary" size="lg" isLoading={pendiente} onClick={enviar} />
    </Stack>
  );
}
