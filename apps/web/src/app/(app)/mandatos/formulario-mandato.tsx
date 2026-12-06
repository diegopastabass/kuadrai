"use client";

import { startTransition, useActionState, useState } from "react";
import { clp, formatearClp } from "@kuadrai/shared";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { DateInput } from "@astryxdesign/core/DateInput";
import { Selector } from "@astryxdesign/core/Selector";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { crearMandato } from "@/lib/data/mandatos/acciones";
import type { PrestadorVista } from "@/lib/data/mandatos/consultas";
import { ESTADO_INICIAL_MANDATO, MAXIMO_POR_PAGO_MANDATO, textoLegibleMandato } from "@/lib/data/mandatos/esquemas";
import { comoIso } from "../honorarios/_componentes/formato";

/** "450.000" o "$450.000" → 450000; null si no es un entero positivo. */
function montoDesdeTexto(texto: string): number | null {
  const limpio = texto.replace(/[$.\s]/g, "");
  if (!/^\d{1,9}$/.test(limpio)) return null;
  const n = Number(limpio);
  return n > 0 ? n : null;
}

/** Formulario del mandato: muestra en vivo el texto que la persona firma. El servidor valida todo de nuevo. */
export function FormularioMandato({ prestadores, hoy, hastaMaximo }: { prestadores: PrestadorVista[]; hoy: string; hastaMaximo: string }) {
  const [estado, accion, enviando] = useActionState(crearMandato, ESTADO_INICIAL_MANDATO);
  const [contraparteUid, setContraparteUid] = useState<string | undefined>(prestadores.length === 1 ? prestadores[0]!.uid : undefined);
  const [porPagoTexto, setPorPagoTexto] = useState("");
  const [totalTexto, setTotalTexto] = useState("");
  const [vigenteHasta, setVigenteHasta] = useState(`${hoy.slice(0, 4)}-12-31` < hoy ? hastaMaximo : `${hoy.slice(0, 4)}-12-31`);
  const [proposito, setProposito] = useState("");
  const [errorLocal, setErrorLocal] = useState<Record<string, string>>({});

  const porCampo = { ...(estado.estado === "error" ? estado.porCampo : undefined), ...errorLocal };
  const status = (campo: string) => (porCampo[campo] ? { type: "error" as const, message: porCampo[campo] } : undefined);

  const prestador = prestadores.find((p) => p.uid === contraparteUid);
  const porPago = montoDesdeTexto(porPagoTexto);
  const total = montoDesdeTexto(totalTexto) ?? porPago;
  const vistaPrevia =
    prestador && porPago && total && vigenteHasta && proposito.trim().length >= 3
      ? textoLegibleMandato({ nombre: prestador.nombre, maxPorOperacion: porPago, maxTotal: total, proposito: proposito.trim(), vigenteHasta })
      : null;

  function enviar() {
    const errores: Record<string, string> = {};
    if (!contraparteUid) errores.contraparteUid = "Elige a quién autorizas.";
    if (porPago === null) errores.maxPorOperacion = "Escribe el máximo por pago en pesos, solo números.";
    else if (porPago > MAXIMO_POR_PAGO_MANDATO) errores.maxPorOperacion = `El máximo por pago no puede superar ${formatearClp(clp(MAXIMO_POR_PAGO_MANDATO))}.`;
    if (totalTexto.trim() && montoDesdeTexto(totalTexto) === null) errores.maxTotal = "Escribe el total en pesos, solo números.";
    else if (porPago !== null && total !== null && total < porPago) errores.maxTotal = "El total no puede ser menor que el máximo por pago.";
    if (!vigenteHasta) errores.vigenteHasta = "Elige hasta cuándo vale.";
    else if (vigenteHasta < hoy) errores.vigenteHasta = "Elige hoy o una fecha futura.";
    if (proposito.trim().length < 3) errores.proposito = "Cuenta para qué es, en al menos 3 letras.";
    setErrorLocal(errores);
    if (Object.keys(errores).length > 0 || !contraparteUid || porPago === null || total === null) return;
    startTransition(() => accion({ contraparteUid, maxPorOperacion: porPago, maxTotal: total, vigenteHasta, proposito: proposito.trim() }));
  }

  return (
    <Stack gap={4} hAlign="stretch">
      {estado.estado === "error" ? <Banner status="error" role="alert" title={estado.mensaje} collapsible={false} /> : null}
      {estado.estado === "ok" ? <Banner status="success" role="status" title={estado.mensaje} collapsible={false} /> : null}
      <Selector
        label="A quién autorizas"
        placeholder="Elige a tu prestador"
        options={prestadores.map((p) => ({ value: p.uid, label: p.nombre }))}
        value={contraparteUid}
        onChange={(v) => setContraparteUid(v ?? undefined)}
        size="lg"
        isRequired
        status={status("contraparteUid")}
        description="Solo personas con un acuerdo activo contigo."
      />
      <Stack direction="horizontal" gap={3} wrap="wrap">
        <TextInput
          label="Máximo por pago"
          description="En pesos, hasta $300.000 por pago por ahora."
          placeholder="300000"
          inputMode="numeric"
          value={porPagoTexto}
          onChange={setPorPagoTexto}
          size="lg"
          isRequired
          status={status("maxPorOperacion")}
        />
        <TextInput
          label="Total del mandato"
          description="Suma máxima de todos los pagos. Si lo dejas vacío, es igual al máximo por pago."
          placeholder="1500000"
          inputMode="numeric"
          value={totalTexto}
          onChange={setTotalTexto}
          size="lg"
          isOptional
          status={status("maxTotal")}
        />
      </Stack>
      <DateInput
        label="Vale hasta"
        value={comoIso(vigenteHasta)}
        min={comoIso(hoy)}
        max={comoIso(hastaMaximo)}
        onChange={(v) => setVigenteHasta(v ?? "")}
        size="lg"
        isRequired
        status={status("vigenteHasta")}
      />
      <TextInput
        label="Para qué"
        description="Por ejemplo: el desarrollo del portal."
        placeholder="el desarrollo del portal"
        value={proposito}
        onChange={setProposito}
        size="lg"
        isRequired
        status={status("proposito")}
      />
      <Stack gap={1}>
        <Text type="label">Lo que vas a firmar</Text>
        <Text color={vistaPrevia ? "primary" : "secondary"}>{vistaPrevia ?? "Completa los campos para ver el texto de tu autorización."}</Text>
      </Stack>
      <Stack hAlign="start">
        <Button label="Firmar mandato" variant="primary" size="lg" isLoading={enviando} onClick={enviar} />
      </Stack>
    </Stack>
  );
}
